import {
  computeSha256Hex,
  generateArtefactId,
  generateArtefactVersionId,
  type ArtefactId,
  type ArtefactScanWorkerPrincipal,
  type ArtefactVersionId,
  type ConversationId,
  type IdempotencyKey,
  type MessageId,
  type ParticipantPrincipal,
  type RequestId,
  type UploadAddressId,
  type WorkspaceId,
} from "@nech/auth";
import {
  ARTEFACT_BUCKET,
  ARTEFACT_SCAN_LEASE_SECONDS,
  ARTEFACT_SCAN_SWEEP_BUDGET_MS,
  ARTEFACT_SCAN_SWEEP_PAGE_SIZE,
  ArtefactNotReady,
  ArtefactQuarantined,
  ArtefactRevoked,
  ArtefactScanFailed,
  ArtefactUnavailable,
  canShowAsPicture,
  buildArtefactStorageObjectKey,
  computeArtefactScanRetryDelaySeconds,
  Conflict,
  ConversationUnavailable,
  Forbidden,
  IdempotencyConflict,
  InvalidInput,
  isSafePreviewMimeType,
  LOCAL_MALWARE_SCANNER_ENGINE,
  MAX_ARTEFACT_STORAGE_BYTES,
  MessageUnavailable,
  PayloadTooLarge,
  PICTURE_FORMS,
  RequestUnavailable,
  scanBytesWithLocalScanner,
  StorageUnavailable,
  Unauthenticated,
  type AdminRevokeArtefactCommand,
  type ArtefactContent,
  type ArtefactDueWorkItem,
  type ArtefactNotAPicture,
  type ArtefactPreviewUnavailableReason,
  type ArtefactScanDecision,
  type ArtefactScanResultStatus,
  type ArtefactScanStatus,
  type ArtefactSummarySnapshot,
  type ArtefactSweepResult,
  type ArtefactVersionSnapshot,
  type GetArtefactQuery,
  type GetArtefactSnapshot,
  type ListArtefactsQuery,
  type ListArtefactsSnapshot,
  type MalwareScanInput,
  type MalwareScanOutcome,
  type OnUploadPart,
  type PictureShape,
  type PictureSize,
  type CloseUploadCommand,
  type ClosedUploadSnapshot,
  type CreatedUploadAddressSnapshot,
  type CreateUploadAddressCommand,
  type StartedUploadSnapshot,
  type StartUploadCommand,
  type UploadAddressPlace,
  type PublishArtefactCommand,
  type PublishedArtefactSnapshot,
  type RateLimited,
  type RevokeArtefactCommand,
  type RevokedArtefactSnapshot,
  type ScanArtefactVersionInput,
  type ScanArtefactVersionResult,
  type ViewArtefactQuery,
  type ViewedArtefact,
  type UploadAddressOwner,
  type UploadPart,
} from "@nech/domain";
import { Context, Data, Effect, Layer } from "effect";
import { createCallLimit } from "./call-limit";
import { provesThatNothingWasSaved } from "./commit-proof";
import { ParticipantInvocation } from "./messaging";
import {
  createPictureViews,
  PictureMaker,
  type ShownPicture,
} from "./pictures";
import {
  openStoredFile,
  readStoredText,
  type StoredFileBody,
} from "./stored-file";

export type ArtefactMutationTxFailure =
  | InvalidInput
  | Forbidden
  | ConversationUnavailable
  | RequestUnavailable
  | MessageUnavailable
  | ArtefactUnavailable
  | ArtefactRevoked
  | IdempotencyConflict
  | Conflict
  | StorageUnavailable;

export type ArtefactDownloadTxFailure =
  | InvalidInput
  | Forbidden
  | ArtefactUnavailable
  | ArtefactRevoked
  | ArtefactNotReady
  | ArtefactQuarantined
  | ArtefactScanFailed
  | StorageUnavailable;

export type ArtefactQueryTxFailure =
  InvalidInput | Forbidden | ArtefactUnavailable | StorageUnavailable;

export class ObjectNotFound extends Data.TaggedError("ObjectNotFound")<{
  readonly bucket: string;
  readonly objectKey: string;
}> {}

export class ObjectAlreadyExists extends Data.TaggedError(
  "ObjectAlreadyExists",
)<{
  readonly bucket: string;
  readonly objectKey: string;
}> {}

export class ObjectTooLarge extends Data.TaggedError("ObjectTooLarge")<{
  readonly maxBytes: number;
}> {}

export type ArtefactObjectStoreFailure =
  ObjectNotFound | ObjectAlreadyExists | ObjectTooLarge | StorageUnavailable;

export interface StorageRequestOptions {
  readonly timeoutMs?: number | undefined;
}

export interface ArtefactObjectStoreService {
  readonly openObjectStream?: (
    bucket: string,
    key: string,
    sizeBytes: number,
    signal?: AbortSignal,
  ) => Effect.Effect<ReadableStream<Uint8Array>, StorageUnavailable>;
  readonly ensurePrivateBucket: (
    bucket?: string,
    options?: StorageRequestOptions,
  ) => Effect.Effect<void, StorageUnavailable>;
  readonly putObject: (input: {
    readonly bucket: string;
    readonly objectKey: string;
    readonly bytes: Uint8Array;
    readonly contentType: string;
    readonly timeoutMs?: number | undefined;
  }) => Effect.Effect<
    void,
    ObjectAlreadyExists | ObjectTooLarge | StorageUnavailable
  >;
  readonly getObject: (
    bucket: string,
    objectKey: string,
    maxBytes?: number,
    options?: StorageRequestOptions,
  ) => Effect.Effect<
    { readonly bytes: Uint8Array; readonly contentType: string | null },
    ArtefactObjectStoreFailure
  >;
  readonly deleteObject: (
    bucket: string,
    objectKey: string,
    options?: StorageRequestOptions,
  ) => Effect.Effect<void, StorageUnavailable>;
}

export class ArtefactObjectStore extends Context.Service<
  ArtefactObjectStore,
  ArtefactObjectStoreService
>()("@nech/application/ArtefactObjectStore") {}

export interface MalwareScannerService {
  readonly engine: string;
  readonly scan: (
    input: MalwareScanInput,
  ) => Effect.Effect<MalwareScanOutcome, never>;
}

export class MalwareScanner extends Context.Service<
  MalwareScanner,
  MalwareScannerService
>()("@nech/application/MalwareScanner") {}

export const LocalMalwareScannerLive: Layer.Layer<MalwareScanner> =
  Layer.succeed(MalwareScanner, {
    engine: LOCAL_MALWARE_SCANNER_ENGINE,
    scan: (input) => Effect.sync(() => scanBytesWithLocalScanner(input)),
  });

export interface PreflightPublishArtefactInput {
  readonly conversationId: ConversationId;
  readonly artefactId: ArtefactId | null;
  readonly isNewArtefact: boolean;
  readonly requestId: RequestId | null;
  readonly sourceMessageId: MessageId | null;
  readonly title: string | null;
  readonly description: string | null;
  readonly filename: string;
  readonly declaredMimeType: string;
  readonly detectedMimeType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly idempotencyKey: IdempotencyKey;
  readonly versionId: ArtefactVersionId;
  readonly uploadAddress: UploadAddressPlace | null;
}

export interface PublishArtefactVersionTxInput extends PreflightPublishArtefactInput {
  readonly artefactId: ArtefactId;
  readonly picture: PictureShape | null;
}

export type PreflightPublishOutcome =
  | { readonly _tag: "Ready" }
  | { readonly _tag: "Replayed"; readonly value: PublishedArtefactSnapshot };

export interface ResolvedArtefactDownload {
  readonly artefactId: ArtefactId;
  readonly versionId: ArtefactVersionId;
  readonly versionNumber: number;
  readonly storageBucket: string;
  readonly storageObjectKey: string;
  readonly filename: string;
  readonly declaredMimeType: string;
  readonly detectedMimeType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly picturePoints: number | null;
  readonly uploadAddressOwner?: UploadAddressOwner;
}

export interface GetArtefactMetaSnapshot {
  readonly artefact: ArtefactSummarySnapshot;
  readonly versions: readonly ArtefactVersionSnapshot[];
}

export interface DownloadedArtefactPayload {
  readonly artefactId: ArtefactId;
  readonly versionId: ArtefactVersionId;
  readonly versionNumber: number;
  readonly filename: string;
  readonly detectedMimeType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly body: StoredFileBody;
}

export interface ArtefactRepository {
  readonly preflightPublish: (
    input: PreflightPublishArtefactInput,
  ) => Effect.Effect<PreflightPublishOutcome, ArtefactMutationTxFailure>;
  readonly publishVersion: (
    input: PublishArtefactVersionTxInput,
  ) => Effect.Effect<PublishedArtefactSnapshot, ArtefactMutationTxFailure>;
  readonly createUploadAddress: (
    input: CreateUploadAddressCommand & { readonly tokenHash: string },
  ) => Effect.Effect<CreatedUploadAddressSnapshot, ArtefactMutationTxFailure>;
  readonly takeUploadTry: (
    addressId: UploadAddressId,
  ) => Effect.Effect<true, ArtefactMutationTxFailure>;
  readonly startUpload: (
    input: StartUploadCommand & { readonly tokenHash: string },
  ) => Effect.Effect<StartedUploadSnapshot, ArtefactMutationTxFailure>;
  readonly closeUpload: (
    command: CloseUploadCommand,
  ) => Effect.Effect<ClosedUploadSnapshot, ArtefactMutationTxFailure>;
  readonly resolveDownload: (input: {
    readonly artefactId: ArtefactId;
    readonly versionNumber: number | null;
    readonly recordAudit: boolean;
  }) => Effect.Effect<ResolvedArtefactDownload, ArtefactDownloadTxFailure>;
  readonly resolveHeldFile: (input: {
    readonly pendingAnswerId: string;
    readonly artefactId: ArtefactId;
    readonly versionNumber: number | null;
    readonly recordAudit: boolean;
  }) => Effect.Effect<ResolvedArtefactDownload, ArtefactDownloadTxFailure>;
  readonly listArtefacts: (
    query: ListArtefactsQuery,
  ) => Effect.Effect<ListArtefactsSnapshot, ArtefactQueryTxFailure>;
  readonly getArtefact: (
    artefactId: ArtefactId,
  ) => Effect.Effect<GetArtefactMetaSnapshot, ArtefactQueryTxFailure>;
  readonly revokeArtefact: (
    command: RevokeArtefactCommand,
  ) => Effect.Effect<RevokedArtefactSnapshot, ArtefactMutationTxFailure>;
  readonly adminRevokeArtefact: (
    command: AdminRevokeArtefactCommand,
  ) => Effect.Effect<RevokedArtefactSnapshot, ArtefactMutationTxFailure>;
}

export interface ArtefactUnitOfWorkService {
  readonly transaction: <A, E, R>(
    principal: ParticipantPrincipal,
    run: (repo: ArtefactRepository) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | StorageUnavailable, R>;
}

export class ArtefactUnitOfWork extends Context.Service<
  ArtefactUnitOfWork,
  ArtefactUnitOfWorkService
>()("@nech/application/ArtefactUnitOfWork") {}

export const measurePart =
  (part: UploadPart, onPart: OnUploadPart) =>
  <A, E, R>(work: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.suspend(() => {
      const startedAt = performance.now();
      return Effect.ensuring(
        work,
        Effect.sync(() => onPart(part, performance.now() - startedAt)),
      );
    });

export interface ArtefactServiceShape {
  readonly publish: (
    command: PublishArtefactCommand,
    onPart?: OnUploadPart,
  ) => Effect.Effect<
    PublishedArtefactSnapshot,
    Unauthenticated | ArtefactMutationTxFailure | PayloadTooLarge,
    ParticipantInvocation
  >;
  readonly createUploadAddress: (
    command: CreateUploadAddressCommand,
    tokenHash: string,
  ) => Effect.Effect<
    CreatedUploadAddressSnapshot,
    Unauthenticated | ArtefactMutationTxFailure,
    ParticipantInvocation
  >;
  readonly takeUploadTry: (
    addressId: UploadAddressId,
  ) => Effect.Effect<
    true,
    Unauthenticated | ArtefactMutationTxFailure,
    ParticipantInvocation
  >;
  readonly startUpload: (
    command: StartUploadCommand,
    tokenHash: string,
  ) => Effect.Effect<
    StartedUploadSnapshot,
    Unauthenticated | ArtefactMutationTxFailure,
    ParticipantInvocation
  >;
  readonly closeUpload: (
    command: CloseUploadCommand,
  ) => Effect.Effect<
    ClosedUploadSnapshot,
    Unauthenticated | ArtefactMutationTxFailure,
    ParticipantInvocation
  >;
  readonly list: (
    query: ListArtefactsQuery,
  ) => Effect.Effect<
    ListArtefactsSnapshot,
    Unauthenticated | ArtefactQueryTxFailure,
    ParticipantInvocation
  >;
  readonly get: (
    query: GetArtefactQuery,
  ) => Effect.Effect<
    GetArtefactSnapshot,
    Unauthenticated | ArtefactQueryTxFailure,
    ParticipantInvocation
  >;
  readonly download: (input: {
    readonly artefactId: ArtefactId;
    readonly versionNumber: number | null;
    readonly pendingAnswerId: string | null;
  }) => Effect.Effect<
    DownloadedArtefactPayload,
    Unauthenticated | ArtefactDownloadTxFailure,
    ParticipantInvocation
  >;
  readonly picture: (input: {
    readonly artefactId: ArtefactId;
    readonly versionNumber: number | null;
    readonly pendingAnswerId: string | null;
    readonly size: PictureSize;
    readonly knownTag: string | null;
  }) => Effect.Effect<
    ShownPicture,
    Unauthenticated | ArtefactDownloadTxFailure | ArtefactNotAPicture,
    ParticipantInvocation
  >;
  readonly view: (
    query: ViewArtefactQuery,
  ) => Effect.Effect<
    ViewedArtefact,
    Unauthenticated | ArtefactDownloadTxFailure | RateLimited,
    ParticipantInvocation
  >;
  readonly revoke: (
    command: RevokeArtefactCommand,
  ) => Effect.Effect<
    RevokedArtefactSnapshot,
    Unauthenticated | ArtefactMutationTxFailure,
    ParticipantInvocation
  >;
  readonly adminRevoke: (
    command: AdminRevokeArtefactCommand,
  ) => Effect.Effect<
    RevokedArtefactSnapshot,
    Unauthenticated | ArtefactMutationTxFailure,
    ParticipantInvocation
  >;
}

export class ArtefactService extends Context.Service<
  ArtefactService,
  ArtefactServiceShape
>()("@nech/application/ArtefactService") {}

const VIEWS_OF_ONE_CALLER = { limit: 60, windowMs: 60_000 };

function inWordsForAnAi(
  failure: ArtefactDownloadTxFailure,
): ArtefactDownloadTxFailure {
  switch (failure._tag) {
    case "ArtefactNotReady":
      return new ArtefactNotReady({
        reason:
          "Nech still checks this file for viruses. Try again in some seconds.",
      });
    case "ArtefactQuarantined":
      return new ArtefactQuarantined({
        reason:
          "Nech refused this file after its check, so nobody can open it. Ask the person who shared it for a different file.",
      });
    case "ArtefactScanFailed":
      return new ArtefactScanFailed({
        reason:
          "Nech could not check this file for viruses, so nobody can open it. Ask the person who shared it to upload it again.",
      });
    case "ArtefactRevoked":
      return new ArtefactRevoked({
        reason: "Somebody took this file back, so nobody can open it.",
      });
    case "ArtefactUnavailable":
      return new ArtefactUnavailable({
        reason:
          "This file does not exist, or it is not in the part of the chat that you can read.",
      });
    case "InvalidInput":
    case "Forbidden":
    case "StorageUnavailable":
      return failure;
    default: {
      const unhandled: never = failure;
      return unhandled;
    }
  }
}

function mapDownloadFailureToPreviewReason(
  error: ArtefactDownloadTxFailure,
): ArtefactPreviewUnavailableReason | null {
  switch (error._tag) {
    case "ArtefactRevoked":
      return "revoked";
    case "ArtefactNotReady":
      return "not_ready";
    case "ArtefactQuarantined":
      return "quarantined";
    case "ArtefactScanFailed":
      return "scan_failed";
    case "StorageUnavailable":
      return "storage_unavailable";
    case "InvalidInput":
    case "Forbidden":
    case "ArtefactUnavailable":
      return null;
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

export const ArtefactServiceLive: Layer.Layer<
  ArtefactService,
  never,
  ArtefactUnitOfWork | ArtefactObjectStore | PictureMaker
> = Layer.effect(
  ArtefactService,
  Effect.gen(function* () {
    const uow = yield* ArtefactUnitOfWork;
    const objectStore = yield* ArtefactObjectStore;
    const pictures = createPictureViews(objectStore, yield* PictureMaker);
    const limitViews = createCallLimit(VIEWS_OF_ONE_CALLER);
    let bucketEnsured = false;

    const resolveForReader = (
      principal: ParticipantPrincipal,
      {
        artefactId,
        versionNumber,
        pendingAnswerId,
      }: {
        readonly artefactId: ArtefactId;
        readonly versionNumber: number | null;
        readonly pendingAnswerId: string | null;
      },
      recordAudit: boolean,
    ) => {
      if (pendingAnswerId === null) {
        return uow.transaction(principal, (repo) =>
          repo.resolveDownload({ artefactId, versionNumber, recordAudit }),
        );
      }
      return principal.kind === "human"
        ? uow.transaction(principal, (repo) =>
            repo.resolveHeldFile({
              pendingAnswerId,
              artefactId,
              versionNumber,
              recordAudit,
            }),
          )
        : Effect.fail(
            new Forbidden({ reason: "human participant session required" }),
          );
    };

    const ensureBucketReady = (): Effect.Effect<void, StorageUnavailable> =>
      Effect.suspend(() => {
        if (bucketEnsured) return Effect.void;
        return objectStore.ensurePrivateBucket(ARTEFACT_BUCKET).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              bucketEnsured = true;
            }),
          ),
        );
      });

    const cleanupOrphanBestEffort = (
      objectKey: string,
    ): Effect.Effect<void, never> =>
      objectStore
        .deleteObject(ARTEFACT_BUCKET, objectKey)
        .pipe(Effect.catch(() => Effect.void));

    return {
      publish: (command, onPart = () => {}) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          if (!principal.scopes.includes("artefacts:write")) {
            return yield* Effect.fail(
              new Forbidden({ reason: "missing artefacts:write scope" }),
            );
          }

          const versionId = generateArtefactVersionId();
          const preflight = yield* measurePart(
            "rights",
            onPart,
          )(
            uow.transaction(principal, (repo) =>
              repo.preflightPublish({
                conversationId: command.conversationId,
                artefactId: command.artefactId,
                isNewArtefact: command.isNewArtefact,
                requestId: command.requestId,
                sourceMessageId: command.sourceMessageId,
                title: command.title,
                description: command.description,
                filename: command.filename,
                declaredMimeType: command.declaredMimeType,
                detectedMimeType: command.detectedMimeType,
                sizeBytes: command.sizeBytes,
                sha256: command.sha256,
                idempotencyKey: command.idempotencyKey,
                versionId,
                uploadAddress: command.uploadAddress,
              }),
            ),
          );
          if (preflight._tag === "Replayed") {
            return preflight.value;
          }

          const artefactId =
            command.uploadAddress?.artefactId ??
            (command.isNewArtefact || command.artefactId === null
              ? generateArtefactId()
              : command.artefactId);
          const objectKey = buildArtefactStorageObjectKey(
            principal.workspaceId,
            artefactId,
            versionId,
          );

          yield* ensureBucketReady();

          return yield* Effect.uninterruptible(
            Effect.gen(function* () {
              yield* objectStore
                .putObject({
                  bucket: ARTEFACT_BUCKET,
                  objectKey,
                  bytes: command.bytes,
                  contentType: command.detectedMimeType,
                })
                .pipe(
                  measurePart("storage", onPart),
                  Effect.tapError((error) =>
                    error._tag === "StorageUnavailable"
                      ? cleanupOrphanBestEffort(objectKey)
                      : Effect.void,
                  ),
                  Effect.tapDefect(() => cleanupOrphanBestEffort(objectKey)),
                  Effect.mapError((error) => {
                    switch (error._tag) {
                      case "ObjectTooLarge":
                        return new PayloadTooLarge({
                          reason: `artefact content exceeds ${error.maxBytes} byte limit`,
                          maxBytes: error.maxBytes,
                        });
                      case "ObjectAlreadyExists":
                        return new StorageUnavailable({
                          reason: "generated storage key already exists",
                        });
                      case "StorageUnavailable":
                        return error;
                      default: {
                        const unhandled: never = error;
                        return unhandled;
                      }
                    }
                  }),
                );

              const published = yield* uow
                .transaction(principal, (repo) =>
                  repo.publishVersion({
                    conversationId: command.conversationId,
                    artefactId,
                    isNewArtefact: command.isNewArtefact,
                    versionId,
                    requestId: command.requestId,
                    sourceMessageId: command.sourceMessageId,
                    title: command.title,
                    description: command.description,
                    filename: command.filename,
                    declaredMimeType: command.declaredMimeType,
                    detectedMimeType: command.detectedMimeType,
                    sizeBytes: command.sizeBytes,
                    sha256: command.sha256,
                    picture: command.picture,
                    idempotencyKey: command.idempotencyKey,
                    uploadAddress: command.uploadAddress,
                  }),
                )
                .pipe(
                  measurePart("transaction", onPart),
                  Effect.onError((cause) =>
                    provesThatNothingWasSaved(cause)
                      ? cleanupOrphanBestEffort(objectKey)
                      : Effect.void,
                  ),
                );

              if (published.replayed && published.version.id !== versionId) {
                yield* cleanupOrphanBestEffort(objectKey);
              }

              return published;
            }),
          );
        }),

      createUploadAddress: (command, tokenHash) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          return yield* uow.transaction(principal, (repo) =>
            repo.createUploadAddress({ ...command, tokenHash }),
          );
        }),

      takeUploadTry: (addressId) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          return yield* uow.transaction(principal, (repo) =>
            repo.takeUploadTry(addressId),
          );
        }),

      startUpload: (command, tokenHash) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          return yield* uow.transaction(principal, (repo) =>
            repo.startUpload({ ...command, tokenHash }),
          );
        }),

      closeUpload: (command) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          return yield* uow.transaction(principal, (repo) =>
            repo.closeUpload(command),
          );
        }),

      list: (query) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          if (!principal.scopes.includes("artefacts:read")) {
            return yield* Effect.fail(
              new Forbidden({ reason: "missing artefacts:read scope" }),
            );
          }
          return yield* uow.transaction(principal, (repo) =>
            repo.listArtefacts(query),
          );
        }),

      get: (query) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          if (!principal.scopes.includes("artefacts:read")) {
            return yield* Effect.fail(
              new Forbidden({ reason: "missing artefacts:read scope" }),
            );
          }
          const meta = yield* uow.transaction(principal, (repo) =>
            repo.getArtefact(query.artefactId),
          );

          const requestedVersion =
            query.versionNumber !== null
              ? meta.versions.find(
                  (v) => v.versionNumber === query.versionNumber,
                )
              : undefined;
          if (query.versionNumber !== null && requestedVersion === undefined) {
            return yield* Effect.fail(
              new ArtefactUnavailable({
                reason: "artefact version is unavailable",
              }),
            );
          }

          if (!query.includeContent) {
            return {
              artefact: meta.artefact,
              versions: meta.versions,
              content: null,
              contentEncoding: null,
              contentTruncated: false,
              contentVersionNumber: null,
              previewUnavailableReason: null,
            };
          }

          const targetVersion =
            requestedVersion ??
            meta.versions.find(
              (v) => v.versionNumber === meta.artefact.latestVersionNumber,
            );
          if (targetVersion === undefined) {
            return yield* Effect.fail(
              new ArtefactUnavailable({
                reason: "artefact version is unavailable",
              }),
            );
          }

          const unavailablePreview = (
            reason: ArtefactPreviewUnavailableReason,
          ): GetArtefactSnapshot => ({
            artefact: meta.artefact,
            versions: meta.versions,
            content: null,
            contentEncoding: null,
            contentTruncated: false,
            contentVersionNumber: targetVersion.versionNumber,
            previewUnavailableReason: reason,
            ...((reason === "not_ready" || reason === "unsupported_mime") &&
            targetVersion.picture !== undefined
              ? { picture: targetVersion.picture }
              : {}),
          });

          if (
            meta.artefact.revokedAt !== null ||
            targetVersion.revokedAt !== null
          ) {
            return unavailablePreview("revoked");
          }
          if (
            targetVersion.scanStatus === "pending" ||
            targetVersion.scanStatus === "scanning"
          ) {
            return unavailablePreview("not_ready");
          }
          if (targetVersion.scanStatus === "quarantined") {
            return unavailablePreview("quarantined");
          }
          if (targetVersion.scanStatus === "scan_failed") {
            return unavailablePreview("scan_failed");
          }
          if (!isSafePreviewMimeType(targetVersion.detectedMimeType)) {
            return unavailablePreview("unsupported_mime");
          }

          const resolvedResult = yield* Effect.result(
            uow.transaction(principal, (repo) =>
              repo.resolveDownload({
                artefactId: query.artefactId,
                versionNumber: targetVersion.versionNumber,
                recordAudit: true,
              }),
            ),
          );
          if (resolvedResult._tag === "Failure") {
            const mapped = mapDownloadFailureToPreviewReason(
              resolvedResult.failure,
            );
            if (mapped !== null) {
              return unavailablePreview(mapped);
            }
            const err = resolvedResult.failure;
            if (
              err._tag === "InvalidInput" ||
              err._tag === "Forbidden" ||
              err._tag === "ArtefactUnavailable"
            ) {
              return yield* Effect.fail(err);
            }
            return unavailablePreview("storage_unavailable");
          }

          const resolved = resolvedResult.success;
          const read = yield* Effect.result(
            readStoredText(objectStore, resolved),
          );
          if (read._tag === "Failure") {
            return unavailablePreview("storage_unavailable");
          }
          const stored = read.success;
          switch (stored._tag) {
            case "Changed":
              return unavailablePreview("integrity_mismatch");
            case "NotUtf8":
              return unavailablePreview("invalid_utf8");
            case "Text":
              return {
                artefact: meta.artefact,
                versions: meta.versions,
                content: stored.text,
                contentEncoding: "utf8",
                contentTruncated: stored.truncated,
                contentVersionNumber: resolved.versionNumber,
                previewUnavailableReason: null,
              };
            default: {
              const unhandled: never = stored;
              return unhandled;
            }
          }
        }),

      download: (input) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          if (!principal.scopes.includes("artefacts:read")) {
            return yield* Effect.fail(
              new Forbidden({ reason: "missing artefacts:read scope" }),
            );
          }

          const resolved = yield* resolveForReader(principal, input, true);

          const body = yield* openStoredFile(objectStore, resolved);
          return {
            artefactId: resolved.artefactId,
            versionId: resolved.versionId,
            versionNumber: resolved.versionNumber,
            filename: resolved.filename,
            detectedMimeType: resolved.detectedMimeType,
            sizeBytes: resolved.sizeBytes,
            sha256: resolved.sha256,
            body,
          };
        }),

      picture: (input) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          if (!principal.scopes.includes("artefacts:read")) {
            return yield* Effect.fail(
              new Forbidden({ reason: "missing artefacts:read scope" }),
            );
          }
          const resolved = yield* resolveForReader(principal, input, false);
          return yield* pictures.show({
            workspaceId: principal.workspaceId,
            resolved,
            form: PICTURE_FORMS[input.size],
            knownTag: input.knownTag,
          });
        }),

      view: (query) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          if (!principal.scopes.includes("artefacts:read")) {
            return yield* Effect.fail(
              new Forbidden({ reason: "missing artefacts:read scope" }),
            );
          }
          yield* limitViews(principal.participantId);
          const resolved = yield* uow
            .transaction(principal, (repo) =>
              repo.resolveDownload({
                artefactId: query.artefactId,
                versionNumber: query.versionNumber,
                recordAudit: true,
              }),
            )
            .pipe(Effect.mapError(inWordsForAnAi));
          const readContent = (): Effect.Effect<ArtefactContent> => {
            if (canShowAsPicture(resolved.detectedMimeType)) {
              return pictures
                .copy({
                  workspaceId: principal.workspaceId,
                  resolved,
                  form: PICTURE_FORMS[
                    query.detail === "high" ? "aiHigh" : "ai"
                  ],
                })
                .pipe(
                  Effect.map(({ bytes }): ArtefactContent => ({
                    _tag: "Picture",
                    bytes,
                    detail: query.detail,
                  })),
                  Effect.catchTags({
                    ArtefactNotAPicture: () =>
                      Effect.succeed<ArtefactContent>({
                        _tag: "UnreadablePicture",
                      }),
                    StorageUnavailable: () =>
                      Effect.succeed<ArtefactContent>({ _tag: "NotNow" }),
                  }),
                );
            }
            return isSafePreviewMimeType(resolved.detectedMimeType)
              ? readStoredText(objectStore, resolved).pipe(
                  Effect.map((stored): ArtefactContent => {
                    switch (stored._tag) {
                      case "Text":
                        return stored;
                      case "NotUtf8":
                        return { _tag: "UnreadableText" };
                      case "Changed":
                        return { _tag: "NotNow" };
                      default: {
                        const unhandled: never = stored;
                        return unhandled;
                      }
                    }
                  }),
                  Effect.catchTags({
                    StorageUnavailable: () =>
                      Effect.succeed<ArtefactContent>({ _tag: "NotNow" }),
                  }),
                )
              : Effect.succeed({ _tag: "OtherType" });
          };
          return {
            filename: resolved.filename,
            versionNumber: resolved.versionNumber,
            detectedMimeType: resolved.detectedMimeType,
            sizeBytes: resolved.sizeBytes,
            ...(resolved.uploadAddressOwner === undefined
              ? {}
              : { uploadAddressOwner: resolved.uploadAddressOwner }),
            content: yield* readContent(),
          };
        }),

      revoke: (command) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          if (!principal.scopes.includes("artefacts:write")) {
            return yield* Effect.fail(
              new Forbidden({ reason: "missing artefacts:write scope" }),
            );
          }
          return yield* uow.transaction(principal, (repo) =>
            repo.revokeArtefact(command),
          );
        }),

      adminRevoke: (command) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          return yield* uow.transaction(principal, (repo) =>
            repo.adminRevokeArtefact(command),
          );
        }),
    };
  }),
);

export interface ClaimedArtefactScan {
  readonly artefactId: ArtefactId;
  readonly versionNumber: number;
  readonly storageBucket: string;
  readonly storageObjectKey: string;
  readonly filename: string;
  readonly declaredMimeType: string;
  readonly detectedMimeType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly scanLeaseToken: string;
  readonly scanAttempt: number;
}

export type ClaimArtefactScanOutcome =
  | { readonly kind: "claimed"; readonly claim: ClaimedArtefactScan }
  | {
      readonly kind:
        | "already_terminal"
        | "not_due"
        | "busy"
        | "not_found"
        | "exhausted"
        | "forbidden";
    };

export interface CompleteArtefactScanCommand {
  readonly artefactVersionId: ArtefactVersionId;
  readonly leaseToken: string;
  readonly resultStatus: ArtefactScanResultStatus;
  readonly scanEngine: string;
  readonly scanVerdict: string;
  readonly retryDelaySeconds: number;
}

export interface CompleteArtefactScanOutcome {
  readonly kind:
    "committed" | "requeued" | "stale_lease" | "not_found" | "invalid_input";
  readonly scanStatus: ArtefactScanStatus | null;
  readonly scanAttempt: number | null;
}

export type LookupQuarantinedBlobOutcome =
  | {
      readonly kind: "ready";
      readonly storageBucket: string;
      readonly storageObjectKey: string;
    }
  | {
      readonly kind:
        | "busy"
        | "not_found"
        | "not_quarantined"
        | "already_deleted"
        | "forbidden";
    };

export type MarkArtefactStorageDeletedOutcome =
  | { readonly kind: "marked"; readonly storageDeletedAt: Date }
  | { readonly kind: "already_deleted"; readonly storageDeletedAt: Date }
  | { readonly kind: "busy" | "not_found" | "not_quarantined" | "forbidden" };

export interface ListDueArtefactWorkPageInput {
  readonly afterDueAt?: string | undefined;
  readonly afterId?: ArtefactVersionId | undefined;
  readonly limit: number;
}

export interface ArtefactScanUnitOfWorkService {
  readonly listDueWork: (
    input: ListDueArtefactWorkPageInput,
  ) => Effect.Effect<readonly ArtefactDueWorkItem[], StorageUnavailable>;
  readonly authorizeWorkerArtefactScan: (
    workspaceId: WorkspaceId,
    artefactVersionId: ArtefactVersionId,
  ) => Effect.Effect<
    ArtefactScanWorkerPrincipal,
    Forbidden | StorageUnavailable
  >;
  readonly claimArtefactScan: (
    principal: ArtefactScanWorkerPrincipal,
    leaseSeconds: number,
  ) => Effect.Effect<ClaimArtefactScanOutcome, StorageUnavailable>;
  readonly completeArtefactScan: (
    principal: ArtefactScanWorkerPrincipal,
    command: CompleteArtefactScanCommand,
  ) => Effect.Effect<CompleteArtefactScanOutcome, StorageUnavailable>;
  readonly lookupQuarantinedBlobForPurge: (
    principal: ArtefactScanWorkerPrincipal,
  ) => Effect.Effect<LookupQuarantinedBlobOutcome, StorageUnavailable>;
  readonly markArtefactStorageDeleted: (
    principal: ArtefactScanWorkerPrincipal,
  ) => Effect.Effect<MarkArtefactStorageDeletedOutcome, StorageUnavailable>;
}

export class ArtefactScanUnitOfWork extends Context.Service<
  ArtefactScanUnitOfWork,
  ArtefactScanUnitOfWorkService
>()("@nech/application/ArtefactScanUnitOfWork") {}

export interface ArtefactScanEnvironmentService {
  readonly missingObject?: "retry" | "fail";
  readonly nowMs: () => number;
  readonly leaseSeconds: number;
  readonly defaultPageSize: number;
  readonly defaultBudgetMs: number;
}

export class ArtefactScanEnvironment extends Context.Service<
  ArtefactScanEnvironment,
  ArtefactScanEnvironmentService
>()("@nech/application/ArtefactScanEnvironment") {}

export const DEFAULT_ARTEFACT_SCAN_ENVIRONMENT: ArtefactScanEnvironmentService =
  {
    nowMs: () => Date.now(),
    leaseSeconds: ARTEFACT_SCAN_LEASE_SECONDS,
    defaultPageSize: ARTEFACT_SCAN_SWEEP_PAGE_SIZE,
    defaultBudgetMs: ARTEFACT_SCAN_SWEEP_BUDGET_MS,
  };

export function claimAndScanArtefact(
  input: ScanArtefactVersionInput,
): Effect.Effect<
  ArtefactScanDecision,
  StorageUnavailable,
  | ArtefactScanUnitOfWork
  | ArtefactObjectStore
  | MalwareScanner
  | ArtefactScanEnvironment
> {
  return Effect.gen(function* () {
    const uow = yield* ArtefactScanUnitOfWork;
    const objectStore = yield* ArtefactObjectStore;
    const scanner = yield* MalwareScanner;
    const env = yield* ArtefactScanEnvironment;

    const authResult = yield* Effect.result(
      uow.authorizeWorkerArtefactScan(
        input.workspaceId,
        input.artefactVersionId,
      ),
    );
    if (authResult._tag === "Failure") {
      if (authResult.failure._tag === "Forbidden") {
        return { kind: "noop", outcome: "not_found" } as const;
      }
      return yield* Effect.fail(authResult.failure);
    }

    const claimed = yield* uow.claimArtefactScan(
      authResult.success,
      env.leaseSeconds,
    );
    if (claimed.kind !== "claimed") {
      return {
        kind: "noop",
        outcome: claimed.kind === "forbidden" ? "not_found" : claimed.kind,
      } as const;
    }

    const claim = claimed.claim;
    const retryDelaySeconds = computeArtefactScanRetryDelaySeconds(
      claim.scanAttempt,
    );

    const fetched = yield* Effect.result(
      objectStore.getObject(
        claim.storageBucket,
        claim.storageObjectKey,
        MAX_ARTEFACT_STORAGE_BYTES,
      ),
    );
    if (fetched._tag === "Failure") {
      switch (fetched.failure._tag) {
        case "ObjectTooLarge":
          return {
            kind: "commit",
            workspaceId: input.workspaceId,
            artefactVersionId: input.artefactVersionId,
            leaseToken: claim.scanLeaseToken,
            storageBucket: claim.storageBucket,
            storageObjectKey: claim.storageObjectKey,
            resultStatus: "scan_failed",
            scanEngine: scanner.engine,
            scanVerdict: "OBJECT_EXCEEDS_SCAN_LIMIT",
            retryDelaySeconds,
          } as const;
        case "ObjectNotFound":
          return {
            kind: "commit",
            workspaceId: input.workspaceId,
            artefactVersionId: input.artefactVersionId,
            leaseToken: claim.scanLeaseToken,
            storageBucket: claim.storageBucket,
            storageObjectKey: claim.storageObjectKey,
            resultStatus:
              env.missingObject === "fail" ? "scan_failed" : "retry",
            scanEngine: scanner.engine,
            scanVerdict:
              env.missingObject === "fail"
                ? "RESTORE_BLOB_MISSING"
                : "STORAGE_OBJECT_NOT_FOUND",
            retryDelaySeconds,
          } as const;
        case "ObjectAlreadyExists":
        case "StorageUnavailable":
          return {
            kind: "commit",
            workspaceId: input.workspaceId,
            artefactVersionId: input.artefactVersionId,
            leaseToken: claim.scanLeaseToken,
            storageBucket: claim.storageBucket,
            storageObjectKey: claim.storageObjectKey,
            resultStatus: "retry",
            scanEngine: scanner.engine,
            scanVerdict: "STORAGE_TRANSIENT_UNAVAILABLE",
            retryDelaySeconds,
          } as const;
        default: {
          const unhandled: never = fetched.failure;
          return unhandled;
        }
      }
    }

    const bytes = fetched.success.bytes;
    if (
      bytes.length !== claim.sizeBytes ||
      computeSha256Hex(bytes) !== claim.sha256
    ) {
      return {
        kind: "commit",
        workspaceId: input.workspaceId,
        artefactVersionId: input.artefactVersionId,
        leaseToken: claim.scanLeaseToken,
        storageBucket: claim.storageBucket,
        storageObjectKey: claim.storageObjectKey,
        resultStatus: "scan_failed",
        scanEngine: scanner.engine,
        scanVerdict: "SHA256_MISMATCH",
        retryDelaySeconds,
      } as const;
    }

    const scanOutcome = yield* scanner.scan({
      bytes,
      filename: claim.filename,
      declaredMimeType: claim.declaredMimeType,
      detectedMimeType: claim.detectedMimeType,
    });

    return {
      kind: "commit",
      workspaceId: input.workspaceId,
      artefactVersionId: input.artefactVersionId,
      leaseToken: claim.scanLeaseToken,
      storageBucket: claim.storageBucket,
      storageObjectKey: claim.storageObjectKey,
      resultStatus: scanOutcome.kind,
      scanEngine: scanOutcome.engine,
      scanVerdict: scanOutcome.verdict,
      retryDelaySeconds,
    } as const;
  });
}

export function commitArtefactScan(
  decision: ArtefactScanDecision,
): Effect.Effect<
  ScanArtefactVersionResult,
  StorageUnavailable,
  ArtefactScanUnitOfWork | ArtefactObjectStore
> {
  return Effect.gen(function* () {
    if (decision.kind === "noop") {
      return {
        outcome: decision.outcome,
        scanStatus: null,
        purgedQuarantinedBlob: false,
      };
    }

    const uow = yield* ArtefactScanUnitOfWork;
    const objectStore = yield* ArtefactObjectStore;

    const authResult = yield* Effect.result(
      uow.authorizeWorkerArtefactScan(
        decision.workspaceId,
        decision.artefactVersionId,
      ),
    );
    if (authResult._tag === "Failure") {
      if (authResult.failure._tag === "Forbidden") {
        return {
          outcome: "not_found",
          scanStatus: null,
          purgedQuarantinedBlob: false,
        };
      }
      return yield* Effect.fail(authResult.failure);
    }

    const principal = authResult.success;
    const sanitizedEngine =
      decision.scanEngine.trim().slice(0, 64) || "unknown-scanner";
    const sanitizedVerdict =
      decision.scanVerdict.trim().slice(0, 500) || "unspecified";
    const completed = yield* uow.completeArtefactScan(principal, {
      artefactVersionId: decision.artefactVersionId,
      leaseToken: decision.leaseToken,
      resultStatus: decision.resultStatus,
      scanEngine: sanitizedEngine,
      scanVerdict: sanitizedVerdict,
      retryDelaySeconds: decision.retryDelaySeconds,
    });

    if (completed.kind === "invalid_input") {
      return yield* Effect.fail(
        new StorageUnavailable({
          reason: "complete_artefact_scan rejected scan completion payload",
        }),
      );
    }
    if (completed.kind === "not_found") {
      return {
        outcome: "not_found",
        scanStatus: completed.scanStatus,
        purgedQuarantinedBlob: false,
      };
    }

    let purgedQuarantinedBlob = false;
    if (
      completed.kind === "committed" &&
      completed.scanStatus === "quarantined"
    ) {
      const deleted = yield* Effect.result(
        objectStore.deleteObject(
          decision.storageBucket,
          decision.storageObjectKey,
        ),
      );
      if (deleted._tag === "Success") {
        const marked = yield* Effect.result(
          uow.markArtefactStorageDeleted(principal),
        );
        if (
          marked._tag === "Success" &&
          (marked.success.kind === "marked" ||
            marked.success.kind === "already_deleted")
        ) {
          purgedQuarantinedBlob = true;
        }
      }
    }

    return {
      outcome: completed.kind,
      scanStatus: completed.scanStatus,
      purgedQuarantinedBlob,
    };
  });
}

export function artefactScanPipeline(
  input: ScanArtefactVersionInput,
): Effect.Effect<
  ScanArtefactVersionResult,
  StorageUnavailable,
  | ArtefactScanUnitOfWork
  | ArtefactObjectStore
  | MalwareScanner
  | ArtefactScanEnvironment
> {
  return claimAndScanArtefact(input).pipe(Effect.flatMap(commitArtefactScan));
}

export function purgeQuarantinedArtefactBlob(
  input: ScanArtefactVersionInput,
): Effect.Effect<
  "purged" | "busy" | "skipped",
  StorageUnavailable,
  ArtefactScanUnitOfWork | ArtefactObjectStore
> {
  return Effect.gen(function* () {
    const uow = yield* ArtefactScanUnitOfWork;
    const objectStore = yield* ArtefactObjectStore;

    const authResult = yield* Effect.result(
      uow.authorizeWorkerArtefactScan(
        input.workspaceId,
        input.artefactVersionId,
      ),
    );
    if (authResult._tag === "Failure") {
      if (authResult.failure._tag === "Forbidden") {
        return "skipped";
      }
      return yield* Effect.fail(authResult.failure);
    }

    const principal = authResult.success;
    const lookup = yield* uow.lookupQuarantinedBlobForPurge(principal);
    if (lookup.kind === "busy") return "busy";
    if (lookup.kind !== "ready") return "skipped";

    yield* objectStore.deleteObject(
      lookup.storageBucket,
      lookup.storageObjectKey,
    );
    const marked = yield* uow.markArtefactStorageDeleted(principal);
    if (marked.kind === "marked" || marked.kind === "already_deleted") {
      return "purged";
    }
    if (marked.kind === "busy") return "busy";
    return "skipped";
  });
}

export interface RunArtefactSweepOptions {
  readonly pageSize?: number | undefined;
  readonly budgetMs?: number | undefined;
  readonly deadlineMs?: number | undefined;
  readonly onTargetError?:
    | ((target: ArtefactDueWorkItem, error: StorageUnavailable) => void)
    | undefined;
}

export function sweepPendingArtefactScans(
  options?: RunArtefactSweepOptions,
): Effect.Effect<
  ArtefactSweepResult,
  StorageUnavailable,
  | ArtefactScanUnitOfWork
  | ArtefactObjectStore
  | MalwareScanner
  | ArtefactScanEnvironment
> {
  return Effect.gen(function* () {
    const uow = yield* ArtefactScanUnitOfWork;
    const env = yield* ArtefactScanEnvironment;
    const pageSize = options?.pageSize ?? env.defaultPageSize;
    const budgetMs = options?.budgetMs ?? env.defaultBudgetMs;
    const deadlineMs = options?.deadlineMs ?? env.nowMs() + budgetMs;

    let scanned = 0;
    let clean = 0;
    let quarantined = 0;
    let scanFailed = 0;
    let requeued = 0;
    let purged = 0;
    let busy = 0;
    let skipped = 0;
    let stoppedBy: "drained" | "deadline" = "drained";
    let afterDueAt: string | undefined;
    let afterId: ArtefactVersionId | undefined;

    while (true) {
      if (env.nowMs() >= deadlineMs) {
        stoppedBy = "deadline";
        break;
      }

      const page = yield* uow.listDueWork({
        ...(afterDueAt !== undefined && afterId !== undefined
          ? { afterDueAt, afterId }
          : {}),
        limit: pageSize,
      });
      if (page.length === 0) {
        stoppedBy = "drained";
        break;
      }

      for (const target of page) {
        if (env.nowMs() >= deadlineMs) {
          stoppedBy = "deadline";
          break;
        }
        scanned += 1;
        if (target.workKind === "purge") {
          const purgeResult = yield* Effect.result(
            purgeQuarantinedArtefactBlob({
              workspaceId: target.workspaceId,
              artefactVersionId: target.artefactVersionId,
            }),
          );
          if (purgeResult._tag === "Failure") {
            options?.onTargetError?.(target, purgeResult.failure);
            continue;
          }
          if (purgeResult.success === "purged") {
            purged += 1;
          } else if (purgeResult.success === "busy") {
            busy += 1;
          } else {
            skipped += 1;
          }
          continue;
        }

        const scanResult = yield* Effect.result(
          artefactScanPipeline({
            workspaceId: target.workspaceId,
            artefactVersionId: target.artefactVersionId,
          }),
        );
        if (scanResult._tag === "Failure") {
          options?.onTargetError?.(target, scanResult.failure);
          continue;
        }
        const res = scanResult.success;
        if (res.purgedQuarantinedBlob) {
          purged += 1;
        }
        switch (res.outcome) {
          case "committed":
            if (res.scanStatus === "clean") clean += 1;
            else if (res.scanStatus === "quarantined") quarantined += 1;
            else if (res.scanStatus === "scan_failed") scanFailed += 1;
            break;
          case "exhausted":
            scanFailed += 1;
            break;
          case "requeued":
            requeued += 1;
            break;
          case "busy":
            busy += 1;
            break;
          case "stale_lease":
          case "already_terminal":
          case "not_due":
          case "not_found":
            skipped += 1;
            break;
          default: {
            const unhandled: never = res.outcome;
            return unhandled;
          }
        }
      }

      if (stoppedBy === "deadline") {
        break;
      }
      const last = page[page.length - 1];
      if (page.length < pageSize || last === undefined) {
        stoppedBy = "drained";
        break;
      }
      afterDueAt = last.dueAtCursor;
      afterId = last.artefactVersionId;
    }

    return {
      scanned,
      clean,
      quarantined,
      scanFailed,
      requeued,
      purged,
      busy,
      skipped,
      stoppedBy,
    };
  });
}

export interface ArtefactScanServiceShape {
  readonly scanVersion: (
    input: ScanArtefactVersionInput,
  ) => Effect.Effect<ScanArtefactVersionResult, StorageUnavailable>;
  readonly sweep: (
    options?: RunArtefactSweepOptions,
  ) => Effect.Effect<ArtefactSweepResult, StorageUnavailable>;
}

export class ArtefactScanService extends Context.Service<
  ArtefactScanService,
  ArtefactScanServiceShape
>()("@nech/application/ArtefactScanService") {}

export const ArtefactScanServiceLive: Layer.Layer<
  ArtefactScanService,
  never,
  | ArtefactScanUnitOfWork
  | ArtefactObjectStore
  | MalwareScanner
  | ArtefactScanEnvironment
> = Layer.effect(
  ArtefactScanService,
  Effect.gen(function* () {
    const uow = yield* ArtefactScanUnitOfWork;
    const store = yield* ArtefactObjectStore;
    const scanner = yield* MalwareScanner;
    const env = yield* ArtefactScanEnvironment;
    const deps = Layer.mergeAll(
      Layer.succeed(ArtefactScanUnitOfWork, uow),
      Layer.succeed(ArtefactObjectStore, store),
      Layer.succeed(MalwareScanner, scanner),
      Layer.succeed(ArtefactScanEnvironment, env),
    );
    return {
      scanVersion: (input) =>
        artefactScanPipeline(input).pipe(Effect.provide(deps)),
      sweep: (options) =>
        sweepPendingArtefactScans(options).pipe(Effect.provide(deps)),
    };
  }),
);
