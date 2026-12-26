import { uploadRefusalMessage, type UploadLimit } from "./uploads";
import { IsoUtcTimestampSchema } from "./messaging";
import { Data, Schema } from "effect";
import type { Result } from "@nech/auth";

export const BILLING_MODES = ["beta", "paid"] as const;
export type BillingMode = (typeof BILLING_MODES)[number];
export const PLAN_IDS = ["beta", "personal", "team", "business"] as const;
export type PlanId = (typeof PLAN_IDS)[number];
export const PAID_PLAN_IDS = ["personal", "team", "business"] as const;
export type PaidPlanId = (typeof PAID_PLAN_IDS)[number];
export const BILLING_INTERVALS = ["month", "year"] as const;
export type BillingInterval = (typeof BILLING_INTERVALS)[number];
export const SUBSCRIPTION_STATUSES = [
  "beta_active",
  "trialing",
  "active",
  "past_due",
  "expired",
  "canceled",
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];
export type LockedStatus = Extract<SubscriptionStatus, "expired" | "canceled">;
export const QUOTA_DIMENSIONS = [
  "contacts",
  "live_invitations",
  "storage",
  "monthly_messages",
  "active_agents",
  "ai_tokens",
] as const;
export type QuotaDimension = (typeof QUOTA_DIMENSIONS)[number];
export type QuotaLimits = { readonly [D in QuotaDimension]: number };
export const QUOTA_LABELS = {
  contacts: "contacts",
  live_invitations: "live invitations",
  storage: "storage",
  monthly_messages: "monthly messages",
  active_agents: "active agents",
  ai_tokens: "monthly AI tokens",
} as const satisfies { readonly [D in QuotaDimension]: string };

export const TRIAL_DAYS = 14;
export const PAST_DUE_GRACE_DAYS = 7;
export const ANNUAL_DISCOUNT_PERCENT = 20;
export const STRIPE_MIN_TRIAL_END_LEAD_SECONDS = 48 * 60 * 60 + 300;
const GIB = 1_073_741_824;

export interface PlanDefinition {
  readonly id: PlanId;
  readonly name: string;
  readonly monthlyPence: number | null;
  readonly includedSeats: number | null;
  readonly extraSeatMonthlyPence: number | null;
  readonly limits: QuotaLimits;
}
export const PLAN_CATALOG = {
  beta: {
    id: "beta",
    name: "Beta",
    monthlyPence: null,
    includedSeats: null,
    extraSeatMonthlyPence: null,
    limits: {
      contacts: 25,
      live_invitations: 50,
      storage: GIB,
      monthly_messages: 10_000,
      active_agents: 10,
      ai_tokens: 250_000,
    },
  },
  personal: {
    id: "personal",
    name: "Personal",
    monthlyPence: 1_900,
    includedSeats: 1,
    extraSeatMonthlyPence: null,
    limits: {
      contacts: 50,
      live_invitations: 100,
      storage: 10 * GIB,
      monthly_messages: 50_000,
      active_agents: 25,
      ai_tokens: 1_000_000,
    },
  },
  team: {
    id: "team",
    name: "Team",
    monthlyPence: 4_900,
    includedSeats: 5,
    extraSeatMonthlyPence: 1_000,
    limits: {
      contacts: 250,
      live_invitations: 500,
      storage: 100 * GIB,
      monthly_messages: 250_000,
      active_agents: 100,
      ai_tokens: 5_000_000,
    },
  },
  business: {
    id: "business",
    name: "Business",
    monthlyPence: 19_900,
    includedSeats: 20,
    extraSeatMonthlyPence: 1_500,
    limits: {
      contacts: 1_000,
      live_invitations: 2_000,
      storage: 1_024 * GIB,
      monthly_messages: 1_000_000,
      active_agents: 500,
      ai_tokens: 25_000_000,
    },
  },
} as const satisfies {
  readonly [P in PlanId]: PlanDefinition & { readonly id: P };
};
export function annualPence(monthlyPence: number) {
  return (monthlyPence * 12 * (100 - ANNUAL_DISCOUNT_PERCENT)) / 100;
}
function label(monthly: number, interval: BillingInterval, seat: string) {
  const pence = interval === "year" ? annualPence(monthly) : monthly;
  return (
    "£" +
    (pence / 100).toLocaleString("en-GB", {
      minimumFractionDigits: pence % 100 === 0 ? 0 : 2,
    }) +
    seat +
    (interval === "year" ? "/yr" : "/mo")
  );
}
export function priceLabel(
  mode: BillingMode,
  plan: PlanId,
  interval: BillingInterval,
) {
  const price = PLAN_CATALOG[plan].monthlyPence;
  return mode === "beta" || price === null
    ? "Free during beta"
    : label(price, interval, "");
}
export function extraSeatLabel(
  mode: BillingMode,
  plan: PaidPlanId,
  interval: BillingInterval,
) {
  const price = PLAN_CATALOG[plan].extraSeatMonthlyPence;
  return mode === "beta" || price === null
    ? null
    : label(price, interval, "/seat");
}
export function extraSeats(plan: PaidPlanId, humanSeats: number) {
  return plan === "personal"
    ? 0
    : Math.max(0, humanSeats - PLAN_CATALOG[plan].includedSeats);
}
export interface BillingClock {
  readonly status: SubscriptionStatus;
  readonly trialEndsAtMs: number | null;
  readonly graceEndsAtMs: number | null;
}
export function effectiveStatus(
  row: BillingClock,
  nowMs: number,
): SubscriptionStatus {
  const end =
    row.status === "trialing"
      ? row.trialEndsAtMs
      : row.status === "past_due"
        ? row.graceEndsAtMs
        : null;
  return end !== null && nowMs >= end ? "expired" : row.status;
}
export type Writability =
  | {
      readonly kind: "writable";
      readonly status: Exclude<SubscriptionStatus, "expired" | "canceled">;
    }
  | { readonly kind: "read_only"; readonly status: LockedStatus };
export function writability(row: BillingClock, nowMs: number): Writability {
  const status = effectiveStatus(row, nowMs);
  return status === "expired" || status === "canceled"
    ? { kind: "read_only", status }
    : { kind: "writable", status };
}
export interface ConnectCeilings {
  readonly ceilingContacts: number;
  readonly ceilingPendingInvitations: number;
  readonly maxContacts: number;
  readonly maxPendingInvitations: number;
}
function clamp(max: number, old: number | undefined, limit: number) {
  return old !== undefined && max >= old ? limit : Math.min(max, limit);
}
export function clampConnectLimits(
  current: Pick<ConnectCeilings, "maxContacts" | "maxPendingInvitations"> &
    Partial<ConnectCeilings>,
  plan: PlanId,
): ConnectCeilings {
  const { contacts, live_invitations: pending } = PLAN_CATALOG[plan].limits;
  return {
    ceilingContacts: contacts,
    ceilingPendingInvitations: pending,
    maxContacts: clamp(current.maxContacts, current.ceilingContacts, contacts),
    maxPendingInvitations: clamp(
      current.maxPendingInvitations,
      current.ceilingPendingInvitations,
      pending,
    ),
  };
}
export function parseBillingMode(
  raw: string | undefined,
): Result<BillingMode, string> {
  if (raw === undefined || raw === "" || raw === "beta")
    return { ok: true, value: "beta" };
  return raw === "paid"
    ? { ok: true, value: raw }
    : { ok: false, error: 'invalid NECH_BILLING_MODE value "' + raw + '"' };
}
const Count53 = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER),
);
const IdempotencyKeySchema = Schema.String.check(
  Schema.isMaxCodePoints(256),
  Schema.isPattern(/\S/),
);
const HttpsUrlSchema = Schema.String.check(
  Schema.isPattern(/^https:\/\/[^\s/]+/),
);
export const QuotaUsageSchema = Schema.Struct({
  dimension: Schema.Literals(QUOTA_DIMENSIONS),
  used: Count53,
  limit: Count53,
});
export const BillingViewSchema = Schema.Struct({
  mode: Schema.Literals(BILLING_MODES),
  plan: Schema.Literals(PLAN_IDS),
  status: Schema.Literals(SUBSCRIPTION_STATUSES),
  interval: Schema.NullOr(Schema.Literals(BILLING_INTERVALS)),
  writable: Schema.Boolean,
  trialEndsAt: Schema.NullOr(IsoUtcTimestampSchema),
  graceEndsAt: Schema.NullOr(IsoUtcTimestampSchema),
  currentPeriodEnd: Schema.NullOr(IsoUtcTimestampSchema),
  periodStart: IsoUtcTimestampSchema,
  hasPaymentAccount: Schema.Boolean,
  hasLiveSubscription: Schema.Boolean,
  quotas: Schema.Array(QuotaUsageSchema).check(
    Schema.makeFilter(
      (rows) =>
        rows.length === QUOTA_DIMENSIONS.length &&
        rows.every((row, i) => row.dimension === QUOTA_DIMENSIONS[i]),
    ),
  ),
});
export const PlanViewSchema = Schema.Struct({
  id: Schema.Literals(PLAN_IDS),
  name: Schema.String,
  monthlyLabel: Schema.String,
  annualLabel: Schema.String,
  includedSeats: Schema.NullOr(Count53),
  extraSeatMonthlyLabel: Schema.NullOr(Schema.String),
  limits: Schema.Struct({
    contacts: Count53,
    live_invitations: Count53,
    storage: Count53,
    monthly_messages: Count53,
    active_agents: Count53,
    ai_tokens: Count53,
  }),
});
export const BillingPlansSchema = Schema.Struct({
  mode: Schema.Literals(BILLING_MODES),
  plans: Schema.Array(PlanViewSchema),
});
export const CreateCheckoutInputSchema = Schema.Struct({
  plan: Schema.Literals(PAID_PLAN_IDS),
  interval: Schema.Literals(BILLING_INTERVALS),
  idempotencyKey: IdempotencyKeySchema,
});
export const CreatePortalInputSchema = Schema.Struct({
  idempotencyKey: IdempotencyKeySchema,
});
export const BillingRedirectSchema = Schema.Struct({
  url: HttpsUrlSchema,
  expiresAt: Schema.NullOr(IsoUtcTimestampSchema),
});
export type QuotaUsage = typeof QuotaUsageSchema.Type;
export type BillingView = typeof BillingViewSchema.Type;
export type PlanView = typeof PlanViewSchema.Type;
export type BillingPlans = typeof BillingPlansSchema.Type;
export type CreateCheckoutInput = typeof CreateCheckoutInputSchema.Type;
export type CreatePortalInput = typeof CreatePortalInputSchema.Type;
export type BillingRedirect = typeof BillingRedirectSchema.Type;
export type StripeForm = readonly (readonly [string, string])[];
export function checkoutSessionForm(input: {
  readonly workspaceId: string;
  readonly priceId: string;
  readonly seatPriceId: string | null;
  readonly extraSeats: number;
  readonly customerId: string | null;
  readonly successUrl: string;
  readonly cancelUrl: string;
  readonly nowSec: number;
  readonly trialEndSec: number | null;
}): StripeForm {
  const form: [string, string][] = [
    ["mode", "subscription"],
    ["line_items[0][price]", input.priceId],
    ["line_items[0][quantity]", "1"],
  ];
  if (input.seatPriceId && input.extraSeats > 0)
    form.push(
      ["line_items[1][price]", input.seatPriceId],
      ["line_items[1][quantity]", String(input.extraSeats)],
    );
  form.push(
    ["client_reference_id", input.workspaceId],
    ["subscription_data[metadata][nech_workspace_id]", input.workspaceId],
    ["success_url", input.successUrl],
    ["cancel_url", input.cancelUrl],
  );
  if (input.customerId) form.push(["customer", input.customerId]);
  if (
    input.trialEndSec !== null &&
    Number.isSafeInteger(input.trialEndSec) &&
    input.trialEndSec >= input.nowSec + STRIPE_MIN_TRIAL_END_LEAD_SECONDS
  )
    form.push(["subscription_data[trial_end]", String(input.trialEndSec)]);
  return form;
}
export function portalSessionForm(input: {
  readonly customerId: string;
  readonly returnUrl: string;
}): StripeForm {
  return [
    ["customer", input.customerId],
    ["return_url", input.returnUrl],
  ];
}
export function encodeStripeForm(form: StripeForm) {
  const params = new URLSearchParams();
  for (const [key, value] of form) params.append(key, value);
  return params.toString();
}
export function readStripeSessionUrl(
  body: unknown,
  allowedOrigin: "https://checkout.stripe.com" | "https://billing.stripe.com",
): Result<
  { readonly url: string; readonly expiresAtSec: number | null },
  string
> {
  const invalid = { ok: false, error: "invalid Stripe session" } as const;
  if (
    typeof body !== "object" ||
    body === null ||
    !("url" in body) ||
    typeof body.url !== "string"
  )
    return invalid;
  const url = URL.parse(body.url);
  if (
    url === null ||
    url.origin !== allowedOrigin ||
    url.protocol !== "https:" ||
    url.username ||
    url.password
  )
    return invalid;
  const expiresAtSec = "expires_at" in body ? body.expires_at : null;
  if (
    expiresAtSec !== null &&
    (typeof expiresAtSec !== "number" ||
      !Number.isSafeInteger(expiresAtSec) ||
      expiresAtSec <= 0)
  )
    return invalid;
  return { ok: true, value: { url: body.url, expiresAtSec } };
}
export type QuotaRefusal =
  | {
      readonly kind: "dimension";
      readonly dimension: QuotaDimension;
      readonly used: number | null;
      readonly limit: number | null;
    }
  | {
      readonly kind: "read_only";
      readonly status: LockedStatus | "deletion_scheduled";
    }
  | { readonly kind: "uploads"; readonly limit: UploadLimit };
export class QuotaExceeded extends Data.TaggedError("QuotaExceeded")<{
  readonly refusal: QuotaRefusal;
}> {}
export const refusalForOutsider = (refusal: QuotaRefusal): QuotaRefusal =>
  refusal.kind === "dimension"
    ? { ...refusal, used: null, limit: null }
    : refusal;
export function quotaRefusalMessage(refusal: QuotaRefusal): string {
  switch (refusal.kind) {
    case "dimension":
      return refusal.used === null || refusal.limit === null
        ? `workspace ${QUOTA_LABELS[refusal.dimension]} quota exceeded`
        : `workspace ${QUOTA_LABELS[refusal.dimension]} quota exceeded (${refusal.used} of ${refusal.limit})`;
    case "read_only":
      return refusal.status === "deletion_scheduled"
        ? "workspace is read-only (deletion_scheduled)"
        : "workspace is read-only until billing is restored";
    case "uploads":
      return uploadRefusalMessage(refusal.limit);
    default: {
      const unhandled: never = refusal;
      return unhandled;
    }
  }
}
