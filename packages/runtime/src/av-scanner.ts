import { computeSha256Hex } from "@nech/auth";
import { Effect } from "effect";
import type { MalwareScannerService } from "@nech/application";
import {
  LOCAL_MALWARE_SCANNER_ENGINE,
  MAX_ARTEFACT_STORAGE_BYTES,
  scanBytesWithLocalScanner,
  type MalwareScanOutcome,
} from "@nech/domain";
import {
  createEgressFetch,
  EgressFetchError,
  type EgressFetch,
} from "./egress";
import { isRecord } from "./redaction";

export const REMOTE_ARTEFACT_SCAN_LEASE_SECONDS = 300;

export function resolveArtefactScanLeaseSeconds(
  scanner: MalwareScannerService | undefined,
): number | undefined {
  return scanner !== undefined &&
    scanner.engine !== LOCAL_MALWARE_SCANNER_ENGINE
    ? REMOTE_ARTEFACT_SCAN_LEASE_SECONDS
    : undefined;
}

export function createLayeredMalwareScanner(
  local: MalwareScannerService,
  remote: MalwareScannerService,
): MalwareScannerService {
  const engine = (local.engine + "+" + remote.engine).slice(0, 64);
  return {
    engine,
    scan: (input) =>
      local.scan(input).pipe(
        Effect.flatMap((result) =>
          result.kind === "clean" ? remote.scan(input) : Effect.succeed(result),
        ),
        Effect.map((result) => ({ ...result, engine })),
      ),
  };
}
export function createHttpMalwareScanner(options: {
  url: string;
  token: string;
  fetch: (...args: Parameters<EgressFetch>) => Promise<Response>;
}): MalwareScannerService {
  const engine = "http-v1";
  const endpoint = options.url.replace(/\/$/u, "") + "/v1/scan";
  return {
    engine,
    scan: (input) =>
      Effect.promise(async (signal): Promise<MalwareScanOutcome> => {
        let response: Response;
        try {
          response = await options.fetch(endpoint, {
            method: "POST",
            signal,
            headers: {
              "content-type": "application/octet-stream",
              authorization: "Bearer " + options.token,
              "x-nech-sha256": computeSha256Hex(input.bytes),
            },
            body:
              input.bytes.buffer instanceof ArrayBuffer
                ? new Uint8Array(
                    input.bytes.buffer,
                    input.bytes.byteOffset,
                    input.bytes.byteLength,
                  )
                : new Uint8Array(input.bytes),
          });
        } catch (error) {
          const tag =
            error instanceof EgressFetchError
              ? error.failure._tag
              : "transport";
          return { kind: "retry", engine, verdict: "SCANNER_TRANSIENT:" + tag };
        }
        if (response.status === 429 || response.status >= 500)
          return {
            kind: "retry",
            engine,
            verdict: "SCANNER_TRANSIENT:" + response.status,
          };
        if (response.status !== 200)
          return {
            kind: "scan_failed",
            engine,
            verdict: "SCANNER_REJECTED:" + response.status,
          };
        const body: unknown = await response.json().catch(() => null);
        if (isRecord(body)) {
          if (body.verdict === "clean")
            return { kind: "clean", engine, verdict: "clean" };
          if (
            body.verdict === "infected" &&
            typeof body.signature === "string" &&
            body.signature.trim()
          )
            return {
              kind: "quarantined",
              engine,
              verdict: "MALWARE_REMOTE:" + body.signature.trim().slice(0, 200),
            };
        }
        return {
          kind: "scan_failed",
          engine,
          verdict: "SCANNER_REJECTED:invalid_verdict",
        };
      }),
  };
}
export function resolveMalwareScannerFromEnv(
  env: Readonly<Record<string, string | undefined>>,
): MalwareScannerService {
  const local: MalwareScannerService = {
    engine: LOCAL_MALWARE_SCANNER_ENGINE,
    scan: (input) => Effect.sync(() => scanBytesWithLocalScanner(input)),
  };
  const url = env.NECH_AV_SCANNER_URL?.trim();
  if (!url) {
    if (env.NODE_ENV !== "production" && env.NECH_AV_LOCAL_ONLY === "1")
      return local;
    throw new Error("NECH_AV_SCANNER_URL is required");
  }
  const token = env.NECH_AV_SCANNER_TOKEN?.trim();
  if (!token) throw new Error("NECH_AV_SCANNER_TOKEN is required");
  const fetch = createEgressFetch([
    {
      origin: new URL(url).origin,
      methods: ["POST"],
      maxRequestBytes: MAX_ARTEFACT_STORAGE_BYTES + 65_536,
      maxResponseBytes: 65536,
      socketTimeoutMs: 240_000,
      totalTimeoutMs: 240_000,
    },
  ]);
  return createLayeredMalwareScanner(
    local,
    createHttpMalwareScanner({ url, token, fetch }),
  );
}
