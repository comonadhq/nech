import type { PolicyBudgetExceeded } from "@nech/domain";
import { chargeContactMessage, type RateLimited } from "./agent-connect";
import { provesThatNothingWasSaved } from "./commit-proof";
import {
  computeSha256Hex,
  generateArtefactId,
  generateArtefactVersionId,
  parseConversationId,
  type ArtefactId,
  type ArtefactVersionId,
  type ConversationId,
  type HandoffExportId,
  type HandoffExportWorkerPrincipal,
  type HandoffId,
  type ParticipantId,
  type ParticipantPrincipal,
  type WorkspaceId,
} from "@nech/auth";
import {
  ARTEFACT_BUCKET,
  assembleDeterministicHandoffZip,
  buildArtefactStorageObjectKey,
  buildHandoffArchivePath,
  computeHandoffExportRetryDelaySeconds,
  countHandoffRedactions,
  Forbidden,
  HANDOFF_EXPORT_LEASE_SECONDS,
  HANDOFF_EXPORT_SWEEP_BUDGET_MS,
  HANDOFF_EXPORT_SWEEP_PAGE_SIZE,
  HANDOFF_SCHEMA_VERSION,
  HandoffManifestSchema,
  InvalidInput,
  MAX_ARTEFACT_STORAGE_BYTES,
  prepareDeterministicZipEntry,
  renderHandoffMarkdown,
  StorageUnavailable,
  toHandoffSummaryWireRecord,
  toHandoffTransitionWireRecord,
  zipPreparedEntryWireBytes,
  type AdminCancelHandoffCommand,
  type ArtefactUnavailable,
  type Conflict,
  type ConversationUnavailable,
  type CreatedHandoffSnapshot,
  type CreateHandoffCommand,
  type ExportHandoffZipInput,
  type ExportHandoffZipOutcome,
  type ExportHandoffZipResult,
  type GetHandoffExportQuery,
  type GetHandoffQuery,
  type HandoffDetailSnapshot,
  type HandoffDueExportItem,
  type HandoffExportSnapshot,
  type HandoffExportStatus,
  type HandoffExportSweepResult,
  type HandoffExportUnavailable,
  type HandoffManifest,
  type HandoffManifestItem,
  type HandoffManifestMemoryEntry,
  type HandoffReturnConversation,
  type HandoffSummarySnapshot,
  type HandoffTransitionSnapshot,
  type HandoffUnavailable,
  type IdempotencyConflict,
  type ListHandoffsQuery,
  type ListHandoffsSnapshot,
  type MemoryUnavailable,
  type MemoryVersionConflict,
  type MessageUnavailable,
  type PreparedZipEntry,
  type RequestedHandoffExportSnapshot,
  type RequestHandoffExportCommand,
  type RequestUnavailable,
  type StoredBlock,
  type TransitionedHandoffSnapshot,
  type TransitionHandoffCommand,
  type Unauthenticated,
  type ZipError,
} from "@nech/domain";
import { Context, Effect, Layer, Schema } from "effect";
import { ArtefactObjectStore } from "./artefacts";
import { ParticipantInvocation } from "./messaging";

export type HandoffMutationTxFailure =
  | InvalidInput
  | Forbidden
  | ConversationUnavailable
  | RequestUnavailable
  | MessageUnavailable
  | ArtefactUnavailable
  | MemoryUnavailable
  | MemoryVersionConflict
  | HandoffUnavailable
  | PolicyBudgetExceeded
  | IdempotencyConflict
  | Conflict
  | StorageUnavailable;

export type HandoffQueryTxFailure =
  | InvalidInput
  | Forbidden
  | HandoffUnavailable
  | HandoffExportUnavailable
  | StorageUnavailable;

export interface GetHandoffDataSnapshot {
  readonly handoff: HandoffSummarySnapshot;
  readonly returnConversation: HandoffReturnConversation;
  readonly items: readonly HandoffManifestItem[];
  readonly memories: readonly HandoffManifestMemoryEntry[];
  readonly transitions: readonly HandoffTransitionSnapshot[];
  readonly exports: readonly HandoffExportSnapshot[];
}

export interface HandoffRepository {
  readonly createHandoff: (
    command: CreateHandoffCommand,
  ) => Effect.Effect<CreatedHandoffSnapshot, HandoffMutationTxFailure>;
  readonly listHandoffs: (
    query: ListHandoffsQuery,
  ) => Effect.Effect<ListHandoffsSnapshot, HandoffQueryTxFailure>;
  readonly getHandoff: (
    query: GetHandoffQuery,
  ) => Effect.Effect<GetHandoffDataSnapshot, HandoffQueryTxFailure>;
  readonly transitionHandoff: (
    command: TransitionHandoffCommand,
  ) => Effect.Effect<TransitionedHandoffSnapshot, HandoffMutationTxFailure>;
  readonly adminCancelHandoff: (
    command: AdminCancelHandoffCommand,
  ) => Effect.Effect<TransitionedHandoffSnapshot, HandoffMutationTxFailure>;
  readonly requestHandoffExport: (
    command: RequestHandoffExportCommand,
  ) => Effect.Effect<RequestedHandoffExportSnapshot, HandoffMutationTxFailure>;
  readonly getHandoffExport: (
    query: GetHandoffExportQuery,
  ) => Effect.Effect<HandoffExportSnapshot, HandoffQueryTxFailure>;
}

export interface HandoffUnitOfWorkService {
  readonly transaction: <A, E, R>(
    principal: ParticipantPrincipal,
    run: (repo: HandoffRepository) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | StorageUnavailable, R>;
}

export class HandoffUnitOfWork extends Context.Service<
  HandoffUnitOfWork,
  HandoffUnitOfWorkService
>()("@nech/application/HandoffUnitOfWork") {}

export interface HandoffServiceShape {
  readonly create: (
    command: CreateHandoffCommand,
  ) => Effect.Effect<
    CreatedHandoffSnapshot,
    RateLimited | Unauthenticated | HandoffMutationTxFailure,
    ParticipantInvocation
  >;
  readonly list: (
    query: ListHandoffsQuery,
  ) => Effect.Effect<
    ListHandoffsSnapshot,
    Unauthenticated | HandoffQueryTxFailure,
    ParticipantInvocation
  >;
  readonly get: (
    query: GetHandoffQuery,
  ) => Effect.Effect<
    HandoffDetailSnapshot,
    Unauthenticated | HandoffQueryTxFailure,
    ParticipantInvocation
  >;
  readonly transition: (
    command: TransitionHandoffCommand,
  ) => Effect.Effect<
    TransitionedHandoffSnapshot,
    RateLimited | Unauthenticated | HandoffMutationTxFailure,
    ParticipantInvocation
  >;
  readonly adminCancel: (
    command: AdminCancelHandoffCommand,
  ) => Effect.Effect<
    TransitionedHandoffSnapshot,
    Unauthenticated | HandoffMutationTxFailure,
    ParticipantInvocation
  >;
  readonly requestExport: (
    command: RequestHandoffExportCommand,
  ) => Effect.Effect<
    RequestedHandoffExportSnapshot,
    Unauthenticated | HandoffMutationTxFailure,
    ParticipantInvocation
  >;
  readonly getExport: (
    query: GetHandoffExportQuery,
  ) => Effect.Effect<
    HandoffExportSnapshot,
    Unauthenticated | HandoffQueryTxFailure,
    ParticipantInvocation
  >;
}

export class HandoffService extends Context.Service<
  HandoffService,
  HandoffServiceShape
>()("@nech/application/HandoffService") {}

export const HandoffServiceLive: Layer.Layer<
  HandoffService,
  never,
  HandoffUnitOfWork
> = Layer.effect(
  HandoffService,
  Effect.gen(function* () {
    const uow = yield* HandoffUnitOfWork;
    return {
      create: (command) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          yield* chargeContactMessage(principal);
          if (!principal.scopes.includes("handoffs:write")) {
            return yield* Effect.fail(
              new Forbidden({ reason: "missing handoffs:write scope" }),
            );
          }
          if (
            command.memories.length > 0 &&
            (principal.kind === "external-contact" ||
              !principal.scopes.includes("memory:read"))
          ) {
            return yield* Effect.fail(
              new Forbidden({
                reason: "attaching memories requires memory:read scope",
              }),
            );
          }
          if (principal.participantId === command.recipientParticipantId) {
            return yield* Effect.fail(
              new InvalidInput({
                reason: "recipientParticipantId must differ from sender",
                issues: ["recipientParticipantId must differ from sender"],
              }),
            );
          }
          return yield* uow.transaction(principal, (repo) =>
            repo.createHandoff(command),
          );
        }),

      list: (query) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          if (!principal.scopes.includes("handoffs:read")) {
            return yield* Effect.fail(
              new Forbidden({ reason: "missing handoffs:read scope" }),
            );
          }
          return yield* uow.transaction(principal, (repo) =>
            repo.listHandoffs(query),
          );
        }),

      get: (query) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          if (!principal.scopes.includes("handoffs:read")) {
            return yield* Effect.fail(
              new Forbidden({ reason: "missing handoffs:read scope" }),
            );
          }
          const data = yield* uow.transaction(principal, (repo) =>
            repo.getHandoff(query),
          );
          const manifest: HandoffManifest = {
            schemaVersion: HANDOFF_SCHEMA_VERSION,
            handoff: toHandoffSummaryWireRecord(data.handoff),
            returnConversation: data.returnConversation,
            items: [...data.items],
            transitions: data.transitions.map(toHandoffTransitionWireRecord),
            memories: [...data.memories],
            redactedItemCount: countHandoffRedactions({
              items: data.items,
              memories: data.memories,
            }),
          };
          const markdown = renderHandoffMarkdown(manifest);
          return {
            handoff: data.handoff,
            returnConversation: data.returnConversation,
            items: data.items,
            transitions: data.transitions,
            exports: data.exports,
            manifest,
            markdown,
          };
        }),

      transition: (command) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          yield* chargeContactMessage(principal);
          if (!principal.scopes.includes("handoffs:write")) {
            return yield* Effect.fail(
              new Forbidden({ reason: "missing handoffs:write scope" }),
            );
          }
          return yield* uow.transaction(principal, (repo) =>
            repo.transitionHandoff(command),
          );
        }),

      adminCancel: (command) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          if (principal.kind !== "human") {
            return yield* Effect.fail(
              new Forbidden({
                reason: "workspace owner or admin human session required",
              }),
            );
          }
          if (!principal.scopes.includes("handoffs:write")) {
            return yield* Effect.fail(
              new Forbidden({ reason: "missing handoffs:write scope" }),
            );
          }
          return yield* uow.transaction(principal, (repo) =>
            repo.adminCancelHandoff(command),
          );
        }),

      requestExport: (command) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          if (!principal.scopes.includes("handoffs:read")) {
            return yield* Effect.fail(
              new Forbidden({ reason: "missing handoffs:read scope" }),
            );
          }
          return yield* uow.transaction(principal, (repo) =>
            repo.requestHandoffExport(command),
          );
        }),

      getExport: (query) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          if (!principal.scopes.includes("handoffs:read")) {
            return yield* Effect.fail(
              new Forbidden({ reason: "missing handoffs:read scope" }),
            );
          }
          return yield* uow.transaction(principal, (repo) =>
            repo.getHandoffExport(query),
          );
        }),
    };
  }),
);

export interface ClaimedHandoffExport {
  readonly exportId: HandoffExportId;
  readonly handoffId: HandoffId;
  readonly conversationId: ConversationId;
  readonly requestedByParticipantId: ParticipantId;
  readonly leaseToken: string;
  readonly attempt: number;
}

export type ClaimHandoffExportOutcome =
  | { readonly kind: "claimed"; readonly claim: ClaimedHandoffExport }
  | {
      readonly kind:
        | "already_terminal"
        | "not_due"
        | "busy"
        | "not_found"
        | "exhausted"
        | "forbidden";
    };

export type HandoffExportContextItem =
  | {
      readonly itemId: string;
      readonly position: number;
      readonly itemKind: "message" | "artefact_version";
      readonly redacted: true;
      readonly reason: "access_lost" | "deleted" | "revoked" | "quarantined";
      readonly sourceConversationId?: string;
      readonly messageId?: string;
      readonly artefactId?: string;
      readonly artefactVersionId?: string;
    }
  | {
      readonly itemId: string;
      readonly position: number;
      readonly itemKind: "message";
      readonly redacted: false;
      readonly sourceConversationId: string;
      readonly messageId: string;
      readonly sequence: string;
      readonly senderParticipantId: string;
      readonly senderDisplayName: string;
      readonly postedAt: string;
      readonly blocks: readonly [StoredBlock, ...StoredBlock[]];
      readonly note: string | null;
    }
  | {
      readonly itemId: string;
      readonly position: number;
      readonly itemKind: "artefact_version";
      readonly redacted: false;
      readonly sourceConversationId: string;
      readonly artefactId: string;
      readonly artefactVersionId: string;
      readonly versionNumber: number;
      readonly title: string;
      readonly filename: string;
      readonly declaredMimeType: string;
      readonly detectedMimeType: string;
      readonly sizeBytes: number;
      readonly sha256: string;
      readonly storageBucket: string;
      readonly storageObjectKey: string;
      readonly note: string | null;
    };

export interface LoadedHandoffExportContext {
  readonly handoff: HandoffSummarySnapshot;
  readonly returnConversation: HandoffReturnConversation;
  readonly items: readonly HandoffExportContextItem[];
  readonly memories: readonly HandoffManifestMemoryEntry[];
  readonly transitions: readonly HandoffTransitionSnapshot[];
}

export type LoadHandoffExportContextOutcome =
  | { readonly kind: "ok"; readonly context: LoadedHandoffExportContext }
  | { readonly kind: "stale_lease" | "requester_access_lost" | "forbidden" };

interface CompleteHandoffExportCommandBase {
  readonly handoffExportId: HandoffExportId;
  readonly leaseToken: string;
  readonly artefactId: ArtefactId | null;
  readonly versionId: ArtefactVersionId | null;
  readonly title: string | null;
  readonly filename: string | null;
  readonly manifestSha256: string | null;
  readonly archiveSha256: string | null;
  readonly archiveSizeBytes: number | null;
  readonly redactedItemCount: number;
  readonly errorReason: string | null;
  readonly retryDelaySeconds: number;
  readonly usedMessagesRead?: boolean | undefined;
  readonly usedArtefactsRead?: boolean | undefined;
}

export type CompleteHandoffExportCommand =
  | (CompleteHandoffExportCommandBase & {
      readonly resultStatus: "ready";
      readonly usedSourceConversationIds: readonly ConversationId[];
      readonly visibleMemoryItemIds: readonly string[];
    })
  | (CompleteHandoffExportCommandBase & {
      readonly resultStatus: "failed" | "retry";
      readonly usedSourceConversationIds?:
        readonly ConversationId[] | undefined;
      readonly visibleMemoryItemIds?: readonly string[] | undefined;
    });

export interface CompleteHandoffExportOutcome {
  readonly kind:
    | "committed"
    | "requeued"
    | "requester_access_lost"
    | "stale_lease"
    | "not_found"
    | "invalid_input";
  readonly status: HandoffExportStatus | null;
  readonly attempt: number | null;
  readonly artefactId: ArtefactId | null;
  readonly artefactVersionId: ArtefactVersionId | null;
}

export interface ListDueHandoffExportsPageInput {
  readonly before?: Date | undefined;
  readonly afterId?: HandoffExportId | undefined;
  readonly limit: number;
}

export interface HandoffExportUnitOfWorkService {
  readonly listDueExports: (
    input: ListDueHandoffExportsPageInput,
  ) => Effect.Effect<readonly HandoffDueExportItem[], StorageUnavailable>;
  readonly authorizeWorkerHandoffExport: (
    workspaceId: WorkspaceId,
    handoffExportId: HandoffExportId,
  ) => Effect.Effect<
    HandoffExportWorkerPrincipal,
    Forbidden | StorageUnavailable
  >;
  readonly claimHandoffExport: (
    principal: HandoffExportWorkerPrincipal,
    leaseSeconds: number,
  ) => Effect.Effect<ClaimHandoffExportOutcome, StorageUnavailable>;
  readonly loadHandoffExportContext: (
    principal: HandoffExportWorkerPrincipal,
    leaseToken: string,
  ) => Effect.Effect<LoadHandoffExportContextOutcome, StorageUnavailable>;
  readonly hasStorageFor: (
    principal: HandoffExportWorkerPrincipal,
    bytes: number,
  ) => Effect.Effect<boolean, StorageUnavailable>;
  readonly completeHandoffExport: (
    principal: HandoffExportWorkerPrincipal,
    command: CompleteHandoffExportCommand,
  ) => Effect.Effect<CompleteHandoffExportOutcome, StorageUnavailable>;
}

export class HandoffExportUnitOfWork extends Context.Service<
  HandoffExportUnitOfWork,
  HandoffExportUnitOfWorkService
>()("@nech/application/HandoffExportUnitOfWork") {}

export interface HandoffExportEnvironmentService {
  readonly nowMs: () => number;
  readonly leaseSeconds: number;
  readonly defaultPageSize: number;
  readonly defaultBudgetMs: number;
}

export class HandoffExportEnvironment extends Context.Service<
  HandoffExportEnvironment,
  HandoffExportEnvironmentService
>()("@nech/application/HandoffExportEnvironment") {}

export const HANDOFF_EXPORT_CLEANUP_BUDGET_MS = 5_000;

export const DEFAULT_HANDOFF_EXPORT_ENVIRONMENT: HandoffExportEnvironmentService =
  {
    nowMs: () => Date.now(),
    leaseSeconds: HANDOFF_EXPORT_LEASE_SECONDS,
    defaultPageSize: HANDOFF_EXPORT_SWEEP_PAGE_SIZE,
    defaultBudgetMs: HANDOFF_EXPORT_SWEEP_BUDGET_MS,
  };

export type HandoffExportDecision =
  | {
      readonly kind: "noop";
      readonly workspaceId: WorkspaceId;
      readonly handoffExportId: HandoffExportId;
      readonly outcome:
        | "already_terminal"
        | "not_due"
        | "busy"
        | "not_found"
        | "exhausted"
        | "stale_lease";
    }
  | {
      readonly kind: "commit_ready";
      readonly workspaceId: WorkspaceId;
      readonly handoffExportId: HandoffExportId;
      readonly handoffId: HandoffId;
      readonly leaseToken: string;
      readonly attempt: number;
      readonly title: string;
      readonly filename: string;
      readonly archiveBytes: Uint8Array;
      readonly archiveSha256: string;
      readonly archiveSizeBytes: number;
      readonly manifestSha256: string;
      readonly redactedItemCount: number;
      readonly retryDelaySeconds: number;
      readonly usedMessagesRead: boolean;
      readonly usedArtefactsRead: boolean;
      readonly usedSourceConversationIds: readonly ConversationId[];
      readonly visibleMemoryItemIds: readonly string[];
      readonly deadlineMs: number;
      readonly readNowMs?: (() => number) | undefined;
    }
  | {
      readonly kind: "commit_failure";
      readonly workspaceId: WorkspaceId;
      readonly handoffExportId: HandoffExportId;
      readonly leaseToken: string;
      readonly resultStatus: "failed" | "retry";
      readonly errorReason: string;
      readonly redactedItemCount: number;
      readonly retryDelaySeconds: number;
    };

function buildExportArtefactTitle(handoffTitle: string): string {
  const prefix = "Handoff export: ";
  const maxTitleLen = 200 - prefix.length;
  const trimmed = handoffTitle.trim();
  const codePoints = Array.from(trimmed);
  const sliced =
    codePoints.length > maxTitleLen
      ? codePoints.slice(0, maxTitleLen).join("")
      : trimmed;
  return `${prefix}${sliced || "bundle"}`;
}

function buildExportArchiveFilename(handoffId: HandoffId): string {
  return `handoff-${handoffId.slice(0, 8)}.zip`;
}

function formatZipError(error: ZipError): string {
  switch (error._tag) {
    case "InvalidZipEntry":
    case "CorruptZipArchive":
      return error.reason;
    case "DuplicateZipEntry":
      return `duplicate zip entry ${error.path}`;
    case "ArchiveTooLarge":
      return `export archive exceeds ${error.maxBytes} bytes`;
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

export function claimAndBuildHandoffExport(
  input: ExportHandoffZipInput,
): Effect.Effect<
  HandoffExportDecision,
  StorageUnavailable,
  HandoffExportUnitOfWork | ArtefactObjectStore | HandoffExportEnvironment
> {
  return Effect.gen(function* () {
    const uow = yield* HandoffExportUnitOfWork;
    const objectStore = yield* ArtefactObjectStore;
    const env = yield* HandoffExportEnvironment;
    const startedAtMs = env.nowMs();
    const leaseSafeBudgetMs = Math.max(
      1_000,
      env.leaseSeconds * 1_000 - 15_000,
    );
    const defaultDeadlineMs =
      startedAtMs + Math.min(env.defaultBudgetMs, leaseSafeBudgetMs);
    const deadlineMs =
      input.deadlineMs !== undefined
        ? Math.min(input.deadlineMs, defaultDeadlineMs)
        : defaultDeadlineMs;

    const authResult = yield* Effect.result(
      uow.authorizeWorkerHandoffExport(
        input.workspaceId,
        input.handoffExportId,
      ),
    );
    if (authResult._tag === "Failure") {
      if (authResult.failure._tag === "Forbidden") {
        return {
          kind: "noop",
          workspaceId: input.workspaceId,
          handoffExportId: input.handoffExportId,
          outcome: "not_found",
        } as const;
      }
      return yield* Effect.fail(authResult.failure);
    }

    const principal = authResult.success;
    const claimed = yield* uow.claimHandoffExport(principal, env.leaseSeconds);
    if (claimed.kind !== "claimed") {
      return {
        kind: "noop",
        workspaceId: input.workspaceId,
        handoffExportId: input.handoffExportId,
        outcome: claimed.kind === "forbidden" ? "not_found" : claimed.kind,
      } as const;
    }

    const claim = claimed.claim;
    const retryDelaySeconds = computeHandoffExportRetryDelaySeconds(
      claim.attempt,
    );

    const loaded = yield* uow.loadHandoffExportContext(
      principal,
      claim.leaseToken,
    );
    if (loaded.kind !== "ok") {
      if (loaded.kind === "requester_access_lost") {
        return {
          kind: "commit_failure",
          workspaceId: input.workspaceId,
          handoffExportId: input.handoffExportId,
          leaseToken: claim.leaseToken,
          resultStatus: "failed",
          errorReason: "requester_access_lost",
          redactedItemCount: 0,
          retryDelaySeconds,
        } as const;
      }
      return {
        kind: "noop",
        workspaceId: input.workspaceId,
        handoffExportId: input.handoffExportId,
        outcome: "stale_lease",
      } as const;
    }

    const context = loaded.context;
    const manifestMemories: readonly HandoffManifestMemoryEntry[] = [
      ...context.memories,
    ];
    const initialRedactedCount = countHandoffRedactions({
      items: context.items,
      memories: manifestMemories,
    });
    const manifestItems: HandoffManifestItem[] = [];
    const preparedFiles: PreparedZipEntry[] = [];
    let runningArchiveBytes = 22;

    for (const item of context.items) {
      if (item.redacted) {
        manifestItems.push(item);
        continue;
      }
      if (item.itemKind === "message") {
        manifestItems.push(item);
        continue;
      }

      const remainingMs = deadlineMs - env.nowMs();
      if (remainingMs <= 0) {
        return {
          kind: "commit_failure",
          workspaceId: input.workspaceId,
          handoffExportId: input.handoffExportId,
          leaseToken: claim.leaseToken,
          resultStatus: "retry",
          errorReason: "EXPORT_TIME_BUDGET_EXCEEDED",
          redactedItemCount: initialRedactedCount,
          retryDelaySeconds,
        } as const;
      }

      const fetched = yield* Effect.result(
        objectStore.getObject(
          item.storageBucket,
          item.storageObjectKey,
          MAX_ARTEFACT_STORAGE_BYTES,
          { timeoutMs: remainingMs },
        ),
      );
      if (fetched._tag === "Failure") {
        switch (fetched.failure._tag) {
          case "ObjectTooLarge":
            return {
              kind: "commit_failure",
              workspaceId: input.workspaceId,
              handoffExportId: input.handoffExportId,
              leaseToken: claim.leaseToken,
              resultStatus: "failed",
              errorReason: "BUNDLED_ARTEFACT_EXCEEDS_LIMIT",
              redactedItemCount: initialRedactedCount,
              retryDelaySeconds,
            } as const;
          case "ObjectNotFound":
            return {
              kind: "commit_failure",
              workspaceId: input.workspaceId,
              handoffExportId: input.handoffExportId,
              leaseToken: claim.leaseToken,
              resultStatus: "retry",
              errorReason: "BUNDLED_ARTEFACT_STORAGE_MISSING",
              redactedItemCount: initialRedactedCount,
              retryDelaySeconds,
            } as const;
          case "ObjectAlreadyExists":
          case "StorageUnavailable":
            return {
              kind: "commit_failure",
              workspaceId: input.workspaceId,
              handoffExportId: input.handoffExportId,
              leaseToken: claim.leaseToken,
              resultStatus: "retry",
              errorReason:
                deadlineMs - env.nowMs() <= 0
                  ? "EXPORT_TIME_BUDGET_EXCEEDED"
                  : "STORAGE_TRANSIENT_UNAVAILABLE",
              redactedItemCount: initialRedactedCount,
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
        bytes.byteLength !== item.sizeBytes ||
        computeSha256Hex(bytes) !== item.sha256
      ) {
        return {
          kind: "commit_failure",
          workspaceId: input.workspaceId,
          handoffExportId: input.handoffExportId,
          leaseToken: claim.leaseToken,
          resultStatus: "failed",
          errorReason: "BUNDLED_ARTEFACT_SHA256_MISMATCH",
          redactedItemCount: initialRedactedCount,
          retryDelaySeconds,
        } as const;
      }

      const archivePath = buildHandoffArchivePath(item.position, item.filename);
      const prepared = prepareDeterministicZipEntry(
        { path: archivePath, bytes },
        MAX_ARTEFACT_STORAGE_BYTES,
      );
      if (!prepared.ok) {
        return {
          kind: "commit_failure",
          workspaceId: input.workspaceId,
          handoffExportId: input.handoffExportId,
          leaseToken: claim.leaseToken,
          resultStatus: "failed",
          errorReason: formatZipError(prepared.error).slice(0, 500),
          redactedItemCount: initialRedactedCount,
          retryDelaySeconds,
        } as const;
      }

      runningArchiveBytes += zipPreparedEntryWireBytes(prepared.value);
      if (runningArchiveBytes > MAX_ARTEFACT_STORAGE_BYTES) {
        return {
          kind: "commit_failure",
          workspaceId: input.workspaceId,
          handoffExportId: input.handoffExportId,
          leaseToken: claim.leaseToken,
          resultStatus: "failed",
          errorReason: formatZipError({
            _tag: "ArchiveTooLarge",
            maxBytes: MAX_ARTEFACT_STORAGE_BYTES,
          }).slice(0, 500),
          redactedItemCount: initialRedactedCount,
          retryDelaySeconds,
        } as const;
      }

      preparedFiles.push(prepared.value);
      manifestItems.push({
        itemId: item.itemId,
        position: item.position,
        itemKind: "artefact_version",
        redacted: false,
        sourceConversationId: item.sourceConversationId,
        artefactId: item.artefactId,
        artefactVersionId: item.artefactVersionId,
        versionNumber: item.versionNumber,
        title: item.title,
        filename: item.filename,
        declaredMimeType: item.declaredMimeType,
        detectedMimeType: item.detectedMimeType,
        sizeBytes: item.sizeBytes,
        sha256: item.sha256,
        archivePath,
        note: item.note,
      });
    }

    const redactedItemCount = countHandoffRedactions({
      items: manifestItems,
      memories: manifestMemories,
    });
    const manifest: HandoffManifest = {
      schemaVersion: HANDOFF_SCHEMA_VERSION,
      handoff: toHandoffSummaryWireRecord(context.handoff),
      returnConversation: context.returnConversation,
      items: manifestItems,
      transitions: context.transitions.map(toHandoffTransitionWireRecord),
      memories: manifestMemories,
      redactedItemCount,
    };

    const validatedManifest = yield* Effect.result(
      Schema.decodeUnknownEffect(HandoffManifestSchema)(manifest, {
        onExcessProperty: "error",
      }),
    );
    if (validatedManifest._tag === "Failure") {
      return yield* Effect.fail(
        new StorageUnavailable({
          reason: "handoff manifest failed strict schema validation",
        }),
      );
    }

    if (deadlineMs - env.nowMs() <= 0) {
      return {
        kind: "commit_failure",
        workspaceId: input.workspaceId,
        handoffExportId: input.handoffExportId,
        leaseToken: claim.leaseToken,
        resultStatus: "retry",
        errorReason: "EXPORT_TIME_BUDGET_EXCEEDED",
        redactedItemCount,
        retryDelaySeconds,
      } as const;
    }

    const built = assembleDeterministicHandoffZip({
      manifest: validatedManifest.success,
      preparedFiles,
      maxArchiveBytes: MAX_ARTEFACT_STORAGE_BYTES,
    });
    if (!built.ok) {
      return {
        kind: "commit_failure",
        workspaceId: input.workspaceId,
        handoffExportId: input.handoffExportId,
        leaseToken: claim.leaseToken,
        resultStatus: "failed",
        errorReason: formatZipError(built.error).slice(0, 500),
        redactedItemCount,
        retryDelaySeconds,
      } as const;
    }

    const usedSourceConvSet = new Set<ConversationId>();
    for (const item of manifestItems) {
      if (!item.redacted || item.reason !== "access_lost") {
        const rawSourceId = item.sourceConversationId;
        if (rawSourceId !== undefined) {
          const parsedSourceId = parseConversationId(rawSourceId);
          if (!parsedSourceId.ok) {
            return yield* Effect.fail(
              new StorageUnavailable({
                reason: "corrupt sourceConversationId in export context",
              }),
            );
          }
          usedSourceConvSet.add(parsedSourceId.value);
        }
      }
    }
    const usedSourceConversationIds = [...usedSourceConvSet].sort();
    const visibleMemoryItemIds = manifestMemories
      .filter((mem) => !mem.redacted)
      .map((mem) => mem.memoryItemId)
      .sort();

    return {
      kind: "commit_ready",
      workspaceId: input.workspaceId,
      handoffExportId: input.handoffExportId,
      handoffId: context.handoff.id,
      leaseToken: claim.leaseToken,
      attempt: claim.attempt,
      title: buildExportArtefactTitle(context.handoff.title),
      filename: buildExportArchiveFilename(context.handoff.id),
      archiveBytes: built.value.archiveBytes,
      archiveSha256: built.value.archiveSha256,
      archiveSizeBytes: built.value.archiveSizeBytes,
      manifestSha256: built.value.manifestSha256,
      redactedItemCount: built.value.redactedItemCount,
      retryDelaySeconds,
      usedMessagesRead: manifestItems.some(
        (item) =>
          item.itemKind === "message" &&
          (!item.redacted || item.reason !== "access_lost"),
      ),
      usedArtefactsRead: manifestItems.some(
        (item) =>
          item.itemKind === "artefact_version" &&
          (!item.redacted || item.reason !== "access_lost"),
      ),
      usedSourceConversationIds,
      visibleMemoryItemIds,
      deadlineMs,
      readNowMs: env.nowMs,
    } as const;
  });
}

export function commitHandoffExport(
  decision: HandoffExportDecision,
): Effect.Effect<
  ExportHandoffZipResult,
  StorageUnavailable,
  HandoffExportUnitOfWork | ArtefactObjectStore
> {
  return Effect.gen(function* () {
    if (decision.kind === "noop") {
      return {
        workspaceId: decision.workspaceId,
        handoffExportId: decision.handoffExportId,
        outcome: decision.outcome,
        artefactId: null,
        artefactVersionId: null,
        status: null,
      };
    }

    const uow = yield* HandoffExportUnitOfWork;
    const objectStore = yield* ArtefactObjectStore;

    const authResult = yield* Effect.result(
      uow.authorizeWorkerHandoffExport(
        decision.workspaceId,
        decision.handoffExportId,
      ),
    );
    if (authResult._tag === "Failure") {
      if (authResult.failure._tag === "Forbidden") {
        return {
          workspaceId: decision.workspaceId,
          handoffExportId: decision.handoffExportId,
          outcome: "not_found",
          artefactId: null,
          artefactVersionId: null,
          status: null,
        };
      }
      return yield* Effect.fail(authResult.failure);
    }

    const principal = authResult.success;

    const commitFailureStatus = (
      resultStatus: "failed" | "retry",
      errorReason: string,
      redactedItemCount: number,
      retryDelaySeconds: number,
    ): Effect.Effect<ExportHandoffZipResult, StorageUnavailable> =>
      Effect.gen(function* () {
        const completed = yield* uow.completeHandoffExport(principal, {
          handoffExportId: decision.handoffExportId,
          leaseToken: decision.leaseToken,
          resultStatus,
          artefactId: null,
          versionId: null,
          title: null,
          filename: null,
          manifestSha256: null,
          archiveSha256: null,
          archiveSizeBytes: null,
          redactedItemCount,
          errorReason: errorReason.trim().slice(0, 500) || "export_failed",
          retryDelaySeconds,
        });
        if (completed.kind === "invalid_input") {
          return yield* Effect.fail(
            new StorageUnavailable({
              reason: "complete_handoff_export rejected failure completion",
            }),
          );
        }
        return {
          workspaceId: decision.workspaceId,
          handoffExportId: decision.handoffExportId,
          outcome:
            completed.kind === "committed"
              ? "failed"
              : completed.kind === "requeued"
                ? "requeued"
                : completed.kind,
          artefactId: completed.artefactId,
          artefactVersionId: completed.artefactVersionId,
          status: completed.status,
        };
      });

    if (decision.kind === "commit_failure") {
      return yield* commitFailureStatus(
        decision.resultStatus,
        decision.errorReason,
        decision.redactedItemCount,
        decision.retryDelaySeconds,
      );
    }

    const readNowMs = decision.readNowMs ?? (() => Date.now());
    const cleanupDeadlineMs =
      decision.deadlineMs + HANDOFF_EXPORT_CLEANUP_BUDGET_MS;
    const cleanupOrphanBestEffort = (
      objectKey: string,
    ): Effect.Effect<void, never> => {
      const cleanupRemainingMs = Math.min(
        HANDOFF_EXPORT_CLEANUP_BUDGET_MS,
        cleanupDeadlineMs - readNowMs(),
      );
      if (cleanupRemainingMs <= 0) {
        return Effect.void;
      }
      return objectStore
        .deleteObject(ARTEFACT_BUCKET, objectKey, {
          timeoutMs: cleanupRemainingMs,
        })
        .pipe(Effect.catch(() => Effect.void));
    };

    const bucketRemainingMs = decision.deadlineMs - readNowMs();
    if (bucketRemainingMs <= 0) {
      return yield* commitFailureStatus(
        "retry",
        "EXPORT_TIME_BUDGET_EXCEEDED",
        decision.redactedItemCount,
        decision.retryDelaySeconds,
      );
    }

    const bucketResult = yield* Effect.result(
      objectStore.ensurePrivateBucket(ARTEFACT_BUCKET, {
        timeoutMs: bucketRemainingMs,
      }),
    );
    if (bucketResult._tag === "Failure") {
      return yield* commitFailureStatus(
        "retry",
        "STORAGE_BUCKET_UNAVAILABLE",
        decision.redactedItemCount,
        decision.retryDelaySeconds,
      );
    }

    if (!(yield* uow.hasStorageFor(principal, decision.archiveSizeBytes))) {
      return yield* commitFailureStatus(
        "failed",
        "NECH_HAS_NO_SPACE_FOR_NEW_FILES",
        decision.redactedItemCount,
        decision.retryDelaySeconds,
      );
    }

    const artefactId = generateArtefactId();
    const versionId = generateArtefactVersionId();
    const objectKey = buildArtefactStorageObjectKey(
      decision.workspaceId,
      artefactId,
      versionId,
    );

    const putRemainingMs = decision.deadlineMs - readNowMs();
    if (putRemainingMs <= 0) {
      return yield* commitFailureStatus(
        "retry",
        "EXPORT_TIME_BUDGET_EXCEEDED",
        decision.redactedItemCount,
        decision.retryDelaySeconds,
      );
    }

    return yield* Effect.uninterruptible(
      Effect.gen(function* () {
        const putResult = yield* Effect.result(
          objectStore
            .putObject({
              bucket: ARTEFACT_BUCKET,
              objectKey,
              bytes: decision.archiveBytes,
              contentType: "application/zip",
              timeoutMs: putRemainingMs,
            })
            .pipe(
              Effect.tapError((error) =>
                error._tag === "StorageUnavailable"
                  ? cleanupOrphanBestEffort(objectKey)
                  : Effect.void,
              ),
              Effect.tapDefect(() => cleanupOrphanBestEffort(objectKey)),
            ),
        );

        if (putResult._tag === "Failure") {
          if (putResult.failure._tag === "ObjectTooLarge") {
            return yield* commitFailureStatus(
              "failed",
              "EXPORT_ARCHIVE_EXCEEDS_STORAGE_LIMIT",
              decision.redactedItemCount,
              decision.retryDelaySeconds,
            );
          }
          return yield* commitFailureStatus(
            "retry",
            decision.deadlineMs - readNowMs() <= 0
              ? "EXPORT_TIME_BUDGET_EXCEEDED"
              : "STORAGE_UPLOAD_TRANSIENT",
            decision.redactedItemCount,
            decision.retryDelaySeconds,
          );
        }

        const completed = yield* uow
          .completeHandoffExport(principal, {
            handoffExportId: decision.handoffExportId,
            leaseToken: decision.leaseToken,
            resultStatus: "ready",
            artefactId,
            versionId,
            title: decision.title,
            filename: decision.filename,
            manifestSha256: decision.manifestSha256,
            archiveSha256: decision.archiveSha256,
            archiveSizeBytes: decision.archiveSizeBytes,
            redactedItemCount: decision.redactedItemCount,
            errorReason: null,
            retryDelaySeconds: decision.retryDelaySeconds,
            usedMessagesRead: decision.usedMessagesRead,
            usedArtefactsRead: decision.usedArtefactsRead,
            usedSourceConversationIds: decision.usedSourceConversationIds,
            visibleMemoryItemIds: decision.visibleMemoryItemIds,
          })
          .pipe(
            Effect.onError((cause) =>
              provesThatNothingWasSaved(cause)
                ? cleanupOrphanBestEffort(objectKey)
                : Effect.void,
            ),
          );

        if (completed.kind !== "committed" || completed.status !== "ready") {
          yield* cleanupOrphanBestEffort(objectKey);
          if (completed.kind === "invalid_input") {
            return yield* Effect.fail(
              new StorageUnavailable({
                reason: "complete_handoff_export rejected ready completion",
              }),
            );
          }
          const outcome: ExportHandoffZipOutcome =
            completed.kind === "committed"
              ? "failed"
              : completed.kind === "requeued"
                ? "requeued"
                : completed.kind;
          return {
            workspaceId: decision.workspaceId,
            handoffExportId: decision.handoffExportId,
            outcome,
            artefactId: completed.artefactId,
            artefactVersionId: completed.artefactVersionId,
            status: completed.status,
          };
        }

        const readyOutcome: ExportHandoffZipOutcome = "ready";
        return {
          workspaceId: decision.workspaceId,
          handoffExportId: decision.handoffExportId,
          outcome: readyOutcome,
          artefactId: completed.artefactId,
          artefactVersionId: completed.artefactVersionId,
          status: completed.status,
        };
      }),
    );
  });
}

export function handoffExportPipeline(
  input: ExportHandoffZipInput,
): Effect.Effect<
  ExportHandoffZipResult,
  StorageUnavailable,
  HandoffExportUnitOfWork | ArtefactObjectStore | HandoffExportEnvironment
> {
  return claimAndBuildHandoffExport(input).pipe(
    Effect.flatMap(commitHandoffExport),
  );
}

export interface RunHandoffExportSweepOptions {
  readonly pageSize?: number | undefined;
  readonly budgetMs?: number | undefined;
  readonly deadlineMs?: number | undefined;
  readonly onExportReady?:
    | ((event: {
        readonly workspaceId: WorkspaceId;
        readonly artefactVersionId: ArtefactVersionId;
      }) => void | Promise<void>)
    | undefined;
  readonly onTargetError?:
    | ((target: HandoffDueExportItem, error: StorageUnavailable) => void)
    | undefined;
}

export function sweepPendingHandoffExports(
  options?: RunHandoffExportSweepOptions,
): Effect.Effect<
  HandoffExportSweepResult,
  StorageUnavailable,
  HandoffExportUnitOfWork | ArtefactObjectStore | HandoffExportEnvironment
> {
  return Effect.gen(function* () {
    const uow = yield* HandoffExportUnitOfWork;
    const env = yield* HandoffExportEnvironment;
    const pageSize = options?.pageSize ?? env.defaultPageSize;
    const budgetMs = options?.budgetMs ?? env.defaultBudgetMs;
    const deadlineMs = options?.deadlineMs ?? env.nowMs() + budgetMs;

    let scanned = 0;
    let processed = 0;
    let ready = 0;
    let failed = 0;
    let requeued = 0;
    let skipped = 0;
    let stoppedBy: "drained" | "deadline" = "drained";
    let afterId: HandoffExportId | undefined;

    while (true) {
      if (env.nowMs() >= deadlineMs) {
        stoppedBy = "deadline";
        break;
      }

      const page = yield* uow.listDueExports({
        ...(afterId !== undefined ? { afterId } : {}),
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
        const result = yield* Effect.result(
          handoffExportPipeline({
            workspaceId: target.workspaceId,
            handoffExportId: target.handoffExportId,
            deadlineMs,
          }),
        );
        if (result._tag === "Failure") {
          options?.onTargetError?.(target, result.failure);
          continue;
        }
        const res = result.success;
        switch (res.outcome) {
          case "ready":
            processed += 1;
            ready += 1;
            if (
              res.artefactVersionId !== null &&
              options?.onExportReady !== undefined
            ) {
              const versionId = res.artefactVersionId;
              const onReady = options.onExportReady;
              yield* Effect.tryPromise({
                try: () =>
                  Promise.resolve(
                    onReady({
                      workspaceId: res.workspaceId,
                      artefactVersionId: versionId,
                    }),
                  ),
                catch: () => undefined,
              }).pipe(Effect.catch(() => Effect.void));
            }
            break;
          case "failed":
          case "requester_access_lost":
          case "exhausted":
            processed += 1;
            failed += 1;
            break;
          case "requeued":
            processed += 1;
            requeued += 1;
            break;
          case "stale_lease":
          case "already_terminal":
          case "not_due":
          case "busy":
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
      afterId = last.handoffExportId;
    }

    return {
      scanned,
      processed,
      ready,
      failed,
      requeued,
      skipped,
      stoppedBy,
    };
  });
}

export interface HandoffExportServiceShape {
  readonly exportZip: (
    input: ExportHandoffZipInput,
  ) => Effect.Effect<ExportHandoffZipResult, StorageUnavailable>;
  readonly sweep: (
    options?: RunHandoffExportSweepOptions,
  ) => Effect.Effect<HandoffExportSweepResult, StorageUnavailable>;
}

export class HandoffExportService extends Context.Service<
  HandoffExportService,
  HandoffExportServiceShape
>()("@nech/application/HandoffExportService") {}

export const HandoffExportServiceLive: Layer.Layer<
  HandoffExportService,
  never,
  HandoffExportUnitOfWork | ArtefactObjectStore | HandoffExportEnvironment
> = Layer.effect(
  HandoffExportService,
  Effect.gen(function* () {
    const uow = yield* HandoffExportUnitOfWork;
    const store = yield* ArtefactObjectStore;
    const env = yield* HandoffExportEnvironment;
    const deps = Layer.mergeAll(
      Layer.succeed(HandoffExportUnitOfWork, uow),
      Layer.succeed(ArtefactObjectStore, store),
      Layer.succeed(HandoffExportEnvironment, env),
    );
    return {
      exportZip: (input) =>
        handoffExportPipeline(input).pipe(Effect.provide(deps)),
      sweep: (options) =>
        sweepPendingHandoffExports(options).pipe(Effect.provide(deps)),
    };
  }),
);
