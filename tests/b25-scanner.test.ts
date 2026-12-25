import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import {
  CLAMD_SCAN_TIMEOUT_MS,
  SCANNER_IDLE_TIMEOUT_SECONDS,
  createScannerHandler,
  parseClamdResponse,
} from "../infrastructure/scanner/server";

test("parseClamdResponse maps OK, FOUND, and malformed replies", () => {
  expect(parseClamdResponse("stream: OK\0")).toEqual({ verdict: "clean" });
  expect(parseClamdResponse("stream: Eicar-Signature FOUND\0")).toEqual({
    verdict: "infected",
    signature: "Eicar-Signature",
  });
  expect(parseClamdResponse("stream: ERROR")).toEqual({
    verdict: "error",
    reason: "stream: ERROR",
  });
});

test("createScannerHandler enforces bearer auth, sha256, body bounds, and verdicts", async () => {
  const token = "scanner-secret-token-value-1234";
  let healthy = true;
  let reply = "stream: OK\0";
  const handler = createScannerHandler({
    token,
    maxBytes: 16,
    ping: async () => healthy,
    scan: async () => reply,
  });

  const okHealth = await handler(new Request("http://scanner.test/health"));
  expect(okHealth.status).toBe(200);
  expect(await okHealth.json()).toEqual({ ok: true });

  healthy = false;
  const badHealth = await handler(new Request("http://scanner.test/health"));
  expect(badHealth.status).toBe(503);

  const unauth = await handler(
    new Request("http://scanner.test/v1/scan", { method: "POST", body: "hi" }),
  );
  expect(unauth.status).toBe(401);

  const payload = new TextEncoder().encode("clean-bytes");
  const sha = createHash("sha256").update(payload).digest("hex");
  const cleanRes = await handler(
    new Request("http://scanner.test/v1/scan", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "x-nech-sha256": sha,
      },
      body: payload,
    }),
  );
  expect(cleanRes.status).toBe(200);
  expect(await cleanRes.json()).toEqual({ verdict: "clean" });

  reply = "stream: Win.Test.EICAR_HDB-1 FOUND\0";
  const infectedRes = await handler(
    new Request("http://scanner.test/v1/scan", {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: payload,
    }),
  );
  expect(infectedRes.status).toBe(200);
  expect(await infectedRes.json()).toEqual({
    verdict: "infected",
    signature: "Win.Test.EICAR_HDB-1",
  });

  const badShaRes = await handler(
    new Request("http://scanner.test/v1/scan", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "x-nech-sha256": "0".repeat(64),
      },
      body: payload,
    }),
  );
  expect(badShaRes.status).toBe(400);

  const tooLargeRes = await handler(
    new Request("http://scanner.test/v1/scan", {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: new Uint8Array(17),
    }),
  );
  expect(tooLargeRes.status).toBe(413);

  reply = "stream: broken";
  const errorRes = await handler(
    new Request("http://scanner.test/v1/scan", {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: payload,
    }),
  );
  expect(errorRes.status).toBe(503);
});

test("infrastructure/scanner assets stay pinned to lhr with no baked secrets", () => {
  expect(existsSync("infrastructure/scanner/Dockerfile")).toBe(true);
  expect(existsSync("infrastructure/scanner/entrypoint.sh")).toBe(true);
  const flyToml = readFileSync("infrastructure/scanner/fly.toml", "utf8");
  expect(flyToml).toContain('app = "nech-scanner"');
  expect(flyToml).toContain('primary_region = "lhr"');
  expect(flyToml).not.toContain("NECH_AV_SCANNER_TOKEN");
});

test("scanner HTTP idle timeout exceeds the ClamAV scan timeout within Bun bounds", () => {
  expect(SCANNER_IDLE_TIMEOUT_SECONDS * 1000).toBeGreaterThan(
    CLAMD_SCAN_TIMEOUT_MS,
  );
  expect(SCANNER_IDLE_TIMEOUT_SECONDS).toBeLessThanOrEqual(255);
});

test("ClamAV config enables AlertExceedsMax and limit alerts map to non-clean verdicts", () => {
  const dockerfile = readFileSync("infrastructure/scanner/Dockerfile", "utf8");
  expect(dockerfile).toContain("AlertExceedsMax yes");
  expect(
    parseClamdResponse(
      "stream: Heuristics.Limits.Exceeded.MaxScanSize FOUND\0",
    ),
  ).toEqual({
    verdict: "infected",
    signature: "Heuristics.Limits.Exceeded.MaxScanSize",
  });
});

test("[control:scanner-one-list] ClamAV never holds two virus lists in memory, and the scanner ends when ClamAV ends", () => {
  const dockerfile = readFileSync("infrastructure/scanner/Dockerfile", "utf8");
  expect(dockerfile).toContain("'ConcurrentDatabaseReload no'");
  expect(dockerfile).toContain("'Foreground true'");
  const entrypoint = readFileSync(
    "infrastructure/scanner/entrypoint.sh",
    "utf8",
  );
  expect(entrypoint).toContain('wait -n "$clamd" "$server"');
  expect(entrypoint.trimEnd().endsWith("exit 1")).toBe(true);
});
