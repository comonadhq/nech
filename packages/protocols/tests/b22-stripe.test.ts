import { parseWorkspaceId } from "@nech/auth";
import { test, expect } from "bun:test";
import { createHmac } from "node:crypto";
import {
  parseStripeEvent,
  verifyStripeSignature,
  parseStripePriceTable,
  nextBillingState,
  mapStripeStatus,
  toStripeApplyArgs,
  STRIPE_SUBSCRIPTION_STATUSES,
  type BillingSnapshot,
} from "../src";
test("[control:b22-stripe-signature] verify the original bytes during rotation", () => {
  const rawBody = Buffer.from("\ufeff{}");
  const secret = "whsec_test";
  const digest = createHmac("sha256", secret)
    .update("500.")
    .update(rawBody)
    .digest("hex");
  const header = "t=500,v1=" + digest;
  const input = { rawBody, header, nowSec: 500, secrets: [secret] };
  expect(verifyStripeSignature(input)).toEqual({
    ok: true,
    value: { timestampSec: 500, secretIndex: 0 },
  });
  for (const nowSec of [200, 800])
    expect(
      verifyStripeSignature({
        ...input,
        nowSec,
        secrets: ["old", secret],
        header: "x=a=b,v1=" + "0".repeat(64) + "," + header,
      }),
    ).toEqual({ ok: true, value: { timestampSec: 500, secretIndex: 1 } });
  for (const nowSec of [199, 801])
    expect(verifyStripeSignature({ ...input, nowSec })).toEqual({
      ok: false,
      error: { _tag: "StaleSignature" },
    });
  for (const bad of [
    header.replace("v1", "v0"),
    header + ",t=500",
    "t=500,v1=" + digest.toUpperCase(),
    header + ",bad",
    header + ",v1=xx",
    header + ",v1=" + digest.repeat(8),
  ])
    expect(verifyStripeSignature({ ...input, header: bad })).toMatchObject({
      ok: false,
      error: { _tag: "MalformedSignature" },
    });
  expect(verifyStripeSignature({ ...input, secrets: [] })).toEqual({
    ok: false,
    error: { _tag: "NoWebhookSecret" },
  });
  expect(
    verifyStripeSignature({ ...input, rawBody: Buffer.from("{}") }),
  ).toEqual({ ok: false, error: { _tag: "SignatureMismatch" } });
});
const workspace = parseWorkspaceId("11111111-1111-4111-8111-111111111111");
if (!workspace.ok) throw Error(workspace.error);
const workspaceId = workspace.value;
const item = {
  price: { id: "price_teammonth" },
  quantity: 1,
  current_period_end: 800,
};
const subscription = {
  id: "sub_A",
  customer: "cus_A",
  created: 100,
  status: "active",
  metadata: { nech_workspace_id: workspaceId },
  items: {
    data: [item, { price: { id: "price_teamseatmonth" }, quantity: 2 }],
  },
};
const updated = "customer.subscription.updated";
const deleted = "customer.subscription.deleted";
function parse(type: string, object: unknown) {
  return parseStripeEvent(
    JSON.stringify({
      object: "event",
      id: "evt_A",
      type,
      created: 300,
      livemode: false,
      data: { object },
    }),
  );
}
const checkout = {
  mode: "subscription",
  customer: "cus_A",
  subscription: "sub_A",
  client_reference_id: workspaceId,
};
test("[control:b22-stripe-event-parse] bind handled events and reject invalid facts", () => {
  const head = { eventId: "evt_A", createdSec: 300, livemode: false };
  const bound = {
    ...head,
    workspaceId,
    customerId: "cus_A",
    subscriptionId: "sub_A",
  };
  expect(parse("checkout.session.completed", checkout)).toEqual({
    ok: true,
    value: { ...bound, kind: "checkout_completed" },
  });
  for (const type of ["customer.subscription.created", updated] as const)
    expect(parse(type, subscription)).toEqual({
      ok: true,
      value: {
        ...bound,
        kind: "subscription_changed",
        eventType: type,
        subscriptionCreatedSec: 100,
        currentPeriodEndSec: 800,
        trialEndSec: null,
        stripeStatus: "active",
        items: [
          { priceId: "price_teammonth", quantity: 1 },
          { priceId: "price_teamseatmonth", quantity: 2 },
        ],
      },
    });
  expect(
    parse(deleted, { ...subscription, items: undefined, status: undefined }),
  ).toEqual({
    ok: true,
    value: {
      ...bound,
      kind: "subscription_deleted",
      subscriptionCreatedSec: 100,
      currentPeriodEndSec: null,
    },
  });
  expect(parse("invoice.created", {})).toEqual({
    ok: true,
    value: { ...head, kind: "ignored", reason: "unhandled_type" },
  });
  expect(parse(updated, {})).toEqual({
    ok: true,
    value: { ...head, kind: "ignored", reason: "no_workspace" },
  });
  for (const patch of [
    { metadata: { nech_workspace_id: "bad" } },
    { id: "bad" },
    { customer: "bad" },
    { created: 0 },
    { status: "other" },
    { items: { data: Array(5).fill(item) } },
    { items: { data: [{ ...item, quantity: 10001 }] } },
    { items: { data: [{ ...item, price: { id: "bad" } }] } },
  ])
    expect(parse(updated, { ...subscription, ...patch })).toMatchObject({
      ok: false,
      error: { _tag: "MalformedEvent" },
    });
});
const raw = ["personal", "team", "business", "team_seat", "business_seat"]
  .flatMap((p) =>
    ["month", "year"].map(
      (i) => p + ":" + i + "=price_" + p.replace("_", "") + i,
    ),
  )
  .join(",");
const prices = parseStripePriceTable(raw);
const prev: BillingSnapshot = {
  plan: "personal",
  seats: 1,
  status: "active",
  interval: "year",
  customerId: "cus_A",
  subscriptionId: "sub_A",
  subscriptionCreatedSec: 100,
  retiredSubscriptionIds: new Set(),
  cursor: { eventId: "evt_Z", createdSec: 200 },
  graceEndsAtSec: null,
  trialEndsAtSec: null,
  currentPeriodEndSec: null,
};
test("[control:b22-stripe-transitions] status, binding, cursor and grace follow the current subscription", () => {
  expect(STRIPE_SUBSCRIPTION_STATUSES.map(mapStripeStatus)).toEqual([
    { kind: "unchanged" },
    { kind: "unchanged" },
    ...(
      [
        "trialing",
        "active",
        "past_due",
        "canceled",
        "expired",
        "expired",
      ] as const
    ).map((status) => ({ kind: "status", status }) as const),
  ]);
  const event = parse(updated, subscription);
  const deletion = parse(deleted, subscription);
  const session = parse("checkout.session.completed", checkout);
  if (
    !prices.ok ||
    !event.ok ||
    event.value.kind !== "subscription_changed" ||
    !deletion.ok ||
    !session.ok
  )
    throw Error("invalid fixture");
  const table = prices.value;
  const fact = event.value;
  expect(nextBillingState(prev, session.value, table)).toEqual({
    kind: "ignore",
    reason: "ignored_event",
  });
  expect(
    nextBillingState(prev, { ...fact, customerId: "cus_B" }, table),
  ).toEqual({ kind: "ignore", reason: "foreign_subscription" });
  expect(nextBillingState(prev, { ...fact, items: [] }, table)).toEqual({
    kind: "ignore",
    reason: "unknown_price",
  });
  expect(
    nextBillingState(prev, { ...fact, stripeStatus: "incomplete" }, table),
  ).toEqual({ kind: "ignore", reason: "unchanged_status" });
  for (const createdSec of [199, 200])
    expect(nextBillingState(prev, { ...fact, createdSec }, table)).toEqual({
      kind: "stale",
    });
  const due = { ...fact, stripeStatus: "past_due", createdSec: 200 } as const;
  const next = {
    ...prev,
    plan: "team",
    interval: "month",
    seats: 7,
    currentPeriodEndSec: 800,
    status: "past_due",
    graceEndsAtSec: 605000,
    cursor: { createdSec: 200, eventId: "evt_A" },
  } as const;
  expect(nextBillingState(prev, due, table)).toEqual({ kind: "apply", next });
  expect(nextBillingState(next, { ...due, createdSec: 201 }, table)).toEqual({
    kind: "apply",
    next: { ...next, cursor: { createdSec: 201, eventId: "evt_A" } },
  });
  expect(nextBillingState(next, deletion.value, table)).toEqual({
    kind: "apply",
    next: {
      ...next,
      status: "canceled",
      graceEndsAtSec: null,
      cursor: { createdSec: 300, eventId: "evt_A" },
    },
  });
  expect(toStripeApplyArgs(deletion.value, table)).toMatchObject({
    kind: "apply",
    args: { kind: "deletion", status: "canceled" },
  });
  const replacement = {
    ...due,
    subscriptionId: "sub_B",
    subscriptionCreatedSec: 150,
    createdSec: 190,
  };
  const result = nextBillingState(next, replacement, table);
  expect(result).toEqual({
    kind: "apply",
    next: {
      ...next,
      subscriptionId: "sub_B",
      subscriptionCreatedSec: 150,
      retiredSubscriptionIds: new Set(["sub_A"]),
      graceEndsAtSec: 604990,
      cursor: { createdSec: 190, eventId: "evt_A" },
    },
  });
  if (result.kind !== "apply") throw Error("replacement failed");
  expect(nextBillingState(result.next, deletion.value, table)).toEqual({
    kind: "ignore",
    reason: "retired_subscription",
  });
  expect(
    nextBillingState(result.next, { ...fact, subscriptionId: "sub_C" }, table),
  ).toEqual({ kind: "ignore", reason: "older_subscription" });
});
test("missing dates keep a canceled period and give a new trial fourteen days", () => {
  const event = parse(updated, { ...subscription, status: "trialing" });
  const deletion = parse(deleted, { ...subscription, items: undefined });
  if (!prices.ok || !event.ok || !deletion.ok) throw Error("invalid fixture");
  expect(
    nextBillingState(
      { ...prev, currentPeriodEndSec: 500 },
      deletion.value,
      prices.value,
    ),
  ).toMatchObject({ kind: "apply", next: { currentPeriodEndSec: 500 } });
  expect(nextBillingState(prev, event.value, prices.value)).toMatchObject({
    kind: "apply",
    next: { trialEndsAtSec: 1209900 },
  });
});
test("normalized retry hashes exclude delivery fields and include seats", () => {
  if (!prices.ok) throw Error(prices.error);
  const table = prices.value;
  function applied(pending: number, quantity: number) {
    const event = parseStripeEvent(
      JSON.stringify({
        id: "evt_A",
        created: 300,
        object: "event",
        type: updated,
        livemode: false,
        pending_webhooks: pending,
        data: {
          object: {
            ...subscription,
            items: {
              data: [item, { price: { id: "price_teamseatmonth" }, quantity }],
            },
          },
        },
      }),
    );
    if (!event.ok) throw Error(event.error.reason);
    const plan = toStripeApplyArgs(event.value, table);
    if (plan.kind !== "apply") throw Error(plan.reason);
    return plan.args;
  }
  const original = applied(2, 2);
  expect(original).toEqual(applied(1, 2));
  expect(original.payloadSha256).toMatch(/^[a-f0-9]{64}$/);
  expect(original.payloadSha256).not.toBe(applied(1, 3).payloadSha256);
});
test("price configuration rejects missing, duplicate and mismatched prices", () => {
  for (const value of [
    undefined,
    raw.slice(raw.indexOf(",") + 1),
    raw.replace("price_teammonth", "price_personalmonth"),
    raw + ",team:month=price_other",
  ])
    expect(parseStripePriceTable(value)).toEqual({
      ok: false,
      error: "invalid NECH_STRIPE_PRICES",
    });
  const event = parse(updated, {
    ...subscription,
    items: {
      data: [item, { price: { id: "price_teamseatyear" }, quantity: 2 }],
    },
  });
  if (!event.ok || !prices.ok) throw Error("invalid fixture");
  expect(toStripeApplyArgs(event.value, prices.value)).toEqual({
    kind: "ignore",
    reason: "unknown_price",
  });
});
test("payment grace deadline survives expiry until payment recovery or replacement", () => {
  const base = parse(updated, subscription);
  if (!prices.ok || !base.ok || base.value.kind !== "subscription_changed")
    throw Error("invalid fixture");
  const table = prices.value;
  const fact = base.value;
  const firstFail = nextBillingState(
    prev,
    { ...fact, eventId: "evt_1", createdSec: 210, stripeStatus: "past_due" },
    table,
  );
  if (firstFail.kind !== "apply") throw Error("expected apply");
  const originalGrace = 210 + 7 * 86400;
  expect(firstFail.next.graceEndsAtSec).toBe(originalGrace);
  const unpaid = nextBillingState(
    firstFail.next,
    { ...fact, eventId: "evt_2", createdSec: 220, stripeStatus: "unpaid" },
    table,
  );
  if (unpaid.kind !== "apply") throw Error("expected apply");
  expect(unpaid.next.status).toBe("expired");
  expect(unpaid.next.graceEndsAtSec).toBe(originalGrace);
  const retryFail = nextBillingState(
    unpaid.next,
    {
      ...fact,
      eventId: "evt_3",
      createdSec: 900_000,
      stripeStatus: "past_due",
    },
    table,
  );
  if (retryFail.kind !== "apply") throw Error("expected apply");
  expect(retryFail.next.graceEndsAtSec).toBe(originalGrace);
  const recovered = nextBillingState(
    retryFail.next,
    { ...fact, eventId: "evt_4", createdSec: 900_010, stripeStatus: "active" },
    table,
  );
  if (recovered.kind !== "apply") throw Error("expected apply");
  expect(recovered.next.graceEndsAtSec).toBeNull();
  const nextFail = nextBillingState(
    recovered.next,
    {
      ...fact,
      eventId: "evt_5",
      createdSec: 900_020,
      stripeStatus: "past_due",
    },
    table,
  );
  if (nextFail.kind !== "apply") throw Error("expected apply");
  expect(nextFail.next.graceEndsAtSec).toBe(900_020 + 7 * 86400);
});
test("pre-attachment beta deletion retires the subscription so delayed creation cannot resurrect it", () => {
  const created = parse("customer.subscription.created", subscription);
  const deletion = parse(deleted, { ...subscription, items: undefined });
  if (
    !prices.ok ||
    !created.ok ||
    created.value.kind !== "subscription_changed" ||
    !deletion.ok
  )
    throw Error("invalid fixture");
  const beta: BillingSnapshot = {
    plan: "beta",
    seats: 1,
    status: "beta_active",
    interval: null,
    customerId: null,
    subscriptionId: null,
    subscriptionCreatedSec: null,
    retiredSubscriptionIds: new Set(),
    cursor: null,
    graceEndsAtSec: null,
    trialEndsAtSec: null,
    currentPeriodEndSec: null,
  };
  const first = nextBillingState(beta, deletion.value, prices.value);
  expect(first.kind).toBe("ignore");
  if (first.kind !== "ignore" || first.next === undefined)
    throw Error("expected pre-attachment deletion tombstone");
  expect(first.next.plan).toBe("beta");
  expect(first.next.status).toBe("beta_active");
  expect(first.next.retiredSubscriptionIds.has("sub_A")).toBe(true);
  expect(
    nextBillingState(
      first.next,
      { ...created.value, eventId: "evt_B", createdSec: 200 },
      prices.value,
    ),
  ).toEqual({ kind: "ignore", reason: "retired_subscription" });
  expect(
    nextBillingState(
      first.next,
      {
        ...created.value,
        eventId: "evt_C",
        createdSec: 400,
        subscriptionId: "sub_B",
        subscriptionCreatedSec: 200,
      },
      prices.value,
    ),
  ).toMatchObject({
    kind: "apply",
    next: { subscriptionId: "sub_B", plan: "team", status: "active" },
  });
});
