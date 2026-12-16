import { test, expect } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Cause, Effect, Exit } from "effect";
import {
  MAX_PROVIDER_RESPONSE_BYTES,
  sendProviderRequest,
  type ProviderSendOptions,
  type ProviderOrigin,
} from "../src/egress";
test("[control:b20-provider-egress] pins provider hosts, rejects private DNS and bounds TLS responses", async () => {
  async function outcome(
    origin: ProviderOrigin,
    path: string,
    options: ProviderSendOptions,
  ) {
    const result = await Effect.runPromiseExit(
      sendProviderRequest(origin, { path, method: "GET" }, options),
    );
    if (Exit.isSuccess(result)) return result.value.body.length;
    const failure = Cause.findFail(result.cause);
    if (failure._tag !== "Success") throw Error(String(result.cause));
    return failure.success.error._tag;
  }
  const resend = "https://api.resend.com",
    telegram = "https://api.telegram.org";
  const hosts: string[] = [];
  for (const origin of [resend, telegram] as const) {
    expect(
      await outcome(origin, "/emails", {
        lookup: async (host) => {
          hosts.push(host);
          return [{ address: "10.0.0.1", family: 4 }];
        },
      }),
    ).toBe("DestinationRejected");
  }
  expect(hosts).toEqual(["api.resend.com", "api.telegram.org"]);
  expect(
    await outcome(resend, "/", { originOverride: "https://localhost" }),
  ).toBe("EgressTransportError");
  expect(
    await outcome(resend, "/", {
      originOverride: "https://example.org",
      allowLoopback: true,
    }),
  ).toBe("EgressTransportError");
  const dir = mkdtempSync(join(tmpdir(), "nech-w2-"));
  try {
    const cert = Bun.spawnSync(
      [
        "openssl",
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-keyout",
        "key.pem",
        "-out",
        "cert.pem",
        "-days",
        "1",
        "-subj",
        "/CN=localhost",
        "-addext",
        "subjectAltName=DNS:localhost",
      ],
      { cwd: dir },
    );
    expect(cert.exitCode, cert.stderr.toString()).toBe(0);
    const ca = readFileSync(join(dir, "cert.pem"), "utf8");
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      tls: { cert: ca, key: readFileSync(join(dir, "key.pem"), "utf8") },
      fetch(req) {
        const path = new URL(req.url).pathname;
        if (path === "/redirect")
          return Response.redirect("https://example.org");
        if (path === "/max-provider")
          return new Response("a".repeat(MAX_PROVIDER_RESPONSE_BYTES));
        if (path === "/over-provider")
          return new Response("a".repeat(MAX_PROVIDER_RESPONSE_BYTES + 1));
        return new Response("a".repeat(path === "/large" ? 65537 : 65536));
      },
    });
    try {
      const options = {
        originOverride: "https://localhost:" + server.port,
        allowLoopback: true,
        ca,
      };
      const production = Bun.spawnSync(
        [
          "bun",
          "-e",
          `
import { Effect, Exit, Cause } from "effect"
import { sendProviderRequest } from "./src/egress"
const result=await Effect.runPromiseExit(sendProviderRequest("https://api.resend.com",{method:"GET",path:"/emails"},{originOverride:"https://localhost",allowLoopback:true}))
if(Exit.isFailure(result))console.log(Cause.findFail(result.cause).success.error._tag)
`,
        ],
        {
          cwd: join(import.meta.dir, ".."),
          env: { ...process.env, NODE_ENV: "production" },
        },
      );
      expect(production.stdout.toString().trim()).toBe("EgressTransportError");
      expect(await outcome(resend, "/emails", options)).toBe(65536);
      expect(await outcome(telegram, "/redirect", options)).toBe(
        "RedirectRefused",
      );
      expect(await outcome(telegram, "/large", options)).toBe(
        "ResponseBodyTooLarge",
      );
      expect(
        await outcome(resend, "/max-provider", {
          ...options,
          maxResponseBytes: MAX_PROVIDER_RESPONSE_BYTES,
        }),
      ).toBe(MAX_PROVIDER_RESPONSE_BYTES);
      expect(
        await outcome(resend, "/over-provider", {
          ...options,
          maxResponseBytes: MAX_PROVIDER_RESPONSE_BYTES,
        }),
      ).toBe("ResponseBodyTooLarge");
      expect(
        await outcome(resend, "/emails", { ...options, maxResponseBytes: 0 }),
      ).toBe("EgressTransportError");
      expect(
        await outcome(resend, "/emails", {
          ...options,
          maxResponseBytes: MAX_PROVIDER_RESPONSE_BYTES + 1,
        }),
      ).toBe("EgressTransportError");
    } finally {
      server.stop(true);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
import { adapterRetryDelay } from "../src/adapter-worker";
test("adapter retry jitter respects both bounds", () => {
  expect(
    [1, 2, 6, 8].map((attempt) => adapterRetryDelay(attempt, () => 0)),
  ).toEqual([15000, 24000, 384000, 900000]);
  expect(adapterRetryDelay(2, () => 1)).toBe(36000);
});
