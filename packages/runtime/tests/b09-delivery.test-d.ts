import type {
  DeliveryWorkerPrincipal,
  OutboxId,
  ParticipantPrincipal,
  Result,
} from "@nech/auth";
import {
  claimDelivery,
  completeDelivery,
  expandOutbox,
  pollInbox,
  redriveDeliveries,
  type ClaimDeliveryResult,
  type CompleteDeliveryInput,
  type CompleteDeliveryResult,
  type DeliveryAdminFailure,
  type DeliverySummary,
  type ExpandOutboxResult,
  type InboxPollQueryRecord,
  type InboxPollResultRecord,
  type MessageQueryFailure,
  type RedriveDeliveriesInput,
  type RedriveDeliveriesResult,
  type RlsDb,
  type StorageFailure,
} from "@nech/db";
import {
  classifyAttemptOutcome,
  computeRetryDelayMs,
  type AttemptVerdict,
  type DeliveryAttemptOutcome,
  type DeliveryJobInput,
} from "@nech/domain";
import {
  sendSignedWebhook,
  type OutboundWebhookSenderDeps,
  type SignedWebhookSendRequest,
} from "@nech/runtime";
import type { Effect } from "effect";

type AssertAssignable<T, U extends T> = [T, U];
type AssertNotAssignable<Target, Source> = [Source] extends [Target]
  ? never
  : true;

export type ExpandOutboxWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: DeliveryWorkerPrincipal,
    outboxId: OutboxId,
  ) => Promise<Result<ExpandOutboxResult, StorageFailure>>,
  typeof expandOutbox
>;

export type ClaimDeliveryWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: DeliveryWorkerPrincipal,
    outboxId: OutboxId,
  ) => Promise<Result<ClaimDeliveryResult, StorageFailure>>,
  typeof claimDelivery
>;

export type CompleteDeliveryWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: DeliveryWorkerPrincipal,
    input: CompleteDeliveryInput,
  ) => Promise<Result<CompleteDeliveryResult, StorageFailure>>,
  typeof completeDelivery
>;

export type RedriveDeliveriesWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    input: RedriveDeliveriesInput,
  ) => Promise<
    Result<RedriveDeliveriesResult, DeliveryAdminFailure | StorageFailure>
  >,
  typeof redriveDeliveries
>;

export type PollInboxWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    query: InboxPollQueryRecord,
  ) => Promise<
    Result<InboxPollResultRecord, MessageQueryFailure | StorageFailure>
  >,
  typeof pollInbox
>;

export type SendSignedWebhookWitness = AssertAssignable<
  (
    deps: OutboundWebhookSenderDeps,
    request: SignedWebhookSendRequest,
  ) => Effect.Effect<DeliveryAttemptOutcome>,
  typeof sendSignedWebhook
>;

export type ClassifyAttemptOutcomeWitness = AssertAssignable<
  (outcome: DeliveryAttemptOutcome) => AttemptVerdict,
  typeof classifyAttemptOutcome
>;

export type ComputeRetryDelayWitness = AssertAssignable<
  (attemptNumber: number, random: number) => number,
  typeof computeRetryDelayMs
>;

export const deliverySummaryHidesSigningSecret: "signingSecret" extends keyof DeliverySummary
  ? never
  : true = true;

export const deliverySummaryHidesCiphertext: "ciphertext" extends keyof DeliverySummary
  ? never
  : true = true;

export const deliveryJobRequiresWorkspaceId: AssertNotAssignable<
  DeliveryJobInput,
  Omit<DeliveryJobInput, "workspaceId">
> = true;

export const deliveryJobRequiresOutboxId: AssertNotAssignable<
  DeliveryJobInput,
  Omit<DeliveryJobInput, "outboxId">
> = true;
