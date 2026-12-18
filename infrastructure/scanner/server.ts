import { createHash, timingSafeEqual } from "node:crypto";
import { createConnection } from "node:net";

const MAX_SCAN_BYTES = 100 * 1024 * 1024;
const STREAM_CHUNK_BYTES = 64 * 1024;
const DEFAULT_CLAMD_SOCKET = "/run/clamav/clamd.ctl";
const NO_STORE = { "cache-control": "no-store" } as const;
export const CLAMD_SCAN_TIMEOUT_MS = 180_000;
export const SCANNER_IDLE_TIMEOUT_SECONDS = 210;

export type ClamdParseResult =
  | { readonly verdict: "clean" }
  | { readonly verdict: "infected"; readonly signature: string }
  | { readonly verdict: "error"; readonly reason: string };

export function parseClamdResponse(raw: string): ClamdParseResult {
  const cleaned = raw.replace(/\0/gu, "").trim();
  if (cleaned === "stream: OK") {
    return { verdict: "clean" };
  }
  const foundMatch = /^stream:\s+(.+)\s+FOUND$/u.exec(cleaned);
  if (foundMatch?.[1]) {
    const signature = foundMatch[1].trim().slice(0, 200);
    if (signature.length > 0) {
      return { verdict: "infected", signature };
    }
  }
  return {
    verdict: "error",
    reason: cleaned || "empty clamd response",
  };
}

function tokensEqual(provided: string, expected: string): boolean {
  const providedDigest = createHash("sha256").update(provided, "utf8").digest();
  const expectedDigest = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

async function readBoundedBody(
  request: Request,
  maxBytes: number,
): Promise<
  { readonly ok: true; readonly bytes: Uint8Array } | { readonly ok: false }
> {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    const parsed = Number(declared);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > maxBytes) {
      return { ok: false };
    }
  }
  if (request.body === null) {
    return { ok: true, bytes: new Uint8Array(0) };
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      total += next.value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return { ok: false };
      }
      chunks.push(next.value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: merged };
}

export interface ScannerHandlerOptions {
  readonly token: string;
  readonly maxBytes?: number;
  readonly ping: () => Promise<boolean>;
  readonly scan: (bytes: Uint8Array) => Promise<string>;
}

export function createScannerHandler(
  options: ScannerHandlerOptions,
): (request: Request) => Promise<Response> {
  const maxBytes = options.maxBytes ?? MAX_SCAN_BYTES;
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      let healthy = false;
      try {
        healthy = await options.ping();
      } catch {
        healthy = false;
      }
      return Response.json(
        { ok: healthy },
        { status: healthy ? 200 : 503, headers: NO_STORE },
      );
    }
    if (request.method === "POST" && url.pathname === "/v1/scan") {
      const auth = request.headers.get("authorization") ?? "";
      if (!auth.startsWith("Bearer ")) {
        return Response.json(
          { error: "unauthorized" },
          { status: 401, headers: NO_STORE },
        );
      }
      const presented = auth.slice("Bearer ".length).trim();
      if (!presented || !tokensEqual(presented, options.token)) {
        return Response.json(
          { error: "unauthorized" },
          { status: 401, headers: NO_STORE },
        );
      }
      const body = await readBoundedBody(request, maxBytes);
      if (!body.ok) {
        return Response.json(
          { error: "payload_too_large" },
          { status: 413, headers: NO_STORE },
        );
      }
      const expectedSha = request.headers.get("x-nech-sha256")?.trim();
      if (expectedSha !== undefined && expectedSha !== "") {
        if (!/^[0-9a-f]{64}$/iu.test(expectedSha)) {
          return Response.json(
            { error: "invalid_sha256" },
            { status: 400, headers: NO_STORE },
          );
        }
        const actualSha = createHash("sha256").update(body.bytes).digest("hex");
        if (actualSha !== expectedSha.toLowerCase()) {
          return Response.json(
            { error: "sha256_mismatch" },
            { status: 400, headers: NO_STORE },
          );
        }
      }
      let rawResponse: string;
      try {
        rawResponse = await options.scan(body.bytes);
      } catch {
        return Response.json(
          { error: "scanner_unavailable" },
          { status: 503, headers: NO_STORE },
        );
      }
      const parsed = parseClamdResponse(rawResponse);
      switch (parsed.verdict) {
        case "clean":
          return Response.json(
            { verdict: "clean" },
            { status: 200, headers: NO_STORE },
          );
        case "infected":
          return Response.json(
            { verdict: "infected", signature: parsed.signature },
            { status: 200, headers: NO_STORE },
          );
        case "error":
          return Response.json(
            { error: "scanner_unavailable" },
            { status: 503, headers: NO_STORE },
          );
        default:
          return parsed satisfies never;
      }
    }
    return Response.json(
      { error: "not_found" },
      { status: 404, headers: NO_STORE },
    );
  };
}

function clamdPing(socketPath: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ path: socketPath });
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => {
      socket.destroy();
      resolve(false);
    }, 2000);
    socket.on("connect", () => {
      socket.write("zPING\0");
    });
    socket.on("data", (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    socket.on("end", () => {
      clearTimeout(timer);
      const reply = Buffer.concat(chunks)
        .toString("utf8")
        .replace(/\0/gu, "")
        .trim();
      resolve(reply === "PONG");
    });
    socket.on("error", () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
}

function clamdScan(socketPath: string, bytes: Uint8Array): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ path: socketPath });
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error("clamd timeout"));
    }, CLAMD_SCAN_TIMEOUT_MS);
    socket.on("connect", () => {
      socket.write("zINSTREAM\0");
      for (
        let offset = 0;
        offset < bytes.byteLength;
        offset += STREAM_CHUNK_BYTES
      ) {
        const slice = bytes.subarray(
          offset,
          Math.min(offset + STREAM_CHUNK_BYTES, bytes.byteLength),
        );
        const header = Buffer.allocUnsafe(4);
        header.writeUInt32BE(slice.byteLength, 0);
        socket.write(header);
        socket.write(slice);
      }
      const zero = Buffer.alloc(4);
      socket.write(zero);
    });
    socket.on("data", (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    socket.on("end", () => {
      clearTimeout(timer);
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    socket.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

if (import.meta.main) {
  const token = process.env.NECH_AV_SCANNER_TOKEN?.trim() ?? "";
  if (token.length < 16) {
    console.error("NECH_AV_SCANNER_TOKEN must be at least 16 characters");
    process.exit(1);
  }
  const socketPath =
    process.env.CLAMD_SOCKET_PATH?.trim() || DEFAULT_CLAMD_SOCKET;
  const port = Number(process.env.PORT ?? "8080");
  const handler = createScannerHandler({
    token,
    ping: () => clamdPing(socketPath),
    scan: (bytes) => clamdScan(socketPath, bytes),
  });
  const server = Bun.serve({
    port,
    hostname: "0.0.0.0",
    maxRequestBodySize: MAX_SCAN_BYTES + 65_536,
    idleTimeout: SCANNER_IDLE_TIMEOUT_SECONDS,
    fetch: handler,
  });
  console.log(`nech-scanner listening on :${server.port}`);
}
