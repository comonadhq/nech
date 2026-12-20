import {
  CimdMetadataPort,
  type CimdFetchRequest,
  type CimdFetchResult,
} from "@nech/application";
import { validateCimdClientIdUri } from "@nech/contracts";
import {
  CIMD_DNS_TIMEOUT_MS,
  CIMD_FETCH_TIMEOUT_MS,
  CIMD_MAX_RESPONSE_BYTES,
} from "@nech/domain";
import { Effect, Layer } from "effect";
import {
  deliverToStoredDestination,
  type DnsLookupFn,
  type EgressFailure,
  type PinnedHttpResponse,
} from "./egress";

export interface CimdMetadataLoopbackOptions {
  readonly port: number;
  readonly ca: string | Buffer;
}

export interface CimdMetadataLayerOptions {
  readonly lookup?: DnsLookupFn | undefined;
  readonly ca?: string | Buffer | readonly (string | Buffer)[] | undefined;
  readonly now?: (() => Date) | undefined;
  readonly dnsTimeoutMs?: number | undefined;
  readonly socketTimeoutMs?: number | undefined;
  readonly totalTimeoutMs?: number | undefined;
  readonly loopback?: CimdMetadataLoopbackOptions | undefined;
}

function mapEgressFailure(error: EgressFailure): CimdFetchResult {
  switch (error._tag) {
    case "RedirectRefused":
      return { kind: "unavailable", reason: "redirect" };
    case "ResponseBodyTooLarge":
      return { kind: "unavailable", reason: "too_large" };
    case "EgressTimeout":
      return { kind: "unavailable", reason: "timeout" };
    case "EgressDnsError":
      return error.phase === "timeout"
        ? { kind: "unavailable", reason: "timeout" }
        : { kind: "unavailable", reason: "network" };
    case "DestinationRejected":
    case "EgressTransportError":
      return { kind: "unavailable", reason: "network" };
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function parseCimdHttpResponse(
  response: PinnedHttpResponse,
  allowNotModified: boolean,
): CimdFetchResult {
  if (response.status === 304) {
    if (!allowNotModified) {
      return { kind: "unavailable", reason: "redirect" };
    }
    return {
      kind: "not_modified",
      headers: response.headers,
    };
  }
  if (response.status !== 200) {
    return { kind: "unavailable", reason: "status" };
  }
  const mediaType = response.headers["content-type"]
    ?.split(";", 1)[0]
    ?.trim()
    .toLowerCase();
  if (mediaType !== "application/json") {
    return { kind: "unavailable", reason: "content_type" };
  }
  try {
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(
      response.body,
    );
    const document: unknown = JSON.parse(decoded);
    return {
      kind: "document",
      document,
      headers: response.headers,
    };
  } catch {
    return { kind: "unavailable", reason: "json" };
  }
}

export function makeCimdMetadataLayer(
  options?: CimdMetadataLayerOptions,
): Layer.Layer<CimdMetadataPort> {
  const local = options?.loopback;
  if (local !== undefined && process.env.NODE_ENV !== "test") {
    throw new Error("CIMD loopback test transport requires NODE_ENV=test");
  }
  const dnsTimeoutMs = options?.dnsTimeoutMs ?? CIMD_DNS_TIMEOUT_MS;
  const socketTimeoutMs = options?.socketTimeoutMs ?? CIMD_FETCH_TIMEOUT_MS;
  const totalTimeoutMs = options?.totalTimeoutMs ?? CIMD_FETCH_TIMEOUT_MS;
  const readNow = options?.now ?? (() => new Date());

  return Layer.succeed(CimdMetadataPort, {
    now: readNow,
    fetchDocument: (request: CimdFetchRequest) =>
      Effect.suspend(() => {
        const uriCheck = validateCimdClientIdUri(request.clientIdUri);
        if (!uriCheck.ok) {
          return Effect.succeed<CimdFetchResult>({
            kind: "unavailable",
            reason: "invalid_url",
          });
        }
        const headers: Record<string, string> = {
          accept: "application/json",
        };
        const hasValidator =
          request.ifNoneMatch !== null || request.ifModifiedSince !== null;
        const allowNotModified = request.allowNotModified && hasValidator;
        if (allowNotModified) {
          if (request.ifNoneMatch !== null) {
            headers["if-none-match"] = request.ifNoneMatch;
          }
          if (request.ifModifiedSince !== null) {
            headers["if-modified-since"] = request.ifModifiedSince;
          }
        }

        let targetUrl = uriCheck.uri;
        if (local !== undefined) {
          const parsed = new URL(uriCheck.uri);
          parsed.hostname = "localhost";
          parsed.port = String(local.port);
          targetUrl = parsed.href;
        }

        const nowMs = Date.now();
        return deliverToStoredDestination(
          targetUrl,
          { method: "GET", headers },
          {
            timeoutMs: dnsTimeoutMs,
            socketTimeoutMs,
            totalTimeoutMs,
            nowMs: Date.now,
            deadlineMs: nowMs + totalTimeoutMs,
            maxResponseBytes: CIMD_MAX_RESPONSE_BYTES,
            allowNotModified,
            ...(local !== undefined
              ? {
                  allowLoopback: true,
                  ca: local.ca,
                  lookup: async () => [{ address: "127.0.0.1", family: 4 }],
                }
              : {
                  allowLoopback: false,
                  ...(options?.lookup !== undefined
                    ? { lookup: options.lookup }
                    : {}),
                  ...(options?.ca !== undefined ? { ca: options.ca } : {}),
                }),
          },
        ).pipe(
          Effect.match({
            onSuccess: (response) =>
              parseCimdHttpResponse(response, allowNotModified),
            onFailure: mapEgressFailure,
          }),
        );
      }),
  });
}

export function makeCimdMetadataFake(
  handler: (
    request: CimdFetchRequest,
  ) => CimdFetchResult | Promise<CimdFetchResult>,
  options?: { readonly now?: (() => Date) | undefined },
): Layer.Layer<CimdMetadataPort> {
  return Layer.succeed(CimdMetadataPort, {
    now: options?.now,
    fetchDocument: (request) =>
      Effect.tryPromise({
        try: () => Promise.resolve(handler(request)),
        catch: () => ({
          kind: "unavailable" as const,
          reason: "network" as const,
        }),
      }).pipe(Effect.catch((err) => Effect.succeed<CimdFetchResult>(err))),
  });
}
