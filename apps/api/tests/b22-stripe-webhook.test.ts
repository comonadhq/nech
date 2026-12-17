import { test, expect } from "bun:test";
import { randomUUID, createHmac } from "node:crypto";
import { Hono } from "hono";
import { createProcessRuntime, createRlsProcessLayer } from "@nech/runtime";
import { fixture } from "../../../packages/db/tests/b17-schema-counts.test";
import {
  mountStripeWebhook,
  OFFLINE_PRICE_TABLE,
  parseBillingConfig,
} from "../src/billing";
test("[control:b22-stripe-webhook] authenticates bytes before parsing and preserves replacement subscriptions", () =>
  fixture(async (f) => {
    const runtime = createProcessRuntime(createRlsProcessLayer(f.db));
    try {
      const secret = "whsec_" + randomUUID().replaceAll("-", ""),
        stamp = 1700000000,
        subscriptionPrefix = "sub_" + randomUUID().replaceAll("-", ""),
        customer = "cus_" + randomUUID().replaceAll("-", "");
      let calls = 0,
        down = true;
      const app = new Hono();
      mountStripeWebhook(app, {
        webhookSecrets: [secret],
        livemode: false,
        prices: null,
        now: () => new Date(stamp * 1000),
        trustProxy: true,
        rateLimit: { windowMs: 60000, maxRequests: 1 },
        runtime: {
          async runApplyBillingWebhookEvent(input) {
            calls++;
            if (down)
              return {
                ok: false,
                error: { _tag: "StorageUnavailable", reason: "offline" },
              };
            return runtime.runApplyBillingWebhookEvent(input);
          },
        },
      });
      async function send(
        body: string,
        status: number,
        ip: string = randomUUID(),
        key = secret,
      ) {
        const signature = createHmac("sha256", key)
          .update(stamp + "." + body)
          .digest("hex");
        const response = await app.request("/webhooks/stripe", {
          method: "POST",
          headers: {
            "fly-client-ip": ip,
            "stripe-signature": "t=" + stamp + ",v1=" + signature,
          },
          body,
        });
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(response.status).toBe(status);
        if (status === 429)
          expect(response.headers.get("retry-after")).toBe("60");
        return response.json();
      }
      await send("x".repeat(65537), 413);
      await send("{", 401, "bad", "forged");
      await send("{", 429, "bad");
      await send("{", 400);
      expect(calls).toBe(0);
      const event = (created: number, sub: number, deleted = false) =>
        JSON.stringify({
          id: "evt_" + randomUUID().replaceAll("-", ""),
          object: "event",
          created,
          livemode: false,
          type: "customer.subscription." + (deleted ? "deleted" : "updated"),
          data: {
            object: {
              id: subscriptionPrefix + sub,
              created: sub,
              customer,
              status: "active",
              metadata: { nech_workspace_id: f.ws },
              items: {
                data: [
                  {
                    price: { id: OFFLINE_PRICE_TABLE.plans.personal.month },
                    quantity: 1,
                  },
                ],
              },
            },
          },
        });
      const first = event(300, 100);
      await send(first, 503);
      down = false;
      for (const [body, outcome] of [
        [first, "applied"],
        [first, "duplicate"],
        [event(200, 100), "stale"],
        [event(400, 250), "applied"],
        [event(500, 100, true), "ignored"],
      ] as const)
        expect(await send(body, 200)).toEqual({ received: true, outcome });
      expect(
        (
          await f.admin`select status,stripe_subscription_id from public.billing_subscriptions where workspace_id=${f.ws}`
        )[0],
      ).toMatchObject({
        status: "active",
        stripe_subscription_id: subscriptionPrefix + "250",
      });
    } finally {
      await runtime.dispose();
    }
  }));
test("paid production rejects offline billing and invalid Stripe credentials", () => {
  expect(parseBillingConfig({})).toEqual({
    mode: "beta",
    provider: { kind: "offline", webhookSecrets: [] },
  });
  expect(() =>
    parseBillingConfig({ NODE_ENV: "production", NECH_BILLING_MODE: "paid" }),
  ).toThrow();
  expect(() =>
    parseBillingConfig({
      NECH_BILLING_PROVIDER: "stripe",
      NECH_STRIPE_WEBHOOK_SECRETS: "whsec_1234567890123456",
      NECH_STRIPE_SECRET_KEY: "secret",
    }),
  ).toThrow("invalid NECH_STRIPE_SECRET_KEY");
});
