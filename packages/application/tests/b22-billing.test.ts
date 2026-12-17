import { test, expect } from "bun:test";
import { Effect, Layer } from "effect";
import { Forbidden } from "@nech/domain";
import {
  LiveStripeBillingPort,
  StripeApi,
  StripePrices,
  BillingSettings,
  ParticipantInvocation,
  BillingStore,
  createCheckout,
  offlineBillingPort,
  type CheckoutContext,
} from "../src";
import { makeHumanPrincipal } from "./b22-agent-revoke.test";
test("[control:b22-billing-port] checkout retries reuse the customer and reject foreign redirects", async () => {
  const actor = await makeHumanPrincipal(),
    webOrigin = "https://nech.test",
    workspaceId = actor.workspaceId;
  let status = 200,
    customerId: string | null = null,
    subscriptionId: string | null = null,
    subscriptionStatus: CheckoutContext["status"] = "trialing",
    mode: CheckoutContext["mode"] = "paid",
    denied = false,
    url = "https://checkout.stripe.com/pay";
  const calls: string[] = [];
  const live = LiveStripeBillingPort.pipe(
    Layer.provide(
      Layer.merge(
        Layer.succeed(StripePrices, {
          planPrice: () => "price_team",
          seatPrice: () => "price_seat",
        }),
        Layer.succeed(StripeApi, {
          post: (path, body, key) =>
            Effect.sync(() => {
              calls.push(path + " " + key);
              const params = new URLSearchParams(body);
              if (path === "/v1/customers") {
                expect(params.get("metadata[nech_workspace_id]")).toBe(
                  workspaceId,
                );
                return { status: 200, body: { id: "cus_test" } };
              }
              expect(params.get("customer")).toBe("cus_test");
              expect(params.get("success_url")).toBe(
                webOrigin + "/w/test/billing?checkout=success",
              );
              expect(params.get("line_items[1][price]")).toBe("price_seat");
              return { status, body: { url } };
            }),
        }),
      ),
    ),
  );
  const run = () =>
    Effect.runPromise(
      createCheckout({
        plan: "team",
        interval: "month",
        idempotencyKey: "key",
      }).pipe(
        Effect.provideService(ParticipantInvocation, {
          currentPrincipal: Effect.succeed(actor),
        }),
        Effect.provideService(BillingSettings, { mode, urls: { webOrigin } }),
        Effect.provideService(BillingStore, {
          getBilling: () => Effect.die("unexpected billing read"),
          getCheckoutContext: () =>
            denied
              ? Effect.fail(new Forbidden({ reason: "member" }))
              : Effect.succeed({
                  workspaceId,
                  workspaceSlug: "test",
                  mode,
                  customerId,
                  subscriptionId,
                  status: subscriptionStatus,
                  humanSeats: 25,
                  trialEndsAtSec: null,
                }),
          attachCustomer: (_, id) => {
            calls.push("attach");
            customerId = id;
            return Effect.succeed("attached");
          },
        }),
        Effect.provide(live),
        Effect.result,
      ),
    );
  mode = "beta";
  expect(await run()).toMatchObject({ failure: { _tag: "Conflict" } });
  denied = true;
  expect(await run()).toMatchObject({ failure: { _tag: "Forbidden" } });
  expect(calls).toEqual([]);
  mode = "paid";
  denied = false;
  subscriptionId = "sub_live";
  for (const liveStatus of [
    "active",
    "trialing",
    "past_due",
    "expired",
  ] as const) {
    subscriptionStatus = liveStatus;
    expect(await run()).toMatchObject({ failure: { _tag: "Conflict" } });
  }
  expect(calls).toEqual([]);
  subscriptionStatus = "canceled";
  for (status of [400, 429, 503])
    expect(await run()).toMatchObject({
      failure: { code: status === 400 ? "rejected" : "unavailable" },
    });
  status = 200;
  expect(await run()).toMatchObject({ success: { url, expiresAt: null } });
  url = "https://checkout.stripe.com.evil.org";
  expect(await run()).toMatchObject({ failure: { code: "unavailable" } });
  expect(calls).toEqual([
    "/v1/customers nech-customer:" + workspaceId,
    "attach",
    ...Array(5).fill(
      "/v1/checkout/sessions nech-checkout:" + workspaceId + ":key",
    ),
  ]);
  const portal = offlineBillingPort(webOrigin).createPortalSession({
    customerId: "cus_test",
    returnUrl: webOrigin + "/billing",
    idempotencyKey: "key",
  });
  expect(await Effect.runPromise(portal)).toEqual({
    url: webOrigin + "/billing?portal=offline",
    expiresAt: null,
  });
});
