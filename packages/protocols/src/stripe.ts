import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { parseWorkspaceId, type Result, type WorkspaceId } from "@nech/auth";
import {
  PLAN_CATALOG,
  TRIAL_DAYS,
  PAST_DUE_GRACE_DAYS,
  SUBSCRIPTION_STATUSES,
  type PlanId,
  BILLING_INTERVALS,
  PAID_PLAN_IDS,
  type BillingInterval,
  type PaidPlanId,
  type SubscriptionStatus,
} from "@nech/domain";
import { isRecord } from "@nech/runtime";

export const STRIPE_SIGNATURE_TOLERANCE_SECONDS = 300;
export const MAX_STRIPE_SIGNATURE_HEADER_BYTES = 4096;
export const MAX_STRIPE_V1_ENTRIES = 8;
export const MAX_STRIPE_WEBHOOK_SECRETS = 4;
const EVENT_ID = /^evt_[A-Za-z0-9]{1,250}$/;
const CUSTOMER_ID = /^cus_[A-Za-z0-9]{1,250}$/;
const SUBSCRIPTION_ID = /^sub_[A-Za-z0-9]{1,250}$/;
const PRICE_ID = /^price_[A-Za-z0-9]{1,250}$/;

export type StripeSignatureFailure =
  | { readonly _tag: "NoWebhookSecret" }
  | { readonly _tag: "MissingSignature" }
  | { readonly _tag: "MalformedSignature"; readonly reason: string }
  | { readonly _tag: "StaleSignature" }
  | { readonly _tag: "SignatureMismatch" };

export interface StripeSignatureHeader {
  readonly timestampSec: number;
  readonly v1: readonly Buffer[];
}
function malformed(reason: string) {
  return { ok: false, error: { _tag: "MalformedSignature", reason } } as const;
}
export function parseStripeSignatureHeader(
  header: string | null,
): Result<StripeSignatureHeader, StripeSignatureFailure> {
  if (header === null || header.trim() === "")
    return { ok: false, error: { _tag: "MissingSignature" } };
  if (Buffer.byteLength(header) > MAX_STRIPE_SIGNATURE_HEADER_BYTES)
    return malformed("header too long");
  let timestampSec = 0;
  const v1: Buffer[] = [];
  for (const entry of header.split(",")) {
    const i = entry.indexOf("=");
    if (i < 1) return malformed("invalid entry");
    const key = entry.slice(0, i),
      value = entry.slice(i + 1);
    if (key === "t") {
      if (
        timestampSec !== 0 ||
        !/^\d{1,12}$/.test(value) ||
        Number(value) === 0
      )
        return malformed("invalid timestamp");
      timestampSec = Number(value);
    } else if (key === "v1") {
      if (v1.length >= MAX_STRIPE_V1_ENTRIES || !/^[0-9a-f]{64}$/.test(value))
        return malformed("invalid v1");
      v1.push(Buffer.from(value, "hex"));
    }
  }
  if (timestampSec === 0 || v1.length === 0)
    return malformed("missing timestamp or v1");
  return { ok: true, value: { timestampSec, v1 } };
}
export function verifyStripeSignature(input: {
  readonly header: string | null;
  readonly rawBody: Uint8Array;
  readonly secrets: readonly string[];
  readonly nowSec: number;
  readonly toleranceSec?: number;
}): Result<
  { readonly timestampSec: number; readonly secretIndex: number },
  StripeSignatureFailure
> {
  if (
    input.secrets.length === 0 ||
    input.secrets.length > MAX_STRIPE_WEBHOOK_SECRETS ||
    input.secrets.some((secret) => secret.trim() === "")
  )
    return { ok: false, error: { _tag: "NoWebhookSecret" } };
  const parsed = parseStripeSignatureHeader(input.header);
  if (!parsed.ok) return parsed;
  const { timestampSec, v1 } = parsed.value;
  if (
    !(
      Math.abs(input.nowSec - timestampSec) <=
      (input.toleranceSec ?? STRIPE_SIGNATURE_TOLERANCE_SECONDS)
    )
  )
    return { ok: false, error: { _tag: "StaleSignature" } };
  for (const [secretIndex, secret] of input.secrets.entries()) {
    const expected = createHmac("sha256", secret)
      .update(timestampSec + ".")
      .update(input.rawBody)
      .digest();
    if (
      v1.some(
        (candidate) =>
          candidate.length === expected.length &&
          timingSafeEqual(candidate, expected),
      )
    )
      return { ok: true, value: { timestampSec, secretIndex } };
  }
  return { ok: false, error: { _tag: "SignatureMismatch" } };
}
export const STRIPE_HANDLED_EVENT_TYPES = [
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
] as const;
export type StripeHandledEventType =
  (typeof STRIPE_HANDLED_EVENT_TYPES)[number];
export const STRIPE_SUBSCRIPTION_STATUSES = [
  "incomplete",
  "incomplete_expired",
  "trialing",
  "active",
  "past_due",
  "canceled",
  "unpaid",
  "paused",
] as const;
export type StripeSubscriptionStatus =
  (typeof STRIPE_SUBSCRIPTION_STATUSES)[number];

interface EventHead {
  readonly eventId: string;
  readonly createdSec: number;
  readonly livemode: boolean;
}
export type StripeBillingFact =
  | (EventHead & {
      readonly kind: "checkout_completed";
      readonly workspaceId: WorkspaceId;
      readonly customerId: string;
      readonly subscriptionId: string;
    })
  | (EventHead & {
      readonly kind: "subscription_changed";
      readonly eventType:
        "customer.subscription.created" | "customer.subscription.updated";
      readonly workspaceId: WorkspaceId;
      readonly customerId: string;
      readonly subscriptionId: string;
      readonly stripeStatus: StripeSubscriptionStatus;
      readonly items: readonly {
        readonly priceId: string;
        readonly quantity: number;
      }[];
      readonly currentPeriodEndSec: number | null;
      readonly trialEndSec: number | null;
      readonly subscriptionCreatedSec: number;
    })
  | (EventHead & {
      readonly kind: "subscription_deleted";
      readonly workspaceId: WorkspaceId;
      readonly customerId: string;
      readonly subscriptionId: string;
      readonly subscriptionCreatedSec: number;
      readonly currentPeriodEndSec: number | null;
    })
  | (EventHead & {
      readonly kind: "ignored";
      readonly reason: "unhandled_type" | "no_workspace";
    });
export type StripeEventFailure = {
  readonly _tag: "MalformedEvent";
  readonly reason: string;
};
function invalidEvent(reason: string) {
  return { ok: false, error: { _tag: "MalformedEvent", reason } } as const;
}
function seconds(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= 8640000000000
  );
}
function identifier(value: unknown, pattern: RegExp): value is string {
  return typeof value === "string" && pattern.test(value);
}
export function parseStripeEvent(
  rawJson: string,
): Result<StripeBillingFact, StripeEventFailure> {
  let event: unknown;
  try {
    event = JSON.parse(rawJson);
  } catch {
    return invalidEvent("invalid JSON");
  }
  if (
    !isRecord(event) ||
    event.object !== "event" ||
    !identifier(event.id, EVENT_ID) ||
    !seconds(event.created) ||
    typeof event.livemode !== "boolean" ||
    typeof event.type !== "string" ||
    event.type.length < 1 ||
    event.type.length > 120 ||
    !isRecord(event.data) ||
    !isRecord(event.data.object)
  )
    return invalidEvent("invalid envelope");
  const head = {
    eventId: event.id,
    createdSec: event.created,
    livemode: event.livemode,
  };
  const type = STRIPE_HANDLED_EVENT_TYPES.find((t) => t === event.type);
  if (type === undefined)
    return {
      ok: true,
      value: { ...head, kind: "ignored", reason: "unhandled_type" },
    };
  const obj = event.data.object;
  const raw =
    type === "checkout.session.completed"
      ? obj.client_reference_id
      : isRecord(obj.metadata)
        ? obj.metadata.nech_workspace_id
        : undefined;
  if (raw === undefined || raw === null)
    return {
      ok: true,
      value: { ...head, kind: "ignored", reason: "no_workspace" },
    };
  if (typeof raw !== "string") return invalidEvent("invalid workspace");
  const workspace = parseWorkspaceId(raw);
  if (!workspace.ok || !identifier(obj.customer, CUSTOMER_ID))
    return invalidEvent("invalid workspace or customer");
  const bound = {
    ...head,
    workspaceId: workspace.value,
    customerId: obj.customer,
  };
  if (type === "checkout.session.completed") {
    if (
      obj.mode !== "subscription" ||
      !identifier(obj.subscription, SUBSCRIPTION_ID)
    )
      return invalidEvent("invalid checkout");
    return {
      ok: true,
      value: {
        ...bound,
        kind: "checkout_completed",
        subscriptionId: obj.subscription,
      },
    };
  }
  if (!identifier(obj.id, SUBSCRIPTION_ID) || !seconds(obj.created))
    return invalidEvent("invalid subscription");
  const data: readonly unknown[] =
    isRecord(obj.items) && Array.isArray(obj.items.data) ? obj.items.data : [];
  const first = data[0];
  const currentPeriodEndSec =
    (isRecord(first) ? first.current_period_end : undefined) ??
    obj.current_period_end ??
    null;
  if (currentPeriodEndSec !== null && !seconds(currentPeriodEndSec))
    return invalidEvent("invalid period");
  const sub = {
    ...bound,
    subscriptionId: obj.id,
    subscriptionCreatedSec: obj.created,
    currentPeriodEndSec,
  };
  if (type === "customer.subscription.deleted")
    return { ok: true, value: { ...sub, kind: "subscription_deleted" } };
  const stripeStatus = STRIPE_SUBSCRIPTION_STATUSES.find(
    (s) => s === obj.status,
  );
  const trialEndSec = obj.trial_end ?? null;
  if (
    !stripeStatus ||
    (trialEndSec !== null && !seconds(trialEndSec)) ||
    data.length < 1 ||
    data.length > 4
  )
    return invalidEvent("invalid subscription fields");
  const items = [];
  for (const row of data) {
    if (
      !isRecord(row) ||
      !isRecord(row.price) ||
      !identifier(row.price.id, PRICE_ID) ||
      typeof row.quantity !== "number" ||
      !Number.isSafeInteger(row.quantity) ||
      row.quantity < 0 ||
      row.quantity > 10000
    )
      return invalidEvent("invalid item");
    items.push({ priceId: row.price.id, quantity: row.quantity });
  }
  return {
    ok: true,
    value: {
      ...sub,
      kind: "subscription_changed",
      eventType: type,
      stripeStatus,
      items,
      trialEndSec,
    },
  };
}
export interface StripePriceTable {
  readonly plans: {
    readonly [P in PaidPlanId]: { readonly [I in BillingInterval]: string };
  };
  readonly seats: {
    readonly [P in Exclude<PaidPlanId, "personal">]: {
      readonly [I in BillingInterval]: string;
    };
  };
}
export function parseStripePriceTable(
  raw: string | undefined,
): Result<StripePriceTable, string> {
  const invalid = { ok: false, error: "invalid NECH_STRIPE_PRICES" } as const;
  const entries = new Map<string, string>();
  for (const pair of (raw ?? "").split(",")) {
    const i = pair.indexOf("="),
      price = pair.slice(i + 1);
    if (i < 1 || !PRICE_ID.test(price) || entries.has(pair.slice(0, i)))
      return invalid;
    entries.set(pair.slice(0, i), price);
  }
  if (new Set(entries.values()).size !== 10 || entries.size !== 10)
    return invalid;
  function rates(key: string) {
    const month = entries.get(key + ":month"),
      year = entries.get(key + ":year");
    return month && year ? { month, year } : null;
  }
  const personal = rates("personal"),
    team = rates("team"),
    business = rates("business"),
    teamSeat = rates("team_seat"),
    businessSeat = rates("business_seat");
  if (!personal || !team || !business || !teamSeat || !businessSeat)
    return invalid;
  return {
    ok: true,
    value: {
      plans: { personal, team, business },
      seats: { team: teamSeat, business: businessSeat },
    },
  };
}
export type PlanResolution =
  | {
      readonly kind: "plan";
      readonly plan: PaidPlanId;
      readonly interval: BillingInterval;
      readonly extraSeats: number;
    }
  | { readonly kind: "unknown_price" };
export function resolvePlan(
  table: StripePriceTable,
  items: readonly { readonly priceId: string; readonly quantity: number }[],
): PlanResolution {
  for (const plan of PAID_PLAN_IDS)
    for (const interval of BILLING_INTERVALS) {
      const base = table.plans[plan][interval];
      if (!items.some((item) => item.priceId === base && item.quantity === 1))
        continue;
      const seat = items.find((item) => item.priceId !== base);
      if (items.length === 1)
        return { kind: "plan", plan, interval, extraSeats: 0 };
      if (
        items.length === 2 &&
        plan !== "personal" &&
        seat?.priceId === table.seats[plan][interval]
      )
        return { kind: "plan", plan, interval, extraSeats: seat.quantity };
    }
  return { kind: "unknown_price" };
}
export type MappedStripeStatus =
  | {
      readonly kind: "status";
      readonly status: Extract<
        SubscriptionStatus,
        "trialing" | "active" | "past_due" | "expired" | "canceled"
      >;
    }
  | { readonly kind: "unchanged" };
export function mapStripeStatus(
  status: StripeSubscriptionStatus,
): MappedStripeStatus {
  switch (status) {
    case "trialing":
    case "active":
    case "past_due":
    case "canceled":
      return { kind: "status", status };
    case "paused":
    case "unpaid":
      return { kind: "status", status: "expired" };
    case "incomplete":
    case "incomplete_expired":
      return { kind: "unchanged" };
    default:
      return status satisfies never;
  }
}
interface ApplyHead {
  readonly eventId: string;
  readonly eventType: StripeHandledEventType;
  readonly eventCreated: Date;
  readonly payloadSha256: string;
  readonly workspaceId: WorkspaceId | null;
  readonly customerId: string;
  readonly subscriptionId: string;
  readonly subscriptionCreated: Date;
}
export type StripeApplyArgs =
  | (ApplyHead & {
      readonly kind: "subscription";
      readonly plan: PaidPlanId;
      readonly status: Extract<
        SubscriptionStatus,
        "trialing" | "active" | "past_due" | "expired" | "canceled"
      >;
      readonly seats: number;
      readonly trialEndsAt: Date | null;
      readonly currentPeriodEnd: Date | null;
    })
  | (ApplyHead & {
      readonly kind: "deletion";
      readonly status: "canceled";
      readonly currentPeriodEnd: Date | null;
    });
export type StripeApplyPlan =
  | { readonly kind: "apply"; readonly args: StripeApplyArgs }
  | {
      readonly kind: "ignore";
      readonly reason:
        "ignored_event" | "unknown_price" | "unchanged_status" | "no_workspace";
    };
export function canonicalFactSha256(
  args: Omit<StripeApplyArgs, "payloadSha256">,
): string {
  return createHash("sha256")
    .update(JSON.stringify(args, Object.keys(args).sort()))
    .digest("hex");
}
function date(sec: number | null) {
  return sec === null ? null : new Date(sec * 1000);
}
type SubscriptionFact = Extract<
  StripeBillingFact,
  { kind: "subscription_changed" | "subscription_deleted" }
>;
function normalize(fact: SubscriptionFact, prices: StripePriceTable) {
  if (fact.kind === "subscription_deleted")
    return { kind: "deletion", status: "canceled" } as const;
  const mapped = mapStripeStatus(fact.stripeStatus);
  if (mapped.kind === "unchanged")
    return { kind: "ignore", reason: "unchanged_status" } as const;
  const resolved = resolvePlan(prices, fact.items);
  if (resolved.kind === "unknown_price")
    return { kind: "ignore", reason: "unknown_price" } as const;
  return {
    kind: "subscription",
    plan: resolved.plan,
    interval: resolved.interval,
    seats: PLAN_CATALOG[resolved.plan].includedSeats + resolved.extraSeats,
    status: mapped.status,
    trialEndsAtSec: fact.trialEndSec,
  } as const;
}
export function toStripeApplyArgs(
  fact: StripeBillingFact,
  prices: StripePriceTable,
): StripeApplyPlan {
  if (fact.kind === "ignored" || fact.kind === "checkout_completed")
    return {
      kind: "ignore",
      reason:
        fact.kind === "ignored" && fact.reason === "no_workspace"
          ? "no_workspace"
          : "ignored_event",
    };
  const normalized = normalize(fact, prices);
  if (normalized.kind === "ignore") return normalized;
  const head = {
    eventId: fact.eventId,
    eventType:
      fact.kind === "subscription_deleted"
        ? "customer.subscription.deleted"
        : fact.eventType,
    eventCreated: new Date(fact.createdSec * 1000),
    workspaceId: fact.workspaceId,
    customerId: fact.customerId,
    subscriptionId: fact.subscriptionId,
    subscriptionCreated: new Date(fact.subscriptionCreatedSec * 1000),
    currentPeriodEnd: date(fact.currentPeriodEndSec),
  } as const;
  const args =
    normalized.kind === "deletion"
      ? { ...head, ...normalized }
      : {
          ...head,
          kind: normalized.kind,
          plan: normalized.plan,
          status: normalized.status,
          seats: normalized.seats,
          trialEndsAt: date(normalized.trialEndsAtSec),
        };
  return {
    kind: "apply",
    args: { ...args, payloadSha256: canonicalFactSha256(args) },
  };
}
export interface StripeCursor {
  readonly createdSec: number;
  readonly eventId: string;
}
export const STATUS_RANK = SUBSCRIPTION_STATUSES;
export function isStaleStripeEvent(
  last: StripeCursor | null,
  current: SubscriptionStatus,
  next: StripeCursor,
  nextStatus: SubscriptionStatus,
): boolean {
  if (last === null) return false;
  if (next.createdSec !== last.createdSec)
    return next.createdSec < last.createdSec;
  if (nextStatus === current) return next.eventId <= last.eventId;
  return STATUS_RANK.indexOf(nextStatus) < STATUS_RANK.indexOf(current);
}
export interface BillingSnapshot {
  readonly seats: number;
  readonly subscriptionCreatedSec: number | null;
  readonly retiredSubscriptionIds: ReadonlySet<string>;
  readonly plan: PlanId;
  readonly status: SubscriptionStatus;
  readonly interval: BillingInterval | null;
  readonly graceEndsAtSec: number | null;
  readonly trialEndsAtSec: number | null;
  readonly currentPeriodEndSec: number | null;
  readonly customerId: string | null;
  readonly subscriptionId: string | null;
  readonly cursor: StripeCursor | null;
}
export type StripeTransition =
  | { readonly kind: "apply"; readonly next: BillingSnapshot }
  | { readonly kind: "stale" }
  | {
      readonly kind: "ignore";
      readonly reason:
        | "unknown_price"
        | "unchanged_status"
        | "retired_subscription"
        | "older_subscription"
        | "foreign_subscription"
        | "ignored_event";
      readonly next?: BillingSnapshot;
    };
export function nextBillingState(
  prev: BillingSnapshot,
  fact: StripeBillingFact,
  prices: StripePriceTable,
): StripeTransition {
  if (fact.kind === "ignored" || fact.kind === "checkout_completed")
    return { kind: "ignore", reason: "ignored_event" };
  if (prev.customerId !== null && prev.customerId !== fact.customerId)
    return { kind: "ignore", reason: "foreign_subscription" };
  if (prev.retiredSubscriptionIds.has(fact.subscriptionId))
    return { kind: "ignore", reason: "retired_subscription" };
  const replacement =
    prev.subscriptionId !== null && prev.subscriptionId !== fact.subscriptionId;
  if (
    replacement &&
    prev.subscriptionId !== null &&
    prev.subscriptionCreatedSec !== null &&
    (fact.subscriptionCreatedSec < prev.subscriptionCreatedSec ||
      (fact.subscriptionCreatedSec === prev.subscriptionCreatedSec &&
        fact.subscriptionId < prev.subscriptionId))
  )
    return { kind: "ignore", reason: "older_subscription" };
  if (
    prev.subscriptionId === null &&
    prev.plan === "beta" &&
    fact.kind === "subscription_deleted"
  ) {
    const retiredSubscriptionIds = new Set(prev.retiredSubscriptionIds);
    retiredSubscriptionIds.add(fact.subscriptionId);
    return {
      kind: "ignore",
      reason: "ignored_event",
      next: { ...prev, retiredSubscriptionIds },
    };
  }
  const change = normalize(fact, prices);
  if (change.kind === "ignore") return change;
  const { status } = change;
  const cursor = { eventId: fact.eventId, createdSec: fact.createdSec };
  if (
    !replacement &&
    isStaleStripeEvent(prev.cursor, prev.status, cursor, status)
  )
    return { kind: "stale" };
  const retiredSubscriptionIds = new Set(prev.retiredSubscriptionIds);
  if (replacement && prev.subscriptionId !== null)
    retiredSubscriptionIds.add(prev.subscriptionId);
  const graceEndsAtSec =
    status === "past_due"
      ? !replacement && prev.graceEndsAtSec !== null
        ? prev.graceEndsAtSec
        : fact.createdSec + PAST_DUE_GRACE_DAYS * 86400
      : status === "expired" && !replacement
        ? prev.graceEndsAtSec
        : null;
  const terms =
    change.kind === "deletion"
      ? { trialEndsAtSec: null }
      : {
          plan: change.plan,
          seats: change.seats,
          interval: change.interval,
          trialEndsAtSec:
            status === "trialing"
              ? (change.trialEndsAtSec ??
                prev.trialEndsAtSec ??
                fact.createdSec + TRIAL_DAYS * 86400)
              : change.trialEndsAtSec,
        };
  return {
    kind: "apply",
    next: {
      ...prev,
      ...terms,
      status,
      cursor,
      retiredSubscriptionIds,
      graceEndsAtSec,
      customerId: fact.customerId,
      subscriptionId: fact.subscriptionId,
      subscriptionCreatedSec: fact.subscriptionCreatedSec,
      currentPeriodEndSec:
        fact.currentPeriodEndSec ??
        (change.kind === "deletion" ? prev.currentPeriodEndSec : null),
    },
  };
}
