import type {
  DeliveryWorkerPrincipal,
  ParticipantPrincipal,
  RequestId,
  RequestSweepWorkerPrincipal,
  Result,
  WorkerPrincipal,
  WorkspaceId,
} from "@nech/auth";
import { authorizeWorkerRequest } from "@nech/auth";
import {
  mapAdminCancelOutcome,
  mapRequestTransitionOutcome,
  sweepExpiredRequests,
  transitionRequest,
  type AdminCancelOutcome,
  type ParticipantInvocation,
  type RequestMutationTxFailure,
  type RequestRepository,
  type RequestSweepEnvironment,
  type RequestSweepUnitOfWork,
  type RequestTransitionApiResult,
  type RequestTransitionOutcome,
  type RequestUnitOfWork,
  type TransitionRequestInput,
} from "@nech/application";
import {
  adminCancelRequest,
  createRequest,
  expireRequest,
  listDueRequestsForWorker,
  transitionRequest as dbTransitionRequest,
  type AdminCancelRequestInputRecord,
  type AdminCancelRequestTxOutcome,
  type CreateRequestInputRecord,
  type CreatedRequestRecord,
  type ExpireRequestResult,
  type RequestMutationFailure,
  type RlsDb,
  type StorageFailure,
  type TransitionRequestInputRecord,
  type TransitionRequestTxOutcome,
} from "@nech/db";
import {
  nextRequestState,
  type AdminCancelledRequestSnapshot,
  type RequestAggregate,
  type RequestOperationFailure,
  type RequestRefBlock,
  type RequestSweepResult,
  type RequestTransitionCheck,
  type RequestTransitionVerdict,
  type SendMessageInput,
  type StoredBlock,
  type Unauthenticated,
} from "@nech/domain";
import type { Effect } from "effect";

type AssertAssignable<T, U extends T> = [T, U];
type AssertNotAssignable<Target, Source> = [Source] extends [Target]
  ? never
  : true;

export type NextRequestStateWitness = AssertAssignable<
  (check: RequestTransitionCheck) => RequestTransitionVerdict,
  typeof nextRequestState
>;

export type TransitionRequestAppWitness = AssertAssignable<
  (
    input: TransitionRequestInput,
  ) => Effect.Effect<
    RequestTransitionOutcome,
    Unauthenticated | RequestMutationTxFailure,
    ParticipantInvocation | RequestUnitOfWork
  >,
  typeof transitionRequest
>;

export type MapRequestTransitionOutcomeWitness = AssertAssignable<
  (
    outcome: RequestTransitionOutcome,
  ) => Effect.Effect<RequestTransitionApiResult, RequestOperationFailure>,
  typeof mapRequestTransitionOutcome
>;

export type MapAdminCancelOutcomeWitness = AssertAssignable<
  (
    outcome: AdminCancelOutcome,
  ) => Effect.Effect<AdminCancelledRequestSnapshot, RequestOperationFailure>,
  typeof mapAdminCancelOutcome
>;

export type SweepExpiredRequestsWitness = AssertAssignable<
  (options?: {
    readonly pageSize?: number | undefined;
    readonly budgetMs?: number | undefined;
  }) => Effect.Effect<
    RequestSweepResult,
    StorageFailure,
    RequestSweepUnitOfWork | RequestSweepEnvironment
  >,
  typeof sweepExpiredRequests
>;

export type DbCreateRequestWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    input: CreateRequestInputRecord,
  ) => Promise<
    Result<CreatedRequestRecord, RequestMutationFailure | StorageFailure>
  >,
  typeof createRequest
>;

export type DbTransitionRequestWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    input: TransitionRequestInputRecord,
  ) => Promise<
    Result<TransitionRequestTxOutcome, RequestMutationFailure | StorageFailure>
  >,
  typeof dbTransitionRequest
>;

export type DbAdminCancelRequestWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    input: AdminCancelRequestInputRecord,
  ) => Promise<
    Result<AdminCancelRequestTxOutcome, RequestMutationFailure | StorageFailure>
  >,
  typeof adminCancelRequest
>;

export type DbExpireRequestWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: RequestSweepWorkerPrincipal,
    requestId: RequestId,
  ) => Promise<Result<ExpireRequestResult, StorageFailure>>,
  typeof expireRequest
>;

export type AuthorizeWorkerRequestWitness = AssertAssignable<
  (
    store: import("@nech/auth").RequestSweepLookupStore,
    workspaceId: WorkspaceId,
    requestId: RequestId,
  ) => Promise<
    Result<RequestSweepWorkerPrincipal, import("@nech/auth").AuthFailure>
  >,
  typeof authorizeWorkerRequest
>;

export type RequestAggregateWitness = RequestAggregate;
export type RequestRepositoryWitness = RequestRepository;
export type ListDueRequestsWitness = typeof listDueRequestsForWorker;

export const sendMessageInputForbidsRequestRefBlock: AssertNotAssignable<
  SendMessageInput["blocks"][number],
  RequestRefBlock
> = true;

export type StoredBlockAllowsRequestRef = AssertAssignable<
  StoredBlock,
  RequestRefBlock
>;

export const workerPrincipalDiscriminatesByTask: AssertNotAssignable<
  DeliveryWorkerPrincipal,
  RequestSweepWorkerPrincipal
> = true;

export type WorkerPrincipalCoversBothTasks = AssertAssignable<
  WorkerPrincipal,
  DeliveryWorkerPrincipal | RequestSweepWorkerPrincipal
>;
