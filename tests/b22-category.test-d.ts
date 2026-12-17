import type { Result } from "@nech/auth";
import {
  clampConnectLimits,
  effectiveStatus,
  parseBillingMode,
  writability,
  type BillingClock,
  type BillingMode,
  type ConnectCeilings,
  type PlanId,
  type SubscriptionStatus,
  type Writability,
} from "../packages/domain/src/billing";

type Exact<A, B> = [A, B] extends [B, A] ? true : never;

export type RawBillingMode = string | undefined;
export type BillingModeResult = Result<BillingMode, string>;

export const b22CategoryTypedWitness = {
  parseBillingMode,
  effectiveStatus,
  writability,
  clampConnectLimits,
} satisfies {
  parseBillingMode: (raw: RawBillingMode) => BillingModeResult;
  effectiveStatus: (row: BillingClock, nowMs: number) => SubscriptionStatus;
  writability: (row: BillingClock, nowMs: number) => Writability;
  clampConnectLimits: (
    current: ConnectCeilings,
    plan: PlanId,
  ) => ConnectCeilings;
};

export const b22Composites = {
  writabilityFromStatus: (row: BillingClock, nowMs: number): Writability =>
    writability(
      {
        status: effectiveStatus(row, nowMs),
        trialEndsAtMs: null,
        graceEndsAtMs: null,
      },
      nowMs,
    ),
  doubleClamp: (current: ConnectCeilings, plan: PlanId): ConnectCeilings =>
    clampConnectLimits(clampConnectLimits(current, plan), plan),
  statusChain: true satisfies Exact<
    ReturnType<typeof effectiveStatus>,
    SubscriptionStatus
  >,
  clampChain: true satisfies Exact<
    ReturnType<typeof clampConnectLimits>,
    ConnectCeilings
  >,
};
