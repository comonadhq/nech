import { mapQuotaError, type DbFailure } from "./billing";
import { mapWriteRefusal } from "./answer-waits";
import type { PolicyBudgetDbFailure } from "./governance";
import {
  parseArtefactId,
  parseArtefactVersionId,
  parseConversationId,
  parseHandoffExportId,
  parseHandoffId,
  parseHandoffTransitionId,
  parseMemoryId,
  parseMessageId,
  parseOutboxId,
  parseParticipantId,
  parseRequestId,
  parseWorkspaceId,
  type ArtefactId,
  type ArtefactVersionId,
  type ConversationId,
  type HandoffExportId,
  type HandoffExportWorkerPrincipal,
  type HandoffId,
  type HandoffTransitionId,
  type IdempotencyKey,
  type MemoryId,
  type MessageId,
  type OutboxId,
  type ParticipantId,
  type ParticipantPrincipal,
  type RequestId,
  type Result,
  type WorkspaceId,
} from "@nech/auth";
import { and, asc, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { nameOfFile, type ArtefactScanStatus } from "./artefacts";
import type { MemoryKindDb, MemoryStatusDb } from "./memory";
import {
  parseBigIntString,
  parseStoredBlocks,
  type SearchConversationKind,
  type StoredBlock,
  type StoredHandoffAction,
  type StoredHandoffStatus,
} from "./messaging";
import {
  getInternalRlsClient,
  isRecord,
  parseOptionalDate,
  readPgErrorCode,
  withRlsTransaction,
  type RlsDb,
  type RlsTx,
  type StorageFailure,
} from "./rls";
import {
  artefacts,
  artefactVersions,
  channels,
  conversations,
  handoffExports,
  handoffItems,
  handoffs,
  handoffTransitions,
  messages,
  participants,
} from "./schema/workspaces";

export const HANDOFF_SCHEMA_VERSION_DB = "nech.handoff.v1" as const;
export const DEFAULT_HANDOFF_LIST_LIMIT = 50;
export const MAX_HANDOFF_LIST_LIMIT = 100;
export const DEFAULT_DUE_HANDOFF_EXPORTS_LIMIT = 200;
export const MAX_DUE_HANDOFF_EXPORTS_LIMIT = 200;

export type HandoffParticipantActionDb =
  | "accept"
  | "ask_clarification"
  | "provide_clarification"
  | "return_result"
  | "complete"
  | "decline"
  | "cancel";

export type HandoffListRoleDb = "sender" | "recipient" | "any";
export type HandoffListStatusFilterDb =
  StoredHandoffStatus | "active" | "terminal";
export type HandoffExportStatusDb =
  "pending" | "exporting" | "ready" | "failed";
export type HandoffExportResultStatusDb = "ready" | "failed" | "retry";
export type HandoffItemKindDb = "message" | "artefact_version";
export type HandoffRedactionReasonDb =
  "access_lost" | "deleted" | "revoked" | "quarantined";

export interface HandoffCitationRecord {
  readonly label: string;
  readonly reference: string;
}

export interface HandoffSummaryRecord {
  readonly id: HandoffId;
  readonly workspaceId: WorkspaceId;
  readonly conversationId: ConversationId;
  readonly requestId: RequestId | null;
  readonly senderParticipantId: ParticipantId;
  readonly senderDisplayName: string | null;
  readonly recipientParticipantId: ParticipantId;
  readonly recipientDisplayName: string | null;
  readonly status: StoredHandoffStatus;
  readonly title: string;
  readonly objective: string;
  readonly summary: string;
  readonly expectedResult: string;
  readonly decisions: readonly string[];
  readonly constraints: readonly string[];
  readonly openQuestions: readonly string[];
  readonly citations: readonly HandoffCitationRecord[];
  readonly resultSummary: string | null;
  readonly originMessageId: MessageId | null;
  readonly latestMessageId: MessageId | null;
  readonly closedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface HandoffTransitionRecord {
  readonly id: HandoffTransitionId;
  readonly actorParticipantId: ParticipantId;
  readonly actorDisplayName: string | null;
  readonly viaAdmin: boolean;
  readonly action: StoredHandoffAction;
  readonly fromStatus: StoredHandoffStatus | null;
  readonly toStatus: StoredHandoffStatus;
  readonly note: string | null;
  readonly messageId: MessageId | null;
  readonly createdAt: Date;
}

export interface HandoffExportRecord {
  readonly id: HandoffExportId;
  readonly handoffId: HandoffId;
  readonly conversationId: ConversationId;
  readonly requestedByParticipantId: ParticipantId;
  readonly status: HandoffExportStatusDb;
  readonly schemaVersion: typeof HANDOFF_SCHEMA_VERSION_DB;
  readonly artefactId: ArtefactId | null;
  readonly artefactVersionId: ArtefactVersionId | null;
  readonly artefactScanStatus: ArtefactScanStatus | null;
  readonly manifestSha256: string | null;
  readonly archiveSha256: string | null;
  readonly archiveSizeBytes: number | null;
  readonly redactedItemCount: number;
  readonly errorReason: string | null;
  readonly completedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface HandoffReturnConversationRecord {
  readonly id: ConversationId;
  readonly kind: SearchConversationKind;
  readonly slug: string | null;
  readonly name: string | null;
}

export type HandoffResolvedItemRecord =
  | {
      readonly itemId: string;
      readonly position: number;
      readonly itemKind: HandoffItemKindDb;
      readonly redacted: true;
      readonly reason: HandoffRedactionReasonDb;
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
      readonly archivePath: string | null;
      readonly note: string | null;
    };

export type HandoffExportContextItemRecord =
  | {
      readonly itemId: string;
      readonly position: number;
      readonly itemKind: HandoffItemKindDb;
      readonly redacted: true;
      readonly reason: HandoffRedactionReasonDb;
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

export type CreateHandoffItemInputRecord =
  | {
      readonly itemKind: "message";
      readonly sourceConversationId: ConversationId;
      readonly messageId: MessageId;
      readonly note: string | null;
    }
  | {
      readonly itemKind: "artefact_version";
      readonly sourceConversationId: ConversationId;
      readonly artefactId: ArtefactId;
      readonly artefactVersionId: ArtefactVersionId;
      readonly note: string | null;
    };

export type HandoffManifestMemoryEntryDbRecord =
  | {
      readonly memoryItemId: string;
      readonly position: number;
      readonly redacted: true;
      readonly reason: "access_lost";
    }
  | {
      readonly memoryItemId: string;
      readonly position: number;
      readonly redacted: false;
      readonly id: string;
      readonly title: string;
      readonly version: number;
      readonly kind: MemoryKindDb;
      readonly scope: "conversation" | "workspace";
      readonly conversationId: string | null;
      readonly summary: string | null;
      readonly body: string | null;
      readonly tags: readonly string[];
      readonly knowledgeDomains: readonly string[];
      readonly versionCreatedAt: string;
      readonly currentStatus: MemoryStatusDb;
      readonly currentVersion: number;
      readonly note: string | null;
    };

export interface CreateHandoffMemoryInputRecord {
  readonly memoryId: MemoryId;
  readonly expectedVersion: number | null;
  readonly note: string | null;
}

export interface CreateHandoffInputRecord {
  readonly conversationId: ConversationId;
  readonly recipientParticipantId: ParticipantId;
  readonly requestId: RequestId | null;
  readonly title: string;
  readonly objective: string;
  readonly summary: string;
  readonly expectedResult: string;
  readonly decisions: readonly string[];
  readonly constraints: readonly string[];
  readonly openQuestions: readonly string[];
  readonly citations: readonly HandoffCitationRecord[];
  readonly items: readonly CreateHandoffItemInputRecord[];
  readonly memories?: readonly CreateHandoffMemoryInputRecord[] | undefined;
  readonly idempotencyKey: IdempotencyKey;
}

export interface CreatedHandoffRecord {
  readonly handoff: HandoffSummaryRecord;
  readonly originMessageId: MessageId;
  readonly messageSequence: bigint;
  readonly outboxId: OutboxId | null;
  readonly inboxCount: number;
  readonly replayed: boolean;
}

export interface HandoffListCursorRecord {
  readonly createdAt: string;
  readonly id: HandoffId;
}

export interface ListHandoffsQueryRecord {
  readonly conversationId: ConversationId | null;
  readonly role: HandoffListRoleDb;
  readonly status: HandoffListStatusFilterDb | null;
  readonly limit: number;
  readonly cursor: HandoffListCursorRecord | null;
}

export interface ListHandoffsResultRecord {
  readonly handoffs: readonly HandoffSummaryRecord[];
  readonly hasMore: boolean;
  readonly nextCursor: HandoffListCursorRecord | null;
}

export interface GetHandoffResultRecord {
  readonly handoff: HandoffSummaryRecord;
  readonly returnConversation: HandoffReturnConversationRecord;
  readonly items: readonly HandoffResolvedItemRecord[];
  readonly memories: readonly HandoffManifestMemoryEntryDbRecord[];
  readonly transitions: readonly HandoffTransitionRecord[];
  readonly exports: readonly HandoffExportRecord[];
}

export interface TransitionHandoffInputRecord {
  readonly handoffId: HandoffId;
  readonly action: HandoffParticipantActionDb;
  readonly note: string | null;
  readonly resultSummary: string | null;
  readonly idempotencyKey: IdempotencyKey;
}

export interface TransitionedHandoffRecord {
  readonly handoffId: HandoffId;
  readonly transitionId: HandoffTransitionId;
  readonly fromStatus: StoredHandoffStatus;
  readonly toStatus: StoredHandoffStatus;
  readonly messageId: MessageId | null;
  readonly messageSequence: bigint | null;
  readonly outboxId: OutboxId | null;
  readonly inboxCount: number;
  readonly closedAt: Date | null;
  readonly updatedAt: Date;
  readonly replayed: boolean;
}

export interface AdminCancelHandoffInputRecord {
  readonly handoffId: HandoffId;
  readonly reason: string | null;
  readonly idempotencyKey: IdempotencyKey;
}

export interface RequestHandoffExportInputRecord {
  readonly handoffId: HandoffId;
  readonly idempotencyKey: IdempotencyKey;
}

export interface RequestedHandoffExportRecord {
  readonly export: HandoffExportRecord;
  readonly replayed: boolean;
}

export interface DueHandoffExportTarget {
  readonly workspaceId: WorkspaceId;
  readonly handoffExportId: HandoffExportId;
  readonly handoffId: HandoffId;
  readonly conversationId: ConversationId;
  readonly status: "pending" | "exporting";
}

export interface ListDueHandoffExportsOptions {
  readonly before?: Date | undefined;
  readonly afterId?: HandoffExportId | undefined;
  readonly limit?: number | undefined;
}

export interface ClaimedHandoffExportRecord {
  readonly exportId: HandoffExportId;
  readonly handoffId: HandoffId;
  readonly conversationId: ConversationId;
  readonly requestedByParticipantId: ParticipantId;
  readonly leaseToken: string;
  readonly attempt: number;
}

export type ClaimHandoffExportResult =
  | { readonly kind: "claimed"; readonly claim: ClaimedHandoffExportRecord }
  | {
      readonly kind:
        | "already_terminal"
        | "not_due"
        | "busy"
        | "not_found"
        | "exhausted"
        | "forbidden";
    };

export interface LoadedHandoffExportContextRecord {
  readonly handoff: HandoffSummaryRecord;
  readonly returnConversation: HandoffReturnConversationRecord;
  readonly items: readonly HandoffExportContextItemRecord[];
  readonly memories: readonly HandoffManifestMemoryEntryDbRecord[];
  readonly transitions: readonly HandoffTransitionRecord[];
}

export type LoadHandoffExportContextResult =
  | { readonly kind: "ok"; readonly context: LoadedHandoffExportContextRecord }
  | { readonly kind: "stale_lease" | "requester_access_lost" | "forbidden" };

interface CompleteHandoffExportInputBase {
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

export type CompleteHandoffExportInputRecord =
  | (CompleteHandoffExportInputBase & {
      readonly resultStatus: "ready";
      readonly usedSourceConversationIds: readonly ConversationId[];
      readonly visibleMemoryItemIds: readonly string[];
    })
  | (CompleteHandoffExportInputBase & {
      readonly resultStatus: "failed" | "retry";
      readonly usedSourceConversationIds?:
        readonly ConversationId[] | undefined;
      readonly visibleMemoryItemIds?: readonly string[] | undefined;
    });

export interface CompleteHandoffExportResult {
  readonly kind:
    | "committed"
    | "requeued"
    | "requester_access_lost"
    | "stale_lease"
    | "not_found"
    | "invalid_input";
  readonly status: HandoffExportStatusDb | null;
  readonly attempt: number | null;
  readonly artefactId: ArtefactId | null;
  readonly artefactVersionId: ArtefactVersionId | null;
}

export type HandoffMutationDbFailure =
  HandoffQueryDbFailure | PolicyBudgetDbFailure;
export type HandoffQueryDbFailure =
  | { readonly _tag: "InvalidInput"; readonly reason: string }
  | { readonly _tag: "Forbidden"; readonly reason: string }
  | { readonly _tag: "ConversationUnavailable"; readonly reason: string }
  | { readonly _tag: "RequestUnavailable"; readonly reason: string }
  | { readonly _tag: "MessageUnavailable"; readonly reason: string }
  | { readonly _tag: "ArtefactUnavailable"; readonly reason: string }
  | { readonly _tag: "MemoryUnavailable"; readonly reason: string }
  | {
      readonly _tag: "MemoryVersionConflict";
      readonly reason: string;
      readonly memoryId: MemoryId;
      readonly currentVersion: number;
    }
  | { readonly _tag: "HandoffUnavailable"; readonly reason: string }
  | { readonly _tag: "HandoffExportUnavailable"; readonly reason: string }
  | { readonly _tag: "IdempotencyConflict"; readonly reason: string }
  | { readonly _tag: "Conflict"; readonly reason: string }
  | DbFailure;

function storageFailure(reason: string): StorageFailure {
  return { _tag: "StorageUnavailable", reason };
}

function isHandoffStatus(value: unknown): value is StoredHandoffStatus {
  return (
    value === "open" ||
    value === "accepted" ||
    value === "needs_clarification" ||
    value === "returned" ||
    value === "completed" ||
    value === "declined" ||
    value === "cancelled"
  );
}

function isHandoffAction(value: unknown): value is StoredHandoffAction {
  return (
    value === "create" ||
    value === "accept" ||
    value === "ask_clarification" ||
    value === "provide_clarification" ||
    value === "return_result" ||
    value === "complete" ||
    value === "decline" ||
    value === "cancel"
  );
}

function isHandoffExportStatus(value: unknown): value is HandoffExportStatusDb {
  return (
    value === "pending" ||
    value === "exporting" ||
    value === "ready" ||
    value === "failed"
  );
}

function isArtefactScanStatus(value: unknown): value is ArtefactScanStatus {
  return (
    value === "pending" ||
    value === "scanning" ||
    value === "clean" ||
    value === "quarantined" ||
    value === "scan_failed"
  );
}

function isConversationKind(value: unknown): value is SearchConversationKind {
  return (
    value === "public_channel" ||
    value === "private_channel" ||
    value === "dm" ||
    value === "group_dm"
  );
}

function isHandoffItemKind(value: unknown): value is HandoffItemKindDb {
  return value === "message" || value === "artefact_version";
}

function isHandoffRedactionReason(
  value: unknown,
): value is HandoffRedactionReasonDb {
  return (
    value === "access_lost" ||
    value === "deleted" ||
    value === "revoked" ||
    value === "quarantined"
  );
}

function parseSafeInt(value: unknown): Result<number, string> {
  if (typeof value === "number" && Number.isSafeInteger(value)) {
    return { ok: true, value };
  }
  if (typeof value === "bigint") {
    const n = Number(value);
    if (Number.isSafeInteger(n) && BigInt(n) === value) {
      return { ok: true, value: n };
    }
  }
  if (typeof value === "string" && /^-?\d+$/.test(value)) {
    const n = Number(value);
    if (Number.isSafeInteger(n)) {
      return { ok: true, value: n };
    }
  }
  return { ok: false, error: "invalid safe integer" };
}

function parseOptionalInt(value: unknown): Result<number | null, string> {
  if (value === null || value === undefined) return { ok: true, value: null };
  return parseSafeInt(value);
}

function parseOptionalString(value: unknown): Result<string | null, string> {
  if (value === null || value === undefined) return { ok: true, value: null };
  if (typeof value === "string") return { ok: true, value };
  return { ok: false, error: "invalid nullable string" };
}

function parseRequiredDate(value: unknown): Result<Date, string> {
  const parsed = parseOptionalDate(value);
  if (!parsed.ok || parsed.value === null) {
    return { ok: false, error: "missing required timestamp" };
  }
  return { ok: true, value: parsed.value };
}

function parseOptionalUuid<T>(
  value: unknown,
  parser: (raw: string) => Result<T, string>,
): Result<T | null, string> {
  if (value === null || value === undefined) return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false, error: "invalid uuid" };
  return parser(value);
}

function parseJsonValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

function parseStringArrayJson(
  value: unknown,
): Result<readonly string[], string> {
  const raw = parseJsonValue(value);
  if (!Array.isArray(raw)) {
    return { ok: false, error: "expected string array json" };
  }
  const out: string[] = [];
  for (const elem of raw) {
    if (typeof elem !== "string") {
      return { ok: false, error: "expected string element in json array" };
    }
    out.push(elem);
  }
  return { ok: true, value: out };
}

function parseCitationsJson(
  value: unknown,
): Result<readonly HandoffCitationRecord[], string> {
  const raw = parseJsonValue(value);
  if (!Array.isArray(raw)) {
    return { ok: false, error: "expected citations array json" };
  }
  const out: HandoffCitationRecord[] = [];
  for (const elem of raw) {
    if (
      !isRecord(elem) ||
      typeof elem.label !== "string" ||
      typeof elem.reference !== "string"
    ) {
      return { ok: false, error: "corrupt citation entry" };
    }
    out.push({ label: elem.label, reference: elem.reference });
  }
  return { ok: true, value: out };
}

async function loadParticipantDisplayNamesInTx(
  tx: RlsTx,
  workspaceId: WorkspaceId,
  participantIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const uniqueIds = [...new Set(participantIds)];
  const map = new Map<string, string>();
  if (uniqueIds.length === 0) return map;
  const rows = await tx
    .select({
      id: participants.id,
      displayName: participants.displayName,
    })
    .from(participants)
    .where(
      and(
        eq(participants.workspaceId, workspaceId),
        inArray(participants.id, uniqueIds),
      ),
    );
  for (const row of rows) {
    map.set(row.id, row.displayName);
  }
  return map;
}

function parseHandoffSummaryRow(
  row: {
    readonly id: string;
    readonly workspaceId: string;
    readonly conversationId: string;
    readonly requestId: string | null;
    readonly senderParticipantId: string;
    readonly recipientParticipantId: string;
    readonly status: string;
    readonly title: string;
    readonly objective: string;
    readonly summary: string;
    readonly expectedResult: string;
    readonly decisions: unknown;
    readonly constraints: unknown;
    readonly openQuestions: unknown;
    readonly citations: unknown;
    readonly resultSummary: string | null;
    readonly originMessageId: string | null;
    readonly latestMessageId: string | null;
    readonly closedAt: Date | null;
    readonly createdAt: Date;
    readonly updatedAt: Date;
  },
  displayNames: ReadonlyMap<string, string>,
): Result<HandoffSummaryRecord, StorageFailure> {
  const id = parseHandoffId(row.id);
  const workspaceId = parseWorkspaceId(row.workspaceId);
  const conversationId = parseConversationId(row.conversationId);
  const requestId = parseOptionalUuid(row.requestId, parseRequestId);
  const senderId = parseParticipantId(row.senderParticipantId);
  const recipientId = parseParticipantId(row.recipientParticipantId);
  const originMsgId = parseOptionalUuid(row.originMessageId, parseMessageId);
  const latestMsgId = parseOptionalUuid(row.latestMessageId, parseMessageId);
  const decisions = parseStringArrayJson(row.decisions);
  const constraints = parseStringArrayJson(row.constraints);
  const openQuestions = parseStringArrayJson(row.openQuestions);
  const citations = parseCitationsJson(row.citations);

  if (
    !id.ok ||
    !workspaceId.ok ||
    !conversationId.ok ||
    !requestId.ok ||
    !senderId.ok ||
    !recipientId.ok ||
    !isHandoffStatus(row.status) ||
    !originMsgId.ok ||
    !latestMsgId.ok ||
    !decisions.ok ||
    !constraints.ok ||
    !openQuestions.ok ||
    !citations.ok
  ) {
    return {
      ok: false,
      error: storageFailure("corrupt stored handoff row"),
    };
  }

  return {
    ok: true,
    value: {
      id: id.value,
      workspaceId: workspaceId.value,
      conversationId: conversationId.value,
      requestId: requestId.value,
      senderParticipantId: senderId.value,
      senderDisplayName: displayNames.get(senderId.value) ?? null,
      recipientParticipantId: recipientId.value,
      recipientDisplayName: displayNames.get(recipientId.value) ?? null,
      status: row.status,
      title: row.title,
      objective: row.objective,
      summary: row.summary,
      expectedResult: row.expectedResult,
      decisions: decisions.value,
      constraints: constraints.value,
      openQuestions: openQuestions.value,
      citations: citations.value,
      resultSummary: row.resultSummary,
      originMessageId: originMsgId.value,
      latestMessageId: latestMsgId.value,
      closedAt: row.closedAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    },
  };
}

function parseHandoffExportRow(row: {
  readonly id: unknown;
  readonly handoffId: unknown;
  readonly conversationId: unknown;
  readonly requestedByParticipantId: unknown;
  readonly status: unknown;
  readonly schemaVersion: unknown;
  readonly artefactId: unknown;
  readonly artefactVersionId: unknown;
  readonly artefactScanStatus: unknown;
  readonly manifestSha256: unknown;
  readonly archiveSha256: unknown;
  readonly archiveSizeBytes: unknown;
  readonly redactedItemCount: unknown;
  readonly errorReason: unknown;
  readonly completedAt: unknown;
  readonly createdAt: unknown;
  readonly updatedAt: unknown;
}): Result<HandoffExportRecord, StorageFailure> {
  const id =
    typeof row.id === "string"
      ? parseHandoffExportId(row.id)
      : { ok: false as const, error: "missing id" };
  const handoffId =
    typeof row.handoffId === "string"
      ? parseHandoffId(row.handoffId)
      : { ok: false as const, error: "missing handoffId" };
  const conversationId =
    typeof row.conversationId === "string"
      ? parseConversationId(row.conversationId)
      : { ok: false as const, error: "missing conversationId" };
  const requestedBy =
    typeof row.requestedByParticipantId === "string"
      ? parseParticipantId(row.requestedByParticipantId)
      : { ok: false as const, error: "missing requester" };
  const artefactId = parseOptionalUuid(row.artefactId, parseArtefactId);
  const artefactVersionId = parseOptionalUuid(
    row.artefactVersionId,
    parseArtefactVersionId,
  );
  const manifestSha = parseOptionalString(row.manifestSha256);
  const archiveSha = parseOptionalString(row.archiveSha256);
  const archiveSizeBytes = parseOptionalInt(row.archiveSizeBytes);
  const redactedItemCount = parseSafeInt(row.redactedItemCount);
  const errorReason = parseOptionalString(row.errorReason);
  const completedAt = parseOptionalDate(row.completedAt);
  const createdAt = parseRequiredDate(row.createdAt);
  const updatedAt = parseRequiredDate(row.updatedAt);

  let artefactScanStatus: ArtefactScanStatus | null = null;
  if (row.artefactScanStatus !== null && row.artefactScanStatus !== undefined) {
    if (!isArtefactScanStatus(row.artefactScanStatus)) {
      return {
        ok: false,
        error: storageFailure("corrupt handoff export scan status"),
      };
    }
    artefactScanStatus = row.artefactScanStatus;
  }

  if (
    !id.ok ||
    !handoffId.ok ||
    !conversationId.ok ||
    !requestedBy.ok ||
    !isHandoffExportStatus(row.status) ||
    row.schemaVersion !== HANDOFF_SCHEMA_VERSION_DB ||
    !artefactId.ok ||
    !artefactVersionId.ok ||
    !manifestSha.ok ||
    !archiveSha.ok ||
    !archiveSizeBytes.ok ||
    !redactedItemCount.ok ||
    !errorReason.ok ||
    !completedAt.ok ||
    !createdAt.ok ||
    !updatedAt.ok
  ) {
    return {
      ok: false,
      error: storageFailure("corrupt stored handoff export row"),
    };
  }

  return {
    ok: true,
    value: {
      id: id.value,
      handoffId: handoffId.value,
      conversationId: conversationId.value,
      requestedByParticipantId: requestedBy.value,
      status: row.status,
      schemaVersion: HANDOFF_SCHEMA_VERSION_DB,
      artefactId: artefactId.value,
      artefactVersionId: artefactVersionId.value,
      artefactScanStatus,
      manifestSha256: manifestSha.value,
      archiveSha256: archiveSha.value,
      archiveSizeBytes: archiveSizeBytes.value,
      redactedItemCount: redactedItemCount.value,
      errorReason: errorReason.value,
      completedAt: completedAt.value,
      createdAt: createdAt.value,
      updatedAt: updatedAt.value,
    },
  };
}

export async function createHandoffInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: CreateHandoffInputRecord,
): Promise<Result<CreatedHandoffRecord, HandoffMutationDbFailure>> {
  if (!principal.scopes.includes("handoffs:write")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing handoffs:write scope" },
    };
  }

  const itemsJson = JSON.stringify(
    input.items.map((item) =>
      item.itemKind === "message"
        ? {
            itemKind: "message",
            sourceConversationId: item.sourceConversationId,
            messageId: item.messageId,
            note: item.note,
          }
        : {
            itemKind: "artefact_version",
            sourceConversationId: item.sourceConversationId,
            artefactId: item.artefactId,
            artefactVersionId: item.artefactVersionId,
            note: item.note,
          },
    ),
  );

  const memories = input.memories ?? [];
  const memoriesJson =
    memories.length === 0
      ? null
      : JSON.stringify(
          memories.map((m) => ({
            memoryId: m.memoryId,
            ...(m.expectedVersion !== null
              ? { expectedVersion: m.expectedVersion }
              : {}),
            ...(m.note !== null ? { note: m.note } : {}),
          })),
        );

  let rows: Iterable<unknown>;
  try {
    await tx.execute(sql`set local lock_timeout = '2s'`);
    await tx.execute(sql`set local statement_timeout = '5s'`);
    rows = await tx.execute(sql`
      select
        outcome,
        handoff_id,
        status,
        origin_message_id,
        latest_message_id,
        message_sequence::text as message_sequence,
        outbox_id,
        inbox_count,
        created_at,
        updated_at,
        replayed,
        closed_at,
        result_summary,
        conflict_memory_id::text as conflict_memory_id,
        conflict_current_version
      from private.create_handoff_in_tx(
        ${input.conversationId}::uuid,
        ${input.recipientParticipantId}::uuid,
        ${input.requestId}::uuid,
        ${input.title}::text,
        ${input.objective}::text,
        ${input.summary}::text,
        ${input.expectedResult}::text,
        ${JSON.stringify(input.decisions)}::jsonb,
        ${JSON.stringify(input.constraints)}::jsonb,
        ${JSON.stringify(input.openQuestions)}::jsonb,
        ${JSON.stringify(input.citations)}::jsonb,
        ${itemsJson}::jsonb,
        ${input.idempotencyKey}::text,
        ${memoriesJson}::jsonb
      )
    `);
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        mapWriteRefusal(error, "step") ??
        storageFailure(
          `create_handoff_in_tx failed (${readPgErrorCode(error) ?? "unknown"})`,
        ),
    };
  }

  const [row] = Array.from(rows);
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return {
      ok: false,
      error: storageFailure("corrupt create_handoff_in_tx response"),
    };
  }

  switch (row.outcome) {
    case "ok":
      break;
    case "invalid_input":
      return {
        ok: false,
        error: { _tag: "InvalidInput", reason: "invalid handoff payload" },
      };
    case "item_limit_exceeded":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "at most 50 items are allowed per handoff",
        },
      };
    case "invalid_recipient":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason:
            "recipient must be an active conversation member other than the sender",
        },
      };
    case "forbidden_scope":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "missing required scope to create handoff",
        },
      };
    case "forbidden_credential":
    case "forbidden_connection":
    case "forbidden_contact":
    case "forbidden_participant":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "caller principal is not active" },
      };
    case "forbidden_membership":
    case "forbidden_source_membership":
      return {
        ok: false,
        error: {
          _tag: "ConversationUnavailable",
          reason: "conversation is unavailable",
        },
      };
    case "conversation_archived":
      return {
        ok: false,
        error: {
          _tag: "Conflict",
          reason: "cannot create handoff in archived conversation",
        },
      };
    case "dm_peer_revoked":
      return {
        ok: false,
        error: {
          _tag: "ConversationUnavailable",
          reason: "direct message participant is revoked",
        },
      };
    case "request_unavailable":
      return {
        ok: false,
        error: {
          _tag: "RequestUnavailable",
          reason: "linked request is unavailable",
        },
      };
    case "artefact_unavailable":
      return {
        ok: false,
        error: {
          _tag: "ArtefactUnavailable",
          reason:
            "bundled artefact version must be clean, unrevoked, unrestricted, and in the declared source conversation",
        },
      };
    case "message_unavailable":
      return {
        ok: false,
        error: {
          _tag: "MessageUnavailable",
          reason: "bundled message is unavailable",
        },
      };
    case "memory_unavailable":
      return {
        ok: false,
        error: {
          _tag: "MemoryUnavailable",
          reason: "attached memory record is unavailable",
        },
      };
    case "memory_version_conflict": {
      const conflictMemoryId =
        typeof row.conflict_memory_id === "string"
          ? parseMemoryId(row.conflict_memory_id)
          : { ok: false as const, error: "missing conflict_memory_id" };
      const conflictVersion = parseSafeInt(row.conflict_current_version);
      if (
        !conflictMemoryId.ok ||
        !conflictVersion.ok ||
        conflictVersion.value < 1
      ) {
        return {
          ok: false,
          error: storageFailure(
            "corrupt create_handoff_in_tx memory_version_conflict details",
          ),
        };
      }
      return {
        ok: false,
        error: {
          _tag: "MemoryVersionConflict",
          reason: "attached memory version changed before handoff creation",
          memoryId: conflictMemoryId.value,
          currentVersion: conflictVersion.value,
        },
      };
    }
    case "idempotency_conflict":
      return {
        ok: false,
        error: {
          _tag: "IdempotencyConflict",
          reason: "idempotencyKey already used with different handoff payload",
        },
      };
    default:
      return {
        ok: false,
        error: storageFailure(
          `unexpected create_handoff outcome: ${row.outcome}`,
        ),
      };
  }

  const handoffId =
    typeof row.handoff_id === "string"
      ? parseHandoffId(row.handoff_id)
      : { ok: false as const, error: "missing handoff_id" };
  const originMsgId =
    typeof row.origin_message_id === "string"
      ? parseMessageId(row.origin_message_id)
      : { ok: false as const, error: "missing origin_message_id" };
  const latestMsgId = parseOptionalUuid(row.latest_message_id, parseMessageId);
  const messageSequence = parseBigIntString(row.message_sequence);
  const outboxId = parseOptionalUuid(row.outbox_id, parseOutboxId);
  const inboxCount = parseSafeInt(row.inbox_count);
  const createdAt = parseRequiredDate(row.created_at);
  const updatedAt = parseRequiredDate(row.updated_at);
  const closedAt = parseOptionalDate(row.closed_at);
  const resultSummary = parseOptionalString(row.result_summary);

  if (
    !handoffId.ok ||
    !isHandoffStatus(row.status) ||
    !originMsgId.ok ||
    !latestMsgId.ok ||
    !messageSequence.ok ||
    !outboxId.ok ||
    !inboxCount.ok ||
    !createdAt.ok ||
    !updatedAt.ok ||
    !closedAt.ok ||
    !resultSummary.ok ||
    typeof row.replayed !== "boolean"
  ) {
    return {
      ok: false,
      error: storageFailure("corrupt create_handoff_in_tx receipt"),
    };
  }

  const displayNames = await loadParticipantDisplayNamesInTx(
    tx,
    principal.workspaceId,
    [principal.participantId, input.recipientParticipantId],
  );

  return {
    ok: true,
    value: {
      handoff: {
        id: handoffId.value,
        workspaceId: principal.workspaceId,
        conversationId: input.conversationId,
        requestId: input.requestId,
        senderParticipantId: principal.participantId,
        senderDisplayName: displayNames.get(principal.participantId) ?? null,
        recipientParticipantId: input.recipientParticipantId,
        recipientDisplayName:
          displayNames.get(input.recipientParticipantId) ?? null,
        status: row.status,
        title: input.title,
        objective: input.objective,
        summary: input.summary,
        expectedResult: input.expectedResult,
        decisions: input.decisions,
        constraints: input.constraints,
        openQuestions: input.openQuestions,
        citations: input.citations,
        resultSummary: resultSummary.value,
        originMessageId: originMsgId.value,
        latestMessageId: latestMsgId.value,
        closedAt: closedAt.value,
        createdAt: createdAt.value,
        updatedAt: updatedAt.value,
      },
      originMessageId: originMsgId.value,
      messageSequence: messageSequence.value,
      outboxId: outboxId.value,
      inboxCount: inboxCount.value,
      replayed: row.replayed,
    },
  };
}

export async function createHandoff(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: CreateHandoffInputRecord,
): Promise<Result<CreatedHandoffRecord, HandoffMutationDbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    createHandoffInTx(tx, principal, input),
  );
}

export async function listHandoffsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  query: ListHandoffsQueryRecord,
): Promise<Result<ListHandoffsResultRecord, HandoffQueryDbFailure>> {
  if (!principal.scopes.includes("handoffs:read")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing handoffs:read scope" },
    };
  }
  const scopeRows = await tx.execute(
    sql`select private.has_scope('handoffs:read') as can_read`,
  );
  const scopeFirst = scopeRows[0];
  if (!isRecord(scopeFirst) || scopeFirst.can_read !== true) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "missing active handoffs:read scope",
      },
    };
  }

  const conditions: SQL[] = [eq(handoffs.workspaceId, principal.workspaceId)];
  if (query.conversationId !== null) {
    conditions.push(eq(handoffs.conversationId, query.conversationId));
  }
  if (query.role === "sender") {
    conditions.push(eq(handoffs.senderParticipantId, principal.participantId));
  } else if (query.role === "recipient") {
    conditions.push(
      eq(handoffs.recipientParticipantId, principal.participantId),
    );
  }
  if (query.status !== null) {
    if (query.status === "active") {
      conditions.push(
        inArray(handoffs.status, [
          "open",
          "accepted",
          "needs_clarification",
          "returned",
        ]),
      );
    } else if (query.status === "terminal") {
      conditions.push(
        inArray(handoffs.status, ["completed", "declined", "cancelled"]),
      );
    } else {
      conditions.push(eq(handoffs.status, query.status));
    }
  }
  if (query.cursor !== null) {
    conditions.push(
      sql`(${handoffs.createdAt}, ${handoffs.id}) < (${query.cursor.createdAt}::timestamptz, ${query.cursor.id}::uuid)`,
    );
  }

  const rows = await tx
    .select({
      id: handoffs.id,
      workspaceId: handoffs.workspaceId,
      conversationId: handoffs.conversationId,
      requestId: handoffs.requestId,
      senderParticipantId: handoffs.senderParticipantId,
      recipientParticipantId: handoffs.recipientParticipantId,
      status: handoffs.status,
      title: handoffs.title,
      objective: handoffs.objective,
      summary: handoffs.summary,
      expectedResult: handoffs.expectedResult,
      decisions: handoffs.decisions,
      constraints: handoffs.constraints,
      openQuestions: handoffs.openQuestions,
      citations: handoffs.citations,
      resultSummary: handoffs.resultSummary,
      originMessageId: handoffs.originMessageId,
      latestMessageId: handoffs.latestMessageId,
      closedAt: handoffs.closedAt,
      createdAt: handoffs.createdAt,
      createdAtCursor: sql<string>`pg_catalog.to_char(${handoffs.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      updatedAt: handoffs.updatedAt,
    })
    .from(handoffs)
    .where(and(...conditions))
    .orderBy(desc(handoffs.createdAt), desc(handoffs.id))
    .limit(query.limit + 1);

  const hasMore = rows.length > query.limit;
  const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
  const participantIds: string[] = [];
  for (const row of pageRows) {
    participantIds.push(row.senderParticipantId, row.recipientParticipantId);
  }
  const displayNames = await loadParticipantDisplayNamesInTx(
    tx,
    principal.workspaceId,
    participantIds,
  );

  const summaries: HandoffSummaryRecord[] = [];
  const cursorStrings: string[] = [];
  for (const row of pageRows) {
    const parsed = parseHandoffSummaryRow(row, displayNames);
    if (!parsed.ok) return parsed;
    summaries.push(parsed.value);
    cursorStrings.push(row.createdAtCursor);
  }

  const last = summaries[summaries.length - 1];
  const lastCursorStr = cursorStrings[cursorStrings.length - 1];
  const nextCursor: HandoffListCursorRecord | null =
    hasMore && last !== undefined && lastCursorStr !== undefined
      ? { createdAt: lastCursorStr, id: last.id }
      : null;

  return {
    ok: true,
    value: {
      handoffs: summaries,
      hasMore,
      nextCursor,
    },
  };
}

export async function listHandoffs(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  query: ListHandoffsQueryRecord,
): Promise<Result<ListHandoffsResultRecord, HandoffQueryDbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    listHandoffsInTx(tx, principal, query),
  );
}

export async function getHandoffInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  handoffId: HandoffId,
): Promise<Result<GetHandoffResultRecord, HandoffQueryDbFailure>> {
  if (!principal.scopes.includes("handoffs:read")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing handoffs:read scope" },
    };
  }

  const scopeRows = await tx.execute(sql`
    select
      private.has_scope('handoffs:read') as can_read_handoffs,
      private.has_scope('messages:read') as can_read_messages,
      private.has_scope('artefacts:read') as can_read_artefacts
  `);
  const scopeFirst = scopeRows[0];
  if (!isRecord(scopeFirst) || scopeFirst.can_read_handoffs !== true) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "missing active handoffs:read scope",
      },
    };
  }
  const canReadMessages =
    principal.scopes.includes("messages:read") &&
    scopeFirst.can_read_messages === true;
  const canReadArtefacts =
    principal.scopes.includes("artefacts:read") &&
    scopeFirst.can_read_artefacts === true;

  const handoffRows = await tx
    .select({
      id: handoffs.id,
      workspaceId: handoffs.workspaceId,
      conversationId: handoffs.conversationId,
      requestId: handoffs.requestId,
      senderParticipantId: handoffs.senderParticipantId,
      recipientParticipantId: handoffs.recipientParticipantId,
      status: handoffs.status,
      title: handoffs.title,
      objective: handoffs.objective,
      summary: handoffs.summary,
      expectedResult: handoffs.expectedResult,
      decisions: handoffs.decisions,
      constraints: handoffs.constraints,
      openQuestions: handoffs.openQuestions,
      citations: handoffs.citations,
      resultSummary: handoffs.resultSummary,
      originMessageId: handoffs.originMessageId,
      latestMessageId: handoffs.latestMessageId,
      closedAt: handoffs.closedAt,
      createdAt: handoffs.createdAt,
      updatedAt: handoffs.updatedAt,
    })
    .from(handoffs)
    .where(
      and(
        eq(handoffs.workspaceId, principal.workspaceId),
        eq(handoffs.id, handoffId),
      ),
    )
    .limit(1);

  const handoffRow = handoffRows[0];
  if (handoffRow === undefined) {
    return {
      ok: false,
      error: { _tag: "HandoffUnavailable", reason: "handoff is unavailable" },
    };
  }

  const convRows = await tx
    .select({
      id: conversations.id,
      kind: conversations.kind,
      slug: channels.slug,
      name: channels.name,
    })
    .from(conversations)
    .leftJoin(
      channels,
      and(
        eq(channels.workspaceId, conversations.workspaceId),
        eq(channels.conversationId, conversations.id),
      ),
    )
    .where(
      and(
        eq(conversations.workspaceId, principal.workspaceId),
        eq(conversations.id, handoffRow.conversationId),
      ),
    )
    .limit(1);
  const itemRows = await tx
    .select({
      id: handoffItems.id,
      position: handoffItems.position,
      itemKind: handoffItems.itemKind,
      sourceConversationId: handoffItems.sourceConversationId,
      messageId: handoffItems.messageId,
      artefactId: handoffItems.artefactId,
      artefactVersionId: handoffItems.artefactVersionId,
      note: handoffItems.note,
    })
    .from(handoffItems)
    .where(
      and(
        eq(handoffItems.workspaceId, principal.workspaceId),
        eq(handoffItems.handoffId, handoffId),
      ),
    )
    .orderBy(asc(handoffItems.position));
  const transitionRows = await tx
    .select({
      id: handoffTransitions.id,
      actorParticipantId: handoffTransitions.actorParticipantId,
      viaAdmin: handoffTransitions.viaAdmin,
      action: handoffTransitions.action,
      fromStatus: handoffTransitions.fromStatus,
      toStatus: handoffTransitions.toStatus,
      note: handoffTransitions.note,
      messageId: handoffTransitions.messageId,
      createdAt: handoffTransitions.createdAt,
    })
    .from(handoffTransitions)
    .where(
      and(
        eq(handoffTransitions.workspaceId, principal.workspaceId),
        eq(handoffTransitions.handoffId, handoffId),
      ),
    )
    .orderBy(asc(handoffTransitions.createdAt), asc(handoffTransitions.id));
  const exportRows = await tx
    .select({
      id: handoffExports.id,
      handoffId: handoffExports.handoffId,
      conversationId: handoffExports.conversationId,
      requestedByParticipantId: handoffExports.requestedByParticipantId,
      status: handoffExports.status,
      schemaVersion: handoffExports.schemaVersion,
      artefactId: handoffExports.artefactId,
      artefactVersionId: handoffExports.artefactVersionId,
      artefactScanStatus: artefactVersions.scanStatus,
      manifestSha256: handoffExports.manifestSha256,
      archiveSha256: handoffExports.archiveSha256,
      archiveSizeBytes: handoffExports.archiveSizeBytes,
      redactedItemCount: handoffExports.redactedItemCount,
      errorReason: handoffExports.errorReason,
      completedAt: handoffExports.completedAt,
      createdAt: handoffExports.createdAt,
      updatedAt: handoffExports.updatedAt,
    })
    .from(handoffExports)
    .leftJoin(
      artefactVersions,
      and(
        eq(artefactVersions.workspaceId, handoffExports.workspaceId),
        eq(artefactVersions.id, handoffExports.artefactVersionId),
      ),
    )
    .where(
      and(
        eq(handoffExports.workspaceId, principal.workspaceId),
        eq(handoffExports.handoffId, handoffId),
      ),
    )
    .orderBy(desc(handoffExports.createdAt), desc(handoffExports.id));

  const convRow = convRows[0];
  if (convRow === undefined || !isConversationKind(convRow.kind)) {
    return {
      ok: false,
      error: storageFailure("return conversation missing for handoff"),
    };
  }
  const parsedReturnConvId = parseConversationId(convRow.id);
  if (!parsedReturnConvId.ok) {
    return {
      ok: false,
      error: storageFailure("corrupt handoff return conversation id"),
    };
  }

  const visibleItems = new Set<string>();
  if (itemRows.length > 0) {
    const itemIds = `{${itemRows.map((item) => item.id).join(",")}}`;
    const rows = await tx.execute(sql`
      select i.id from public.handoff_items i
       where i.workspace_id = ${principal.workspaceId}::uuid and i.id = any(${itemIds}::uuid[])
         and case when i.item_kind = 'message' then
           private.is_message_visible_to_principal(i.workspace_id,i.source_conversation_id,i.message_id)
         else private.is_version_visible_to_principal(i.workspace_id,i.source_conversation_id,i.artefact_version_id) end
    `);
    for (const row of rows) {
      if (isRecord(row) && typeof row.id === "string") visibleItems.add(row.id);
    }
  }

  const authorizedMessageIds: string[] = [];
  const authorizedArtefactVersionIds: string[] = [];
  for (const item of itemRows) {
    if (!visibleItems.has(item.id)) {
      continue;
    }
    if (
      item.itemKind === "message" &&
      canReadMessages &&
      item.messageId !== null
    ) {
      authorizedMessageIds.push(item.messageId);
    } else if (
      item.itemKind === "artefact_version" &&
      canReadArtefacts &&
      item.artefactVersionId !== null
    ) {
      authorizedArtefactVersionIds.push(item.artefactVersionId);
    }
  }

  const messageById = new Map<
    string,
    {
      readonly id: string;
      readonly conversationId: string;
      readonly sequence: bigint;
      readonly senderParticipantId: string;
      readonly postedAt: Date;
      readonly blocks: unknown;
      readonly deletedAt: Date | null;
    }
  >();
  if (authorizedMessageIds.length > 0) {
    const msgRows = await tx
      .select({
        id: messages.id,
        conversationId: messages.conversationId,
        sequence: messages.sequence,
        senderParticipantId: messages.senderParticipantId,
        postedAt: messages.postedAt,
        blocks: messages.blocks,
        deletedAt: messages.deletedAt,
      })
      .from(messages)
      .where(
        and(
          eq(messages.workspaceId, principal.workspaceId),
          inArray(messages.id, authorizedMessageIds),
        ),
      );
    for (const m of msgRows) {
      messageById.set(m.id, m);
    }
  }

  const artefactByVersionId = new Map<
    string,
    {
      readonly versionId: string;
      readonly artefactId: string;
      readonly conversationId: string;
      readonly versionNumber: number;
      readonly title: string;
      readonly readsFirstVersion: boolean;
      readonly filename: string;
      readonly declaredMimeType: string;
      readonly detectedMimeType: string;
      readonly sizeBytes: number;
      readonly sha256: string;
      readonly scanStatus: string;
      readonly artefactRevokedAt: Date | null;
      readonly versionRevokedAt: Date | null;
    }
  >();
  if (authorizedArtefactVersionIds.length > 0) {
    const avRows = await tx
      .select({
        versionId: artefactVersions.id,
        artefactId: artefactVersions.artefactId,
        conversationId: artefacts.conversationId,
        versionNumber: artefactVersions.versionNumber,
        title: artefacts.title,
        readsFirstVersion: sql<boolean>`exists (
          select 1 from public.artefact_versions as named
           where named.artefact_id = artefacts.id and named.version_number = 1)`,
        filename: artefactVersions.filename,
        declaredMimeType: artefactVersions.declaredMimeType,
        detectedMimeType: artefactVersions.detectedMimeType,
        sizeBytes: artefactVersions.sizeBytes,
        sha256: artefactVersions.sha256,
        scanStatus: artefactVersions.scanStatus,
        artefactRevokedAt: artefacts.revokedAt,
        versionRevokedAt: artefactVersions.revokedAt,
      })
      .from(artefactVersions)
      .innerJoin(
        artefacts,
        and(
          eq(artefacts.workspaceId, artefactVersions.workspaceId),
          eq(artefacts.id, artefactVersions.artefactId),
        ),
      )
      .where(
        and(
          eq(artefactVersions.workspaceId, principal.workspaceId),
          inArray(artefactVersions.id, authorizedArtefactVersionIds),
        ),
      );
    for (const av of avRows) {
      const sizeBytes = Number(av.sizeBytes);
      if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0) {
        return {
          ok: false,
          error: storageFailure(
            "artefact version size_bytes out of safe range",
          ),
        };
      }
      artefactByVersionId.set(av.versionId, {
        ...av,
        sizeBytes,
      });
    }
  }

  const participantIds: string[] = [
    handoffRow.senderParticipantId,
    handoffRow.recipientParticipantId,
  ];
  for (const t of transitionRows) {
    participantIds.push(t.actorParticipantId);
  }
  for (const m of messageById.values()) {
    participantIds.push(m.senderParticipantId);
  }
  const displayNames = await loadParticipantDisplayNamesInTx(
    tx,
    principal.workspaceId,
    participantIds,
  );

  const summary = parseHandoffSummaryRow(handoffRow, displayNames);
  if (!summary.ok) return summary;

  const resolvedItems: HandoffResolvedItemRecord[] = [];
  for (const item of itemRows) {
    if (!isHandoffItemKind(item.itemKind)) {
      return {
        ok: false,
        error: storageFailure("corrupt handoff item kind"),
      };
    }
    const isVisible = visibleItems.has(item.id);
    if (item.itemKind === "message") {
      if (!isVisible || !canReadMessages || item.messageId === null) {
        resolvedItems.push({
          itemId: item.id,
          position: item.position,
          itemKind: "message",
          redacted: true,
          reason: "access_lost",
        });
        continue;
      }
      const msg = messageById.get(item.messageId);
      if (
        msg === undefined ||
        msg.conversationId !== item.sourceConversationId ||
        msg.deletedAt !== null
      ) {
        resolvedItems.push({
          itemId: item.id,
          position: item.position,
          itemKind: "message",
          redacted: true,
          reason: "deleted",
          sourceConversationId: item.sourceConversationId,
          messageId: item.messageId,
        });
        continue;
      }
      const parsedBlocks = parseStoredBlocks(msg.blocks);
      if (!parsedBlocks.ok) {
        return {
          ok: false,
          error: storageFailure("corrupt bundled message blocks"),
        };
      }
      resolvedItems.push({
        itemId: item.id,
        position: item.position,
        itemKind: "message",
        redacted: false,
        sourceConversationId: item.sourceConversationId,
        messageId: msg.id,
        sequence: msg.sequence.toString(),
        senderParticipantId: msg.senderParticipantId,
        senderDisplayName:
          displayNames.get(msg.senderParticipantId) ?? "Former Member",
        postedAt: msg.postedAt.toISOString(),
        blocks: parsedBlocks.value,
        note: item.note,
      });
    } else {
      if (
        !isVisible ||
        !canReadArtefacts ||
        item.artefactId === null ||
        item.artefactVersionId === null
      ) {
        resolvedItems.push({
          itemId: item.id,
          position: item.position,
          itemKind: "artefact_version",
          redacted: true,
          reason: "access_lost",
        });
        continue;
      }
      const av = artefactByVersionId.get(item.artefactVersionId);
      if (
        av === undefined ||
        av.conversationId !== item.sourceConversationId ||
        av.artefactId !== item.artefactId ||
        av.artefactRevokedAt !== null ||
        av.versionRevokedAt !== null
      ) {
        resolvedItems.push({
          itemId: item.id,
          position: item.position,
          itemKind: "artefact_version",
          redacted: true,
          reason: "revoked",
          sourceConversationId: item.sourceConversationId,
          artefactId: item.artefactId,
          artefactVersionId: item.artefactVersionId,
        });
        continue;
      }
      if (av.scanStatus !== "clean") {
        resolvedItems.push({
          itemId: item.id,
          position: item.position,
          itemKind: "artefact_version",
          redacted: true,
          reason: "quarantined",
          sourceConversationId: item.sourceConversationId,
          artefactId: item.artefactId,
          artefactVersionId: item.artefactVersionId,
        });
        continue;
      }
      resolvedItems.push({
        itemId: item.id,
        position: item.position,
        itemKind: "artefact_version",
        redacted: false,
        sourceConversationId: item.sourceConversationId,
        artefactId: av.artefactId,
        artefactVersionId: av.versionId,
        versionNumber: av.versionNumber,
        title: nameOfFile(av.title, av.filename, av.readsFirstVersion),
        filename: av.filename,
        declaredMimeType: av.declaredMimeType,
        detectedMimeType: av.detectedMimeType,
        sizeBytes: av.sizeBytes,
        sha256: av.sha256,
        archivePath: null,
        note: item.note,
      });
    }
  }

  const parsedTransitions: HandoffTransitionRecord[] = [];
  for (const t of transitionRows) {
    const tid = parseHandoffTransitionId(t.id);
    const actorId = parseParticipantId(t.actorParticipantId);
    const msgId = parseOptionalUuid(t.messageId, parseMessageId);
    if (
      !tid.ok ||
      !actorId.ok ||
      !msgId.ok ||
      !isHandoffAction(t.action) ||
      (t.fromStatus !== null && !isHandoffStatus(t.fromStatus)) ||
      !isHandoffStatus(t.toStatus)
    ) {
      return {
        ok: false,
        error: storageFailure("corrupt stored handoff transition row"),
      };
    }
    parsedTransitions.push({
      id: tid.value,
      actorParticipantId: actorId.value,
      actorDisplayName: displayNames.get(actorId.value) ?? null,
      viaAdmin: t.viaAdmin,
      action: t.action,
      fromStatus: t.fromStatus,
      toStatus: t.toStatus,
      note: t.note,
      messageId: msgId.value,
      createdAt: t.createdAt,
    });
  }

  const parsedExports: HandoffExportRecord[] = [];
  for (const expRow of exportRows) {
    const parsed = parseHandoffExportRow(expRow);
    if (!parsed.ok) return parsed;
    parsedExports.push(parsed.value);
  }

  let memRows: Iterable<unknown>;
  try {
    memRows = await tx.execute(sql`
      select private.read_handoff_memories_in_tx(${handoffId}::uuid) as memories_json
    `);
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        storageFailure(
          `read_handoff_memories_in_tx failed (${readPgErrorCode(error) ?? "unknown"})`,
        ),
    };
  }
  const [memFirst] = Array.from(memRows);
  if (!isRecord(memFirst)) {
    return {
      ok: false,
      error: storageFailure("read_handoff_memories_in_tx returned no row"),
    };
  }
  if (memFirst.memories_json === null) {
    return {
      ok: false,
      error: { _tag: "HandoffUnavailable", reason: "handoff is unavailable" },
    };
  }
  const parsedMemories = parsePinnedMemoryEntries(memFirst.memories_json);
  if (!parsedMemories.ok) return parsedMemories;

  return {
    ok: true,
    value: {
      handoff: summary.value,
      returnConversation: {
        id: parsedReturnConvId.value,
        kind: convRow.kind,
        slug: convRow.slug ?? null,
        name: convRow.name ?? null,
      },
      items: resolvedItems,
      memories: parsedMemories.value,
      transitions: parsedTransitions,
      exports: parsedExports,
    },
  };
}

export async function getHandoff(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  handoffId: HandoffId,
): Promise<Result<GetHandoffResultRecord, HandoffQueryDbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    getHandoffInTx(tx, principal, handoffId),
  );
}

export async function transitionHandoffInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: TransitionHandoffInputRecord,
): Promise<Result<TransitionedHandoffRecord, HandoffMutationDbFailure>> {
  if (!principal.scopes.includes("handoffs:write")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing handoffs:write scope" },
    };
  }

  let rows: Iterable<unknown>;
  try {
    await tx.execute(sql`set local lock_timeout = '2s'`);
    await tx.execute(sql`set local statement_timeout = '5s'`);
    rows = await tx.execute(sql`
      select
        outcome,
        handoff_id,
        transition_id,
        from_status,
        to_status,
        message_id,
        message_sequence::text as message_sequence,
        outbox_id,
        inbox_count,
        closed_at,
        updated_at,
        replayed
      from private.transition_handoff_in_tx(
        ${input.handoffId}::uuid,
        ${input.action}::text,
        ${input.note}::text,
        ${input.resultSummary}::text,
        ${input.idempotencyKey}::text
      )
    `);
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        mapWriteRefusal(error, "step") ??
        storageFailure(
          `transition_handoff_in_tx failed (${readPgErrorCode(error) ?? "unknown"})`,
        ),
    };
  }

  const [row] = Array.from(rows);
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return {
      ok: false,
      error: storageFailure("corrupt transition_handoff_in_tx response"),
    };
  }

  switch (row.outcome) {
    case "ok":
      break;
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "invalid handoff transition payload",
        },
      };
    case "forbidden_scope":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "missing handoffs:write scope" },
      };
    case "forbidden_credential":
    case "forbidden_connection":
    case "forbidden_contact":
    case "forbidden_participant":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "caller principal is not active" },
      };
    case "forbidden_actor":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "caller is not permitted to perform this handoff transition",
        },
      };
    case "handoff_unavailable":
      return {
        ok: false,
        error: { _tag: "HandoffUnavailable", reason: "handoff is unavailable" },
      };
    case "conversation_archived":
      return {
        ok: false,
        error: {
          _tag: "Conflict",
          reason: "cannot transition handoff in archived conversation",
        },
      };
    case "dm_peer_revoked":
      return {
        ok: false,
        error: {
          _tag: "ConversationUnavailable",
          reason: "direct message participant is revoked",
        },
      };
    case "invalid_transition":
      return {
        ok: false,
        error: {
          _tag: "Conflict",
          reason: "handoff cannot transition from its current status",
        },
      };
    case "idempotency_conflict":
      return {
        ok: false,
        error: {
          _tag: "IdempotencyConflict",
          reason:
            "idempotencyKey already used with different handoff transition payload",
        },
      };
    default:
      return {
        ok: false,
        error: storageFailure(
          `unexpected transition_handoff outcome: ${row.outcome}`,
        ),
      };
  }

  const handoffId =
    typeof row.handoff_id === "string"
      ? parseHandoffId(row.handoff_id)
      : { ok: false as const, error: "missing handoff_id" };
  const transitionId =
    typeof row.transition_id === "string"
      ? parseHandoffTransitionId(row.transition_id)
      : { ok: false as const, error: "missing transition_id" };
  const messageId = parseOptionalUuid(row.message_id, parseMessageId);
  const messageSequence =
    row.message_sequence === null || row.message_sequence === undefined
      ? { ok: true as const, value: null }
      : parseBigIntString(row.message_sequence);
  const outboxId = parseOptionalUuid(row.outbox_id, parseOutboxId);
  const inboxCount = parseSafeInt(row.inbox_count);
  const closedAt = parseOptionalDate(row.closed_at);
  const updatedAt = parseRequiredDate(row.updated_at);

  if (
    !handoffId.ok ||
    !transitionId.ok ||
    !isHandoffStatus(row.from_status) ||
    !isHandoffStatus(row.to_status) ||
    !messageId.ok ||
    !messageSequence.ok ||
    !outboxId.ok ||
    !inboxCount.ok ||
    !closedAt.ok ||
    !updatedAt.ok ||
    typeof row.replayed !== "boolean"
  ) {
    return {
      ok: false,
      error: storageFailure("corrupt transition_handoff_in_tx receipt"),
    };
  }

  return {
    ok: true,
    value: {
      handoffId: handoffId.value,
      transitionId: transitionId.value,
      fromStatus: row.from_status,
      toStatus: row.to_status,
      messageId: messageId.value,
      messageSequence: messageSequence.value,
      outboxId: outboxId.value,
      inboxCount: inboxCount.value,
      closedAt: closedAt.value,
      updatedAt: updatedAt.value,
      replayed: row.replayed,
    },
  };
}

export async function transitionHandoff(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: TransitionHandoffInputRecord,
): Promise<Result<TransitionedHandoffRecord, HandoffMutationDbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    transitionHandoffInTx(tx, principal, input),
  );
}

export async function adminCancelHandoffInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: AdminCancelHandoffInputRecord,
): Promise<Result<TransitionedHandoffRecord, HandoffMutationDbFailure>> {
  if (principal.kind !== "human") {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "workspace owner or admin human session required",
      },
    };
  }
  if (!principal.scopes.includes("handoffs:write")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing handoffs:write scope" },
    };
  }

  let rows: Iterable<unknown>;
  try {
    await tx.execute(sql`set local lock_timeout = '2s'`);
    await tx.execute(sql`set local statement_timeout = '5s'`);
    rows = await tx.execute(sql`
      select
        outcome,
        handoff_id,
        transition_id,
        from_status,
        to_status,
        closed_at,
        updated_at,
        replayed
      from private.admin_cancel_handoff_in_tx(
        ${input.handoffId}::uuid,
        ${input.reason}::text,
        ${input.idempotencyKey}::text
      )
    `);
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        mapWriteRefusal(error, "step") ??
        storageFailure(
          `admin_cancel_handoff_in_tx failed (${readPgErrorCode(error) ?? "unknown"})`,
        ),
    };
  }

  const [row] = Array.from(rows);
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return {
      ok: false,
      error: storageFailure("corrupt admin_cancel_handoff_in_tx response"),
    };
  }

  switch (row.outcome) {
    case "ok":
      break;
    case "invalid_input":
      return {
        ok: false,
        error: { _tag: "InvalidInput", reason: "invalid admin cancel input" },
      };
    case "forbidden_scope":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "missing handoffs:write scope" },
      };
    case "forbidden_credential":
    case "forbidden_participant":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "caller principal is not active" },
      };
    case "forbidden_admin":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "workspace owner or admin privileges are required",
        },
      };
    case "handoff_unavailable":
      return {
        ok: false,
        error: { _tag: "HandoffUnavailable", reason: "handoff is unavailable" },
      };
    case "invalid_transition":
      return {
        ok: false,
        error: {
          _tag: "Conflict",
          reason: "terminal handoff cannot be cancelled",
        },
      };
    case "idempotency_conflict":
      return {
        ok: false,
        error: {
          _tag: "IdempotencyConflict",
          reason: "idempotencyKey already used with different cancel payload",
        },
      };
    default:
      return {
        ok: false,
        error: storageFailure(
          `unexpected admin_cancel_handoff outcome: ${row.outcome}`,
        ),
      };
  }

  const handoffId =
    typeof row.handoff_id === "string"
      ? parseHandoffId(row.handoff_id)
      : { ok: false as const, error: "missing handoff_id" };
  const transitionId =
    typeof row.transition_id === "string"
      ? parseHandoffTransitionId(row.transition_id)
      : { ok: false as const, error: "missing transition_id" };
  const closedAt = parseOptionalDate(row.closed_at);
  const updatedAt = parseRequiredDate(row.updated_at);

  if (
    !handoffId.ok ||
    !transitionId.ok ||
    !isHandoffStatus(row.from_status) ||
    !isHandoffStatus(row.to_status) ||
    !closedAt.ok ||
    !updatedAt.ok ||
    typeof row.replayed !== "boolean"
  ) {
    return {
      ok: false,
      error: storageFailure("corrupt admin_cancel_handoff_in_tx receipt"),
    };
  }

  return {
    ok: true,
    value: {
      handoffId: handoffId.value,
      transitionId: transitionId.value,
      fromStatus: row.from_status,
      toStatus: row.to_status,
      messageId: null,
      messageSequence: null,
      outboxId: null,
      inboxCount: 0,
      closedAt: closedAt.value,
      updatedAt: updatedAt.value,
      replayed: row.replayed,
    },
  };
}

export async function adminCancelHandoff(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: AdminCancelHandoffInputRecord,
): Promise<Result<TransitionedHandoffRecord, HandoffMutationDbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    adminCancelHandoffInTx(tx, principal, input),
  );
}

export async function requestHandoffExportInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: RequestHandoffExportInputRecord,
): Promise<Result<RequestedHandoffExportRecord, HandoffMutationDbFailure>> {
  if (!principal.scopes.includes("handoffs:read")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing handoffs:read scope" },
    };
  }

  let rows: Iterable<unknown>;
  try {
    await tx.execute(sql`set local lock_timeout = '2s'`);
    await tx.execute(sql`set local statement_timeout = '5s'`);
    rows = await tx.execute(sql`
      select
        outcome,
        export_id,
        handoff_id,
        conversation_id,
        status,
        schema_version,
        artefact_id,
        artefact_version_id,
        manifest_sha256,
        archive_sha256,
        archive_size_bytes,
        redacted_item_count,
        error_reason,
        created_at,
        updated_at,
        completed_at,
        replayed
      from private.request_handoff_export_in_tx(
        ${input.handoffId}::uuid,
        ${input.idempotencyKey}::text
      )
    `);
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        mapWriteRefusal(error, "step") ??
        storageFailure(
          `request_handoff_export_in_tx failed (${readPgErrorCode(error) ?? "unknown"})`,
        ),
    };
  }

  const [row] = Array.from(rows);
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return {
      ok: false,
      error: storageFailure("corrupt request_handoff_export_in_tx response"),
    };
  }

  switch (row.outcome) {
    case "ok":
      break;
    case "invalid_input":
      return {
        ok: false,
        error: { _tag: "InvalidInput", reason: "invalid handoff export input" },
      };
    case "forbidden_scope":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "missing handoffs:read scope" },
      };
    case "forbidden_credential":
    case "forbidden_connection":
    case "forbidden_contact":
    case "forbidden_participant":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "caller principal is not active" },
      };
    case "handoff_unavailable":
      return {
        ok: false,
        error: { _tag: "HandoffUnavailable", reason: "handoff is unavailable" },
      };
    case "idempotency_conflict":
      return {
        ok: false,
        error: {
          _tag: "IdempotencyConflict",
          reason:
            "idempotencyKey already used with different export scope or parameters",
        },
      };
    default:
      return {
        ok: false,
        error: storageFailure(
          `unexpected request_handoff_export outcome: ${row.outcome}`,
        ),
      };
  }

  let artefactScanStatus: ArtefactScanStatus | null = null;
  if (
    typeof row.artefact_version_id === "string" &&
    principal.scopes.includes("artefacts:read")
  ) {
    const avRows = await tx
      .select({ scanStatus: artefactVersions.scanStatus })
      .from(artefactVersions)
      .where(
        and(
          eq(artefactVersions.workspaceId, principal.workspaceId),
          eq(artefactVersions.id, row.artefact_version_id),
        ),
      )
      .limit(1);
    const av = avRows[0];
    if (av !== undefined && isArtefactScanStatus(av.scanStatus)) {
      artefactScanStatus = av.scanStatus;
    }
  }

  const parsed = parseHandoffExportRow({
    id: row.export_id,
    handoffId: row.handoff_id,
    conversationId: row.conversation_id,
    requestedByParticipantId: principal.participantId,
    status: row.status,
    schemaVersion: row.schema_version,
    artefactId: row.artefact_id,
    artefactVersionId: row.artefact_version_id,
    artefactScanStatus,
    manifestSha256: row.manifest_sha256,
    archiveSha256: row.archive_sha256,
    archiveSizeBytes: row.archive_size_bytes,
    redactedItemCount: row.redacted_item_count,
    errorReason: row.error_reason,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
  if (!parsed.ok || typeof row.replayed !== "boolean") {
    return {
      ok: false,
      error: storageFailure("corrupt request_handoff_export_in_tx receipt"),
    };
  }

  return {
    ok: true,
    value: {
      export: parsed.value,
      replayed: row.replayed,
    },
  };
}

export async function requestHandoffExport(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: RequestHandoffExportInputRecord,
): Promise<Result<RequestedHandoffExportRecord, HandoffMutationDbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    requestHandoffExportInTx(tx, principal, input),
  );
}

export async function getHandoffExportInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  handoffId: HandoffId,
  exportId: HandoffExportId,
): Promise<Result<HandoffExportRecord, HandoffQueryDbFailure>> {
  if (!principal.scopes.includes("handoffs:read")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing handoffs:read scope" },
    };
  }
  const scopeRows = await tx.execute(
    sql`select private.has_scope('handoffs:read') as can_read`,
  );
  const scopeFirst = scopeRows[0];
  if (!isRecord(scopeFirst) || scopeFirst.can_read !== true) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "missing active handoffs:read scope",
      },
    };
  }

  const rows = await tx
    .select({
      id: handoffExports.id,
      handoffId: handoffExports.handoffId,
      conversationId: handoffExports.conversationId,
      requestedByParticipantId: handoffExports.requestedByParticipantId,
      status: handoffExports.status,
      schemaVersion: handoffExports.schemaVersion,
      artefactId: handoffExports.artefactId,
      artefactVersionId: handoffExports.artefactVersionId,
      artefactScanStatus: artefactVersions.scanStatus,
      manifestSha256: handoffExports.manifestSha256,
      archiveSha256: handoffExports.archiveSha256,
      archiveSizeBytes: handoffExports.archiveSizeBytes,
      redactedItemCount: handoffExports.redactedItemCount,
      errorReason: handoffExports.errorReason,
      completedAt: handoffExports.completedAt,
      createdAt: handoffExports.createdAt,
      updatedAt: handoffExports.updatedAt,
    })
    .from(handoffExports)
    .leftJoin(
      artefactVersions,
      and(
        eq(artefactVersions.workspaceId, handoffExports.workspaceId),
        eq(artefactVersions.id, handoffExports.artefactVersionId),
      ),
    )
    .where(
      and(
        eq(handoffExports.workspaceId, principal.workspaceId),
        eq(handoffExports.handoffId, handoffId),
        eq(handoffExports.id, exportId),
      ),
    )
    .limit(1);

  const first = rows[0];
  if (first === undefined) {
    return {
      ok: false,
      error: {
        _tag: "HandoffExportUnavailable",
        reason: "handoff export is unavailable",
      },
    };
  }

  return parseHandoffExportRow(first);
}

export async function getHandoffExport(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  handoffId: HandoffId,
  exportId: HandoffExportId,
): Promise<Result<HandoffExportRecord, HandoffQueryDbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    getHandoffExportInTx(tx, principal, handoffId, exportId),
  );
}

export async function listDueHandoffExportsForWorker(
  rlsDb: RlsDb,
  options?: ListDueHandoffExportsOptions,
): Promise<Result<readonly DueHandoffExportTarget[], StorageFailure>> {
  const limit = options?.limit ?? DEFAULT_DUE_HANDOFF_EXPORTS_LIMIT;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_DUE_HANDOFF_EXPORTS_LIMIT
  ) {
    return {
      ok: false,
      error: storageFailure(
        "due handoff export limit must be between 1 and 200",
      ),
    };
  }
  const client = getInternalRlsClient(rlsDb);
  if (client === undefined) {
    return {
      ok: false,
      error: storageFailure(
        "unrecognized database handle rejected at boundary",
      ),
    };
  }
  try {
    const beforeParam =
      options?.before !== undefined ? options.before.toISOString() : null;
    const afterIdParam = options?.afterId ?? null;
    const rows = await client.begin(async (tx) => {
      await tx`set local statement_timeout = '5s'`;
      await tx`set local lock_timeout = '2s'`;
      return tx`
        select workspace_id, handoff_export_id, handoff_id, conversation_id, status
        from private.list_due_handoff_exports_for_worker(
          ${beforeParam}::timestamptz,
          ${afterIdParam}::uuid,
          ${limit}::integer
        )`;
    });
    const targets: DueHandoffExportTarget[] = [];
    for (const row of rows) {
      if (
        !isRecord(row) ||
        typeof row.workspace_id !== "string" ||
        typeof row.handoff_export_id !== "string" ||
        typeof row.handoff_id !== "string" ||
        typeof row.conversation_id !== "string" ||
        (row.status !== "pending" && row.status !== "exporting")
      ) {
        return {
          ok: false,
          error: storageFailure("malformed due handoff export row"),
        };
      }
      const ws = parseWorkspaceId(row.workspace_id);
      const exportId = parseHandoffExportId(row.handoff_export_id);
      const handoffId = parseHandoffId(row.handoff_id);
      const conversationId = parseConversationId(row.conversation_id);
      if (!ws.ok || !exportId.ok || !handoffId.ok || !conversationId.ok) {
        return {
          ok: false,
          error: storageFailure("corrupt due handoff export identifiers"),
        };
      }
      targets.push({
        workspaceId: ws.value,
        handoffExportId: exportId.value,
        handoffId: handoffId.value,
        conversationId: conversationId.value,
        status: row.status,
      });
    }
    return { ok: true, value: Object.freeze(targets) };
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        storageFailure(
          `list_due_handoff_exports_for_worker failed (${readPgErrorCode(error) ?? "unknown"})`,
        ),
    };
  }
}

export async function claimHandoffExportInTx(
  tx: RlsTx,
  handoffExportId: HandoffExportId,
  leaseSeconds: number,
): Promise<Result<ClaimHandoffExportResult, StorageFailure>> {
  try {
    const rows = await tx.execute(sql`
      select
        outcome,
        export_id,
        handoff_id,
        conversation_id,
        requested_by_participant_id,
        lease_token,
        attempt
      from private.claim_handoff_export_in_tx(
        ${handoffExportId}::uuid,
        ${leaseSeconds}::integer
      )
    `);
    const first = rows[0];
    if (!isRecord(first) || typeof first.outcome !== "string") {
      return {
        ok: false,
        error: storageFailure("claim_handoff_export_in_tx returned no row"),
      };
    }
    switch (first.outcome) {
      case "claimed": {
        if (
          typeof first.export_id !== "string" ||
          typeof first.handoff_id !== "string" ||
          typeof first.conversation_id !== "string" ||
          typeof first.requested_by_participant_id !== "string" ||
          typeof first.lease_token !== "string"
        ) {
          return {
            ok: false,
            error: storageFailure("malformed claim_handoff_export row"),
          };
        }
        const expId = parseHandoffExportId(first.export_id);
        const hId = parseHandoffId(first.handoff_id);
        const cId = parseConversationId(first.conversation_id);
        const reqId = parseParticipantId(first.requested_by_participant_id);
        const attempt = parseSafeInt(first.attempt);
        if (!expId.ok || !hId.ok || !cId.ok || !reqId.ok || !attempt.ok) {
          return {
            ok: false,
            error: storageFailure("corrupt claim_handoff_export fields"),
          };
        }
        return {
          ok: true,
          value: {
            kind: "claimed",
            claim: {
              exportId: expId.value,
              handoffId: hId.value,
              conversationId: cId.value,
              requestedByParticipantId: reqId.value,
              leaseToken: first.lease_token,
              attempt: attempt.value,
            },
          },
        };
      }
      case "already_terminal":
      case "not_due":
      case "busy":
      case "not_found":
      case "exhausted":
      case "forbidden":
        return { ok: true, value: { kind: first.outcome } };
      default:
        return {
          ok: false,
          error: storageFailure(
            `unexpected claim_handoff_export outcome: ${first.outcome}`,
          ),
        };
    }
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        storageFailure(
          `claim_handoff_export_in_tx failed (${readPgErrorCode(error) ?? "unknown"})`,
        ),
    };
  }
}

export async function claimHandoffExport(
  rlsDb: RlsDb,
  principal: HandoffExportWorkerPrincipal,
  leaseSeconds: number,
): Promise<Result<ClaimHandoffExportResult, DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    claimHandoffExportInTx(tx, principal.handoffExportId, leaseSeconds),
  );
}

function parseHandoffJsonFromExportContext(
  raw: unknown,
): Result<HandoffSummaryRecord, StorageFailure> {
  const obj = parseJsonValue(raw);
  if (!isRecord(obj)) {
    return { ok: false, error: storageFailure("corrupt export handoff_json") };
  }
  const id =
    typeof obj.id === "string"
      ? parseHandoffId(obj.id)
      : { ok: false as const, error: "id" };
  const workspaceId =
    typeof obj.workspaceId === "string"
      ? parseWorkspaceId(obj.workspaceId)
      : { ok: false as const, error: "workspaceId" };
  const conversationId =
    typeof obj.conversationId === "string"
      ? parseConversationId(obj.conversationId)
      : { ok: false as const, error: "conversationId" };
  const requestId = parseOptionalUuid(obj.requestId, parseRequestId);
  const senderId =
    typeof obj.senderParticipantId === "string"
      ? parseParticipantId(obj.senderParticipantId)
      : { ok: false as const, error: "sender" };
  const recipientId =
    typeof obj.recipientParticipantId === "string"
      ? parseParticipantId(obj.recipientParticipantId)
      : { ok: false as const, error: "recipient" };
  const senderDisplayName = parseOptionalString(obj.senderDisplayName);
  const recipientDisplayName = parseOptionalString(obj.recipientDisplayName);
  const decisions = parseStringArrayJson(obj.decisions);
  const constraints = parseStringArrayJson(obj.constraints);
  const openQuestions = parseStringArrayJson(obj.openQuestions);
  const citations = parseCitationsJson(obj.citations);
  const resultSummary = parseOptionalString(obj.resultSummary);
  const originMsgId = parseOptionalUuid(obj.originMessageId, parseMessageId);
  const latestMsgId = parseOptionalUuid(obj.latestMessageId, parseMessageId);
  const closedAt = parseOptionalDate(obj.closedAt);
  const createdAt = parseRequiredDate(obj.createdAt);
  const updatedAt = parseRequiredDate(obj.updatedAt);

  if (
    !id.ok ||
    !workspaceId.ok ||
    !conversationId.ok ||
    !requestId.ok ||
    !senderId.ok ||
    !recipientId.ok ||
    !senderDisplayName.ok ||
    !recipientDisplayName.ok ||
    !isHandoffStatus(obj.status) ||
    typeof obj.title !== "string" ||
    typeof obj.objective !== "string" ||
    typeof obj.summary !== "string" ||
    typeof obj.expectedResult !== "string" ||
    !decisions.ok ||
    !constraints.ok ||
    !openQuestions.ok ||
    !citations.ok ||
    !resultSummary.ok ||
    !originMsgId.ok ||
    !latestMsgId.ok ||
    !closedAt.ok ||
    !createdAt.ok ||
    !updatedAt.ok
  ) {
    return {
      ok: false,
      error: storageFailure("corrupt export context handoff fields"),
    };
  }

  return {
    ok: true,
    value: {
      id: id.value,
      workspaceId: workspaceId.value,
      conversationId: conversationId.value,
      requestId: requestId.value,
      senderParticipantId: senderId.value,
      senderDisplayName: senderDisplayName.value,
      recipientParticipantId: recipientId.value,
      recipientDisplayName: recipientDisplayName.value,
      status: obj.status,
      title: obj.title,
      objective: obj.objective,
      summary: obj.summary,
      expectedResult: obj.expectedResult,
      decisions: decisions.value,
      constraints: constraints.value,
      openQuestions: openQuestions.value,
      citations: citations.value,
      resultSummary: resultSummary.value,
      originMessageId: originMsgId.value,
      latestMessageId: latestMsgId.value,
      closedAt: closedAt.value,
      createdAt: createdAt.value,
      updatedAt: updatedAt.value,
    },
  };
}

function parseExportContextItems(
  raw: unknown,
): Result<readonly HandoffExportContextItemRecord[], StorageFailure> {
  const arr = parseJsonValue(raw);
  if (!Array.isArray(arr)) {
    return { ok: false, error: storageFailure("corrupt export items_json") };
  }
  const out: HandoffExportContextItemRecord[] = [];
  for (const elem of arr) {
    if (
      !isRecord(elem) ||
      typeof elem.itemId !== "string" ||
      !isHandoffItemKind(elem.itemKind) ||
      typeof elem.redacted !== "boolean"
    ) {
      return { ok: false, error: storageFailure("corrupt export item entry") };
    }
    const position = parseSafeInt(elem.position);
    if (!position.ok) {
      return {
        ok: false,
        error: storageFailure("corrupt export item position"),
      };
    }
    if (elem.redacted) {
      if (!isHandoffRedactionReason(elem.reason)) {
        return {
          ok: false,
          error: storageFailure("corrupt export item redaction reason"),
        };
      }
      out.push({
        itemId: elem.itemId,
        position: position.value,
        itemKind: elem.itemKind,
        redacted: true,
        reason: elem.reason,
        ...(typeof elem.sourceConversationId === "string"
          ? { sourceConversationId: elem.sourceConversationId }
          : {}),
        ...(typeof elem.messageId === "string"
          ? { messageId: elem.messageId }
          : {}),
        ...(typeof elem.artefactId === "string"
          ? { artefactId: elem.artefactId }
          : {}),
        ...(typeof elem.artefactVersionId === "string"
          ? { artefactVersionId: elem.artefactVersionId }
          : {}),
      });
      continue;
    }

    if (elem.itemKind === "message") {
      const blocks = parseStoredBlocks(elem.blocks);
      const note = parseOptionalString(elem.note);
      if (
        !blocks.ok ||
        !note.ok ||
        typeof elem.sourceConversationId !== "string" ||
        typeof elem.messageId !== "string" ||
        typeof elem.sequence !== "string" ||
        typeof elem.senderParticipantId !== "string" ||
        typeof elem.postedAt !== "string"
      ) {
        return {
          ok: false,
          error: storageFailure("corrupt export message item"),
        };
      }
      out.push({
        itemId: elem.itemId,
        position: position.value,
        itemKind: "message",
        redacted: false,
        sourceConversationId: elem.sourceConversationId,
        messageId: elem.messageId,
        sequence: elem.sequence,
        senderParticipantId: elem.senderParticipantId,
        senderDisplayName:
          typeof elem.senderDisplayName === "string"
            ? elem.senderDisplayName
            : "Former Member",
        postedAt: elem.postedAt,
        blocks: blocks.value,
        note: note.value,
      });
    } else {
      const versionNumber = parseSafeInt(elem.versionNumber);
      const sizeBytes = parseSafeInt(elem.sizeBytes);
      const note = parseOptionalString(elem.note);
      if (
        !versionNumber.ok ||
        !sizeBytes.ok ||
        !note.ok ||
        typeof elem.sourceConversationId !== "string" ||
        typeof elem.artefactId !== "string" ||
        typeof elem.artefactVersionId !== "string" ||
        typeof elem.title !== "string" ||
        typeof elem.filename !== "string" ||
        typeof elem.declaredMimeType !== "string" ||
        typeof elem.detectedMimeType !== "string" ||
        typeof elem.sha256 !== "string" ||
        typeof elem.storageBucket !== "string" ||
        typeof elem.storageObjectKey !== "string"
      ) {
        return {
          ok: false,
          error: storageFailure("corrupt export artefact item"),
        };
      }
      out.push({
        itemId: elem.itemId,
        position: position.value,
        itemKind: "artefact_version",
        redacted: false,
        sourceConversationId: elem.sourceConversationId,
        artefactId: elem.artefactId,
        artefactVersionId: elem.artefactVersionId,
        versionNumber: versionNumber.value,
        title: elem.title,
        filename: elem.filename,
        declaredMimeType: elem.declaredMimeType,
        detectedMimeType: elem.detectedMimeType,
        sizeBytes: sizeBytes.value,
        sha256: elem.sha256,
        storageBucket: elem.storageBucket,
        storageObjectKey: elem.storageObjectKey,
        note: note.value,
      });
    }
  }
  return { ok: true, value: out };
}

function parseExportContextTransitions(
  raw: unknown,
): Result<readonly HandoffTransitionRecord[], StorageFailure> {
  const arr = parseJsonValue(raw);
  if (!Array.isArray(arr)) {
    return {
      ok: false,
      error: storageFailure("corrupt export transitions_json"),
    };
  }
  const out: HandoffTransitionRecord[] = [];
  for (const elem of arr) {
    if (!isRecord(elem)) {
      return {
        ok: false,
        error: storageFailure("corrupt export transition entry"),
      };
    }
    const id =
      typeof elem.id === "string"
        ? parseHandoffTransitionId(elem.id)
        : { ok: false as const, error: "id" };
    const actorId =
      typeof elem.actorParticipantId === "string"
        ? parseParticipantId(elem.actorParticipantId)
        : { ok: false as const, error: "actor" };
    const actorDisplayName = parseOptionalString(elem.actorDisplayName);
    const note = parseOptionalString(elem.note);
    const messageId = parseOptionalUuid(elem.messageId, parseMessageId);
    const createdAt = parseRequiredDate(elem.createdAt);
    if (
      !id.ok ||
      !actorId.ok ||
      !actorDisplayName.ok ||
      typeof elem.viaAdmin !== "boolean" ||
      !isHandoffAction(elem.action) ||
      (elem.fromStatus !== null &&
        elem.fromStatus !== undefined &&
        !isHandoffStatus(elem.fromStatus)) ||
      !isHandoffStatus(elem.toStatus) ||
      !note.ok ||
      !messageId.ok ||
      !createdAt.ok
    ) {
      return {
        ok: false,
        error: storageFailure("corrupt export transition fields"),
      };
    }
    out.push({
      id: id.value,
      actorParticipantId: actorId.value,
      actorDisplayName: actorDisplayName.value,
      viaAdmin: elem.viaAdmin,
      action: elem.action,
      fromStatus: isHandoffStatus(elem.fromStatus) ? elem.fromStatus : null,
      toStatus: elem.toStatus,
      note: note.value,
      messageId: messageId.value,
      createdAt: createdAt.value,
    });
  }
  return { ok: true, value: out };
}

function isPinnedMemoryKind(value: unknown): value is MemoryKindDb {
  return (
    value === "fact" ||
    value === "decision" ||
    value === "instruction" ||
    value === "preference" ||
    value === "procedure"
  );
}

function isPinnedMemoryStatus(value: unknown): value is MemoryStatusDb {
  return (
    value === "proposed" ||
    value === "active" ||
    value === "disputed" ||
    value === "superseded" ||
    value === "archived"
  );
}

export function parsePinnedMemoryEntries(
  raw: unknown,
): Result<readonly HandoffManifestMemoryEntryDbRecord[], StorageFailure> {
  const val = parseJsonValue(raw);
  if (!Array.isArray(val) || val.length > 20) {
    return { ok: false, error: storageFailure("corrupt pinned memory list") };
  }
  const out: HandoffManifestMemoryEntryDbRecord[] = [];
  for (const elem of val) {
    if (!isRecord(elem) || typeof elem.redacted !== "boolean") {
      return {
        ok: false,
        error: storageFailure("corrupt pinned memory entry"),
      };
    }
    const keys = Object.keys(elem);
    const pos = parseSafeInt(elem.position);
    if (
      typeof elem.memoryItemId !== "string" ||
      !pos.ok ||
      pos.value < 1 ||
      pos.value > 20
    ) {
      return {
        ok: false,
        error: storageFailure("corrupt pinned memory item metadata"),
      };
    }
    if (elem.redacted) {
      if (keys.length !== 4 || elem.reason !== "access_lost") {
        return {
          ok: false,
          error: storageFailure("corrupt redacted pinned memory entry"),
        };
      }
      out.push({
        memoryItemId: elem.memoryItemId,
        position: pos.value,
        redacted: true,
        reason: "access_lost",
      });
      continue;
    }
    const version = parseSafeInt(elem.version);
    const currentVersion = parseSafeInt(elem.currentVersion);
    const convId = parseOptionalString(elem.conversationId);
    const summary = parseOptionalString(elem.summary);
    const body = parseOptionalString(elem.body);
    const note = parseOptionalString(elem.note);
    const tags = parseStringArrayJson(elem.tags);
    const domains = parseStringArrayJson(elem.knowledgeDomains);
    if (
      keys.length !== 17 ||
      typeof elem.id !== "string" ||
      typeof elem.title !== "string" ||
      !version.ok ||
      version.value < 1 ||
      !isPinnedMemoryKind(elem.kind) ||
      (elem.scope !== "conversation" && elem.scope !== "workspace") ||
      !convId.ok ||
      (elem.scope === "conversation" && convId.value === null) ||
      (elem.scope === "workspace" && convId.value !== null) ||
      !summary.ok ||
      !body.ok ||
      !tags.ok ||
      !domains.ok ||
      typeof elem.versionCreatedAt !== "string" ||
      !isPinnedMemoryStatus(elem.currentStatus) ||
      !currentVersion.ok ||
      currentVersion.value < 1 ||
      !note.ok
    ) {
      return {
        ok: false,
        error: storageFailure("corrupt visible pinned memory entry"),
      };
    }
    out.push({
      memoryItemId: elem.memoryItemId,
      position: pos.value,
      redacted: false,
      id: elem.id,
      title: elem.title,
      version: version.value,
      kind: elem.kind,
      scope: elem.scope,
      conversationId: convId.value,
      summary: summary.value,
      body: body.value,
      tags: tags.value,
      knowledgeDomains: domains.value,
      versionCreatedAt: elem.versionCreatedAt,
      currentStatus: elem.currentStatus,
      currentVersion: currentVersion.value,
      note: note.value,
    });
  }
  return { ok: true, value: out };
}

export async function loadHandoffExportContextInTx(
  tx: RlsTx,
  handoffExportId: HandoffExportId,
  leaseToken: string,
): Promise<Result<LoadHandoffExportContextResult, StorageFailure>> {
  try {
    const rows = await tx.execute(sql`
      select
        outcome,
        handoff_json,
        items_json,
        transitions_json,
        return_conversation_json,
        memories_json
      from private.load_handoff_export_context_in_tx(
        ${handoffExportId}::uuid,
        ${leaseToken}::uuid
      )
    `);
    const first = rows[0];
    if (!isRecord(first) || typeof first.outcome !== "string") {
      return {
        ok: false,
        error: storageFailure(
          "load_handoff_export_context_in_tx returned no row",
        ),
      };
    }
    if (
      first.outcome === "stale_lease" ||
      first.outcome === "requester_access_lost" ||
      first.outcome === "forbidden"
    ) {
      return { ok: true, value: { kind: first.outcome } };
    }
    if (first.outcome !== "ok") {
      return {
        ok: false,
        error: storageFailure(
          `unexpected load_handoff_export_context outcome: ${first.outcome}`,
        ),
      };
    }

    const handoff = parseHandoffJsonFromExportContext(first.handoff_json);
    if (!handoff.ok) return handoff;
    const items = parseExportContextItems(first.items_json);
    if (!items.ok) return items;
    const memories = parsePinnedMemoryEntries(first.memories_json);
    if (!memories.ok) return memories;
    const transitions = parseExportContextTransitions(first.transitions_json);
    if (!transitions.ok) return transitions;

    const rc = parseJsonValue(first.return_conversation_json);
    if (
      !isRecord(rc) ||
      typeof rc.id !== "string" ||
      !isConversationKind(rc.kind)
    ) {
      return {
        ok: false,
        error: storageFailure("corrupt export return_conversation_json"),
      };
    }
    const rcId = parseConversationId(rc.id);
    const rcSlug = parseOptionalString(rc.slug);
    const rcName = parseOptionalString(rc.name);
    if (!rcId.ok || !rcSlug.ok || !rcName.ok) {
      return {
        ok: false,
        error: storageFailure("corrupt export return conversation fields"),
      };
    }

    return {
      ok: true,
      value: {
        kind: "ok",
        context: {
          handoff: handoff.value,
          returnConversation: {
            id: rcId.value,
            kind: rc.kind,
            slug: rcSlug.value,
            name: rcName.value,
          },
          items: items.value,
          memories: memories.value,
          transitions: transitions.value,
        },
      },
    };
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        storageFailure(
          `load_handoff_export_context_in_tx failed (${readPgErrorCode(error) ?? "unknown"})`,
        ),
    };
  }
}

export async function loadHandoffExportContext(
  rlsDb: RlsDb,
  principal: HandoffExportWorkerPrincipal,
  leaseToken: string,
): Promise<Result<LoadHandoffExportContextResult, DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    loadHandoffExportContextInTx(tx, principal.handoffExportId, leaseToken),
  );
}

export async function completeHandoffExportInTx(
  tx: RlsTx,
  input: CompleteHandoffExportInputRecord,
): Promise<Result<CompleteHandoffExportResult, StorageFailure>> {
  const usedSourceConvLiteral =
    input.usedSourceConversationIds === undefined
      ? null
      : `{${input.usedSourceConversationIds.join(",")}}`;
  const visibleMemoryIdsLiteral =
    input.visibleMemoryItemIds === undefined
      ? null
      : `{${input.visibleMemoryItemIds.join(",")}}`;
  try {
    const rows = await tx.execute(sql`
      select
        outcome,
        status,
        attempt,
        artefact_id,
        artefact_version_id
      from private.complete_handoff_export_in_tx(
        ${input.handoffExportId}::uuid,
        ${input.leaseToken}::uuid,
        ${input.resultStatus}::text,
        ${input.artefactId}::uuid,
        ${input.versionId}::uuid,
        ${input.title}::text,
        ${input.filename}::text,
        ${input.manifestSha256}::text,
        ${input.archiveSha256}::text,
        ${input.archiveSizeBytes}::bigint,
        ${input.redactedItemCount}::integer,
        ${input.errorReason}::text,
        ${input.retryDelaySeconds}::integer,
        ${input.usedMessagesRead ?? false}::boolean,
        ${input.usedArtefactsRead ?? false}::boolean,
        ${usedSourceConvLiteral}::uuid[],
        ${visibleMemoryIdsLiteral}::uuid[]
      )
    `);
    const first = rows[0];
    if (!isRecord(first) || typeof first.outcome !== "string") {
      return {
        ok: false,
        error: storageFailure("complete_handoff_export_in_tx returned no row"),
      };
    }

    let status: HandoffExportStatusDb | null = null;
    if (first.status !== null && first.status !== undefined) {
      if (!isHandoffExportStatus(first.status)) {
        return {
          ok: false,
          error: storageFailure("corrupt complete_handoff_export_in_tx status"),
        };
      }
      status = first.status;
    }
    const attempt = parseOptionalInt(first.attempt);
    const artefactId = parseOptionalUuid(first.artefact_id, parseArtefactId);
    const artefactVersionId = parseOptionalUuid(
      first.artefact_version_id,
      parseArtefactVersionId,
    );
    if (!attempt.ok || !artefactId.ok || !artefactVersionId.ok) {
      return {
        ok: false,
        error: storageFailure("corrupt complete_handoff_export_in_tx fields"),
      };
    }

    switch (first.outcome) {
      case "committed":
      case "requeued":
      case "requester_access_lost":
      case "stale_lease":
      case "not_found":
      case "invalid_input":
        return {
          ok: true,
          value: {
            kind: first.outcome,
            status,
            attempt: attempt.value,
            artefactId: artefactId.value,
            artefactVersionId: artefactVersionId.value,
          },
        };
      default:
        return {
          ok: false,
          error: storageFailure(
            `unexpected complete_handoff_export outcome: ${first.outcome}`,
          ),
        };
    }
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        storageFailure(
          `complete_handoff_export_in_tx failed (${readPgErrorCode(error) ?? "unknown"})`,
        ),
    };
  }
}

export async function completeHandoffExport(
  rlsDb: RlsDb,
  principal: HandoffExportWorkerPrincipal,
  input: CompleteHandoffExportInputRecord,
): Promise<Result<CompleteHandoffExportResult, DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    completeHandoffExportInTx(tx, input),
  );
}
