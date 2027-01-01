import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

test("[control:scanner-no-answer] a scan that ClamAV does not finish asks for a new try and is never clean", async () => {
  const answers = [
    async () => "",
    async () => "stream: O",
    async () => "COMMAND READ TIMED OUT\0",
    async () => {
      throw new Error("clamd ended");
    },
  ];
  for (const scan of answers) {
    const handler = createScannerHandler({
      token: "scanner-secret-token-value-1234",
      ping: async () => false,
      scan,
    });
    const answer = await handler(
      new Request("http://scanner.test/v1/scan", {
        method: "POST",
        headers: { authorization: "Bearer scanner-secret-token-value-1234" },
        body: "a file",
      }),
    );
    expect(answer.status).toBe(503);
    expect(await answer.json()).toEqual({ error: "scanner_unavailable" });
  }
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

test("[control:scanner-one-list] ClamAV never holds two virus lists in memory, and an image without the main list does not build", () => {
  const dockerfile = readFileSync("infrastructure/scanner/Dockerfile", "utf8");
  expect(dockerfile).toContain("'ConcurrentDatabaseReload no'");
  expect(dockerfile).toContain("'Foreground true'");
  expect(dockerfile).toContain("'IdleTimeout 5'");
  expect(dockerfile).toContain(
    "&& ls /var/lib/clamav/main.c[lv]d /var/lib/clamav/daily.c[lv]d",
  );
});

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true });
});

const STAYS = "setTimeout(() => process.exit(), 15_000);";
const STARTS_CLAMD =
  'require("node:net").createServer().listen(process.env.SOCKET);';
const IS_KILLED_SOON =
  'setTimeout(() => process.kill(process.pid, "SIGKILL"), 200);';

function startScanner(parts: {
  readonly clamd: string;
  readonly server: string;
}) {
  const folder = mkdtempSync(join(tmpdir(), "nech-scanner-"));
  folders.push(folder);
  const socket = join(folder, "clamd.ctl");
  const bun = `#!${process.execPath}\n`;
  const commands = {
    clamd: `${bun}${STARTS_CLAMD}${parts.clamd}`,
    freshclam: "#!/bin/sh\nexit 0\n",
    bun: `${bun}${parts.server}`,
  };
  for (const [name, text] of Object.entries(commands)) {
    writeFileSync(join(folder, name), text, { mode: 0o755 });
  }
  const script = join(folder, "entrypoint.sh");
  writeFileSync(
    script,
    readFileSync("infrastructure/scanner/entrypoint.sh", "utf8").replace(
      "/run/clamav/clamd.ctl",
      socket,
    ),
  );
  return Bun.spawn(["bash", script], {
    env: { PATH: `${folder}:/usr/bin:/bin`, SOCKET: socket },
    stdout: "ignore",
    stderr: "ignore",
  });
}

test.concurrent.each([
  ["ClamAV is killed directly after its start", IS_KILLED_SOON, STAYS],
  ["ClamAV is killed later", IS_KILLED_SOON.replace("200", "4_000"), STAYS],
  ["the HTTP server is killed", STAYS, IS_KILLED_SOON],
])(
  "[control:scanner-ends] the scanner ends with a failure when %s",
  async (_name, clamd, server) => {
    const scanner = startScanner({ clamd, server });
    const code = await Promise.race([
      scanner.exited,
      Bun.sleep(12_000).then(() => "still there"),
    ]);
    scanner.kill("SIGKILL");
    expect(code).toBe(1);
  },
  20_000,
);

test.concurrent(
  "[control:scanner-stays] the scanner stays while both parts live, and ends without a failure at a stop",
  async () => {
    const scanner = startScanner({ clamd: STAYS, server: STAYS });
    await Bun.sleep(5_000);
    expect(scanner.exitCode).toBeNull();
    scanner.kill("SIGTERM");
    expect(await scanner.exited).toBe(0);
  },
  20_000,
);
