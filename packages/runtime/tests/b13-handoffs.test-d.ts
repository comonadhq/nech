import type {
  ArtefactScanWorkerPrincipal,
  AuthFailure,
  DeliveryWorkerPrincipal,
  HandoffExportId,
  HandoffExportLookupStore,
  HandoffExportWorkerPrincipal,
  HandoffId,
  ParticipantPrincipal,
  ApprovalExpiryWorkerPrincipal,
  HeldWakeWorkerPrincipal,
  KnowledgeExpiryWorkerPrincipal,
  RequestSweepWorkerPrincipal,
  Result,
  WorkerPrincipal,
  WorkspaceId,
} from "@nech/auth";
import { authorizeWorkerHandoffExport } from "@nech/auth";
import {
  claimAndBuildHandoffExport,
  commitHandoffExport,
  handoffExportPipeline,
  sweepPendingHandoffExports,
  type ArtefactObjectStore,
  type HandoffExportDecision,
  type HandoffExportEnvironment,
  type HandoffExportUnitOfWork,
  type HandoffRepository,
  type RunHandoffExportSweepOptions,
} from "@nech/application";
import {
  adminCancelHandoff,
  claimHandoffExport,
  completeHandoffExport,
  createHandoff,
  getHandoff,
  getHandoffExport,
  listDueHandoffExportsForWorker,
  listHandoffs,
  loadHandoffExportContext,
  requestHandoffExport,
  transitionHandoff,
  type AdminCancelHandoffInputRecord,
  type ClaimHandoffExportResult,
  type CompleteHandoffExportInputRecord,
  type CompleteHandoffExportResult,
  type CreatedHandoffRecord,
  type CreateHandoffInputRecord,
  type GetHandoffResultRecord,
  type HandoffMutationDbFailure,
  type HandoffQueryDbFailure,
  type HandoffExportRecord,
  type ListHandoffsQueryRecord,
  type ListHandoffsResultRecord,
  type LoadHandoffExportContextResult,
  type RequestedHandoffExportRecord,
  type RequestHandoffExportInputRecord,
  type RlsDb,
  type StorageFailure,
  type TransitionedHandoffRecord,
  type TransitionHandoffInputRecord,
} from "@nech/db";
import {
  createDeterministicZip,
  nextHandoffState,
  readDeterministicZip,
  type CreateDeterministicZipOptions,
  type ExportHandoffZipInput,
  type ExportHandoffZipResult,
  type HandoffAggregate,
  type HandoffExportSweepResult,
  type HandoffOperationFailure,
  type HandoffTransitionCheck,
  type HandoffTransitionVerdict,
  type InvalidInput,
  type ReadDeterministicZipOptions,
  type StorageUnavailable,
  type ZipEntryInput,
  type ZipEntryOutput,
  type ZipError,
} from "@nech/domain";
import type { Effect } from "effect";

type AssertAssignable<T, U extends T> = [T, U];
type AssertNotAssignable<Target, Source> = [Source] extends [Target]
  ? never
  : true;

export type NextHandoffStateWitness = AssertAssignable<
  (check: HandoffTransitionCheck) => HandoffTransitionVerdict,
  typeof nextHandoffState
>;

export type CreateDeterministicZipWitness = AssertAssignable<
  (
    entries: readonly ZipEntryInput[],
    options?: CreateDeterministicZipOptions,
  ) => Result<Uint8Array, ZipError>,
  typeof createDeterministicZip
>;

export type ReadDeterministicZipWitness = AssertAssignable<
  (
    archive: Uint8Array,
    options?: ReadDeterministicZipOptions,
  ) => Result<readonly ZipEntryOutput[], ZipError>,
  typeof readDeterministicZip
>;

export type ClaimAndBuildHandoffExportWitness = AssertAssignable<
  (
    input: ExportHandoffZipInput,
  ) => Effect.Effect<
    HandoffExportDecision,
    StorageUnavailable,
    HandoffExportUnitOfWork | ArtefactObjectStore | HandoffExportEnvironment
  >,
  typeof claimAndBuildHandoffExport
>;

export type CommitHandoffExportWitness = AssertAssignable<
  (
    decision: HandoffExportDecision,
  ) => Effect.Effect<
    ExportHandoffZipResult,
    StorageUnavailable,
    HandoffExportUnitOfWork | ArtefactObjectStore
  >,
  typeof commitHandoffExport
>;

export type HandoffExportPipelineWitness = AssertAssignable<
  (
    input: ExportHandoffZipInput,
  ) => Effect.Effect<
    ExportHandoffZipResult,
    StorageUnavailable,
    HandoffExportUnitOfWork | ArtefactObjectStore | HandoffExportEnvironment
  >,
  typeof handoffExportPipeline
>;

export type SweepPendingHandoffExportsWitness = AssertAssignable<
  (
    options?: RunHandoffExportSweepOptions,
  ) => Effect.Effect<
    HandoffExportSweepResult,
    StorageUnavailable,
    HandoffExportUnitOfWork | ArtefactObjectStore | HandoffExportEnvironment
  >,
  typeof sweepPendingHandoffExports
>;

export type DbCreateHandoffWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    input: CreateHandoffInputRecord,
  ) => Promise<
    Result<CreatedHandoffRecord, HandoffMutationDbFailure | StorageFailure>
  >,
  typeof createHandoff
>;

export type DbListHandoffsWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    query: ListHandoffsQueryRecord,
  ) => Promise<
    Result<ListHandoffsResultRecord, HandoffQueryDbFailure | StorageFailure>
  >,
  typeof listHandoffs
>;

export type DbGetHandoffWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    handoffId: HandoffId,
  ) => Promise<
    Result<GetHandoffResultRecord, HandoffQueryDbFailure | StorageFailure>
  >,
  typeof getHandoff
>;

export type DbTransitionHandoffWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    input: TransitionHandoffInputRecord,
  ) => Promise<
    Result<TransitionedHandoffRecord, HandoffMutationDbFailure | StorageFailure>
  >,
  typeof transitionHandoff
>;

export type DbAdminCancelHandoffWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    input: AdminCancelHandoffInputRecord,
  ) => Promise<
    Result<TransitionedHandoffRecord, HandoffMutationDbFailure | StorageFailure>
  >,
  typeof adminCancelHandoff
>;

export type DbRequestHandoffExportWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    input: RequestHandoffExportInputRecord,
  ) => Promise<
    Result<
      RequestedHandoffExportRecord,
      HandoffMutationDbFailure | StorageFailure
    >
  >,
  typeof requestHandoffExport
>;

export type DbGetHandoffExportWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    handoffId: HandoffId,
    exportId: HandoffExportId,
  ) => Promise<
    Result<HandoffExportRecord, HandoffQueryDbFailure | StorageFailure>
  >,
  typeof getHandoffExport
>;

export type DbClaimHandoffExportWitness = AssertAssignable<
  (
    workerDb: RlsDb,
    principal: HandoffExportWorkerPrincipal,
    leaseSeconds: number,
  ) => Promise<Result<ClaimHandoffExportResult, StorageFailure>>,
  typeof claimHandoffExport
>;

export type DbLoadHandoffExportContextWitness = AssertAssignable<
  (
    workerDb: RlsDb,
    principal: HandoffExportWorkerPrincipal,
    leaseToken: string,
  ) => Promise<Result<LoadHandoffExportContextResult, StorageFailure>>,
  typeof loadHandoffExportContext
>;

export type DbCompleteHandoffExportWitness = AssertAssignable<
  (
    workerDb: RlsDb,
    principal: HandoffExportWorkerPrincipal,
    input: CompleteHandoffExportInputRecord,
  ) => Promise<Result<CompleteHandoffExportResult, StorageFailure>>,
  typeof completeHandoffExport
>;

export type AuthorizeWorkerHandoffExportWitness = AssertAssignable<
  (
    store: HandoffExportLookupStore,
    workspaceId: WorkspaceId,
    handoffExportId: HandoffExportId,
  ) => Promise<Result<HandoffExportWorkerPrincipal, AuthFailure>>,
  typeof authorizeWorkerHandoffExport
>;

export type HandoffAggregateWitness = HandoffAggregate;
export type HandoffRepositoryWitness = HandoffRepository;
export type HandoffOperationFailureWitness = HandoffOperationFailure;
export type InvalidInputWitness = InvalidInput;
export type ListDueHandoffExportsWitness =
  typeof listDueHandoffExportsForWorker;

export const workerPrincipalDiscriminatesExportFromDelivery: AssertNotAssignable<
  DeliveryWorkerPrincipal,
  HandoffExportWorkerPrincipal
> = true;

export const workerPrincipalDiscriminatesExportFromRequestSweep: AssertNotAssignable<
  RequestSweepWorkerPrincipal,
  HandoffExportWorkerPrincipal
> = true;

export const workerPrincipalDiscriminatesExportFromScan: AssertNotAssignable<
  ArtefactScanWorkerPrincipal,
  HandoffExportWorkerPrincipal
> = true;

export type WorkerPrincipalCoversAllSevenTasks = AssertAssignable<
  WorkerPrincipal,
  | ApprovalExpiryWorkerPrincipal
  | HeldWakeWorkerPrincipal
  | KnowledgeExpiryWorkerPrincipal
  | DeliveryWorkerPrincipal
  | RequestSweepWorkerPrincipal
  | ArtefactScanWorkerPrincipal
  | HandoffExportWorkerPrincipal
>;
