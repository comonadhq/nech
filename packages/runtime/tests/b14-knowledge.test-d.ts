import type {
  ArtefactScanWorkerPrincipal,
  AuthFailure,
  DeliveryWorkerPrincipal,
  HandoffExportWorkerPrincipal,
  KnowledgeExpiryLookupStore,
  KnowledgeExpiryWorkerPrincipal,
  KnowledgeRequestId,
  ParticipantId,
  ParticipantPrincipal,
  RequestId,
  RequestSweepWorkerPrincipal,
  Result,
  WorkerPrincipal,
  WorkspaceId,
} from "@nech/auth";
import { authorizeWorkerKnowledgeExpiry } from "@nech/auth";
import {
  mapAnswerKnowledgeOutcome,
  mapCancelKnowledgeOutcome,
  mapRenewRequestLeaseOutcome,
  mapRequestTransitionOutcome,
  sweepDue,
  sweepExpiredKnowledgeRequests,
  sweepExpiredRequests,
  transitionRequest,
  type KnowledgeRepository,
  type AnswerKnowledgeReceipt,
  type KnowledgeServiceShape,
  type KnowledgeSweepEnvironment,
  type KnowledgeSweepUnitOfWork,
  type KnowledgeUnitOfWork,
  type ParticipantInvocation,
  type ParticipantProfileRepository,
  type ParticipantProfileServiceShape,
  type ParticipantProfileUnitOfWork,
  type RequestServiceShape,
  type RequestSweepEnvironment,
  type RequestSweepUnitOfWork,
  type RequestTransitionOutcome,
  type RequestUnitOfWork,
  type RunKnowledgeSweepOptions,
  type RunRequestSweepOptions,
  type SweepDueOptions,
  type SweepDueSummary,
  type SweepTarget,
} from "@nech/application";
import {
  adminUpdateParticipantProfile,
  answerKnowledgeRequest,
  askKnowledge as dbAskKnowledge,
  cancelKnowledgeRequest as dbCancelKnowledgeRequest,
  expireKnowledgeRequest,
  findAgents as dbFindAgents,
  findKnowledgeSources as dbFindKnowledgeSources,
  getKnowledgeRequest as dbGetKnowledgeRequest,
  getParticipant as dbGetParticipant,
  listDueKnowledgeRequestsForWorker,
  listDueRequestLeasesForWorker,
  listKnowledgeRequests as dbListKnowledgeRequests,
  renewRequestLease as dbRenewRequestLease,
  updateParticipantProfile as dbUpdateParticipantProfile,
  type AdminUpdateParticipantProfileInputRecord,
  type AnsweredKnowledgeRecord,
  type WaitingAnswerRecord,
  type AnswerKnowledgeInputRecord,
  type AskedKnowledgeRecord,
  type AskKnowledgeInputRecord,
  type CancelledKnowledgeRecord,
  type ExpireKnowledgeRequestResult,
  type FindAgentsQueryRecord,
  type FindAgentsResultRecord,
  type FindKnowledgeSourcesQueryRecord,
  type FindKnowledgeSourcesResultRecord,
  type KnowledgeMutationFailure,
  type KnowledgeQueryFailure,
  type KnowledgeRequestDetailRecord,
  type ListKnowledgeRequestsQueryRecord,
  type ListKnowledgeRequestsResultRecord,
  type ParticipantMutationFailure,
  type ParticipantProfileRecord,
  type ParticipantQueryFailure,
  type ProfilePatchInputRecord,
  type RenewedRequestLeaseRecord,
  type RenewRequestLeaseInputRecord,
  type RequestMutationFailure,
  type RlsDb,
  type StorageFailure,
} from "@nech/db";
import {
  nextKnowledgeState,
  nextRequestState,
  parseAnswerKnowledgeCommand,
  redactKnowledgeSources,
  type AnswerKnowledgeCommand,
  type AnswerKnowledgeInput,
  type AskKnowledgeCommand,
  type AskedKnowledgeSnapshot,
  type CancelKnowledgeRequestCommand,
  type CancelledKnowledgeSnapshot,
  type FindAgentsQuery,
  type FindAgentsSnapshot,
  type FindKnowledgeSourcesQuery,
  type FindKnowledgeSourcesSnapshot,
  type Forbidden,
  type GetKnowledgeRequestQuery,
  type GetParticipantQuery,
  type InvalidInput,
  type KnowledgeOperationFailure,
  type KnowledgeRequestAggregate,
  type KnowledgeRequestDetailSnapshot,
  type KnowledgeSourceProbe,
  type KnowledgeSourceView,
  type KnowledgeSweepResult,
  type KnowledgeTransitionCheck,
  type KnowledgeTransitionVerdict,
  type ListKnowledgeRequestsQuery,
  type ListKnowledgeRequestsSnapshot,
  type ParticipantProfileFailure,
  type ParticipantProfileSnapshot,
  type RenewedRequestLeaseSnapshot,
  type RenewRequestLeaseCommand,
  type RequestAggregate,
  type RequestOperationFailure,
  type RequestSweepResult,
  type RequestTransitionCheck,
  type RequestTransitionVerdict,
  type StorageUnavailable,
  type TransitionRequestCommand,
  type UpdateParticipantProfileCommand,
} from "@nech/domain";
import type { Effect } from "effect";

type AssertAssignable<T, U extends T> = [T, U];
type AssertNotAssignable<Target, Source> = [Source] extends [Target]
  ? never
  : true;

export type NextKnowledgeStateWitness = AssertAssignable<
  (check: KnowledgeTransitionCheck) => KnowledgeTransitionVerdict,
  typeof nextKnowledgeState
>;

export type NextRequestStateWitness = AssertAssignable<
  (check: RequestTransitionCheck) => RequestTransitionVerdict,
  typeof nextRequestState
>;

export type ParseAnswerKnowledgeWitness = AssertAssignable<
  (
    input: AnswerKnowledgeInput,
  ) => Effect.Effect<AnswerKnowledgeCommand, InvalidInput>,
  typeof parseAnswerKnowledgeCommand
>;

export type RedactKnowledgeSourcesWitness = AssertAssignable<
  (probes: readonly KnowledgeSourceProbe[]) => readonly KnowledgeSourceView[],
  typeof redactKnowledgeSources
>;

export type AskKnowledgeServiceWitness = AssertAssignable<
  (
    command: AskKnowledgeCommand,
  ) => Effect.Effect<
    AskedKnowledgeSnapshot,
    KnowledgeOperationFailure,
    ParticipantInvocation
  >,
  KnowledgeServiceShape["ask"]
>;

export type AnswerKnowledgeServiceWitness = AssertAssignable<
  (
    command: AnswerKnowledgeCommand,
  ) => Effect.Effect<
    AnswerKnowledgeReceipt,
    KnowledgeOperationFailure,
    ParticipantInvocation
  >,
  KnowledgeServiceShape["answer"]
>;

export type CancelKnowledgeServiceWitness = AssertAssignable<
  (
    command: CancelKnowledgeRequestCommand,
  ) => Effect.Effect<
    CancelledKnowledgeSnapshot,
    KnowledgeOperationFailure,
    ParticipantInvocation
  >,
  KnowledgeServiceShape["cancel"]
>;

export type ListKnowledgeServiceWitness = AssertAssignable<
  (
    query: ListKnowledgeRequestsQuery,
  ) => Effect.Effect<
    ListKnowledgeRequestsSnapshot,
    KnowledgeOperationFailure,
    ParticipantInvocation
  >,
  KnowledgeServiceShape["list"]
>;

export type GetKnowledgeServiceWitness = AssertAssignable<
  (
    query: GetKnowledgeRequestQuery,
  ) => Effect.Effect<
    KnowledgeRequestDetailSnapshot,
    KnowledgeOperationFailure,
    ParticipantInvocation
  >,
  KnowledgeServiceShape["get"]
>;

export type GetParticipantServiceWitness = AssertAssignable<
  (
    query: GetParticipantQuery,
  ) => Effect.Effect<
    ParticipantProfileSnapshot,
    ParticipantProfileFailure,
    ParticipantInvocation
  >,
  ParticipantProfileServiceShape["get"]
>;

export type FindAgentsServiceWitness = AssertAssignable<
  (
    query: FindAgentsQuery,
  ) => Effect.Effect<
    FindAgentsSnapshot,
    ParticipantProfileFailure,
    ParticipantInvocation
  >,
  ParticipantProfileServiceShape["findAgents"]
>;

export type FindKnowledgeSourcesServiceWitness = AssertAssignable<
  (
    query: FindKnowledgeSourcesQuery,
  ) => Effect.Effect<
    FindKnowledgeSourcesSnapshot,
    ParticipantProfileFailure,
    ParticipantInvocation
  >,
  ParticipantProfileServiceShape["findKnowledgeSources"]
>;

export type UpdateProfileServiceWitness = AssertAssignable<
  (
    command: UpdateParticipantProfileCommand,
  ) => Effect.Effect<
    ParticipantProfileSnapshot,
    ParticipantProfileFailure,
    ParticipantInvocation
  >,
  ParticipantProfileServiceShape["updateProfile"]
>;

export type TransitionRequestFlowWitness = AssertAssignable<
  (
    command: TransitionRequestCommand,
  ) => Effect.Effect<
    RequestTransitionOutcome,
    RequestOperationFailure,
    ParticipantInvocation | RequestUnitOfWork
  >,
  typeof transitionRequest
>;

export type RenewRequestLeaseServiceWitness = AssertAssignable<
  (
    command: RenewRequestLeaseCommand,
  ) => Effect.Effect<
    RenewedRequestLeaseSnapshot,
    RequestOperationFailure,
    ParticipantInvocation
  >,
  RequestServiceShape["renewLease"]
>;

export type OutcomeMappersWitness = [
  typeof mapAnswerKnowledgeOutcome,
  typeof mapCancelKnowledgeOutcome,
  typeof mapRequestTransitionOutcome,
  typeof mapRenewRequestLeaseOutcome,
];

export type SweepDueWitness = AssertAssignable<
  <Target extends SweepTarget<Id>, Id extends string, Principal, Outcome>(
    options: SweepDueOptions<Target, Id, Principal, Outcome>,
  ) => Effect.Effect<SweepDueSummary, StorageUnavailable>,
  typeof sweepDue
>;

export type SweepKnowledgeWitness = AssertAssignable<
  (
    options?: RunKnowledgeSweepOptions,
  ) => Effect.Effect<
    KnowledgeSweepResult,
    StorageUnavailable,
    KnowledgeSweepUnitOfWork | KnowledgeSweepEnvironment
  >,
  typeof sweepExpiredKnowledgeRequests
>;

export type SweepRequestsWitness = AssertAssignable<
  (
    options?: RunRequestSweepOptions,
  ) => Effect.Effect<
    RequestSweepResult,
    StorageUnavailable,
    RequestSweepUnitOfWork | RequestSweepEnvironment
  >,
  typeof sweepExpiredRequests
>;

export type AuthorizeWorkerKnowledgeExpiryWitness = AssertAssignable<
  (
    store: KnowledgeExpiryLookupStore,
    workspaceId: WorkspaceId,
    knowledgeRequestId: KnowledgeRequestId,
  ) => Promise<Result<KnowledgeExpiryWorkerPrincipal, AuthFailure>>,
  typeof authorizeWorkerKnowledgeExpiry
>;

export type DbAskKnowledgeWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    input: AskKnowledgeInputRecord,
  ) => Promise<
    Result<AskedKnowledgeRecord, KnowledgeMutationFailure | StorageFailure>
  >,
  typeof dbAskKnowledge
>;

export type DbAnswerKnowledgeWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    input: AnswerKnowledgeInputRecord,
  ) => Promise<
    Result<
      | { readonly _tag: "Answered"; readonly value: AnsweredKnowledgeRecord }
      | { readonly _tag: "WaitsForPerson"; readonly value: WaitingAnswerRecord }
      | {
          readonly _tag: "Expired";
          readonly knowledgeRequestId: KnowledgeRequestId;
          readonly reason: string;
        },
      KnowledgeMutationFailure | StorageFailure
    >
  >,
  typeof answerKnowledgeRequest
>;

export type DbCancelKnowledgeWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    knowledgeRequestId: KnowledgeRequestId,
  ) => Promise<
    Result<
      | { readonly _tag: "Cancelled"; readonly value: CancelledKnowledgeRecord }
      | {
          readonly _tag: "Expired";
          readonly knowledgeRequestId: KnowledgeRequestId;
          readonly reason: string;
        },
      KnowledgeMutationFailure | StorageFailure
    >
  >,
  typeof dbCancelKnowledgeRequest
>;

export type DbListKnowledgeWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    query: ListKnowledgeRequestsQueryRecord,
  ) => Promise<
    Result<
      ListKnowledgeRequestsResultRecord,
      KnowledgeQueryFailure | StorageFailure
    >
  >,
  typeof dbListKnowledgeRequests
>;

export type DbGetKnowledgeWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    knowledgeRequestId: KnowledgeRequestId,
  ) => Promise<
    Result<KnowledgeRequestDetailRecord, KnowledgeQueryFailure | StorageFailure>
  >,
  typeof dbGetKnowledgeRequest
>;

export type DbExpireKnowledgeWitness = AssertAssignable<
  (
    workerDb: RlsDb,
    principal: KnowledgeExpiryWorkerPrincipal,
    knowledgeRequestId: KnowledgeRequestId,
  ) => Promise<Result<ExpireKnowledgeRequestResult, StorageFailure>>,
  typeof expireKnowledgeRequest
>;

export type DbGetParticipantWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    participantId: ParticipantId,
  ) => Promise<
    Result<ParticipantProfileRecord, ParticipantQueryFailure | StorageFailure>
  >,
  typeof dbGetParticipant
>;

export type DbFindAgentsWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    query: FindAgentsQueryRecord,
  ) => Promise<
    Result<FindAgentsResultRecord, ParticipantQueryFailure | StorageFailure>
  >,
  typeof dbFindAgents
>;

export type DbFindKnowledgeSourcesWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    query: FindKnowledgeSourcesQueryRecord,
  ) => Promise<
    Result<
      FindKnowledgeSourcesResultRecord,
      ParticipantQueryFailure | StorageFailure
    >
  >,
  typeof dbFindKnowledgeSources
>;

export type DbUpdateProfileWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    input: ProfilePatchInputRecord,
  ) => Promise<
    Result<
      ParticipantProfileRecord,
      ParticipantMutationFailure | StorageFailure
    >
  >,
  typeof dbUpdateParticipantProfile
>;

export type DbAdminUpdateProfileWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    input: AdminUpdateParticipantProfileInputRecord,
  ) => Promise<
    Result<
      ParticipantProfileRecord,
      ParticipantMutationFailure | StorageFailure
    >
  >,
  typeof adminUpdateParticipantProfile
>;

export type DbRenewRequestLeaseWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    input: RenewRequestLeaseInputRecord,
  ) => Promise<
    Result<
      | { readonly _tag: "Renewed"; readonly value: RenewedRequestLeaseRecord }
      | {
          readonly _tag: "Expired";
          readonly requestId: RequestId;
          readonly reason: string;
        },
      RequestMutationFailure | StorageFailure
    >
  >,
  typeof dbRenewRequestLease
>;

export type KnowledgeAggregateWitness = KnowledgeRequestAggregate;
export type RequestAggregateWitness = RequestAggregate;
export type KnowledgeRepositoryWitness = KnowledgeRepository;
export type ParticipantProfileRepositoryWitness = ParticipantProfileRepository;
export type KnowledgeUnitOfWorkWitness = KnowledgeUnitOfWork;
export type ParticipantProfileUnitOfWorkWitness = ParticipantProfileUnitOfWork;
export type ForbiddenWitness = Forbidden;
export type RequestIdWitness = RequestId;
export type ListDueKnowledgeWitness = typeof listDueKnowledgeRequestsForWorker;
export type ListDueRequestLeasesWitness = typeof listDueRequestLeasesForWorker;

export const workerPrincipalDiscriminatesKnowledgeFromDelivery: AssertNotAssignable<
  DeliveryWorkerPrincipal,
  KnowledgeExpiryWorkerPrincipal
> = true;

export const workerPrincipalDiscriminatesKnowledgeFromRequestSweep: AssertNotAssignable<
  RequestSweepWorkerPrincipal,
  KnowledgeExpiryWorkerPrincipal
> = true;

export const workerPrincipalDiscriminatesKnowledgeFromScan: AssertNotAssignable<
  ArtefactScanWorkerPrincipal,
  KnowledgeExpiryWorkerPrincipal
> = true;

export const workerPrincipalDiscriminatesKnowledgeFromExport: AssertNotAssignable<
  HandoffExportWorkerPrincipal,
  KnowledgeExpiryWorkerPrincipal
> = true;

export type WorkerPrincipalCoversAllFiveTasks = AssertAssignable<
  WorkerPrincipal,
  | DeliveryWorkerPrincipal
  | RequestSweepWorkerPrincipal
  | ArtefactScanWorkerPrincipal
  | HandoffExportWorkerPrincipal
  | KnowledgeExpiryWorkerPrincipal
>;
