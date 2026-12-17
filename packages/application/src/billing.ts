import { Context, Data, Effect, Layer } from "effect";
import type { ParticipantPrincipal, WorkspaceId } from "@nech/auth";
import {
  Forbidden,
  Conflict,
  StorageUnavailable,
  PLAN_CATALOG,
  PLAN_IDS,
  priceLabel,
  extraSeatLabel,
  checkoutSessionForm,
  portalSessionForm,
  encodeStripeForm,
  readStripeSessionUrl,
  extraSeats,
  type BillingInterval,
  type BillingMode,
  type BillingView,
  type BillingPlans,
  type CreateCheckoutInput,
  type CreatePortalInput,
  type BillingRedirect,
  type PaidPlanId,
  type SubscriptionStatus,
} from "@nech/domain";
import { ParticipantInvocation } from "./messaging";

export class BillingProviderFailure extends Data.TaggedError(
  "BillingProviderFailure",
)<{
  readonly code: "unavailable" | "rejected";
  readonly reason: string;
}> {}
export type BillingFailure =
  Forbidden | Conflict | StorageUnavailable | BillingProviderFailure;

export interface CheckoutContext {
  readonly workspaceId: WorkspaceId;
  readonly workspaceSlug: string;
  readonly mode: BillingMode;
  readonly customerId: string | null;
  readonly subscriptionId: string | null;
  readonly status: SubscriptionStatus;
  readonly humanSeats: number;
  readonly trialEndsAtSec: number | null;
}
export class BillingStore extends Context.Service<
  BillingStore,
  {
    readonly getBilling: (
      actor: ParticipantPrincipal,
    ) => Effect.Effect<BillingView, BillingFailure>;
    readonly getCheckoutContext: (
      actor: ParticipantPrincipal,
    ) => Effect.Effect<CheckoutContext, BillingFailure>;
    readonly attachCustomer: (
      actor: ParticipantPrincipal,
      customerId: string,
    ) => Effect.Effect<"attached" | "unchanged", BillingFailure>;
  }
>()("@nech/application/BillingStore") {}

export interface CheckoutSessionRequest {
  readonly context: CheckoutContext;
  readonly plan: PaidPlanId;
  readonly interval: BillingInterval;
  readonly successUrl: string;
  readonly cancelUrl: string;
  readonly idempotencyKey: string;
}
export interface PortalSessionRequest {
  readonly customerId: string;
  readonly returnUrl: string;
  readonly idempotencyKey: string;
}
export interface BillingPortService {
  readonly createCustomer: (request: {
    readonly workspaceId: WorkspaceId;
    readonly idempotencyKey: string;
  }) => Effect.Effect<{ readonly customerId: string }, BillingProviderFailure>;
  readonly createCheckoutSession: (
    request: CheckoutSessionRequest,
  ) => Effect.Effect<BillingRedirect, BillingProviderFailure>;
  readonly createPortalSession: (
    request: PortalSessionRequest,
  ) => Effect.Effect<BillingRedirect, BillingProviderFailure>;
}
export class BillingPort extends Context.Service<
  BillingPort,
  BillingPortService
>()("@nech/application/BillingPort") {}

export type StripeApiPath =
  "/v1/customers" | "/v1/checkout/sessions" | "/v1/billing_portal/sessions";
export interface StripeApiResponse {
  readonly status: number;
  readonly body: unknown;
}
export class StripeApi extends Context.Service<
  StripeApi,
  {
    readonly post: (
      path: StripeApiPath,
      formBody: string,
      idempotencyKey: string,
    ) => Effect.Effect<StripeApiResponse, BillingProviderFailure>;
  }
>()("@nech/application/StripeApi") {}
export class StripePrices extends Context.Service<
  StripePrices,
  {
    readonly planPrice: (plan: PaidPlanId, interval: BillingInterval) => string;
    readonly seatPrice: (
      plan: PaidPlanId,
      interval: BillingInterval,
    ) => string | null;
  }
>()("@nech/application/StripePrices") {}

export interface BillingUrls {
  readonly webOrigin: string;
}
export class BillingSettings extends Context.Service<
  BillingSettings,
  { readonly mode: BillingMode; readonly urls: BillingUrls }
>()("@nech/application/BillingSettings") {}

const unavailable = () =>
  new BillingProviderFailure({
    code: "unavailable",
    reason: "billing provider unavailable",
  });
export const LiveStripeBillingPort = Layer.effect(
  BillingPort,
  Effect.gen(function* () {
    const api = yield* StripeApi,
      prices = yield* StripePrices;
    const post = (
      path: StripeApiPath,
      form: Parameters<typeof encodeStripeForm>[0],
      key: string,
    ) =>
      api.post(path, encodeStripeForm(form), key).pipe(
        Effect.flatMap(({ status, body }) =>
          status === 200
            ? Effect.succeed(body)
            : Effect.fail(
                status >= 400 && status < 500 && status !== 429
                  ? new BillingProviderFailure({
                      code: "rejected",
                      reason: "billing provider rejected request",
                    })
                  : unavailable(),
              ),
        ),
      );
    const session =
      (origin: Parameters<typeof readStripeSessionUrl>[1]) =>
      (body: unknown) => {
        const parsed = readStripeSessionUrl(body, origin);
        if (!parsed.ok) return Effect.fail(unavailable());
        const { url, expiresAtSec } = parsed.value;
        return Effect.succeed({
          url,
          expiresAt:
            expiresAtSec === null
              ? null
              : new Date(expiresAtSec * 1000).toISOString(),
        });
      };
    return BillingPort.of({
      createCustomer: ({ workspaceId, idempotencyKey }) =>
        post(
          "/v1/customers",
          [["metadata[nech_workspace_id]", workspaceId]],
          idempotencyKey,
        ).pipe(
          Effect.flatMap((body) =>
            typeof body === "object" &&
            body !== null &&
            "id" in body &&
            typeof body.id === "string" &&
            /^cus_[A-Za-z0-9]+$/.test(body.id)
              ? Effect.succeed({ customerId: body.id })
              : Effect.fail(unavailable()),
          ),
        ),
      createCheckoutSession: ({
        context,
        plan,
        interval,
        successUrl,
        cancelUrl,
        idempotencyKey,
      }) =>
        Effect.suspend(() =>
          post(
            "/v1/checkout/sessions",
            checkoutSessionForm({
              workspaceId: context.workspaceId,
              priceId: prices.planPrice(plan, interval),
              seatPriceId: prices.seatPrice(plan, interval),
              extraSeats: extraSeats(plan, context.humanSeats),
              customerId: context.customerId,
              successUrl,
              cancelUrl,
              trialEndSec:
                context.status === "trialing" ? context.trialEndsAtSec : null,
              nowSec: Math.floor(Date.now() / 1000),
            }),
            "nech-checkout:" + context.workspaceId + ":" + idempotencyKey,
          ).pipe(Effect.flatMap(session("https://checkout.stripe.com"))),
        ),
      createPortalSession: (request) =>
        post(
          "/v1/billing_portal/sessions",
          portalSessionForm(request),
          request.idempotencyKey,
        ).pipe(Effect.flatMap(session("https://billing.stripe.com"))),
    });
  }),
);
export function offlineBillingPort(webOrigin: string): BillingPortService {
  const redirect = (path: string) =>
    Effect.succeed({ url: new URL(path, webOrigin).href, expiresAt: null });
  return {
    createCustomer: ({ workspaceId }) =>
      Effect.succeed({ customerId: "cus_" + workspaceId.replaceAll("-", "") }),
    createCheckoutSession: (r) => redirect(r.successUrl + "&session=offline"),
    createPortalSession: (r) => redirect(r.returnUrl + "?portal=offline"),
  };
}
export const OfflineBillingPortLive = (webOrigin: string) =>
  Layer.succeed(BillingPort, offlineBillingPort(webOrigin));
const human = Effect.gen(function* () {
  const actor = yield* (yield* ParticipantInvocation).currentPrincipal;
  if (actor.kind !== "human")
    return yield* new Forbidden({ reason: "human required" });
  return actor;
});
export function getBilling() {
  return Effect.gen(function* () {
    const actor = yield* human;
    return yield* (yield* BillingStore).getBilling(actor);
  });
}
export function listPlans() {
  return Effect.gen(function* () {
    yield* human;
    const { mode } = yield* BillingSettings;
    return {
      mode,
      plans: PLAN_IDS.map((id) => {
        const { name, includedSeats, limits } = PLAN_CATALOG[id];
        return {
          id,
          name,
          includedSeats,
          limits,
          monthlyLabel: priceLabel(mode, id, "month"),
          annualLabel: priceLabel(mode, id, "year"),
          extraSeatMonthlyLabel:
            id === "beta" ? null : extraSeatLabel(mode, id, "month"),
        };
      }),
    } satisfies BillingPlans;
  });
}
const hasLiveSubscription = (context: CheckoutContext) =>
  context.subscriptionId !== null && context.status !== "canceled";
export function createCheckout(input: CreateCheckoutInput) {
  return Effect.gen(function* () {
    const actor = yield* human,
      store = yield* BillingStore,
      port = yield* BillingPort,
      { urls } = yield* BillingSettings;
    let context = yield* store.getCheckoutContext(actor);
    if (context.mode === "beta")
      return yield* new Conflict({
        reason: "checkout opens when paid billing starts",
      });
    if (hasLiveSubscription(context))
      return yield* new Conflict({
        reason: "use billing portal to change an existing subscription",
      });
    if (context.customerId === null) {
      const { customerId } = yield* port.createCustomer({
        workspaceId: actor.workspaceId,
        idempotencyKey: "nech-customer:" + actor.workspaceId,
      });
      const attached = yield* Effect.result(
        store.attachCustomer(actor, customerId),
      );
      if (attached._tag === "Failure") {
        if (attached.failure._tag !== "Conflict")
          return yield* attached.failure;
        context = yield* store.getCheckoutContext(actor);
        if (hasLiveSubscription(context))
          return yield* new Conflict({
            reason: "use billing portal to change an existing subscription",
          });
        if (context.customerId === null) return yield* attached.failure;
      } else context = { ...context, customerId };
    }
    const base =
      urls.webOrigin + "/w/" + context.workspaceSlug + "/billing?checkout=";
    return yield* port.createCheckoutSession({
      ...input,
      context,
      successUrl: base + "success",
      cancelUrl: base + "cancel",
    });
  });
}
export function createPortal(input: CreatePortalInput) {
  return Effect.gen(function* () {
    const actor = yield* human,
      context = yield* (yield* BillingStore).getCheckoutContext(actor);
    if (context.customerId === null)
      return yield* new Conflict({
        reason: "no payment account exists for this workspace",
      });
    return yield* (yield* BillingPort).createPortalSession({
      customerId: context.customerId,
      returnUrl:
        (yield* BillingSettings).urls.webOrigin +
        "/w/" +
        context.workspaceSlug +
        "/billing",
      idempotencyKey:
        "nech-portal:" + actor.workspaceId + ":" + input.idempotencyKey,
    });
  });
}
