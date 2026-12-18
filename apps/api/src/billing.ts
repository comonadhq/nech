import type { SharedRateLimitPort } from "@nech/runtime";
import { parseBillingMode, type BillingMode } from "@nech/domain";
import {
  parseStripeEvent,
  parseStripePriceTable,
  verifyStripeSignature,
  toStripeApplyArgs,
  type StripePriceTable,
} from "@nech/protocols/stripe";
import type { NechProcessRuntime, BillingLayerOptions } from "@nech/runtime";
import type { Hono } from "hono";
import { readBoundedRequestBody } from "./artefacts";
import { routeLimit, resolveClientIp, type ConnectRateLimit } from "./ip-limit";

export type BillingProviderConfig =
  | { readonly kind: "offline"; readonly webhookSecrets: readonly string[] }
  | {
      readonly kind: "stripe";
      readonly secretKey: string;
      readonly livemode: boolean;
      readonly apiVersion: string;
      readonly webhookSecrets: readonly [string, ...string[]];
      readonly prices: StripePriceTable;
    };
export interface BillingConfig {
  readonly mode: BillingMode;
  readonly provider: BillingProviderConfig;
}

export function parseBillingConfig(
  env: Readonly<Record<string, string | undefined>>,
): BillingConfig {
  const mode = parseBillingMode(env.NECH_BILLING_MODE);
  if (!mode.ok) throw Error(mode.error);
  const provider = env.NECH_BILLING_PROVIDER ?? "offline",
    webhookSecrets = env.NECH_STRIPE_WEBHOOK_SECRETS?.split(",") ?? [];
  if (
    webhookSecrets.length > 4 ||
    webhookSecrets.some(
      (value) => !/^whsec_[A-Za-z0-9+/=]{16,200}$/.test(value),
    )
  )
    throw Error("invalid NECH_STRIPE_WEBHOOK_SECRETS");
  if (provider === "offline") {
    if (mode.value === "paid" && env.NODE_ENV === "production")
      throw Error("paid production requires Stripe");
    return { mode: mode.value, provider: { kind: "offline", webhookSecrets } };
  }
  if (provider !== "stripe") throw Error("invalid NECH_BILLING_PROVIDER");
  const [first, ...rest] = webhookSecrets;
  if (!first) throw Error("missing NECH_STRIPE_WEBHOOK_SECRETS");
  const secretKey = env.NECH_STRIPE_SECRET_KEY ?? "",
    apiVersion = env.NECH_STRIPE_API_VERSION ?? "";
  if (!/^(sk|rk)_(live|test)_[A-Za-z0-9]{16,247}$/.test(secretKey))
    throw Error("invalid NECH_STRIPE_SECRET_KEY");
  if (!/^\d{4}-\d{2}-\d{2}(\.[a-z]+)?$/.test(apiVersion))
    throw Error("invalid NECH_STRIPE_API_VERSION");
  const prices = parseStripePriceTable(env.NECH_STRIPE_PRICES);
  if (!prices.ok) throw Error(prices.error);
  return {
    mode: mode.value,
    provider: {
      kind: "stripe",
      secretKey,
      apiVersion,
      livemode: secretKey.includes("_live_"),
      webhookSecrets: [first, ...rest],
      prices: prices.value,
    },
  };
}
export function billingOptions(
  { mode, provider }: BillingConfig,
  webOrigin: string,
): BillingLayerOptions {
  if (provider.kind === "offline")
    return { provider: "offline", mode, webOrigin };
  return {
    provider: "stripe",
    mode,
    webOrigin,
    secretKey: provider.secretKey,
    apiVersion: provider.apiVersion,
    prices: {
      planPrice: (plan, interval) => provider.prices.plans[plan][interval],
      seatPrice: (plan, interval) =>
        plan === "personal" ? null : provider.prices.seats[plan][interval],
    },
  };
}
function offlinePrices(id: string) {
  return {
    month: "price_offline" + id + "month",
    year: "price_offline" + id + "year",
  };
}
export const OFFLINE_PRICE_TABLE = {
  plans: {
    personal: offlinePrices("personal"),
    team: offlinePrices("team"),
    business: offlinePrices("business"),
  },
  seats: {
    team: offlinePrices("teamseat"),
    business: offlinePrices("businessseat"),
  },
} satisfies StripePriceTable;

export const STRIPE_WEBHOOK_PATH = "/webhooks/stripe";
export const MAX_STRIPE_WEBHOOK_BYTES = 65_536;
export const STRIPE_WEBHOOK_RATE_LIMIT = {
  maxRequests: 120,
  windowMs: 60_000,
} as const satisfies ConnectRateLimit;
export interface StripeWebhookDeps {
  readonly runtime: Pick<NechProcessRuntime, "runApplyBillingWebhookEvent">;
  readonly webhookSecrets: readonly string[];
  readonly livemode: boolean;
  readonly prices: StripePriceTable | null;
  readonly now: () => Date;
  readonly trustProxy: boolean;
  readonly sharedLimiter?: SharedRateLimitPort | undefined;
  readonly rateLimit?: ConnectRateLimit;
}
export type ApplyOutcome =
  | "applied"
  | "duplicate"
  | "ignored"
  | "stale"
  | "unknown_workspace"
  | "customer_mismatch"
  | "conflict"
  | "invalid_input";
export type StripeWebhookOutcome = Exclude<
  ApplyOutcome,
  "conflict" | "invalid_input"
>;

export function webhookAnswer(outcome: ApplyOutcome) {
  switch (outcome) {
    case "applied":
    case "duplicate":
    case "ignored":
    case "stale":
    case "customer_mismatch":
    case "unknown_workspace":
      return { status: 200, outcome } as const;
    case "conflict":
      return { status: 409, code: "IDEMPOTENCY_CONFLICT" } as const;
    case "invalid_input":
      return { status: 400, code: "INVALID_INPUT" } as const;
    default:
      return outcome satisfies never;
  }
}
export function mountStripeWebhook(app: Hono, deps: StripeWebhookDeps) {
  const limiter = routeLimit(
    deps.sharedLimiter,
    "stripe",
    deps.rateLimit ?? STRIPE_WEBHOOK_RATE_LIMIT,
  );
  app.post(STRIPE_WEBHOOK_PATH, async (c) => {
    c.header("Cache-Control", "no-store");
    const now = deps.now().getTime();
    const wait = await limiter(resolveClientIp(c, deps.trustProxy), now);
    const fail = (status: 400 | 401 | 409 | 413 | 429 | 503, code: string) =>
      c.json({ error: { code, message: "Stripe webhook refused" } }, status);
    if (wait > 0) {
      c.header("Retry-After", String(wait));
      return fail(429, "RATE_LIMITED");
    }
    const body = await readBoundedRequestBody(
      c.req.raw,
      MAX_STRIPE_WEBHOOK_BYTES,
    );
    if (!body.ok)
      return body.kind === "too_large"
        ? fail(413, "PAYLOAD_TOO_LARGE")
        : fail(400, "INVALID_INPUT");
    const verified = verifyStripeSignature({
      header: c.req.header("stripe-signature") ?? null,
      rawBody: body.bytes,
      secrets: deps.webhookSecrets,
      nowSec: Math.floor(now / 1000),
    });
    if (!verified.ok) return fail(401, "UNAUTHENTICATED");
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
        body.bytes,
      );
    } catch {
      return fail(400, "INVALID_INPUT");
    }
    const event = parseStripeEvent(text);
    if (!event.ok) return fail(400, "INVALID_INPUT");
    const ignored = () => c.json({ received: true, outcome: "ignored" });
    if (event.value.livemode !== deps.livemode) return ignored();
    const action = toStripeApplyArgs(
      event.value,
      deps.prices ?? OFFLINE_PRICE_TABLE,
    );
    if (action.kind === "ignore") return ignored();
    const { args } = action;
    const result = await deps.runtime.runApplyBillingWebhookEvent(
      args.kind === "deletion"
        ? { ...args, plan: null, seats: null, trialEndsAt: null }
        : args,
    );
    if (!result.ok) return fail(503, "STORAGE_UNAVAILABLE");
    const answer = webhookAnswer(result.value);
    return answer.status === 200
      ? c.json({ received: true, outcome: answer.outcome })
      : fail(answer.status, answer.code);
  });
}
