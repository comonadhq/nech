import { test, expect } from "bun:test";
import {
  canStartCheckout,
  parseBillingView,
  parseBillingPlans,
  parseBillingRedirect,
  parseCheckoutInput,
  isAllowedBillingRedirect,
} from "../src/lib/billing-model";
test("[control:b22-web-billing-model] validate quota order, plans, keys and redirect destinations", () => {
  const origin = "https://app.test";
  for (const url of [
    "https://billing.stripe.com/p",
    "https://checkout.stripe.com/x",
    origin + "/w/team/billing?portal=offline",
  ])
    expect(isAllowedBillingRedirect(url, origin)).toBe(true);
  for (const url of [
    "invalid",
    "https://billing.stripe.com.evil.test/",
    "https://user@checkout.stripe.com/",
    "http://billing.stripe.com/",
    origin + "/login",
  ])
    expect(isAllowedBillingRedirect(url, origin)).toBe(false);
  const input = { plan: "team", interval: "year", idempotencyKey: "key" };
  expect<unknown>(parseCheckoutInput(input)).toEqual(input);
  for (const bad of [
    { plan: "beta" },
    { interval: "week" },
    { idempotencyKey: " " },
    { extra: true },
  ])
    expect<unknown>(parseCheckoutInput({ ...input, ...bad })).toBeUndefined();
  expect<unknown>(
    parseBillingRedirect({ url: origin, expiresAt: 42 }),
  ).toBeUndefined();
  const quotas = [
    "contacts",
    "live_invitations",
    "storage",
    "monthly_messages",
    "active_agents",
    "ai_tokens",
  ].map((dimension) => ({ dimension, used: 0, limit: 1 }));
  const view = {
    mode: "beta",
    plan: "beta",
    status: "beta_active",
    writable: true,
    interval: null,
    hasPaymentAccount: false,
    hasLiveSubscription: false,
    trialEndsAt: null,
    graceEndsAt: null,
    currentPeriodEnd: null,
    periodStart: new Date().toISOString(),
    quotas,
  };
  expect<unknown>(parseBillingView(view)).toEqual(view);
  expect<unknown>(
    parseBillingView({ ...view, quotas: quotas.toReversed() }),
  ).toBeUndefined();
  const plan = {
    id: "team",
    name: "Team",
    monthlyLabel: "Free",
    annualLabel: "Free",
    includedSeats: 1,
    extraSeatMonthlyLabel: null,
    limits: Object.fromEntries(quotas.map((q) => [q.dimension, 1])),
  };
  const plans = { mode: "beta", plans: [plan] };
  expect<unknown>(parseBillingPlans(plans)).toEqual(plans);
  expect<unknown>(
    parseBillingPlans({ ...plans, plans: [{ ...plan, limits: {} }] }),
  ).toBeUndefined();
  expect(
    canStartCheckout(
      { mode: "paid", hasLiveSubscription: false },
      { mode: "paid" },
      true,
    ),
  ).toBe(true);
  expect(
    canStartCheckout(
      { mode: "paid", hasLiveSubscription: true },
      { mode: "paid" },
      true,
    ),
  ).toBe(false);
  expect(
    canStartCheckout(
      { mode: "paid", hasLiveSubscription: false },
      { mode: "paid" },
      false,
    ),
  ).toBe(false);
  expect(
    canStartCheckout(
      { mode: "beta", hasLiveSubscription: false },
      { mode: "beta" },
      true,
    ),
  ).toBe(false);
});
