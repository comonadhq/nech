import * as dns from "node:dns";
import * as https from "node:https";
import * as tls from "node:tls";
import { DestinationResolver } from "@nech/application";
import type { Result } from "@nech/auth";
import {
  classifyIpAddress,
  DestinationRejected,
  parseDestinationUrl,
  type CanonicalDestinationUrl,
} from "@nech/domain";
import { Cause, Data, Effect, Exit, Layer } from "effect";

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
  readonly method: "POST" | "PUT" | "GET" | "HEAD";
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
          if (status >= 300 && status < 400) {
            res.destroy();
            req?.destroy();
            finish(Effect.fail(new RedirectRefused({ status })));
            return;
          }

          const rawContentLength = res.headers["content-length"];
          if (typeof rawContentLength === "string") {
            const declared = Number.parseInt(rawContentLength, 10);
            if (Number.isFinite(declared) && declared > maxResponseBytes) {
              res.destroy();
              req?.destroy();
              finish(
                Effect.fail(
                  new ResponseBodyTooLarge({ maxBytes: maxResponseBytes }),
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
                  new ResponseBodyTooLarge({ maxBytes: maxResponseBytes }),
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
