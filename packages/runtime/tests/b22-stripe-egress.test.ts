import { test, expect } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { StripeApi } from "@nech/application";
import { makeStripeApiLayer } from "../src/billing-adapter";
import type { ProviderSendOptions } from "../src/egress";
test("[control:b22-stripe-egress] Stripe uses pinned TLS and bounded responses", async () => {
  const secretKey = "sk_test_secretNeverReturn";
  function post(egress: ProviderSendOptions) {
    return Effect.runPromise(
      Effect.gen(function* () {
        return yield* (yield* StripeApi).post("/v1/customers", "a=b", "key");
      }).pipe(
        Effect.provide(
          makeStripeApiLayer({
            provider: "stripe",
            mode: "paid",
            webOrigin: "https://nech.test",
            secretKey,
            apiVersion: "2025-01-01",
            prices: { planPrice: () => "price_team", seatPrice: () => null },
            egress,
          }),
        ),
        Effect.result,
      ),
    );
  }
  const hosts: string[] = [];
  const denied = await post({
    lookup: async (host) => {
      hosts.push(host);
      return [{ address: "10.0.0.1", family: 4 }];
    },
  });
  expect(hosts).toEqual(["api.stripe.com"]);
  expect(denied).toMatchObject({ failure: { code: "unavailable" } });
  expect(JSON.stringify(denied)).not.toContain(secretKey);
  let stall = false;
  const dir = mkdtempSync(join(tmpdir(), "nech-stripe-"));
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

      async fetch(req) {
        if (stall) return new Promise<Response>(() => {});
        return Response.json({
          auth: req.headers.get("authorization"),
          key: req.headers.get("idempotency-key"),
          version: req.headers.get("stripe-version"),
          body: await req.text(),
          path: new URL(req.url).pathname,
        });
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
const result=await Effect.runPromiseExit(sendProviderRequest("https://api.stripe.com",{method:"GET",path:"/emails"},{originOverride:"https://localhost",allowLoopback:true}))
if(Exit.isFailure(result))console.log(Cause.findFail(result.cause).success.error._tag)
`,
        ],
        {
          cwd: join(import.meta.dir, ".."),
          env: { ...process.env, NODE_ENV: "production" },
        },
      );
      expect(production.stdout.toString().trim()).toBe("EgressTransportError");

      expect(await post(options)).toMatchObject({
        success: {
          status: 200,
          body: {
            auth: "Bearer " + secretKey,
            key: "key",
            version: "2025-01-01",
            body: "a=b",
            path: "/v1/customers",
          },
        },
      });
      stall = true;
      expect(await post({ ...options, totalTimeoutMs: 100 })).toMatchObject({
        failure: { code: "unavailable" },
      });
    } finally {
      await server.stop(true);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
