import type {
  ArtefactId,
  ArtefactScanLookupStore,
  ArtefactScanWorkerPrincipal,
  ArtefactVersionId,
  AuthFailure,
  DeliveryWorkerPrincipal,
  ParticipantPrincipal,
  RequestSweepWorkerPrincipal,
  Result,
  WorkerPrincipal,
  WorkspaceId,
} from "@nech/auth";
import { authorizeWorkerArtefactScan } from "@nech/auth";
import {
  artefactScanPipeline,
  claimAndScanArtefact,
  commitArtefactScan,
  purgeQuarantinedArtefactBlob,
  sweepPendingArtefactScans,
  type ArtefactObjectStore,
  type ArtefactRepository,
  type ArtefactScanEnvironment,
  type ArtefactScanUnitOfWork,
  type MalwareScanner,
  type RunArtefactSweepOptions,
} from "@nech/application";
import {
  adminRevokeArtefact,
  claimArtefactScan,
  completeArtefactScan,
  getArtefact,
  listArtefacts,
  listDueArtefactWorkForWorker,
  lookupQuarantinedBlobForPurge,
  markArtefactStorageDeleted,
  preflightPublishArtefact,
  publishArtefactVersion,
  resolveArtefactDownload,
  revokeArtefact,
  type ArtefactDbFailure,
  type ClaimArtefactScanResult,
  type CompleteArtefactScanInputRecord,
  type CompleteArtefactScanResult,
  type GetArtefactResultRecord,
  type ListArtefactsQueryRecord,
  type ListArtefactsResultRecord,
  type LookupQuarantinedBlobResult,
  type MarkArtefactStorageDeletedResult,
  type PreflightPublishArtefactInputRecord,
  type PreflightPublishArtefactOutcome,
  type PublishedArtefactRecord,
  type PublishArtefactVersionInputRecord,
  type ResolvedArtefactDownloadRecord,
  type RevokeArtefactInputRecord,
  type RevokedArtefactRecord,
  type RlsDb,
  type StorageFailure,
} from "@nech/db";
import {
  nextArtefactScanState,
  type ArtefactAggregate,
  type ArtefactOperationFailure,
  type ArtefactScanCheck,
  type ArtefactScanDecision,
  type ArtefactScanVerdict,
  type ArtefactSweepResult,
  type InvalidInput,
  type ScanArtefactVersionInput,
  type ScanArtefactVersionResult,
  type StorageUnavailable,
} from "@nech/domain";
import type { Effect } from "effect";

type AssertAssignable<T, U extends T> = [T, U];
type AssertNotAssignable<Target, Source> = [Source] extends [Target]
  ? never
  : true;

export type NextArtefactScanStateWitness = AssertAssignable<
  (check: ArtefactScanCheck) => ArtefactScanVerdict,
  typeof nextArtefactScanState
>;

export type ClaimAndScanArtefactWitness = AssertAssignable<
  (
    input: ScanArtefactVersionInput,
  ) => Effect.Effect<
    ArtefactScanDecision,
    StorageUnavailable,
    | ArtefactScanUnitOfWork
    | ArtefactObjectStore
    | MalwareScanner
    | ArtefactScanEnvironment
  >,
  typeof claimAndScanArtefact
>;

export type CommitArtefactScanWitness = AssertAssignable<
  (
    decision: ArtefactScanDecision,
  ) => Effect.Effect<
    ScanArtefactVersionResult,
    StorageUnavailable,
    ArtefactScanUnitOfWork | ArtefactObjectStore
  >,
  typeof commitArtefactScan
>;

export type ArtefactScanPipelineWitness = AssertAssignable<
  (
    input: ScanArtefactVersionInput,
  ) => Effect.Effect<
    ScanArtefactVersionResult,
    StorageUnavailable,
    | ArtefactScanUnitOfWork
    | ArtefactObjectStore
    | MalwareScanner
    | ArtefactScanEnvironment
  >,
  typeof artefactScanPipeline
>;

export type SweepPendingArtefactScansWitness = AssertAssignable<
  (
    options?: RunArtefactSweepOptions,
  ) => Effect.Effect<
    ArtefactSweepResult,
    StorageUnavailable,
    | ArtefactScanUnitOfWork
    | ArtefactObjectStore
    | MalwareScanner
    | ArtefactScanEnvironment
  >,
  typeof sweepPendingArtefactScans
>;

export type PurgeQuarantinedArtefactBlobWitness = AssertAssignable<
  (
    input: ScanArtefactVersionInput,
  ) => Effect.Effect<
    "purged" | "skipped" | "busy",
    StorageUnavailable,
    ArtefactScanUnitOfWork | ArtefactObjectStore
  >,
  typeof purgeQuarantinedArtefactBlob
>;

export type DbPreflightPublishArtefactWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    input: PreflightPublishArtefactInputRecord,
  ) => Promise<
    Result<PreflightPublishArtefactOutcome, ArtefactDbFailure | StorageFailure>
  >,
  typeof preflightPublishArtefact
>;

export type DbPublishArtefactVersionWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    input: PublishArtefactVersionInputRecord,
  ) => Promise<
    Result<PublishedArtefactRecord, ArtefactDbFailure | StorageFailure>
  >,
  typeof publishArtefactVersion
>;

export type DbResolveArtefactDownloadWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    input: {
      readonly artefactId: ArtefactId;
      readonly versionNumber: number | null;
      readonly recordAudit: boolean;
    },
  ) => Promise<
    Result<ResolvedArtefactDownloadRecord, ArtefactDbFailure | StorageFailure>
  >,
  typeof resolveArtefactDownload
>;

export type DbListArtefactsWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    query: ListArtefactsQueryRecord,
  ) => Promise<
    Result<ListArtefactsResultRecord, ArtefactDbFailure | StorageFailure>
  >,
  typeof listArtefacts
>;

export type DbGetArtefactWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    artefactId: ArtefactId,
  ) => Promise<
    Result<GetArtefactResultRecord, ArtefactDbFailure | StorageFailure>
  >,
  typeof getArtefact
>;

export type DbRevokeArtefactWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    input: RevokeArtefactInputRecord,
  ) => Promise<
    Result<RevokedArtefactRecord, ArtefactDbFailure | StorageFailure>
  >,
  typeof revokeArtefact
>;

export type DbAdminRevokeArtefactWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    input: RevokeArtefactInputRecord,
  ) => Promise<
    Result<RevokedArtefactRecord, ArtefactDbFailure | StorageFailure>
  >,
  typeof adminRevokeArtefact
>;

export type DbClaimArtefactScanWitness = AssertAssignable<
  (
    workerDb: RlsDb,
    principal: ArtefactScanWorkerPrincipal,
    leaseSeconds: number,
  ) => Promise<Result<ClaimArtefactScanResult, StorageFailure>>,
  typeof claimArtefactScan
>;

export type DbCompleteArtefactScanWitness = AssertAssignable<
  (
    workerDb: RlsDb,
    principal: ArtefactScanWorkerPrincipal,
    input: CompleteArtefactScanInputRecord,
  ) => Promise<Result<CompleteArtefactScanResult, StorageFailure>>,
  typeof completeArtefactScan
>;

export type DbLookupQuarantinedBlobWitness = AssertAssignable<
  (
    workerDb: RlsDb,
    principal: ArtefactScanWorkerPrincipal,
  ) => Promise<Result<LookupQuarantinedBlobResult, StorageFailure>>,
  typeof lookupQuarantinedBlobForPurge
>;

export type DbMarkArtefactStorageDeletedWitness = AssertAssignable<
  (
    workerDb: RlsDb,
    principal: ArtefactScanWorkerPrincipal,
  ) => Promise<Result<MarkArtefactStorageDeletedResult, StorageFailure>>,
  typeof markArtefactStorageDeleted
>;

export type AuthorizeWorkerArtefactScanWitness = AssertAssignable<
  (
    store: ArtefactScanLookupStore,
    workspaceId: WorkspaceId,
    artefactVersionId: ArtefactVersionId,
  ) => Promise<Result<ArtefactScanWorkerPrincipal, AuthFailure>>,
  typeof authorizeWorkerArtefactScan
>;

export type ArtefactAggregateWitness = ArtefactAggregate;
export type ArtefactRepositoryWitness = ArtefactRepository;
export type ArtefactOperationFailureWitness = ArtefactOperationFailure;
export type InvalidInputWitness = InvalidInput;
export type ListDueArtefactWorkWitness = typeof listDueArtefactWorkForWorker;

export const workerPrincipalDiscriminatesScanFromDelivery: AssertNotAssignable<
  DeliveryWorkerPrincipal,
  ArtefactScanWorkerPrincipal
> = true;

export const workerPrincipalDiscriminatesScanFromRequestSweep: AssertNotAssignable<
  RequestSweepWorkerPrincipal,
  ArtefactScanWorkerPrincipal
> = true;

export type WorkerPrincipalCoversAllThreeTasks = AssertAssignable<
  WorkerPrincipal,
  | DeliveryWorkerPrincipal
  | RequestSweepWorkerPrincipal
  | ArtefactScanWorkerPrincipal
>;
