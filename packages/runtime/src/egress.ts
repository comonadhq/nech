import * as dns from "node:dns";
import * as http from "node:http";
import * as https from "node:https";
import * as tls from "node:tls";
import { DestinationResolver } from "@nech/application";
import type { Result } from "@nech/auth";
import {
  classifyIpAddress,
  DestinationRejected,
  MAX_ARTEFACT_STORAGE_BYTES,
  parseDestinationUrl,
  type CanonicalDestinationUrl,
} from "@nech/domain";
import { Cause, Data, Effect, Exit, Layer } from "effect";
import { redactSecrets } from "./redaction";

export const MAX_DNS_ADDRESSES = 16;
export const DEFAULT_DNS_TIMEOUT_MS = 2_000;
export const DEFAULT_EGRESS_SOCKET_TIMEOUT_MS = 10_000;
export const DEFAULT_EGRESS_TOTAL_TIMEOUT_MS = 15_000;
export const DEFAULT_MAX_EGRESS_RESPONSE_BYTES = 65_536;

export interface EgressPolicy {
  readonly allowLoopback: boolean;
  readonly ca?: string | Buffer | readonly (string | Buffer)[] | undefined;
}

export type EgressConfigError = {
  readonly _tag: "InvalidEgressConfig";
  readonly reason: string;
};

export function resolveEgressPolicyFromEnv(
  env: Readonly<Record<string, string | undefined>>,
): Result<EgressPolicy, EgressConfigError> {
  const rawLoopback = env.NECH_EGRESS_ALLOW_LOOPBACK;
  if (rawLoopback === undefined || rawLoopback === "" || rawLoopback === "0") {
    return { ok: true, value: { allowLoopback: false } };
  }
  if (rawLoopback === "1") {
    if (env.NODE_ENV !== "test") {
      return {
        ok: false,
        error: {
          _tag: "InvalidEgressConfig",
          reason:
            "NECH_EGRESS_ALLOW_LOOPBACK=1 is permitted only when NODE_ENV=test",
        },
      };
    }
    return { ok: true, value: { allowLoopback: true } };
  }
  return {
    ok: false,
    error: {
      _tag: "InvalidEgressConfig",
      reason: 'NECH_EGRESS_ALLOW_LOOPBACK must be "0" or "1"',
    },
  };
}

export interface DnsLookupAddress {
  readonly address: string;
  readonly family: number;
}

export type DnsLookupFn = (
  hostname: string,
) => Promise<readonly DnsLookupAddress[]>;

export interface ResolveDestinationOptions {
  readonly allowLoopback?: boolean | undefined;
  readonly timeoutMs?: number | undefined;
  readonly lookup?: DnsLookupFn | undefined;
}

export interface PinnedAddress {
  readonly destination: CanonicalDestinationUrl;
  readonly pinnedIp: string;
  readonly family: 4 | 6;
  readonly resolvedIps: readonly string[];
  readonly allowLoopback: boolean;
}

export class EgressDnsError extends Data.TaggedError("EgressDnsError")<{
  readonly phase: "lookup" | "timeout" | "empty";
}> {}

export class RedirectRefused extends Data.TaggedError("RedirectRefused")<{
  readonly status: number;
}> {}

export class ResponseBodyTooLarge extends Data.TaggedError(
  "ResponseBodyTooLarge",
)<{
  readonly maxBytes: number;
  readonly status?: number | undefined;
}> {}

export class EgressTimeout extends Data.TaggedError("EgressTimeout")<{
  readonly phase: "socket" | "total";
}> {}

export class EgressTransportError extends Data.TaggedError(
  "EgressTransportError",
)<{
  readonly reason: string;
}> {}

export type EgressFailure =
  | DestinationRejected
  | EgressDnsError
  | RedirectRefused
  | ResponseBodyTooLarge
  | EgressTimeout
  | EgressTransportError;

export interface PinnedHttpRequest {
  readonly method: "POST" | "PUT" | "PATCH" | "GET" | "HEAD";
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly body?: Buffer | string | undefined;
}

export interface PinnedHttpResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Buffer;
}

export interface SendPinnedOptions {
  readonly socketTimeoutMs?: number | undefined;
  readonly totalTimeoutMs?: number | undefined;
  readonly deadlineMs?: number | undefined;
  readonly nowMs?: (() => number) | undefined;
  readonly maxResponseBytes?: number | undefined;
  readonly allowNotModified?: boolean | undefined;
  readonly ca?: string | Buffer | readonly (string | Buffer)[] | undefined;
}

async function defaultDnsLookup(
  hostname: string,
): Promise<readonly DnsLookupAddress[]> {
  return dns.promises.lookup(hostname, { all: true, order: "verbatim" });
}

class DnsLookupTimedOut extends Error {
  constructor() {
    super("dns lookup timed out");
  }
}

async function lookupWithTimeout(
  lookup: DnsLookupFn,
  hostname: string,
  timeoutMs: number,
): Promise<readonly DnsLookupAddress[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      lookup(hostname),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new DnsLookupTimedOut());
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export function resolveDestination(
  destination: CanonicalDestinationUrl,
  options?: ResolveDestinationOptions,
): Effect.Effect<PinnedAddress, DestinationRejected | EgressDnsError> {
  const allowLoopback = options?.allowLoopback === true;
  const loopbackHostAllowed =
    allowLoopback && destination.hostname === "localhost";
  const timeoutMs = options?.timeoutMs ?? DEFAULT_DNS_TIMEOUT_MS;
  const lookup = options?.lookup ?? defaultDnsLookup;

  return Effect.tryPromise({
    try: () => lookupWithTimeout(lookup, destination.hostname, timeoutMs),
    catch: (cause): DestinationRejected | EgressDnsError =>
      cause instanceof DnsLookupTimedOut
        ? new EgressDnsError({ phase: "timeout" })
        : new EgressDnsError({ phase: "lookup" }),
  }).pipe(
    Effect.flatMap(
      (
        records,
      ): Effect.Effect<PinnedAddress, DestinationRejected | EgressDnsError> => {
        if (records.length === 0) {
          return Effect.fail(new EgressDnsError({ phase: "empty" }));
        }
        if (records.length > MAX_DNS_ADDRESSES) {
          return Effect.fail(
            new DestinationRejected({
              reason: "address",
              message: "destination address rejected",
            }),
          );
        }

        const normalizedIps: string[] = [];
        let pinnedFamily: 4 | 6 | undefined;
        for (const entry of records) {
          const verdict = classifyIpAddress(entry.address, {
            allowLoopback: loopbackHostAllowed,
          });
          if (!verdict.allowed) {
            return Effect.fail(
              new DestinationRejected({
                reason: "address",
                message: "destination address rejected",
              }),
            );
          }
          if (pinnedFamily === undefined) {
            pinnedFamily = verdict.family;
          }
          normalizedIps.push(verdict.normalizedIp);
        }

        const pinnedIp = normalizedIps[0];
        if (pinnedIp === undefined || pinnedFamily === undefined) {
          return Effect.fail(
            new DestinationRejected({
              reason: "address",
              message: "destination address rejected",
            }),
          );
        }

        return Effect.succeed({
          destination,
          pinnedIp,
          family: pinnedFamily,
          resolvedIps: Object.freeze(normalizedIps),
          allowLoopback: loopbackHostAllowed,
        });
      },
    ),
  );
}

function buildPinnedHeaders(
  destination: CanonicalDestinationUrl,
  callerHeaders: Readonly<Record<string, string>> | undefined,
  bodyBuffer: Buffer | undefined,
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (callerHeaders !== undefined) {
    for (const [key, value] of Object.entries(callerHeaders)) {
      if (key.toLowerCase() === "host") continue;
      headers[key] = value;
    }
  }
  headers.Host =
    destination.port === 443
      ? destination.hostname
      : `${destination.hostname}:${destination.port}`;
  if (
    bodyBuffer !== undefined &&
    !Object.keys(headers).some((key) => key.toLowerCase() === "content-length")
  ) {
    headers["Content-Length"] = String(bodyBuffer.length);
  }
  return headers;
}

function flattenResponseHeaders(
  raw: Readonly<Record<string, string | string[] | undefined>>,
): Readonly<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string") {
      out[key.toLowerCase()] = value;
    } else if (Array.isArray(value)) {
      out[key.toLowerCase()] = value.join(", ");
    }
  }
  return out;
}

export function sendPinned(
  pinned: PinnedAddress,
  request: PinnedHttpRequest,
  options?: SendPinnedOptions,
): Effect.Effect<PinnedHttpResponse, EgressFailure> {
  return Effect.suspend(() => {
    const ipCheck = classifyIpAddress(pinned.pinnedIp, {
      allowLoopback:
        pinned.allowLoopback && pinned.destination.hostname === "localhost",
    });
    if (!ipCheck.allowed) {
      return Effect.fail(
        new DestinationRejected({
          reason: "address",
          message: "destination address rejected",
        }),
      );
    }

    const deadlineMs = options?.deadlineMs;
    const readNow = options?.nowMs ?? (() => Date.now());
    const remainingMs =
      deadlineMs === undefined ? undefined : Math.floor(deadlineMs - readNow());
    if (
      remainingMs !== undefined &&
      (!Number.isFinite(remainingMs) || remainingMs <= 0)
    ) {
      return Effect.fail(new EgressTimeout({ phase: "total" }));
    }

    const baseSocketTimeoutMs =
      options?.socketTimeoutMs ?? DEFAULT_EGRESS_SOCKET_TIMEOUT_MS;
    const baseTotalTimeoutMs =
      options?.totalTimeoutMs ?? DEFAULT_EGRESS_TOTAL_TIMEOUT_MS;
    const socketTimeoutMs =
      remainingMs === undefined
        ? baseSocketTimeoutMs
        : Math.min(baseSocketTimeoutMs, remainingMs);
    const totalTimeoutMs =
      remainingMs === undefined
        ? baseTotalTimeoutMs
        : Math.min(baseTotalTimeoutMs, remainingMs);
    const maxResponseBytes =
      options?.maxResponseBytes ?? DEFAULT_MAX_EGRESS_RESPONSE_BYTES;

    const bodyBuffer =
      request.body === undefined
        ? undefined
        : Buffer.isBuffer(request.body)
          ? request.body
          : Buffer.from(request.body, "utf8");
    const headers = buildPinnedHeaders(
      pinned.destination,
      request.headers,
      bodyBuffer,
    );
    const path = `${pinned.destination.pathname}${pinned.destination.search}`;

    return Effect.callback<PinnedHttpResponse, EgressFailure>((resume) => {
      let settled = false;
      let timeoutPhase: "socket" | "total" | undefined;
      let req: ReturnType<typeof https.request> | undefined;
      const abortController = new AbortController();

      const finish = (
        effect: Effect.Effect<PinnedHttpResponse, EgressFailure>,
      ): void => {
        if (settled) return;
        settled = true;
        clearTimeout(totalTimer);
        resume(effect);
      };

      const totalTimer = setTimeout(() => {
        timeoutPhase = "total";
        req?.destroy();
        abortController.abort();
        finish(Effect.fail(new EgressTimeout({ phase: "total" })));
      }, totalTimeoutMs);

      try {
        const caOption: string | Buffer | (string | Buffer)[] | undefined =
          options?.ca === undefined
            ? undefined
            : typeof options.ca === "string" || Buffer.isBuffer(options.ca)
              ? options.ca
              : [...options.ca];
        const requestOptions: https.RequestOptions = {
          host: ipCheck.normalizedIp,
          port: pinned.destination.port,
          path,
          method: request.method,
          servername: pinned.destination.hostname,
          headers,
          agent: false,
          rejectUnauthorized: true,
          checkServerIdentity: (_host, cert) =>
            tls.checkServerIdentity(pinned.destination.hostname, cert),
          lookup: (_hostname, _opts, callback) => {
            callback(
              new Error("pinned egress forbids runtime DNS lookup"),
              "",
              4,
            );
          },
          signal: abortController.signal,
          ...(caOption !== undefined ? { ca: caOption } : {}),
        };

        req = https.request(requestOptions, (res) => {
          const status = res.statusCode ?? 0;
          if (
            status >= 300 &&
            status < 400 &&
            !(status === 304 && options?.allowNotModified === true)
          ) {
            res.destroy();
            req?.destroy();
            finish(Effect.fail(new RedirectRefused({ status })));
            return;
          }

          const rawContentLength = res.headers["content-length"];
          if (
            request.method !== "HEAD" &&
            typeof rawContentLength === "string"
          ) {
            const declared = Number.parseInt(rawContentLength, 10);
            if (Number.isFinite(declared) && declared > maxResponseBytes) {
              res.destroy();
              req?.destroy();
              finish(
                Effect.fail(
                  new ResponseBodyTooLarge({
                    maxBytes: maxResponseBytes,
                    status,
                  }),
                ),
              );
              return;
            }
          }

          const chunks: Buffer[] = [];
          let totalBytes = 0;

          res.on("data", (chunk: Buffer | string) => {
            if (settled) return;
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            totalBytes += buf.length;
            if (totalBytes > maxResponseBytes) {
              res.destroy();
              req?.destroy();
              finish(
                Effect.fail(
                  new ResponseBodyTooLarge({
                    maxBytes: maxResponseBytes,
                    status,
                  }),
                ),
              );
              return;
            }
            chunks.push(buf);
          });

          res.on("end", () => {
            finish(
              Effect.succeed({
                status,
                headers: flattenResponseHeaders(res.headers),
                body: Buffer.concat(chunks),
              }),
            );
          });

          res.on("close", () => {
            if (settled || res.complete) return;
            if (timeoutPhase !== undefined) {
              finish(Effect.fail(new EgressTimeout({ phase: timeoutPhase })));
              return;
            }
            finish(
              Effect.fail(
                new EgressTransportError({
                  reason: "response stream closed before completion",
                }),
              ),
            );
          });

          res.on("error", (err) => {
            if (timeoutPhase !== undefined) {
              finish(Effect.fail(new EgressTimeout({ phase: timeoutPhase })));
              return;
            }
            finish(
              Effect.fail(
                new EgressTransportError({
                  reason: err instanceof Error ? err.message : String(err),
                }),
              ),
            );
          });
        });

        req.setTimeout(socketTimeoutMs, () => {
          timeoutPhase = "socket";
          req?.destroy(new Error("socket timeout"));
        });

        req.on("error", (err) => {
          if (timeoutPhase !== undefined) {
            finish(Effect.fail(new EgressTimeout({ phase: timeoutPhase })));
            return;
          }
          finish(
            Effect.fail(
              new EgressTransportError({
                reason: err instanceof Error ? err.message : String(err),
              }),
            ),
          );
        });

        if (bodyBuffer !== undefined) {
          req.write(bodyBuffer);
        }
        req.end();
      } catch (err) {
        finish(
          Effect.fail(
            new EgressTransportError({
              reason: err instanceof Error ? err.message : String(err),
            }),
          ),
        );
      }

      return Effect.sync(() => {
        settled = true;
        clearTimeout(totalTimer);
        abortController.abort();
        req?.destroy();
      });
    });
  });
}

export function deliverToStoredDestination(
  storedDestinationUrl: string,
  request: PinnedHttpRequest,
  options?: ResolveDestinationOptions & SendPinnedOptions,
): Effect.Effect<PinnedHttpResponse, EgressFailure> {
  return Effect.suspend(() => {
    const parsed = parseDestinationUrl(storedDestinationUrl, {
      allowLoopback: options?.allowLoopback,
    });
    if (!parsed.ok) {
      return Effect.fail(parsed.error);
    }
    const deadlineMs = options?.deadlineMs;
    const readNow = options?.nowMs ?? (() => Date.now());
    const remainingForDns =
      deadlineMs === undefined ? undefined : Math.floor(deadlineMs - readNow());
    if (
      remainingForDns !== undefined &&
      (!Number.isFinite(remainingForDns) || remainingForDns <= 0)
    ) {
      return Effect.fail(new EgressTimeout({ phase: "total" }));
    }
    const dnsTimeoutCap = options?.timeoutMs ?? DEFAULT_DNS_TIMEOUT_MS;
    const dnsBudgetBound =
      remainingForDns !== undefined && remainingForDns <= dnsTimeoutCap;
    const dnsOptions: ResolveDestinationOptions | undefined =
      remainingForDns === undefined
        ? options
        : {
            ...options,
            timeoutMs: Math.min(dnsTimeoutCap, remainingForDns),
          };
    return resolveDestination(parsed.value, dnsOptions).pipe(
      Effect.catchTag(
        "EgressDnsError",
        (err): Effect.Effect<never, EgressDnsError | EgressTimeout> => {
          if (
            deadlineMs !== undefined &&
            err.phase === "timeout" &&
            (dnsBudgetBound || readNow() >= deadlineMs)
          ) {
            return Effect.fail(new EgressTimeout({ phase: "total" }));
          }
          return Effect.fail(err);
        },
      ),
      Effect.flatMap((pinned) => sendPinned(pinned, request, options)),
    );
  });
}

export async function runPinnedDelivery(
  storedDestinationUrl: string,
  request: PinnedHttpRequest,
  options?: ResolveDestinationOptions & SendPinnedOptions,
): Promise<Result<PinnedHttpResponse, EgressFailure>> {
  const exit = await Effect.runPromiseExit(
    deliverToStoredDestination(storedDestinationUrl, request, options),
  );
  if (Exit.isSuccess(exit)) {
    return { ok: true, value: exit.value };
  }
  const failure = Cause.findFail(exit.cause);
  if (failure._tag === "Success") {
    return { ok: false, error: failure.success.error };
  }
  return {
    ok: false,
    error: new EgressTransportError({ reason: "pinned delivery interrupted" }),
  };
}

export function makeDestinationResolverLayer(
  options?: ResolveDestinationOptions,
): Layer.Layer<DestinationResolver> {
  return Layer.succeed(DestinationResolver, {
    resolveDestination: (destination) =>
      resolveDestination(destination, options).pipe(
        Effect.mapError((error) =>
          error._tag === "EgressDnsError"
            ? new DestinationRejected({
                reason: "address",
                message: "destination address rejected",
              })
            : error,
        ),
        Effect.asVoid,
      ),
  });
}

export const DEFAULT_STORAGE_SOCKET_TIMEOUT_MS = 15_000;
export const DEFAULT_STORAGE_TOTAL_TIMEOUT_MS = 45_000;
export const DEFAULT_MAX_STORAGE_RESPONSE_BYTES =
  MAX_ARTEFACT_STORAGE_BYTES + 65_536;

export interface ConfiguredStorageOrigin {
  readonly protocol: "http:" | "https:";
  readonly hostname: string;
  readonly port: number;
  readonly basePath: string;
  readonly isLoopback: boolean;
}

export interface ParseConfiguredStorageOriginOptions {
  readonly nodeEnv?: string | undefined;
}

export interface ConfiguredStorageRequest {
  readonly method: "GET" | "HEAD" | "POST" | "PUT" | "DELETE";
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly body?: Uint8Array | Buffer | string | undefined;
  readonly secretSentinels?: readonly string[] | undefined;
}

export interface SendConfiguredStorageOptions {
  readonly socketTimeoutMs?: number | undefined;
  readonly totalTimeoutMs?: number | undefined;
  readonly maxResponseBytes?: number | undefined;
  readonly ca?: string | Buffer | readonly (string | Buffer)[] | undefined;
  readonly signal?: AbortSignal | undefined;
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function isStorageLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return (
    lower === "127.0.0.1" ||
    lower === "localhost" ||
    lower === "::1" ||
    lower === "[::1]"
  );
}

const FORBIDDEN_ENCODED_PATH_PATTERN = /%(?:00|2e|2f|5c)/i;

export function parseConfiguredStorageOrigin(
  rawUrl: string,
  options?: ParseConfiguredStorageOriginOptions,
): Result<ConfiguredStorageOrigin, EgressConfigError> {
  const trimmed = rawUrl.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > 2048 ||
    hasControlChar(trimmed)
  ) {
    return {
      ok: false,
      error: {
        _tag: "InvalidEgressConfig",
        reason: "configured Storage URL is empty or invalid",
      },
    };
  }
  if (trimmed.includes("\\")) {
    return {
      ok: false,
      error: {
        _tag: "InvalidEgressConfig",
        reason: "configured Storage URL contains forbidden backslash",
      },
    };
  }
  const schemeEnd = trimmed.indexOf("://");
  const authorityStart = schemeEnd >= 0 ? schemeEnd + 3 : -1;
  let suffixStart = -1;
  if (authorityStart >= 0) {
    for (let i = authorityStart; i < trimmed.length; i += 1) {
      const ch = trimmed[i];
      if (ch === "/" || ch === "?" || ch === "#") {
        suffixStart = i;
        break;
      }
    }
  }
  const rawAuthority =
    authorityStart >= 0
      ? suffixStart >= 0
        ? trimmed.slice(authorityStart, suffixStart)
        : trimmed.slice(authorityStart)
      : "";
  if (rawAuthority.includes("@")) {
    return {
      ok: false,
      error: {
        _tag: "InvalidEgressConfig",
        reason:
          "configured Storage URL must not include credentials, query, or fragment",
      },
    };
  }
  const rawPathPart = suffixStart >= 0 ? trimmed.slice(suffixStart) : "";
  if (
    rawPathPart.includes("..") ||
    FORBIDDEN_ENCODED_PATH_PATTERN.test(rawPathPart)
  ) {
    return {
      ok: false,
      error: {
        _tag: "InvalidEgressConfig",
        reason: "configured Storage URL contains forbidden path traversal",
      },
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error: {
        _tag: "InvalidEgressConfig",
        reason: "configured Storage URL failed URL parsing",
      },
    };
  }
  if (
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.search !== "" ||
    parsed.hash !== ""
  ) {
    return {
      ok: false,
      error: {
        _tag: "InvalidEgressConfig",
        reason:
          "configured Storage URL must not include credentials, query, or fragment",
      },
    };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return {
      ok: false,
      error: {
        _tag: "InvalidEgressConfig",
        reason: "configured Storage URL must use https or loopback http",
      },
    };
  }
  const hostname = parsed.hostname.toLowerCase();
  if (hostname.length === 0) {
    return {
      ok: false,
      error: {
        _tag: "InvalidEgressConfig",
        reason: "configured Storage URL missing hostname",
      },
    };
  }
  const isLoopback = isStorageLoopbackHost(hostname);
  const effectiveNodeEnv = options?.nodeEnv ?? process.env.NODE_ENV;
  if (parsed.protocol === "http:") {
    if (!isLoopback || effectiveNodeEnv === "production") {
      return {
        ok: false,
        error: {
          _tag: "InvalidEgressConfig",
          reason:
            "http Storage URL is permitted only on explicit loopback outside production",
        },
      };
    }
  }
  if (
    parsed.pathname.includes("..") ||
    parsed.pathname.includes("\\") ||
    FORBIDDEN_ENCODED_PATH_PATTERN.test(parsed.pathname)
  ) {
    return {
      ok: false,
      error: {
        _tag: "InvalidEgressConfig",
        reason: "configured Storage URL contains forbidden path traversal",
      },
    };
  }
  const basePath = parsed.pathname.replace(/\/+$/, "");
  const defaultPort = parsed.protocol === "https:" ? 443 : 80;
  const port =
    parsed.port === "" ? defaultPort : Number.parseInt(parsed.port, 10);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    return {
      ok: false,
      error: {
        _tag: "InvalidEgressConfig",
        reason: "configured Storage URL has invalid port",
      },
    };
  }
  return {
    ok: true,
    value: {
      protocol: parsed.protocol,
      hostname,
      port,
      basePath,
      isLoopback,
    },
  };
}

export function validateStorageRequestPath(
  path: string,
): Result<string, EgressTransportError> {
  if (
    !path.startsWith("/storage/v1/") ||
    hasControlChar(path) ||
    path.includes("?") ||
    path.includes("#") ||
    path.includes("\\") ||
    path.includes("//") ||
    FORBIDDEN_ENCODED_PATH_PATTERN.test(path)
  ) {
    return {
      ok: false,
      error: new EgressTransportError({
        reason: "storage request path rejected by traversal policy",
      }),
    };
  }
  const segments = path.split("/");
  for (const segment of segments) {
    if (segment === "." || segment === "..") {
      return {
        ok: false,
        error: new EgressTransportError({
          reason: "storage request path rejected by traversal policy",
        }),
      };
    }
  }
  return { ok: true, value: path };
}

export function sendConfiguredStorageRequest(
  origin: ConfiguredStorageOrigin,
  request: ConfiguredStorageRequest,
  options?: SendConfiguredStorageOptions,
): Effect.Effect<PinnedHttpResponse, EgressFailure> {
  return Effect.suspend(() => {
    const checkedPath = validateStorageRequestPath(request.path);
    if (!checkedPath.ok) {
      return Effect.fail(checkedPath.error);
    }

    const socketTimeoutMs =
      options?.socketTimeoutMs ?? DEFAULT_STORAGE_SOCKET_TIMEOUT_MS;
    const totalTimeoutMs =
      options?.totalTimeoutMs ?? DEFAULT_STORAGE_TOTAL_TIMEOUT_MS;
    const maxResponseBytes =
      options?.maxResponseBytes ?? DEFAULT_MAX_STORAGE_RESPONSE_BYTES;
    const sentinels = request.secretSentinels;

    const bodyBuffer =
      request.body === undefined
        ? undefined
        : Buffer.isBuffer(request.body)
          ? request.body
          : typeof request.body === "string"
            ? Buffer.from(request.body, "utf8")
            : Buffer.from(
                request.body.buffer,
                request.body.byteOffset,
                request.body.byteLength,
              );

    const headers: Record<string, string> = {};
    if (request.headers !== undefined) {
      for (const [key, value] of Object.entries(request.headers)) {
        if (key.toLowerCase() === "host") continue;
        headers[key] = value;
      }
    }
    const defaultPort = origin.protocol === "https:" ? 443 : 80;
    headers.Host =
      origin.port === defaultPort
        ? origin.hostname
        : `${origin.hostname}:${origin.port}`;
    if (
      bodyBuffer !== undefined &&
      !Object.keys(headers).some(
        (key) => key.toLowerCase() === "content-length",
      )
    ) {
      headers["Content-Length"] = String(bodyBuffer.length);
    }

    const fullPath = `${origin.basePath}${checkedPath.value}`;
    const connectHost =
      origin.hostname.startsWith("[") && origin.hostname.endsWith("]")
        ? origin.hostname.slice(1, -1)
        : origin.hostname;

    return Effect.callback<PinnedHttpResponse, EgressFailure>((resume) => {
      let settled = false;
      let timeoutPhase: "socket" | "total" | undefined;
      let req: http.ClientRequest | undefined;
      const abortController = new AbortController();

      const finish = (
        effect: Effect.Effect<PinnedHttpResponse, EgressFailure>,
      ): void => {
        if (settled) return;
        settled = true;
        clearTimeout(totalTimer);
        resume(effect);
      };

      const totalTimer = setTimeout(() => {
        timeoutPhase = "total";
        req?.destroy();
        abortController.abort();
        finish(Effect.fail(new EgressTimeout({ phase: "total" })));
      }, totalTimeoutMs);

      const handleResponse = (res: http.IncomingMessage): void => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.destroy();
          req?.destroy();
          finish(Effect.fail(new RedirectRefused({ status })));
          return;
        }

        const rawContentLength = res.headers["content-length"];
        if (request.method !== "HEAD" && typeof rawContentLength === "string") {
          const declared = Number.parseInt(rawContentLength, 10);
          if (Number.isFinite(declared) && declared > maxResponseBytes) {
            res.destroy();
            req?.destroy();
            finish(
              Effect.fail(
                new ResponseBodyTooLarge({
                  maxBytes: maxResponseBytes,
                  status,
                }),
              ),
            );
            return;
          }
        }

        const chunks: Buffer[] = [];
        let totalBytes = 0;

        res.on("data", (chunk: Buffer | string) => {
          if (settled) return;
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          totalBytes += buf.length;
          if (totalBytes > maxResponseBytes) {
            res.destroy();
            req?.destroy();
            finish(
              Effect.fail(
                new ResponseBodyTooLarge({
                  maxBytes: maxResponseBytes,
                  status,
                }),
              ),
            );
            return;
          }
          chunks.push(buf);
        });

        res.on("end", () => {
          finish(
            Effect.succeed({
              status,
              headers: flattenResponseHeaders(res.headers),
              body: Buffer.concat(chunks),
            }),
          );
        });

        res.on("close", () => {
          if (settled || res.complete) return;
          if (timeoutPhase !== undefined) {
            finish(Effect.fail(new EgressTimeout({ phase: timeoutPhase })));
            return;
          }
          finish(
            Effect.fail(
              new EgressTransportError({
                reason: "storage response stream closed before completion",
              }),
            ),
          );
        });

        res.on("error", (err) => {
          if (timeoutPhase !== undefined) {
            finish(Effect.fail(new EgressTimeout({ phase: timeoutPhase })));
            return;
          }
          finish(
            Effect.fail(
              new EgressTransportError({
                reason: redactSecrets(
                  err instanceof Error ? err.message : String(err),
                  sentinels,
                ),
              }),
            ),
          );
        });
      };

      try {
        if (origin.protocol === "https:") {
          const caOption: string | Buffer | (string | Buffer)[] | undefined =
            options?.ca === undefined
              ? undefined
              : typeof options.ca === "string" || Buffer.isBuffer(options.ca)
                ? options.ca
                : [...options.ca];
          const isDnsHostname = classifyIpAddress(connectHost).family === null;
          req = https.request(
            {
              host: connectHost,
              port: origin.port,
              path: fullPath,
              method: request.method,
              ...(isDnsHostname ? { servername: connectHost } : {}),
              headers,
              agent: false,
              rejectUnauthorized: true,
              signal: abortController.signal,
              ...(caOption !== undefined ? { ca: caOption } : {}),
            },
            handleResponse,
          );
        } else {
          req = http.request(
            {
              host: connectHost,
              port: origin.port,
              path: fullPath,
              method: request.method,
              headers,
              agent: false,
              signal: abortController.signal,
            },
            handleResponse,
          );
        }

        req.setTimeout(socketTimeoutMs, () => {
          timeoutPhase = "socket";
          req?.destroy(new Error("storage socket timeout"));
        });

        req.on("error", (err) => {
          if (timeoutPhase !== undefined) {
            finish(Effect.fail(new EgressTimeout({ phase: timeoutPhase })));
            return;
          }
          finish(
            Effect.fail(
              new EgressTransportError({
                reason: redactSecrets(
                  err instanceof Error ? err.message : String(err),
                  sentinels,
                ),
              }),
            ),
          );
        });

        if (bodyBuffer !== undefined) {
          req.write(bodyBuffer);
        }
        req.end();
      } catch (err) {
        finish(
          Effect.fail(
            new EgressTransportError({
              reason: redactSecrets(
                err instanceof Error ? err.message : String(err),
                sentinels,
              ),
            }),
          ),
        );
      }

      return Effect.sync(() => {
        settled = true;
        clearTimeout(totalTimer);
        abortController.abort();
        req?.destroy();
      });
    });
  });
}

export async function runConfiguredStorageRequest(
  origin: ConfiguredStorageOrigin,
  request: ConfiguredStorageRequest,
  options?: SendConfiguredStorageOptions,
): Promise<Result<PinnedHttpResponse, EgressFailure>> {
  const exit = await Effect.runPromiseExit(
    sendConfiguredStorageRequest(origin, request, options),
    options?.signal === undefined ? undefined : { signal: options.signal },
  );
  if (Exit.isSuccess(exit)) {
    return { ok: true, value: exit.value };
  }
  const failure = Cause.findFail(exit.cause);
  if (failure._tag === "Success") {
    return { ok: false, error: failure.success.error };
  }
  return {
    ok: false,
    error: new EgressTransportError({
      reason: "configured storage request interrupted",
    }),
  };
}
export const MAX_PROVIDER_RESPONSE_BYTES = 524_288;
export type ProviderOrigin =
  | "https://slack.com"
  | "https://api.github.com"
  | "https://api.linear.app"
  | "https://api.resend.com"
  | "https://api.telegram.org"
  | "https://api.stripe.com";
const PROVIDER_ORIGINS: ReadonlySet<string> = new Set<ProviderOrigin>([
  "https://slack.com",
  "https://api.github.com",
  "https://api.linear.app",
  "https://api.resend.com",
  "https://api.telegram.org",
  "https://api.stripe.com",
]);
export interface ProviderHttpRequest extends PinnedHttpRequest {
  readonly path: string;
  readonly method: "GET" | "POST";
}
export interface ProviderSendOptions
  extends ResolveDestinationOptions, SendPinnedOptions {
  readonly originOverride?: string;
}
export function sendProviderRequest(
  origin: ProviderOrigin,
  request: ProviderHttpRequest,
  options?: ProviderSendOptions,
): Effect.Effect<PinnedHttpResponse, EgressFailure> {
  return Effect.suspend(() => {
    const override = options?.originOverride;
    const base = override ?? origin;
    const maxResponseBytes =
      options?.maxResponseBytes ?? DEFAULT_MAX_EGRESS_RESPONSE_BYTES;
    if (
      !Number.isSafeInteger(maxResponseBytes) ||
      maxResponseBytes < 1 ||
      maxResponseBytes > MAX_PROVIDER_RESPONSE_BYTES
    )
      return Effect.fail(
        new EgressTransportError({ reason: "Invalid provider response limit" }),
      );
    if (
      !PROVIDER_ORIGINS.has(origin) ||
      !request.path.startsWith("/") ||
      request.path.startsWith("//") ||
      /[\s\\]/.test(request.path) ||
      (override !== undefined &&
        (process.env.NODE_ENV !== "test" ||
          options?.allowLoopback !== true ||
          !/^https:\/\/localhost(?::\d+)?$/.test(override)))
    )
      return Effect.fail(
        new EgressTransportError({ reason: "Invalid provider destination" }),
      );
    let targetUrl: URL;
    try {
      targetUrl = new URL(base + request.path);
    } catch {
      return Effect.fail(
        new EgressTransportError({ reason: "Invalid provider destination" }),
      );
    }
    if (targetUrl.origin !== base)
      return Effect.fail(
        new EgressTransportError({ reason: "Invalid provider destination" }),
      );
    return deliverToStoredDestination(targetUrl.href, request, {
      ...options,
      allowLoopback: override !== undefined,
      maxResponseBytes,
      ...(override === undefined
        ? {}
        : { lookup: async () => [{ address: "127.0.0.1", family: 4 }] }),
    });
  });
}

export async function openConfiguredStorageStream(
  origin: ConfiguredStorageOrigin,
  path: string,
  headers: Readonly<Record<string, string>>,
  sizeBytes: number,
  options: Pick<
    SendConfiguredStorageOptions,
    "ca" | "socketTimeoutMs" | "totalTimeoutMs"
  >,
  signal?: AbortSignal,
): Promise<Result<ReadableStream<Uint8Array>, EgressTransportError>> {
  const checked = validateStorageRequestPath(path);
  if (!checked.ok) return checked;
  if (signal?.aborted) {
    return {
      ok: false,
      error: new EgressTransportError({
        reason: "export storage aborted",
      }),
    };
  }
  const url = new URL(
    origin.protocol +
      "//" +
      origin.hostname +
      ":" +
      origin.port +
      origin.basePath +
      path,
  );
  const headerTimeoutMs =
    options.totalTimeoutMs ?? DEFAULT_STORAGE_TOTAL_TIMEOUT_MS;
  const idleTimeoutMs =
    options.socketTimeoutMs ?? DEFAULT_STORAGE_SOCKET_TIMEOUT_MS;
  return new Promise((resolve) => {
    let settled = false;
    const finishError = (reason: string) => {
      if (settled) return;
      settled = true;
      resolve({
        ok: false,
        error: new EgressTransportError({ reason }),
      });
    };
    const get = origin.protocol === "https:" ? https.get : http.get;
    const ca =
      typeof options.ca === "string" ||
      Buffer.isBuffer(options.ca) ||
      options.ca === undefined
        ? options.ca
        : [...options.ca];
    let activeResponse: http.IncomingMessage | undefined;
    const onAbort = () => {
      const abortError = new Error("export storage aborted");
      activeResponse?.destroy(abortError);
      req.destroy(abortError);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    const detachAbort = () => {
      signal?.removeEventListener("abort", onAbort);
    };
    const req = get(url, { headers, agent: false, ca }, (res) => {
      clearTimeout(headerTimer);
      activeResponse = res;
      res.on("error", () => {});
      if (
        res.statusCode !== 200 ||
        (res.headers["content-length"] !== undefined &&
          Number(res.headers["content-length"]) !== sizeBytes)
      ) {
        detachAbort();
        res.destroy();
        finishError("export storage response rejected");
        return;
      }
      const chunks = res.iterator();
      let received = 0;
      let closed = false;
      const cleanup = () => {
        if (closed) return;
        closed = true;
        detachAbort();
      };
      res.once("close", cleanup);
      if (settled) {
        cleanup();
        res.destroy();
        return;
      }
      settled = true;
      resolve({
        ok: true,
        value: new ReadableStream<Uint8Array>({
          async pull(controller) {
            let idleTimer: ReturnType<typeof setTimeout> | undefined;
            try {
              const next = await new Promise<IteratorResult<unknown>>(
                (resolveChunk, rejectChunk) => {
                  idleTimer = setTimeout(() => {
                    const err = new Error("storage idle timeout");
                    res.destroy(err);
                    rejectChunk(err);
                  }, idleTimeoutMs);
                  chunks.next().then(resolveChunk, rejectChunk);
                },
              );
              clearTimeout(idleTimer);
              if (next.done) {
                if (received !== sizeBytes)
                  throw new Error("incomplete export");
                cleanup();
                controller.close();
                return;
              }
              const chunk: unknown = next.value;
              if (
                !Buffer.isBuffer(chunk) ||
                received + chunk.length > sizeBytes
              )
                throw new Error("invalid export length");
              received += chunk.length;
              controller.enqueue(chunk);
            } catch {
              clearTimeout(idleTimer);
              cleanup();
              res.destroy();
              controller.error(new Error("export download interrupted"));
            }
          },
          cancel() {
            cleanup();
            res.destroy();
          },
        }),
      });
    });
    const headerTimer = setTimeout(() => {
      req.destroy(new Error("storage header timeout"));
    }, headerTimeoutMs);
    req.on("error", () => {
      clearTimeout(headerTimer);
      detachAbort();
      finishError("export storage unavailable");
    });
  });
}

export type EgressFetch = typeof globalThis.fetch;

export interface EgressFetchOrigin {
  readonly origin: string;
  readonly methods: readonly PinnedHttpRequest["method"][];
  readonly maxRequestBytes: number;
  readonly maxResponseBytes: number;
  readonly socketTimeoutMs: number;
  readonly totalTimeoutMs: number;
}

export class EgressFetchError extends TypeError {
  constructor(
    readonly failure:
      | EgressFailure
      | { readonly _tag: "OriginRefused" | "MethodRefused" | "BodyRefused" },
  ) {
    super(failure._tag);
  }
}

async function readVendorBody(
  request: Request,
  cap: number,
  signal: AbortSignal,
) {
  if (
    !Number.isSafeInteger(cap) ||
    cap < 0 ||
    Number(request.headers.get("content-length")) > cap ||
    /^multipart\/form-data\b/i.test(request.headers.get("content-type") ?? "")
  ) {
    throw new EgressFetchError({ _tag: "BodyRefused" });
  }
  const reader = request.body?.getReader();
  if (!reader) return undefined;
  const chunks: Uint8Array[] = [];
  let length = 0;
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    for (;;) {
      signal.throwIfAborted();
      const part = await reader.read();
      signal.throwIfAborted();
      if (part.done) return Buffer.concat(chunks, length);
      length += part.value.byteLength;
      if (length > cap) {
        cancel();
        throw new EgressFetchError({ _tag: "BodyRefused" });
      }
      chunks.push(part.value);
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

export function createEgressFetch(
  origins: readonly EgressFetchOrigin[],
  options: ResolveDestinationOptions &
    Pick<SendPinnedOptions, "ca"> & { readonly send?: typeof sendPinned } = {},
): EgressFetch {
  async function send(input: Parameters<EgressFetch>[0], init?: RequestInit) {
    const request = new Request(input, init);
    const signals = [request.signal];
    if (input instanceof Request) signals.push(input.signal);
    if (init?.signal) signals.push(init.signal);
    const signal = AbortSignal.any(signals);
    signal.throwIfAborted();
    const requestOrigin = new URL(request.url).origin;
    const origin = origins.find((entry) => entry.origin === requestOrigin);
    if (!origin) throw new EgressFetchError({ _tag: "OriginRefused" });
    const method = origin.methods.find((value) => value === request.method);
    if (!method) throw new EgressFetchError({ _tag: "MethodRefused" });
    const parsed = parseDestinationUrl(request.url, {
      allowLoopback: options.allowLoopback,
    });
    if (!parsed.ok) throw new EgressFetchError(parsed.error);
    const body = await readVendorBody(request, origin.maxRequestBytes, signal);
    const headersToSend = new Headers(request.headers);
    headersToSend.delete("content-length");
    headersToSend.delete("transfer-encoding");
    const effect = resolveDestination(parsed.value, options).pipe(
      Effect.flatMap((pinned) =>
        (options.send ?? sendPinned)(
          pinned,
          { method, headers: Object.fromEntries(headersToSend), body },
          { ...origin, ca: options.ca },
        ),
      ),
    );
    const exit = await Effect.runPromiseExit(effect, { signal });
    signal.throwIfAborted();
    if (Exit.isFailure(exit)) {
      const fail = Cause.findFail(exit.cause);
      throw new EgressFetchError(
        fail._tag === "Success"
          ? fail.success.error
          : new EgressTransportError({ reason: "vendor request interrupted" }),
      );
    }
    const { status, headers, body: bytes } = exit.value;
    if (status >= 300 && status < 400)
      throw new EgressFetchError(new RedirectRefused({ status }));
    return new Response(
      method === "HEAD" || status === 204 || status === 205
        ? null
        : new Uint8Array(bytes),
      { status, headers },
    );
  }
  return Object.assign(send, { preconnect: () => undefined });
}
