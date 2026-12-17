import {
  BillingPort,
  LiveStripeBillingPort,
  OfflineBillingPortLive,
  StripeApi,
  StripePrices,
  BillingProviderFailure,
  BillingSettings,
} from "@nech/application";
import type { BillingMode } from "@nech/domain";
import { Effect, Layer } from "effect";
import { sendProviderRequest, type ProviderSendOptions } from "./egress";

export const STRIPE_MAX_RESPONSE_BYTES = 65_536;
export const STRIPE_TIMEOUT_MS = 10_000;
export type BillingLayerOptions =
  | {
      readonly provider: "offline";
      readonly mode: BillingMode;
      readonly webOrigin: string;
    }
  | {
      readonly provider: "stripe";
      readonly mode: BillingMode;
      readonly webOrigin: string;
      readonly secretKey: string;
      readonly apiVersion: string;
      readonly prices: {
        readonly planPrice: StripePrices["Service"]["planPrice"];
        readonly seatPrice: StripePrices["Service"]["seatPrice"];
      };
      readonly egress?: ProviderSendOptions;
    };

export function makeStripeApiLayer(
  options: Extract<BillingLayerOptions, { provider: "stripe" }>,
) {
  const failure = () =>
    new BillingProviderFailure({
      code: "unavailable",
      reason: "Stripe transport unavailable",
    });
  return Layer.succeed(StripeApi, {
    post: (path, body, key) =>
      sendProviderRequest(
        "https://api.stripe.com",
        {
          method: "POST",
          path,
          body,
          headers: {
            authorization: "Bearer " + options.secretKey,
            "content-type": "application/x-www-form-urlencoded",
            "idempotency-key": key,
            "stripe-version": options.apiVersion,
            accept: "application/json",
          },
        },
        {
          maxResponseBytes: STRIPE_MAX_RESPONSE_BYTES,
          totalTimeoutMs: STRIPE_TIMEOUT_MS,
          ...options.egress,
        },
      ).pipe(
        Effect.mapError(failure),
        Effect.flatMap((response) =>
          Effect.try({
            try: () => {
              const body: unknown = JSON.parse(
                new TextDecoder("utf-8", { fatal: true }).decode(response.body),
              );
              return { status: response.status, body };
            },
            catch: failure,
          }),
        ),
      ),
  });
}
export function makeBillingLayer(
  options: BillingLayerOptions,
): Layer.Layer<BillingPort | BillingSettings> {
  const settings = Layer.succeed(BillingSettings, {
    mode: options.mode,
    urls: { webOrigin: options.webOrigin },
  });
  switch (options.provider) {
    case "offline":
      return Layer.merge(settings, OfflineBillingPortLive(options.webOrigin));
    case "stripe":
      return Layer.merge(
        settings,
        LiveStripeBillingPort.pipe(
          Layer.provide(
            Layer.merge(
              makeStripeApiLayer(options),
              Layer.succeed(StripePrices, options.prices),
            ),
          ),
        ),
      );
    default:
      return options satisfies never;
  }
}
