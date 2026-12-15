import { DomainVerificationPort, type WellKnownFetch } from "@nech/application";
import { WELL_KNOWN_MAX_BYTES, wellKnownUrl } from "@nech/domain";
import { Effect, Layer } from "effect";
import {
  deliverToStoredDestination,
  type EgressFailure,
  type PinnedHttpResponse,
} from "./egress";

function failed(error: EgressFailure): WellKnownFetch {
  switch (error._tag) {
    case "RedirectRefused":
      return { kind: "unreachable", reason: "redirect" };
    case "ResponseBodyTooLarge":
      return { kind: "unreachable", reason: "too_large" };
    case "DestinationRejected":
    case "EgressDnsError":
    case "EgressTransportError":
    case "EgressTimeout":
      return { kind: "unreachable", reason: "network" };
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}
function readDocument(response: PinnedHttpResponse): WellKnownFetch {
  if (response.status !== 200) return { kind: "unreachable", reason: "status" };
  if (
    response.headers["content-type"]?.split(";", 1)[0]?.trim().toLowerCase() !==
    "application/json"
  )
    return { kind: "unreachable", reason: "content_type" };
  try {
    const body: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(response.body),
    );
    return { kind: "document", body };
  } catch {
    return { kind: "unreachable", reason: "json" };
  }
}
export function makeDomainVerificationLayer(options?: {
  readonly loopback: { readonly port: number; readonly ca: string | Buffer };
}) {
  const local = options?.loopback;
  return Layer.succeed(DomainVerificationPort, {
    fetchWellKnown: (domain) =>
      Effect.suspend(() => {
        const target = new URL(wellKnownUrl(domain));
        if (local) {
          target.hostname = "localhost";
          target.port = String(local.port);
        }
        const timeout = 5000;
        return deliverToStoredDestination(
          target.href,
          { method: "GET", headers: { accept: "application/json" } },
          {
            maxResponseBytes: WELL_KNOWN_MAX_BYTES,
            socketTimeoutMs: timeout,
            totalTimeoutMs: timeout,
            nowMs: Date.now,
            deadlineMs: Date.now() + timeout,
            ...(local
              ? {
                  allowLoopback: true,
                  ca: local.ca,
                  lookup: async () => [{ address: "127.0.0.1", family: 4 }],
                }
              : {}),
          },
        ).pipe(Effect.match({ onSuccess: readDocument, onFailure: failed }));
      }),
  });
}
export function makeDomainVerificationFake(
  table: ReadonlyMap<string, WellKnownFetch>,
) {
  return Layer.succeed(DomainVerificationPort, {
    fetchWellKnown: (domain) =>
      Effect.succeed(
        table.get(domain) ?? {
          kind: "unreachable" as const,
          reason: "network" as const,
        },
      ),
  });
}
