import type {
  GetBillingResponseDto as View,
  ListBillingPlansResponseDto as Plans,
  CreateBillingCheckoutInputDto as Checkout,
  CreateBillingPortalInputDto as Portal,
  CreateBillingCheckoutResponseDto as Redirect,
} from "@nech/contracts/schemas";
import { isRecord } from "./shared";
export const dimensions: readonly View["quotas"][number]["dimension"][] = [
  "contacts",
  "live_invitations",
  "storage",
  "monthly_messages",
  "active_agents",
  "ai_tokens",
];
const count = (v: unknown) =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const mode = (v: unknown) => v === "beta" || v === "paid";
const paid = (v: unknown) =>
  v === "personal" || v === "team" || v === "business";
const interval = (v: unknown) => v === "month" || v === "year";
const timestamp = (v: unknown) =>
  typeof v === "string" &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(v) &&
  Number.isFinite(Date.parse(v));
const key = (v: unknown) =>
  typeof v === "string" && /\S/.test(v) && Array.from(v).length <= 256;
function shape<T>(fields: Record<keyof T, (v: unknown) => boolean>) {
  return (v: unknown): T | undefined => {
    function matches(raw: unknown): raw is T {
      return (
        isRecord(raw) &&
        Object.keys(raw).length === Object.keys(fields).length &&
        Object.entries<(v: unknown) => boolean>(fields).every(([k, test]) =>
          test(raw[k]),
        )
      );
    }
    return matches(v) ? v : undefined;
  };
}
const date = (v: unknown) => v === null || timestamp(v);
export const parseBillingView = shape<View>({
  mode,
  plan: (v) => v === "beta" || paid(v),
  status: (v) =>
    typeof v === "string" &&
    [
      "beta_active",
      "trialing",
      "active",
      "past_due",
      "expired",
      "canceled",
    ].includes(v),
  interval: (v) => v === null || interval(v),
  writable: (v) => typeof v === "boolean",
  hasPaymentAccount: (v) => typeof v === "boolean",
  hasLiveSubscription: (v) => typeof v === "boolean",
  trialEndsAt: date,
  graceEndsAt: date,
  currentPeriodEnd: date,
  periodStart: timestamp,
  quotas: (v) =>
    Array.isArray(v) &&
    v.length === dimensions.length &&
    v.every(
      (q: unknown, i) =>
        isRecord(q) &&
        q.dimension === dimensions[i] &&
        count(q.used) &&
        count(q.limit),
    ),
});
const plan = shape<Plans["plans"][number]>({
  id: (v) => v === "beta" || paid(v),
  name: (v) => typeof v === "string",
  monthlyLabel: (v) => typeof v === "string",
  annualLabel: (v) => typeof v === "string",
  includedSeats: (v) => v === null || count(v),
  extraSeatMonthlyLabel: (v) => v === null || typeof v === "string",
  limits: (v) => isRecord(v) && dimensions.every((d) => count(v[d])),
});
export const parseBillingPlans = shape<Plans>({
  mode,
  plans: (v) => Array.isArray(v) && v.every(plan),
});
export const parseCheckoutInput = shape<Checkout>({
  plan: paid,
  interval,
  idempotencyKey: key,
});
export const parsePortalInput = shape<Portal>({ idempotencyKey: key });
export const parseBillingRedirect = shape<Redirect>({
  url: (v) => typeof v === "string" && URL.canParse(v),
  expiresAt: date,
});
export function canStartCheckout(
  view: Pick<View, "mode" | "hasLiveSubscription">,
  plans: Pick<Plans, "mode">,
  canManage: boolean,
) {
  return (
    canManage &&
    view.mode === "paid" &&
    plans.mode === "paid" &&
    !view.hasLiveSubscription
  );
}
export function isAllowedBillingRedirect(url: string, webOrigin: string) {
  if (!URL.canParse(url) || /[\s\\]/.test(url)) return false;
  const target = new URL(url);
  if (
    target.username ||
    target.password ||
    !["https:", "http:"].includes(target.protocol)
  )
    return false;
  return (
    target.origin === "https://checkout.stripe.com" ||
    target.origin === "https://billing.stripe.com" ||
    (target.origin === webOrigin &&
      /^\/w\/[a-z0-9-]+\/billing$/.test(target.pathname))
  );
}
