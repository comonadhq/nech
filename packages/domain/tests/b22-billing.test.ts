import { test, expect } from "bun:test";
import {
  PLAN_IDS,
  PLAN_CATALOG,
  QUOTA_DIMENSIONS,
  annualPence,
  priceLabel,
  extraSeatLabel,
  extraSeats,
  effectiveStatus,
  writability,
  clampConnectLimits,
  parseBillingMode,
  checkoutSessionForm,
  STRIPE_MIN_TRIAL_END_LEAD_SECONDS,
  encodeStripeForm,
  portalSessionForm,
  readStripeSessionUrl,
} from "../src";
test("[control:b22-plan-catalog] four offers have exact GBP prices and six limits", () => {
  expect(
    PLAN_IDS.map((id) => {
      const p = PLAN_CATALOG[id];
      return [
        id,
        p.monthlyPence,
        p.includedSeats,
        p.extraSeatMonthlyPence,
        ...QUOTA_DIMENSIONS.map((d) => p.limits[d]),
      ];
    }),
  ).toEqual([
    ["beta", null, null, null, 25, 50, 1073741824, 10000, 10, 250000],
    ["personal", 1900, 1, null, 50, 100, 10737418240, 50000, 25, 1000000],
    ["team", 4900, 5, 1000, 250, 500, 107374182400, 250000, 100, 5000000],
    [
      "business",
      19900,
      20,
      1500,
      1000,
      2000,
      1099511627776,
      1000000,
      500,
      25000000,
    ],
  ]);
  expect([1900, 4900, 19900, 1000, 1500].map(annualPence)).toEqual([
    18240, 47040, 191040, 9600, 14400,
  ]);
  expect(
    PLAN_IDS.map((p) => [
      priceLabel("paid", p, "month"),
      priceLabel("paid", p, "year"),
    ]),
  ).toEqual([
    ["Free during beta", "Free during beta"],
    ["£19/mo", "£182.40/yr"],
    ["£49/mo", "£470.40/yr"],
    ["£199/mo", "£1,910.40/yr"],
  ]);
  expect(priceLabel("beta", "business", "year")).toBe("Free during beta");
  expect(extraSeatLabel("paid", "team", "year")).toBe("£96/seat/yr");
  expect(extraSeatLabel("paid", "personal", "month")).toBeNull();
  expect([
    extraSeats("personal", 9),
    extraSeats("team", 4),
    extraSeats("team", 7),
  ]).toEqual([0, 0, 2]);
});
test("trial and grace expire at the deadline", () => {
  for (const status of ["trialing", "past_due"] as const) {
    const row = {
      status,
      trialEndsAtMs: status === "trialing" ? 10 : null,
      graceEndsAtMs: status === "past_due" ? 10 : null,
    };
    expect(effectiveStatus(row, 9)).toBe(status);
    expect(writability(row, 9)).toEqual({ kind: "writable", status });
    expect(effectiveStatus(row, 10)).toBe("expired");
    expect(writability(row, 10)).toEqual({
      kind: "read_only",
      status: "expired",
    });
  }
});
test("only defaults follow an upgrade and all caps follow a downgrade", () => {
  const up = clampConnectLimits(
    {
      maxContacts: 25,
      maxPendingInvitations: 45,
      ceilingContacts: 25,
      ceilingPendingInvitations: 50,
    },
    "team",
  );
  expect(up).toEqual({
    maxContacts: 250,
    maxPendingInvitations: 45,
    ceilingContacts: 250,
    ceilingPendingInvitations: 500,
  });
  expect(clampConnectLimits({ ...up, maxContacts: 100 }, "beta")).toEqual({
    maxContacts: 25,
    maxPendingInvitations: 45,
    ceilingContacts: 25,
    ceilingPendingInvitations: 50,
  });
});
test("billing defaults to beta and refuses unknown modes", () => {
  for (const raw of [undefined, "", "beta", "paid"] as const)
    expect(parseBillingMode(raw)).toEqual({ ok: true, value: raw || "beta" });
  for (const raw of ["Paid", "free"])
    expect(parseBillingMode(raw)).toEqual({
      ok: false,
      error: 'invalid NECH_BILLING_MODE value "' + raw + '"',
    });
});
test("session fields keep the customer and encode the return URL once", () => {
  const fields = Object.fromEntries(
    checkoutSessionForm({
      workspaceId: "w",
      priceId: "p",
      seatPriceId: "s",
      extraSeats: 2,
      customerId: "c",
      successUrl: "ok",
      cancelUrl: "back",
      trialEndSec: 10,
      nowSec: 10,
    }),
  );
  expect(fields).toEqual({
    mode: "subscription",
    "line_items[0][price]": "p",
    "line_items[0][quantity]": "1",
    "line_items[1][price]": "s",
    "line_items[1][quantity]": "2",
    client_reference_id: "w",
    "subscription_data[metadata][nech_workspace_id]": "w",
    customer: "c",
    success_url: "ok",
    cancel_url: "back",
  });
  expect(
    encodeStripeForm(portalSessionForm({ customerId: "c", returnUrl: "a&b" })),
  ).toBe("customer=c&return_url=a%26b");
  const origin = "https://billing.stripe.com";
  expect(readStripeSessionUrl({ url: origin + "/s" }, origin)).toEqual({
    ok: true,
    value: { url: origin + "/s", expiresAtSec: null },
  });
  expect(
    readStripeSessionUrl({ url: origin + ".example.org" }, origin).ok,
  ).toBe(false);
});
test("checkout omits trial_end inside the final 48 hours and forwards longer trials", () => {
  const base = {
    workspaceId: "w",
    priceId: "p",
    seatPriceId: null,
    extraSeats: 0,
    customerId: "c",
    successUrl: "ok",
    cancelUrl: "back",
    nowSec: 1_700_000_000,
  };
  for (const lead of [
    0,
    3600,
    47 * 3600 + 3599,
    48 * 3600,
    STRIPE_MIN_TRIAL_END_LEAD_SECONDS - 1,
  ]) {
    const fields = Object.fromEntries(
      checkoutSessionForm({ ...base, trialEndSec: base.nowSec + lead }),
    );
    expect(fields["subscription_data[trial_end]"]).toBeUndefined();
  }
  const kept = base.nowSec + STRIPE_MIN_TRIAL_END_LEAD_SECONDS;
  expect(
    Object.fromEntries(checkoutSessionForm({ ...base, trialEndSec: kept }))[
      "subscription_data[trial_end]"
    ],
  ).toBe(String(kept));
});
