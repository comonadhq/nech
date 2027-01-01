import { mapQuotaError, type DbFailure } from "./billing";
import {
  parseArtefactId,
  parseArtefactVersionId,
  parseConversationId,
  parseKnowledgeRequestId,
  parseMemoryConflictId,
  parseMemoryId,
  parseMessageId,
  parseParticipantId,
  parseWorkspaceId,
  type ArtefactId,
  type ArtefactVersionId,
  type ConversationId,
  type IdempotencyKey,
  type KnowledgeRequestId,
  type MemoryConflictId,
  type MemoryId,
  type MessageId,
  type ParticipantId,
  type ParticipantPrincipal,
  type Result,
  type WorkspaceId,
} from "@nech/auth";
import { and, desc, eq, lt, sql } from "drizzle-orm";
import { parseStoredBlocks } from "./messaging";
import {
  isRecord,
  parseOptionalDate,
  readPgErrorCode,
  withRlsTransaction,
  type RlsDb,
  type RlsTx,
  type StorageFailure,
} from "./rls";
import { toPgUuidArrayLiteral } from "./messaging";
import {
  memoryConflicts,
  memoryRecords,
  memoryVersions,
} from "./schema/workspaces";

export type MemoryScopeDb = "personal" | "conversation" | "workspace";
export type MemoryExtractScopeDb = "conversation" | "personal";
export type MemoryKindDb =
  "fact" | "decision" | "instruction" | "preference" | "procedure";
export type MemoryStatusDb =
  "proposed" | "active" | "disputed" | "superseded" | "archived";
export type MemoryOriginDb = "direct" | "ai_extracted";
export type MemoryActionDb =
  | "update"
  | "confirm"
  | "reject"
  | "dispute"
  | "resolve"
  | "supersede"
  | "archive";
export type MemoryVersionActionDb = "create" | "extract" | MemoryActionDb;
export type MemoryConflictStatusDb =
  | "open"
  | "resolved_kept"
  | "resolved_updated"
  | "resolved_superseded"
  | "resolved_archived";
export type MemoryAuthorKindDb = "human" | "agent" | "service";
export type ParticipantKindDb =
  "human" | "agent" | "service" | "external_contact";
export type MemoryRedactionReasonDb =
  "access_lost" | "deleted" | "revoked" | "quarantined";
export type AiFailureCodeDb =
  "timeout" | "provider_error" | "invalid_output" | "disabled";
export type AiOperationDb =
  "memory.extract_candidates" | "memory.detect_conflicts";

export type MemoryAnchorDb =
  | { readonly _tag: "personal"; readonly ownerParticipantId: ParticipantId }
  | { readonly _tag: "conversation"; readonly conversationId: ConversationId }
  | { readonly _tag: "workspace" };

export interface MemoryContentDb {
  readonly title: string;
  readonly summary: string | null;
  readonly body: string | null;
  readonly tags: readonly string[];
  readonly knowledgeDomains: readonly string[];
}

export interface MemoryDbRecord {
  readonly id: MemoryId;
  readonly workspaceId: WorkspaceId;
  readonly anchor: MemoryAnchorDb;
  readonly kind: MemoryKindDb;
  readonly status: MemoryStatusDb;
  readonly origin: MemoryOriginDb;
  readonly currentVersion: number;
  readonly content: MemoryContentDb;
  readonly replacesMemoryId: MemoryId | null;
  readonly supersededByMemoryId: MemoryId | null;
  readonly confirmedByParticipantId: ParticipantId | null;
  readonly confirmedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly terminalAt: Date | null;
  readonly fact?: FactStateRecord;
}

export interface MemoryVersionSnapshotDbRecord {
  readonly id: MemoryId;
  readonly workspaceId: WorkspaceId;
  readonly anchor: MemoryAnchorDb;
  readonly kind: MemoryKindDb;
  readonly origin: MemoryOriginDb;
  readonly replacesMemoryId: MemoryId | null;
  readonly recordCreatedAt: string;
  readonly version: number;
  readonly status: MemoryStatusDb;
  readonly content: MemoryContentDb;
  readonly confirmedByParticipantId: ParticipantId | null;
  readonly confirmedAt: string | null;
  readonly supersededByMemoryId: MemoryId | null;
  readonly authorParticipantId: ParticipantId;
  readonly versionCreatedAt: string;
}

export interface MemoryWriteDbResult {
  readonly record: MemoryVersionSnapshotDbRecord;
  readonly replaced: MemoryVersionSnapshotDbRecord | null;
  readonly replayed: boolean;
}

export type MemorySourceRefDb =
  | { readonly kind: "message"; readonly messageId: MessageId }
  | {
      readonly kind: "artefact_version";
      readonly artefactVersionId: ArtefactVersionId;
    }
  | {
      readonly kind: "knowledge_request";
      readonly knowledgeRequestId: KnowledgeRequestId;
    }
  | { readonly kind: "url"; readonly url: string };

export type MemorySourceViewDbRecord =
  | {
      readonly index: number;
      readonly redacted: true;
      readonly reason: MemoryRedactionReasonDb;
    }
  | {
      readonly index: number;
      readonly redacted: false;
      readonly kind: "message";
      readonly messageId: MessageId;
      readonly conversationId: ConversationId;
    }
  | {
      readonly index: number;
      readonly redacted: false;
      readonly kind: "artefact_version";
      readonly artefactId: ArtefactId;
      readonly artefactVersionId: ArtefactVersionId;
      readonly versionNumber: number;
      readonly filename: string;
    }
  | {
      readonly index: number;
      readonly redacted: false;
      readonly kind: "knowledge_request";
      readonly knowledgeRequestId: KnowledgeRequestId;
      readonly conversationId: ConversationId;
    }
  | {
      readonly index: number;
      readonly redacted: false;
      readonly kind: "url";
      readonly url: string;
      readonly verified: false;
    };

export interface MemoryVersionViewDbRecord {
  readonly memoryId: MemoryId;
  readonly version: number;
  readonly fromStatus: MemoryStatusDb | null;
  readonly action: MemoryVersionActionDb;
  readonly status: MemoryStatusDb;
  readonly content: MemoryContentDb;
  readonly confirmedByParticipantId: ParticipantId | null;
  readonly confirmedAt: string | null;
  readonly authorParticipantId: ParticipantId;
  readonly authorKind: MemoryAuthorKindDb;
  readonly changeReason: string | null;
  readonly relatedMemoryId: MemoryId | null;
  readonly sources: readonly MemorySourceViewDbRecord[];
  readonly createdAt: string;
}

export interface MemoryConflictDbRecord {
  readonly id: MemoryConflictId;
  readonly workspaceId: WorkspaceId;
  readonly memoryId: MemoryId;
  readonly scope: MemoryScopeDb;
  readonly kind: MemoryKindDb;
  readonly conflictingMemoryId: MemoryId | null;
  readonly reason: string;
  readonly claim: string | null;
  readonly status: MemoryConflictStatusDb;
  readonly openedVersion: number;
  readonly openedAction: "dispute";
  readonly raisedByParticipantId: ParticipantId;
  readonly resolutionVersion: number | null;
  readonly resolutionAction: "resolve" | "supersede" | "archive" | null;
  readonly resolvedByParticipantId: ParticipantId | null;
  readonly resolutionNote: string | null;
  readonly createdAt: Date;
  readonly resolvedAt: Date | null;
}

export interface MemoryDetailDbRecord {
  readonly record: MemoryDbRecord;
  readonly latestSources: readonly MemorySourceViewDbRecord[];
  readonly openConflict: MemoryConflictDbRecord | null;
}

export interface AiUsageDbRecord {
  readonly operation: AiOperationDb;
  readonly promptVersion: number;
  readonly promptSha256: string;
  readonly provider: string;
  readonly model: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly latencyMs: number;
}

export type AiStepReportDbRecord =
  | { readonly _tag: "Completed"; readonly usage: AiUsageDbRecord }
  | {
      readonly _tag: "FellBack";
      readonly errorCode: AiFailureCodeDb;
      readonly usage: AiUsageDbRecord;
    };

export interface MemoryExtractionReceiptDbRecord {
  readonly records: readonly MemoryVersionSnapshotDbRecord[];
  readonly extraction: AiStepReportDbRecord;
  readonly conflictDetection:
    AiStepReportDbRecord | { readonly _tag: "NotRun" };
  readonly replayed: boolean;
}

const CONFIRMED_FACT_SQLSTATE = "NB405";
const LOST_FACT_SQLSTATE = "NB406";
export const CONFIRMED_FACT_REFUSAL =
  "a person confirmed this fact, so only a person can change or end it. If it is wrong, call dispute_memory with your reason and the source, and a person decides";

const LOST_FACT_REFUSAL =
  "the source or the text of this fact is gone, so nobody can change or confirm it. Ask the question again to get a new fact";

export type MemoryDbFailure =
  | { readonly _tag: "InvalidInput"; readonly reason: string }
  | { readonly _tag: "Forbidden"; readonly reason: string }
  | { readonly _tag: "ConversationUnavailable"; readonly reason: string }
  | { readonly _tag: "MessageUnavailable"; readonly reason: string }
  | { readonly _tag: "MemoryUnavailable"; readonly reason: string }
  | {
      readonly _tag: "MemoryVersionConflict";
      readonly reason: string;
      readonly memoryId: MemoryId;
      readonly currentVersion: number;
    }
  | { readonly _tag: "HumanConfirmationRequired"; readonly reason: string }
  | { readonly _tag: "InvalidTransition"; readonly reason: string }
  | { readonly _tag: "IdempotencyConflict"; readonly reason: string }
  | { readonly _tag: "Conflict"; readonly reason: string }
  | DbFailure;

export interface CreateMemoryDbInput {
  readonly scope: MemoryScopeDb;
  readonly conversationId: ConversationId | null;
  readonly kind: MemoryKindDb;
  readonly requestedStatus: "active" | "proposed";
  readonly content: MemoryContentDb;
  readonly sources: readonly MemorySourceRefDb[];
  readonly replacesMemoryId: MemoryId | null;
  readonly idempotencyKey: IdempotencyKey;
}

export interface TransitionMemoryDbInput {
  readonly memoryId: MemoryId;
  readonly action: MemoryActionDb;
  readonly expectedVersion: number;
  readonly title: string | null;
  readonly summary: string | null;
  readonly body: string | null;
  readonly tags: readonly string[] | null;
  readonly knowledgeDomains: readonly string[] | null;
  readonly sources: readonly MemorySourceRefDb[] | null;
  readonly relatedMemoryId: MemoryId | null;
  readonly resolution: "kept" | "updated" | null;
  readonly reason: string | null;
  readonly claim: string | null;
  readonly note: string | null;
  readonly idempotencyKey: IdempotencyKey;
  readonly expectedReplacedVersion: number | null;
}

export interface MemoryFilterDbInput {
  readonly scope: MemoryScopeDb | null;
  readonly conversationId: ConversationId | null;
  readonly kinds: readonly [MemoryKindDb, ...MemoryKindDb[]] | null;
  readonly statuses: readonly [MemoryStatusDb, ...MemoryStatusDb[]];
  readonly tags: readonly [string, ...string[]] | null;
  readonly knowledgeDomains: readonly [string, ...string[]] | null;
}

export interface ListMemoriesDbQuery {
  readonly includeFact?: boolean;
  readonly filters: MemoryFilterDbInput;
  readonly limit: number;
  readonly cursor: {
    readonly updatedAtText: string;
    readonly id: MemoryId;
  } | null;
}

export interface ListMemoriesDbResult {
  readonly records: readonly MemoryDbRecord[];
  readonly hasMore: boolean;
  readonly nextCursor: {
    readonly updatedAtText: string;
    readonly id: MemoryId;
  } | null;
}

export interface SearchMemoriesDbQuery {
  readonly includeFact?: boolean;
  readonly text: string;
  readonly filters: MemoryFilterDbInput;
  readonly limit: number;
  readonly cursor: {
    readonly rankText: string;
    readonly updatedAtText: string;
    readonly id: MemoryId;
  } | null;
}

export interface SearchMemoriesDbHit {
  readonly record: MemoryDbRecord;
  readonly rank: number;
  readonly rankText: string;
  readonly updatedAtText: string;
}

export interface SearchMemoriesDbResult {
  readonly hits: readonly SearchMemoriesDbHit[];
  readonly hasMore: boolean;
  readonly nextCursor: {
    readonly rankText: string;
    readonly updatedAtText: string;
    readonly id: MemoryId;
  } | null;
}

export interface ListMemoryVersionsDbQuery {
  readonly memoryId: MemoryId;
  readonly limit: number;
  readonly beforeVersion: number | null;
}

export interface ListMemoryVersionsDbResult {
  readonly versions: readonly MemoryVersionViewDbRecord[];
  readonly hasMore: boolean;
  readonly nextBeforeVersion: number | null;
}

export interface ListMemoryConflictsDbQuery {
  readonly memoryId: MemoryId | null;
  readonly status: MemoryConflictStatusDb | null;
  readonly scope: MemoryScopeDb | null;
  readonly conversationId: ConversationId | null;
  readonly limit: number;
  readonly cursor: {
    readonly createdAtText: string;
    readonly id: MemoryConflictId;
  } | null;
}

export interface ListMemoryConflictsDbResult {
  readonly conflicts: readonly MemoryConflictDbRecord[];
  readonly hasMore: boolean;
  readonly nextCursor: {
    readonly createdAtText: string;
    readonly id: MemoryConflictId;
  } | null;
}

export interface CapturedExtractionMessageDb {
  readonly messageId: MessageId;
  readonly revision: number;
}

export interface LoadedExtractionMessageDb {
  readonly id: MessageId;
  readonly authorKind: ParticipantKindDb;
  readonly postedAt: string;
  readonly text: string;
}

export interface FindMemoryExtractionDbInput {
  readonly conversationId: ConversationId;
  readonly scope: MemoryExtractScopeDb;
  readonly messageIds: readonly [MessageId, ...MessageId[]];
  readonly idempotencyKey: IdempotencyKey;
  readonly maxTotalCodePoints: number;
}

export type FindMemoryExtractionDbResult =
  | {
      readonly kind: "replayed";
      readonly receipt: MemoryExtractionReceiptDbRecord;
    }
  | {
      readonly kind: "loaded";
      readonly captured: readonly CapturedExtractionMessageDb[];
      readonly messages: readonly LoadedExtractionMessageDb[];
    };

export interface RecordMemoryExtractionUsageDbInput {
  readonly promptVersion: number;
  readonly promptSha256: string;
  readonly provider: string;
  readonly model: string;
  readonly status: "ok" | "failed";
  readonly errorCode: AiFailureCodeDb | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly latencyMs: number;
  readonly outputItemCount?: number | undefined;
}

export interface RecordMemoryExtractionCandidateDbInput {
  readonly kind: MemoryKindDb;
  readonly title: string;
  readonly summary: string | null;
  readonly body: string | null;
  readonly tags: readonly string[];
  readonly knowledgeDomains: readonly string[];
  readonly sourceMessageIds: readonly [MessageId, ...MessageId[]];
  readonly replacesMemoryId: MemoryId | null;
}

export interface RecordMemoryExtractionDbInput {
  readonly conversationId: ConversationId;
  readonly scope: MemoryExtractScopeDb;
  readonly captured: readonly CapturedExtractionMessageDb[];
  readonly extractionUsage: RecordMemoryExtractionUsageDbInput;
  readonly detectionUsage: RecordMemoryExtractionUsageDbInput | null;
  readonly candidates: readonly RecordMemoryExtractionCandidateDbInput[];
  readonly idempotencyKey: IdempotencyKey;
}

function storageFailure(reason: string): StorageFailure {
  return { _tag: "StorageUnavailable", reason };
}

function toPgTextArrayLiteral(items: readonly string[]): string {
  const escaped = items.map(
    (item) => `"${item.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`,
  );
  return `{${escaped.join(",")}}`;
}

function isMemoryScope(value: unknown): value is MemoryScopeDb {
  return (
    value === "personal" || value === "conversation" || value === "workspace"
  );
}

function isMemoryKind(value: unknown): value is MemoryKindDb {
  return (
    value === "fact" ||
    value === "decision" ||
    value === "instruction" ||
    value === "preference" ||
    value === "procedure"
  );
}

function isMemoryStatus(value: unknown): value is MemoryStatusDb {
  return (
    value === "proposed" ||
    value === "active" ||
    value === "disputed" ||
    value === "superseded" ||
    value === "archived"
  );
}

function isMemoryOrigin(value: unknown): value is MemoryOriginDb {
  return value === "direct" || value === "ai_extracted";
}

function isMemoryVersionAction(value: unknown): value is MemoryVersionActionDb {
  return (
    value === "create" ||
    value === "extract" ||
    value === "update" ||
    value === "confirm" ||
    value === "reject" ||
    value === "dispute" ||
    value === "resolve" ||
    value === "supersede" ||
    value === "archive"
  );
}

function isMemoryAuthorKind(value: unknown): value is MemoryAuthorKindDb {
  return value === "human" || value === "agent" || value === "service";
}

function isParticipantKind(value: unknown): value is ParticipantKindDb {
  return (
    value === "human" ||
    value === "agent" ||
    value === "service" ||
    value === "external_contact"
  );
}

function isMemoryConflictStatus(
  value: unknown,
): value is MemoryConflictStatusDb {
  return (
    value === "open" ||
    value === "resolved_kept" ||
    value === "resolved_updated" ||
    value === "resolved_superseded" ||
    value === "resolved_archived"
  );
}

function isMemoryRedactionReason(
  value: unknown,
): value is MemoryRedactionReasonDb {
  return (
    value === "access_lost" ||
    value === "deleted" ||
    value === "revoked" ||
    value === "quarantined"
  );
}

function isAiFailureCode(value: unknown): value is AiFailureCodeDb {
  return (
    value === "timeout" ||
    value === "provider_error" ||
    value === "invalid_output" ||
    value === "disabled"
  );
}

function isAiOperation(value: unknown): value is AiOperationDb {
  return (
    value === "memory.extract_candidates" || value === "memory.detect_conflicts"
  );
}

function parseJsonValue(raw: unknown): unknown {
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw);
    } catch {
      return undefined;
    }
  }
  return raw;
}

function parseStringArrayField(
  raw: unknown,
): Result<readonly string[], string> {
  if (!Array.isArray(raw)) {
    return { ok: false, error: "expected string array" };
  }
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") {
      return { ok: false, error: "expected string element" };
    }
    out.push(item);
  }
  return { ok: true, value: out };
}

function parseOptionalString(raw: unknown): Result<string | null, string> {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  if (typeof raw === "string") return { ok: true, value: raw };
  return { ok: false, error: "expected string or null" };
}

function parseOptionalUuid<T>(
  raw: unknown,
  parser: (value: string) => Result<T, string>,
): Result<T | null, string> {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  if (typeof raw !== "string") return { ok: false, error: "expected uuid" };
  return parser(raw);
}

function parsePositiveInt(raw: unknown): Result<number, string> {
  if (typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 1) {
    return { ok: true, value: raw };
  }
  if (typeof raw === "string" && /^[1-9][0-9]*$/.test(raw)) {
    const parsed = Number(raw);
    if (Number.isSafeInteger(parsed) && parsed >= 1) {
      return { ok: true, value: parsed };
    }
  }
  return { ok: false, error: "expected positive integer" };
}

function parseNonNegativeInt(raw: unknown): Result<number, string> {
  if (typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 0) {
    return { ok: true, value: raw };
  }
  if (typeof raw === "string" && /^(0|[1-9][0-9]*)$/.test(raw)) {
    const parsed = Number(raw);
    if (Number.isSafeInteger(parsed) && parsed >= 0) {
      return { ok: true, value: parsed };
    }
  }
  return { ok: false, error: "expected non-negative integer" };
}

function parseAnchorFromFields(
  scope: MemoryScopeDb,
  conversationIdRaw: unknown,
  ownerParticipantIdRaw: unknown,
): Result<MemoryAnchorDb, StorageFailure> {
  switch (scope) {
    case "personal": {
      if (conversationIdRaw !== null && conversationIdRaw !== undefined) {
        return {
          ok: false,
          error: storageFailure("corrupt personal memory conversation_id"),
        };
      }
      if (typeof ownerParticipantIdRaw !== "string") {
        return {
          ok: false,
          error: storageFailure("missing personal memory owner"),
        };
      }
      const owner = parseParticipantId(ownerParticipantIdRaw);
      if (!owner.ok) {
        return {
          ok: false,
          error: storageFailure("corrupt personal memory owner"),
        };
      }
      return {
        ok: true,
        value: { _tag: "personal", ownerParticipantId: owner.value },
      };
    }
    case "conversation": {
      if (
        ownerParticipantIdRaw !== null &&
        ownerParticipantIdRaw !== undefined
      ) {
        return {
          ok: false,
          error: storageFailure("corrupt conversation memory owner"),
        };
      }
      if (typeof conversationIdRaw !== "string") {
        return {
          ok: false,
          error: storageFailure("missing conversation memory conversation_id"),
        };
      }
      const conv = parseConversationId(conversationIdRaw);
      if (!conv.ok) {
        return {
          ok: false,
          error: storageFailure("corrupt conversation memory conversation_id"),
        };
      }
      return {
        ok: true,
        value: { _tag: "conversation", conversationId: conv.value },
      };
    }
    case "workspace": {
      if (
        (conversationIdRaw !== null && conversationIdRaw !== undefined) ||
        (ownerParticipantIdRaw !== null && ownerParticipantIdRaw !== undefined)
      ) {
        return {
          ok: false,
          error: storageFailure("corrupt workspace memory anchor"),
        };
      }
      return { ok: true, value: { _tag: "workspace" } };
    }
    default: {
      const unhandled: never = scope;
      return unhandled;
    }
  }
}

export function parseMemorySourceView(
  raw: unknown,
): Result<MemorySourceViewDbRecord, StorageFailure> {
  if (!isRecord(raw) || typeof raw.redacted !== "boolean") {
    return { ok: false, error: storageFailure("corrupt memory source view") };
  }
  const index = parseNonNegativeInt(raw.index);
  if (!index.ok || index.value > 19) {
    return { ok: false, error: storageFailure("corrupt memory source view") };
  }
  const keys = Object.keys(raw);
  if (raw.redacted) {
    if (keys.length !== 3 || !isMemoryRedactionReason(raw.reason)) {
      return { ok: false, error: storageFailure("corrupt memory source view") };
    }
    return {
      ok: true,
      value: {
        index: index.value,
        redacted: true,
        reason: raw.reason,
      },
    };
  }
  switch (raw.kind) {
    case "message": {
      if (
        keys.length !== 5 ||
        typeof raw.messageId !== "string" ||
        typeof raw.conversationId !== "string"
      ) {
        return {
          ok: false,
          error: storageFailure("corrupt memory source view"),
        };
      }
      const messageId = parseMessageId(raw.messageId);
      const conversationId = parseConversationId(raw.conversationId);
      if (!messageId.ok || !conversationId.ok) {
        return {
          ok: false,
          error: storageFailure("corrupt memory source view"),
        };
      }
      return {
        ok: true,
        value: {
          index: index.value,
          redacted: false,
          kind: "message",
          messageId: messageId.value,
          conversationId: conversationId.value,
        },
      };
    }
    case "artefact_version": {
      if (
        keys.length !== 7 ||
        typeof raw.artefactId !== "string" ||
        typeof raw.artefactVersionId !== "string" ||
        typeof raw.filename !== "string"
      ) {
        return {
          ok: false,
          error: storageFailure("corrupt memory source view"),
        };
      }
      const artefactId = parseArtefactId(raw.artefactId);
      const artefactVersionId = parseArtefactVersionId(raw.artefactVersionId);
      const versionNumber = parsePositiveInt(raw.versionNumber);
      if (!artefactId.ok || !artefactVersionId.ok || !versionNumber.ok) {
        return {
          ok: false,
          error: storageFailure("corrupt memory source view"),
        };
      }
      return {
        ok: true,
        value: {
          index: index.value,
          redacted: false,
          kind: "artefact_version",
          artefactId: artefactId.value,
          artefactVersionId: artefactVersionId.value,
          versionNumber: versionNumber.value,
          filename: raw.filename,
        },
      };
    }
    case "knowledge_request": {
      if (
        keys.length !== 5 ||
        typeof raw.knowledgeRequestId !== "string" ||
        typeof raw.conversationId !== "string"
      ) {
        return {
          ok: false,
          error: storageFailure("corrupt memory source view"),
        };
      }
      const knowledgeRequestId = parseKnowledgeRequestId(
        raw.knowledgeRequestId,
      );
      const conversationId = parseConversationId(raw.conversationId);
      if (!knowledgeRequestId.ok || !conversationId.ok) {
        return {
          ok: false,
          error: storageFailure("corrupt memory source view"),
        };
      }
      return {
        ok: true,
        value: {
          index: index.value,
          redacted: false,
          kind: "knowledge_request",
          knowledgeRequestId: knowledgeRequestId.value,
          conversationId: conversationId.value,
        },
      };
    }
    case "url": {
      if (
        keys.length !== 5 ||
        typeof raw.url !== "string" ||
        raw.verified !== false
      ) {
        return {
          ok: false,
          error: storageFailure("corrupt memory source view"),
        };
      }
      return {
        ok: true,
        value: {
          index: index.value,
          redacted: false,
          kind: "url",
          url: raw.url,
          verified: false,
        },
      };
    }
    default:
      return { ok: false, error: storageFailure("corrupt memory source view") };
  }
}

function parseMemorySourceViewArray(
  raw: unknown,
): Result<readonly MemorySourceViewDbRecord[], StorageFailure> {
  const val = parseJsonValue(raw);
  if (!Array.isArray(val) || val.length > 20) {
    return { ok: false, error: storageFailure("corrupt memory source view") };
  }
  const out: MemorySourceViewDbRecord[] = [];
  for (const item of val) {
    const parsed = parseMemorySourceView(item);
    if (!parsed.ok) return parsed;
    out.push(parsed.value);
  }
  return { ok: true, value: out };
}

function parseMemoryVersionSnapshot(
  raw: unknown,
): Result<MemoryVersionSnapshotDbRecord, StorageFailure> {
  const val = parseJsonValue(raw);
  if (
    !isRecord(val) ||
    typeof val.id !== "string" ||
    typeof val.workspaceId !== "string" ||
    !isMemoryScope(val.scope) ||
    !isMemoryKind(val.kind) ||
    !isMemoryOrigin(val.origin) ||
    typeof val.recordCreatedAt !== "string" ||
    !isMemoryStatus(val.status) ||
    typeof val.title !== "string" ||
    typeof val.authorParticipantId !== "string" ||
    typeof val.versionCreatedAt !== "string"
  ) {
    return {
      ok: false,
      error: storageFailure("corrupt memory version snapshot"),
    };
  }
  const id = parseMemoryId(val.id);
  const workspaceId = parseWorkspaceId(val.workspaceId);
  const anchor = parseAnchorFromFields(
    val.scope,
    val.conversationId,
    val.ownerParticipantId,
  );
  const version = parsePositiveInt(val.version);
  const summary = parseOptionalString(val.summary);
  const body = parseOptionalString(val.body);
  const tags = parseStringArrayField(val.tags);
  const knowledgeDomains = parseStringArrayField(val.knowledgeDomains);
  const replacesMemoryId = parseOptionalUuid(
    val.replacesMemoryId,
    parseMemoryId,
  );
  const supersededByMemoryId = parseOptionalUuid(
    val.supersededByMemoryId,
    parseMemoryId,
  );
  const confirmedByParticipantId = parseOptionalUuid(
    val.confirmedByParticipantId,
    parseParticipantId,
  );
  const confirmedAt = parseOptionalString(val.confirmedAt);
  const authorParticipantId = parseParticipantId(val.authorParticipantId);

  if (
    !id.ok ||
    !workspaceId.ok ||
    !anchor.ok ||
    !version.ok ||
    !summary.ok ||
    !body.ok ||
    !tags.ok ||
    !knowledgeDomains.ok ||
    !replacesMemoryId.ok ||
    !supersededByMemoryId.ok ||
    !confirmedByParticipantId.ok ||
    !confirmedAt.ok ||
    !authorParticipantId.ok
  ) {
    return {
      ok: false,
      error: storageFailure("corrupt memory version snapshot fields"),
    };
  }

  return {
    ok: true,
    value: {
      id: id.value,
      workspaceId: workspaceId.value,
      anchor: anchor.value,
      kind: val.kind,
      origin: val.origin,
      replacesMemoryId: replacesMemoryId.value,
      recordCreatedAt: val.recordCreatedAt,
      version: version.value,
      status: val.status,
      content: {
        title: val.title,
        summary: summary.value,
        body: body.value,
        tags: tags.value,
        knowledgeDomains: knowledgeDomains.value,
      },
      confirmedByParticipantId: confirmedByParticipantId.value,
      confirmedAt: confirmedAt.value,
      supersededByMemoryId: supersededByMemoryId.value,
      authorParticipantId: authorParticipantId.value,
      versionCreatedAt: val.versionCreatedAt,
    },
  };
}

function parseAiStepReport(
  raw: unknown,
): Result<AiStepReportDbRecord, StorageFailure> {
  if (!isRecord(raw) || !isRecord(raw.usage)) {
    return { ok: false, error: storageFailure("corrupt ai step report") };
  }
  const u = raw.usage;
  const promptVersion = parsePositiveInt(u.promptVersion);
  const inputTokens = parseNonNegativeInt(u.inputTokens);
  const outputTokens = parseNonNegativeInt(u.outputTokens);
  const latencyMs = parseNonNegativeInt(u.latencyMs);
  if (
    !isAiOperation(u.operation) ||
    !promptVersion.ok ||
    typeof u.promptSha256 !== "string" ||
    typeof u.provider !== "string" ||
    typeof u.model !== "string" ||
    !inputTokens.ok ||
    !outputTokens.ok ||
    !latencyMs.ok
  ) {
    return { ok: false, error: storageFailure("corrupt ai usage fields") };
  }
  const usage: AiUsageDbRecord = {
    operation: u.operation,
    promptVersion: promptVersion.value,
    promptSha256: u.promptSha256,
    provider: u.provider,
    model: u.model,
    inputTokens: inputTokens.value,
    outputTokens: outputTokens.value,
    latencyMs: latencyMs.value,
  };
  if (raw.status === "ok" && raw.errorCode === null) {
    return { ok: true, value: { _tag: "Completed", usage } };
  }
  if (raw.status === "failed" && isAiFailureCode(raw.errorCode)) {
    return {
      ok: true,
      value: { _tag: "FellBack", errorCode: raw.errorCode, usage },
    };
  }
  return { ok: false, error: storageFailure("corrupt ai step status") };
}

function parseMemoryExtractionReceipt(
  raw: unknown,
  replayed: boolean,
): Result<MemoryExtractionReceiptDbRecord, StorageFailure> {
  const val = parseJsonValue(raw);
  if (!isRecord(val) || !Array.isArray(val.records)) {
    return {
      ok: false,
      error: storageFailure("corrupt memory extraction receipt"),
    };
  }
  const records: MemoryVersionSnapshotDbRecord[] = [];
  for (const item of val.records) {
    const parsed = parseMemoryVersionSnapshot(item);
    if (!parsed.ok) return parsed;
    records.push(parsed.value);
  }
  const extraction = parseAiStepReport(val.extraction);
  if (!extraction.ok) return extraction;

  let conflictDetection: AiStepReportDbRecord | { readonly _tag: "NotRun" };
  if (val.conflictDetection === null) {
    conflictDetection = { _tag: "NotRun" };
  } else {
    const det = parseAiStepReport(val.conflictDetection);
    if (!det.ok) return det;
    conflictDetection = det.value;
  }

  return {
    ok: true,
    value: {
      records,
      extraction: extraction.value,
      conflictDetection,
      replayed,
    },
  };
}

function parseMemoryRecordRow(
  row: Readonly<Record<string, unknown>>,
): Result<MemoryDbRecord, StorageFailure> {
  if (
    typeof row.id !== "string" ||
    typeof row.workspace_id !== "string" ||
    !isMemoryScope(row.scope) ||
    !isMemoryKind(row.kind) ||
    !isMemoryStatus(row.status) ||
    !isMemoryOrigin(row.origin) ||
    typeof row.title !== "string"
  ) {
    return { ok: false, error: storageFailure("corrupt memory_records row") };
  }
  const id = parseMemoryId(row.id);
  const workspaceId = parseWorkspaceId(row.workspace_id);
  const anchor = parseAnchorFromFields(
    row.scope,
    row.conversation_id,
    row.owner_participant_id,
  );
  const currentVersion = parsePositiveInt(row.current_version);
  const summary = parseOptionalString(row.summary);
  const body = parseOptionalString(row.body);
  const tags = parseStringArrayField(row.tags);
  const knowledgeDomains = parseStringArrayField(row.knowledge_domains);
  const replacesMemoryId = parseOptionalUuid(
    row.replaces_memory_id,
    parseMemoryId,
  );
  const supersededByMemoryId = parseOptionalUuid(
    row.superseded_by_memory_id,
    parseMemoryId,
  );
  const confirmedByParticipantId = parseOptionalUuid(
    row.confirmed_by_participant_id,
    parseParticipantId,
  );
  const confirmedAt = parseOptionalDate(row.confirmed_at);
  const createdAt = parseOptionalDate(row.created_at);
  const updatedAt = parseOptionalDate(row.updated_at);
  const terminalAt = parseOptionalDate(row.terminal_at);

  if (
    !id.ok ||
    !workspaceId.ok ||
    !anchor.ok ||
    !currentVersion.ok ||
    !summary.ok ||
    !body.ok ||
    !tags.ok ||
    !knowledgeDomains.ok ||
    !replacesMemoryId.ok ||
    !supersededByMemoryId.ok ||
    !confirmedByParticipantId.ok ||
    !confirmedAt.ok ||
    !createdAt.ok ||
    createdAt.value === null ||
    !updatedAt.ok ||
    updatedAt.value === null ||
    !terminalAt.ok
  ) {
    return {
      ok: false,
      error: storageFailure("corrupt memory_records row fields"),
    };
  }

  return {
    ok: true,
    value: {
      id: id.value,
      workspaceId: workspaceId.value,
      anchor: anchor.value,
      kind: row.kind,
      status: row.status,
      origin: row.origin,
      currentVersion: currentVersion.value,
      content: {
        title: row.title,
        summary: summary.value,
        body: body.value,
        tags: tags.value,
        knowledgeDomains: knowledgeDomains.value,
      },
      replacesMemoryId: replacesMemoryId.value,
      supersededByMemoryId: supersededByMemoryId.value,
      confirmedByParticipantId: confirmedByParticipantId.value,
      confirmedAt: confirmedAt.value,
      createdAt: createdAt.value,
      updatedAt: updatedAt.value,
      terminalAt: terminalAt.value,
    },
  };
}

function parseMemoryConflictRow(
  row: Readonly<Record<string, unknown>>,
): Result<MemoryConflictDbRecord, StorageFailure> {
  if (
    typeof row.id !== "string" ||
    typeof row.workspace_id !== "string" ||
    typeof row.memory_id !== "string" ||
    !isMemoryScope(row.scope) ||
    !isMemoryKind(row.kind) ||
    typeof row.reason !== "string" ||
    !isMemoryConflictStatus(row.status) ||
    row.opened_action !== "dispute" ||
    typeof row.raised_by_participant_id !== "string"
  ) {
    return {
      ok: false,
      error: storageFailure("corrupt memory_conflicts row"),
    };
  }
  const id = parseMemoryConflictId(row.id);
  const workspaceId = parseWorkspaceId(row.workspace_id);
  const memoryId = parseMemoryId(row.memory_id);
  const conflictingMemoryId = parseOptionalUuid(
    row.conflicting_memory_id,
    parseMemoryId,
  );
  const claim = parseOptionalString(row.claim);
  const openedVersion = parsePositiveInt(row.opened_version);
  const raisedByParticipantId = parseParticipantId(
    row.raised_by_participant_id,
  );
  const resolutionVersion =
    row.resolution_version === null || row.resolution_version === undefined
      ? ({ ok: true, value: null } as const)
      : parsePositiveInt(row.resolution_version);
  const resolutionActionRaw = row.resolution_action;
  let resolutionAction: "resolve" | "supersede" | "archive" | null = null;
  if (resolutionActionRaw !== null && resolutionActionRaw !== undefined) {
    if (
      resolutionActionRaw !== "resolve" &&
      resolutionActionRaw !== "supersede" &&
      resolutionActionRaw !== "archive"
    ) {
      return {
        ok: false,
        error: storageFailure("corrupt memory_conflicts resolution_action"),
      };
    }
    resolutionAction = resolutionActionRaw;
  }
  const resolvedByParticipantId = parseOptionalUuid(
    row.resolved_by_participant_id,
    parseParticipantId,
  );
  const resolutionNote = parseOptionalString(row.resolution_note);
  const createdAt = parseOptionalDate(row.created_at);
  const resolvedAt = parseOptionalDate(row.resolved_at);

  if (
    !id.ok ||
    !workspaceId.ok ||
    !memoryId.ok ||
    !conflictingMemoryId.ok ||
    !claim.ok ||
    !openedVersion.ok ||
    !raisedByParticipantId.ok ||
    !resolutionVersion.ok ||
    !resolvedByParticipantId.ok ||
    !resolutionNote.ok ||
    !createdAt.ok ||
    createdAt.value === null ||
    !resolvedAt.ok
  ) {
    return {
      ok: false,
      error: storageFailure("corrupt memory_conflicts row fields"),
    };
  }

  return {
    ok: true,
    value: {
      id: id.value,
      workspaceId: workspaceId.value,
      memoryId: memoryId.value,
      scope: row.scope,
      kind: row.kind,
      conflictingMemoryId: conflictingMemoryId.value,
      reason: row.reason,
      claim: claim.value,
      status: row.status,
      openedVersion: openedVersion.value,
      openedAction: "dispute",
      raisedByParticipantId: raisedByParticipantId.value,
      resolutionVersion: resolutionVersion.value,
      resolutionAction,
      resolvedByParticipantId: resolvedByParticipantId.value,
      resolutionNote: resolutionNote.value,
      createdAt: createdAt.value,
      resolvedAt: resolvedAt.value,
    },
  };
}

async function readVersionSourcesMapInTx(
  tx: RlsTx,
  memoryId: MemoryId,
  versions: readonly number[],
): Promise<
  Result<
    ReadonlyMap<number, readonly MemorySourceViewDbRecord[]>,
    StorageFailure
  >
> {
  if (versions.length === 0) {
    return { ok: true, value: new Map() };
  }
  const versionsLiteral = `{${versions.join(",")}}`;
  let rows: Iterable<unknown>;
  try {
    rows = await tx.execute(sql`
      select version, sources
        from private.read_memory_version_sources_in_tx(
          ${memoryId}::uuid,
          ${versionsLiteral}::integer[]
        )
    `);
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        storageFailure(
          `read_memory_version_sources_in_tx failed (${readPgErrorCode(error) ?? "unknown"})`,
        ),
    };
  }
  const map = new Map<number, readonly MemorySourceViewDbRecord[]>();
  for (const row of rows) {
    if (!isRecord(row)) {
      return {
        ok: false,
        error: storageFailure("corrupt memory source view"),
      };
    }
    const version = parsePositiveInt(row.version);
    const parsedSources = parseMemorySourceViewArray(row.sources);
    if (!version.ok || !parsedSources.ok) {
      return {
        ok: false,
        error: storageFailure("corrupt memory source view"),
      };
    }
    map.set(version.value, parsedSources.value);
  }
  return { ok: true, value: map };
}

async function assertMemoryReadAccessInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
): Promise<Result<true, MemoryDbFailure>> {
  if (principal.kind === "external-contact") {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "external contacts cannot access memory records",
      },
    };
  }
  if (!principal.scopes.includes("memory:read")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing memory:read scope" },
    };
  }
  const rows = await tx.execute(sql`
    select
      private.is_active_principal() as active,
      private.has_scope('memory:read') as can_read
  `);
  const first = rows[0];
  if (!isRecord(first) || first.active !== true || first.can_read !== true) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "principal lacks active memory:read scope",
      },
    };
  }
  return { ok: true, value: true };
}

export async function createMemoryInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: CreateMemoryDbInput,
): Promise<Result<MemoryWriteDbResult, MemoryDbFailure>> {
  if (
    principal.kind === "machine" &&
    principal.sandbox &&
    (input.conversationId === null ||
      !principal.sandbox.allowedConversationIds.includes(input.conversationId))
  ) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "Choose a sandbox conversation for this memory",
      },
    };
  }
  if (principal.kind === "external-contact") {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "external contacts cannot write memory records",
      },
    };
  }
  if (
    !principal.scopes.includes("memory:write") ||
    !principal.scopes.includes("memory:read")
  ) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "memory writes require memory:write and memory:read scopes",
      },
    };
  }

  let rows: Iterable<unknown>;
  try {
    await tx.execute(sql`set local lock_timeout = '2s'`);
    await tx.execute(sql`set local statement_timeout = '5s'`);
    if (input.replacesMemoryId !== null)
      await tx.execute(
        sql`select private.lock_sources_in_tx(${input.replacesMemoryId}::uuid, ${JSON.stringify(input.sources)}::text::jsonb)`,
      );
    rows = await tx.execute(sql`
      select outcome, record_json, replayed, invalid_source_index
        from private.create_memory_in_tx(
          ${input.scope}::text,
          ${input.conversationId}::uuid,
          ${input.kind}::text,
          ${input.requestedStatus}::text,
          ${input.content.title}::text,
          ${input.content.summary}::text,
          ${input.content.body}::text,
          ${toPgTextArrayLiteral(input.content.tags)}::text[],
          ${toPgTextArrayLiteral(input.content.knowledgeDomains)}::text[],
          ${JSON.stringify(input.sources)}::jsonb,
          ${input.replacesMemoryId}::uuid,
          ${input.idempotencyKey}::text
        )
    `);
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        storageFailure(
          `create_memory_in_tx failed (${readPgErrorCode(error) ?? "unknown"})`,
        ),
    };
  }

  const [row] = Array.from(rows);
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return {
      ok: false,
      error: storageFailure("corrupt create_memory_in_tx response"),
    };
  }

  switch (row.outcome) {
    case "ok": {
      if (typeof row.replayed !== "boolean") {
        return {
          ok: false,
          error: storageFailure("corrupt create_memory_in_tx replayed flag"),
        };
      }
      const record = parseMemoryVersionSnapshot(row.record_json);
      if (!record.ok) return record;
      return {
        ok: true,
        value: {
          record: record.value,
          replaced: null,
          replayed: row.replayed,
        },
      };
    }
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "invalid memory create payload",
        },
      };
    case "invalid_source": {
      const idx =
        typeof row.invalid_source_index === "number"
          ? ` at index ${row.invalid_source_index}`
          : "";
      return {
        ok: false,
        error: { _tag: "InvalidInput", reason: `invalid memory source${idx}` },
      };
    }
    case "forbidden_actor":
    case "forbidden_credential":
    case "forbidden_connection":
    case "forbidden_participant":
    case "forbidden_scope":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "principal is not authorized to create memory",
        },
      };
    case "forbidden_membership":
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
          reason: "cannot write memory in an archived conversation",
        },
      };
    case "human_confirmation_required":
      return {
        ok: false,
        error: {
          _tag: "HumanConfirmationRequired",
          reason: "human confirmation is required for this memory operation",
        },
      };
    case "replacement_unavailable":
      return {
        ok: false,
        error: {
          _tag: "MemoryUnavailable",
          reason: "replacement target memory is unavailable",
        },
      };
    case "idempotency_conflict":
      return {
        ok: false,
        error: {
          _tag: "IdempotencyConflict",
          reason: "idempotencyKey already used with a different payload",
        },
      };
    default:
      return {
        ok: false,
        error: storageFailure(
          `unexpected create_memory_in_tx outcome: ${row.outcome}`,
        ),
      };
  }
}

export async function transitionMemoryInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: TransitionMemoryDbInput,
): Promise<Result<MemoryWriteDbResult, MemoryDbFailure>> {
  if (principal.kind === "external-contact") {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "external contacts cannot transition memory records",
      },
    };
  }
  if (
    !principal.scopes.includes("memory:write") ||
    !principal.scopes.includes("memory:read")
  ) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason:
          "memory transitions require memory:write and memory:read scopes",
      },
    };
  }

  let rows: Iterable<unknown>;
  try {
    await tx.execute(sql`set local lock_timeout = '2s'`);
    await tx.execute(sql`set local statement_timeout = '5s'`);
    if (input.sources !== null)
      await tx.execute(
        sql`select private.lock_sources_in_tx(${input.memoryId}::uuid, ${JSON.stringify(input.sources)}::text::jsonb)`,
      );
    rows = await tx.execute(sql`
      select
        outcome,
        record_json,
        replaced_json,
        conflict_memory_id,
        conflict_current_version,
        replayed,
        invalid_source_index
      from private.transition_memory_in_tx(
        ${input.memoryId}::uuid,
        ${input.action}::text,
        ${input.expectedVersion}::integer,
        ${input.title}::text,
        ${input.summary}::text,
        ${input.body}::text,
        ${input.tags === null ? null : toPgTextArrayLiteral(input.tags)}::text[],
        ${input.knowledgeDomains === null ? null : toPgTextArrayLiteral(input.knowledgeDomains)}::text[],
        ${input.sources === null ? null : JSON.stringify(input.sources)}::jsonb,
        ${input.relatedMemoryId}::uuid,
        ${input.resolution}::text,
        ${input.reason}::text,
        ${input.claim}::text,
        ${input.note}::text,
        ${input.idempotencyKey}::text,
        ${input.expectedReplacedVersion}::integer
      )
    `);
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        mapFactError(error) ??
        storageFailure(
          `transition_memory_in_tx failed (${readPgErrorCode(error) ?? "unknown"})`,
        ),
    };
  }

  const written = readMemoryWrite(rows);
  return !written.ok &&
    input.action === "confirm" &&
    (written.error._tag === "InvalidTransition" ||
      written.error._tag === "IdempotencyConflict")
    ? await confirmFactInTx(tx, input)
    : written;
}

function mapFactError(error: unknown): MemoryDbFailure | undefined {
  switch (readPgErrorCode(error)) {
    case CONFIRMED_FACT_SQLSTATE:
      return {
        _tag: "HumanConfirmationRequired",
        reason: CONFIRMED_FACT_REFUSAL,
      };
    case LOST_FACT_SQLSTATE:
      return { _tag: "InvalidTransition", reason: LOST_FACT_REFUSAL };
    default:
      return undefined;
  }
}

function readMemoryWrite(
  rows: Iterable<unknown>,
): Result<MemoryWriteDbResult, MemoryDbFailure> {
  const [row] = Array.from(rows);
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return {
      ok: false,
      error: storageFailure("corrupt transition_memory_in_tx response"),
    };
  }

  switch (row.outcome) {
    case "ok": {
      if (typeof row.replayed !== "boolean") {
        return {
          ok: false,
          error: storageFailure(
            "corrupt transition_memory_in_tx replayed flag",
          ),
        };
      }
      const record = parseMemoryVersionSnapshot(row.record_json);
      if (!record.ok) return record;
      let replaced: MemoryVersionSnapshotDbRecord | null = null;
      if (row.replaced_json !== null && row.replaced_json !== undefined) {
        const parsedRep = parseMemoryVersionSnapshot(row.replaced_json);
        if (!parsedRep.ok) return parsedRep;
        replaced = parsedRep.value;
      }
      return {
        ok: true,
        value: {
          record: record.value,
          replaced,
          replayed: row.replayed,
        },
      };
    }
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "invalid memory transition payload",
        },
      };
    case "invalid_source": {
      const idx =
        typeof row.invalid_source_index === "number"
          ? ` at index ${row.invalid_source_index}`
          : "";
      return {
        ok: false,
        error: { _tag: "InvalidInput", reason: `invalid memory source${idx}` },
      };
    }
    case "forbidden_actor":
    case "forbidden_credential":
    case "forbidden_connection":
    case "forbidden_participant":
    case "forbidden_scope":
    case "forbidden_authority":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "principal lacks authority for this memory transition",
        },
      };
    case "human_confirmation_required":
      return {
        ok: false,
        error: {
          _tag: "HumanConfirmationRequired",
          reason: "human confirmation is required for this memory transition",
        },
      };
    case "memory_unavailable":
    case "replacement_unavailable":
    case "conflicting_memory_unavailable":
      return {
        ok: false,
        error: {
          _tag: "MemoryUnavailable",
          reason: "memory record is unavailable",
        },
      };
    case "memory_version_conflict": {
      const conflictId =
        typeof row.conflict_memory_id === "string"
          ? parseMemoryId(row.conflict_memory_id)
          : { ok: false as const, error: "missing conflict_memory_id" };
      const conflictVersion = parsePositiveInt(row.conflict_current_version);
      if (!conflictId.ok || !conflictVersion.ok) {
        return {
          ok: false,
          error: storageFailure(
            "corrupt memory_version_conflict details from SQL",
          ),
        };
      }
      return {
        ok: false,
        error: {
          _tag: "MemoryVersionConflict",
          reason: "memory record version changed before write",
          memoryId: conflictId.value,
          currentVersion: conflictVersion.value,
        },
      };
    }
    case "invalid_transition":
      return {
        ok: false,
        error: {
          _tag: "InvalidTransition",
          reason: "memory transition is not valid from current status",
        },
      };
    case "conversation_archived":
      return {
        ok: false,
        error: {
          _tag: "Conflict",
          reason: "cannot modify memory in an archived conversation",
        },
      };
    case "idempotency_conflict":
      return {
        ok: false,
        error: {
          _tag: "IdempotencyConflict",
          reason: "idempotencyKey already used with a different payload",
        },
      };
    default:
      return {
        ok: false,
        error: storageFailure(
          `unexpected transition_memory_in_tx outcome: ${row.outcome}`,
        ),
      };
  }
}

interface ConfirmFactDbInput {
  readonly memoryId: MemoryId;
  readonly expectedVersion: number;
  readonly idempotencyKey: IdempotencyKey;
}

async function confirmFactInTx(
  tx: RlsTx,
  input: ConfirmFactDbInput,
): Promise<Result<MemoryWriteDbResult, MemoryDbFailure>> {
  try {
    await tx.execute(sql`set local lock_timeout = '2s'`);
    await tx.execute(sql`set local statement_timeout = '5s'`);
    return readMemoryWrite(
      await tx.execute(sql`
        select outcome, record_json, null::jsonb as replaced_json,
            ${input.memoryId}::text as conflict_memory_id,
            current_version as conflict_current_version, replayed,
            null::integer as invalid_source_index
          from private.confirm_fact_in_tx(
            ${input.memoryId}::uuid,
            ${input.expectedVersion}::integer,
            ${input.idempotencyKey}::text
          )`),
    );
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        storageFailure(
          `confirm_fact_in_tx failed (${readPgErrorCode(error) ?? "unknown"})`,
        ),
    };
  }
}

export interface DisagreementRecord {
  readonly memoryId: MemoryId | null;
  readonly text: string | null;
  readonly reason: string;
}

export interface FactStateRecord {
  readonly endsAt: Date | null;
  readonly answerMessageId: MessageId | null;
  readonly saidByDisplayName: string | null;
  readonly confirmedByDisplayName: string | null;
  readonly doesNotAgreeWith: DisagreementRecord | null;
}

export interface SimilarFactRecord extends FactStateRecord {
  readonly memoryId: MemoryId;
  readonly question: string;
  readonly answer: string;
  readonly isAnswerCut: boolean;
  readonly isSaidToBeWrong: boolean;
  readonly saidByParticipantId: ParticipantId;
  readonly keptAt: Date;
  readonly confirmedByParticipantId: ParticipantId | null;
  readonly confirmedAt: Date | null;
}

const SIMILAR_FACT_LIMIT = 3;
const QUESTIONS_WITH_FACTS_LIMIT = 10;
const SIMILAR_FACT_CHARACTERS = 1_000;

function readFactState(
  row: Readonly<Record<string, unknown>>,
): FactStateRecord | undefined {
  const endsAt = parseOptionalDate(row.ends_at);
  const answerMessageId = parseOptionalUuid(
    row.answer_message_id,
    parseMessageId,
  );
  const otherId = parseOptionalUuid(row.other_memory_id, parseMemoryId);
  const otherText = parseOptionalString(row.other_text);
  const reason = parseOptionalString(row.reason);
  const saidBy = parseOptionalString(row.said_by_display_name);
  const confirmedBy = parseOptionalString(row.confirmed_by_display_name);
  if (
    !saidBy.ok ||
    !confirmedBy.ok ||
    !endsAt.ok ||
    !answerMessageId.ok ||
    !otherId.ok ||
    !otherText.ok ||
    !reason.ok
  )
    return undefined;
  return {
    endsAt: endsAt.value,
    answerMessageId: answerMessageId.value,
    saidByDisplayName: saidBy.value,
    confirmedByDisplayName: confirmedBy.value,
    doesNotAgreeWith:
      reason.value === null
        ? null
        : {
            memoryId: otherId.value,
            text: otherText.value,
            reason: reason.value,
          },
  };
}

function readSimilarFact(
  row: Readonly<Record<string, unknown>>,
): SimilarFactRecord | undefined {
  const state = readFactState(row);
  const memoryId = parseOptionalUuid(row.memory_id, parseMemoryId);
  const saidBy = parseOptionalUuid(
    row.said_by_participant_id,
    parseParticipantId,
  );
  const confirmedBy = parseOptionalUuid(
    row.confirmed_by_participant_id,
    parseParticipantId,
  );
  const confirmedAt = parseOptionalDate(row.confirmed_at);
  const keptAt = parseOptionalDate(row.kept_at);
  if (
    state === undefined ||
    !memoryId.ok ||
    memoryId.value === null ||
    !saidBy.ok ||
    saidBy.value === null ||
    !confirmedBy.ok ||
    !confirmedAt.ok ||
    !keptAt.ok ||
    keptAt.value === null ||
    typeof row.question !== "string" ||
    typeof row.answer !== "string" ||
    typeof row.is_answer_cut !== "boolean" ||
    typeof row.is_said_to_be_wrong !== "boolean"
  )
    return undefined;
  return {
    ...state,
    memoryId: memoryId.value,
    question: row.question,
    answer: row.answer,
    isAnswerCut: row.is_answer_cut,
    isSaidToBeWrong: row.is_said_to_be_wrong,
    saidByParticipantId: saidBy.value,
    keptAt: keptAt.value,
    confirmedByParticipantId: confirmedBy.value,
    confirmedAt: confirmedAt.value,
  };
}

export interface QuestionForFacts {
  readonly id: KnowledgeRequestId;
  readonly conversationId: ConversationId;
  readonly question: string;
}

export async function findFactsForQuestionsInTx(
  tx: RlsTx,
  questions: readonly QuestionForFacts[],
  ownFactId: MemoryId | null = null,
): Promise<
  Result<
    ReadonlyMap<KnowledgeRequestId, readonly SimilarFactRecord[]>,
    StorageFailure
  >
> {
  const found = new Map<KnowledgeRequestId, readonly SimilarFactRecord[]>();
  const asked = questions.slice(0, QUESTIONS_WITH_FACTS_LIMIT);
  if (asked.length === 0) return { ok: true, value: found };
  const rows = await tx.execute(sql`
    with f as materialized (
      select * from private.find_similar_facts(
        ${toPgUuidArrayLiteral(asked.map(({ conversationId }) => conversationId))}::uuid[],
        ${toPgTextArrayLiteral(asked.map(({ question }) => question))}::text[],
        ${SIMILAR_FACT_LIMIT + 1}::integer)
    ), people as materialized (
      select p.id, p.display_name
        from public.participants p
       where p.workspace_id = private.current_workspace_id()
         and p.id in (select said_by_participant_id from f union select confirmed_by_participant_id from f)
    )
    select f.place, f.memory_id, f.question,
        left(f.answer, ${SIMILAR_FACT_CHARACTERS}::integer) as answer,
        char_length(f.answer) > ${SIMILAR_FACT_CHARACTERS}::integer as is_answer_cut,
        f.is_said_to_be_wrong,
        f.said_by_participant_id, said.display_name as said_by_display_name,
        by.display_name as confirmed_by_display_name,
        f.answer_message_id, f.kept_at, f.ends_at,
        f.confirmed_by_participant_id, f.confirmed_at,
        d.other_memory_id, left(d.other_text, ${SIMILAR_FACT_CHARACTERS}::integer) as other_text, d.reason
      from f
      left join people said on said.id = f.said_by_participant_id
      left join people by on by.id = f.confirmed_by_participant_id
      left join lateral private.open_disagreement(f.memory_id) d on f.is_disputed
     where f.memory_id is distinct from ${ownFactId}::uuid
     order by f.place, f.rank`);
  for (const row of rows) {
    const fact = isRecord(row) ? readSimilarFact(row) : undefined;
    const question = isRecord(row) ? asked[Number(row.place) - 1] : undefined;
    if (fact === undefined || question === undefined)
      return { ok: false, error: storageFailure("corrupt similar fact row") };
    const earlier = found.get(question.id) ?? [];
    if (earlier.length < SIMILAR_FACT_LIMIT)
      found.set(question.id, [...earlier, fact]);
  }
  return { ok: true, value: found };
}

export async function findCitedFactsInTx(
  tx: RlsTx,
  messageIds: readonly MessageId[],
): Promise<Result<readonly SimilarFactRecord[], StorageFailure>> {
  if (messageIds.length === 0) return { ok: true, value: [] };
  const rows = await tx.execute(sql`
    select r.id as memory_id, r.title as question,
        left(coalesce(r.body, r.summary, r.title), ${SIMILAR_FACT_CHARACTERS}::integer) as answer,
        char_length(coalesce(r.body, r.summary, r.title)) > ${SIMILAR_FACT_CHARACTERS}::integer as is_answer_cut,
        r.status = 'disputed' as is_said_to_be_wrong,
        d.said_by_participant_id, p.display_name as said_by_display_name,
        by.display_name as confirmed_by_display_name,
        d.answer_message_id, r.created_at as kept_at, r.ends_at,
        r.confirmed_by_participant_id, r.confirmed_at,
        d.other_memory_id, left(d.other_text, ${SIMILAR_FACT_CHARACTERS}::integer) as other_text, d.reason
      from public.memory_records r
     cross join lateral private.describe_facts(array[r.id]) d
      left join public.participants p on p.id = d.said_by_participant_id
      left join public.participants by on by.id = d.confirmed_by_participant_id
     where r.answer_message_id = any(${toPgUuidArrayLiteral(messageIds)}::uuid[])
       and r.status in ('active', 'disputed')
     order by r.created_at desc`);
  const facts: SimilarFactRecord[] = [];
  for (const row of rows) {
    const fact = isRecord(row) ? readSimilarFact(row) : undefined;
    if (fact === undefined)
      return { ok: false, error: storageFailure("corrupt cited fact row") };
    facts.push(fact);
  }
  return { ok: true, value: facts };
}

export interface KeptFactRecord {
  readonly memoryId: MemoryId;
  readonly endsAt: Date | null;
  readonly conversationId: ConversationId;
  readonly question: string;
}

export async function findKeptFactInTx(
  tx: RlsTx,
  answerMessageId: MessageId,
): Promise<Result<KeptFactRecord | null, StorageFailure>> {
  const [row] = await tx.execute(sql`
    select id, ends_at, conversation_id, title from public.memory_records
     where answer_message_id = ${answerMessageId}::uuid and status = 'active'
     limit 1`);
  if (!isRecord(row)) return { ok: true, value: null };
  const memoryId = parseMemoryId(String(row.id));
  const conversationId = parseConversationId(String(row.conversation_id));
  const endsAt = parseOptionalDate(row.ends_at);
  return memoryId.ok &&
    conversationId.ok &&
    endsAt.ok &&
    typeof row.title === "string"
    ? {
        ok: true,
        value: {
          memoryId: memoryId.value,
          endsAt: endsAt.value,
          conversationId: conversationId.value,
          question: row.title,
        },
      }
    : { ok: false, error: storageFailure("corrupt kept fact row") };
}

async function addFactStates(
  tx: RlsTx,
  records: readonly MemoryDbRecord[],
  isWanted: boolean,
): Promise<Result<readonly MemoryDbRecord[], StorageFailure>> {
  if (!isWanted || records.length === 0) return { ok: true, value: records };
  const states = new Map<string, FactStateRecord>();
  const rows = await tx.execute(sql`
    select d.memory_id, d.ends_at, d.answer_message_id, p.display_name as said_by_display_name,
        by.display_name as confirmed_by_display_name, d.other_memory_id, d.other_text, d.reason
      from private.describe_facts(${toPgUuidArrayLiteral(records.map(({ id }) => id))}::uuid[]) d
      left join public.participants p on p.id = d.said_by_participant_id
      left join public.participants by on by.id = d.confirmed_by_participant_id`);
  for (const row of rows) {
    const state = isRecord(row) ? readFactState(row) : undefined;
    if (state === undefined || !isRecord(row))
      return { ok: false, error: storageFailure("corrupt fact state row") };
    states.set(String(row.memory_id), state);
  }
  return {
    ok: true,
    value: records.map((record) => {
      const fact = states.get(record.id);
      return fact === undefined ? record : { ...record, fact };
    }),
  };
}

export async function getMemoryInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  memoryId: MemoryId,
  includeFact = false,
): Promise<Result<MemoryDetailDbRecord, MemoryDbFailure>> {
  const access = await assertMemoryReadAccessInTx(tx, principal);
  if (!access.ok) return access;

  const rows = await tx.execute(sql`
    select
      id::text as id,
      workspace_id::text as workspace_id,
      scope,
      conversation_id::text as conversation_id,
      owner_participant_id::text as owner_participant_id,
      kind,
      status,
      origin,
      current_version,
      title,
      summary,
      body,
      tags,
      knowledge_domains,
      replaces_memory_id::text as replaces_memory_id,
      superseded_by_memory_id::text as superseded_by_memory_id,
      confirmed_by_participant_id::text as confirmed_by_participant_id,
      confirmed_at,
      created_at,
      updated_at,
      terminal_at
    from public.memory_records
    where workspace_id = ${principal.workspaceId}::uuid
      and id = ${memoryId}::uuid
    limit 1
  `);
  const first = rows[0];
  if (!isRecord(first)) {
    return {
      ok: false,
      error: {
        _tag: "MemoryUnavailable",
        reason: "memory record is unavailable",
      },
    };
  }
  const parsedRecord = parseMemoryRecordRow(first);
  if (!parsedRecord.ok) return parsedRecord;

  const sourcesMap = await readVersionSourcesMapInTx(tx, memoryId, [
    parsedRecord.value.currentVersion,
  ]);
  if (!sourcesMap.ok) return sourcesMap;
  const latestSources =
    sourcesMap.value.get(parsedRecord.value.currentVersion) ?? [];

  let openConflict: MemoryConflictDbRecord | null = null;
  if (parsedRecord.value.status === "disputed") {
    const conflictRows = await tx.execute(sql`
      select
        id::text as id,
        workspace_id::text as workspace_id,
        memory_id::text as memory_id,
        scope,
        kind,
        conflicting_memory_id::text as conflicting_memory_id,
        reason,
        claim,
        status,
        opened_version,
        opened_action,
        raised_by_participant_id::text as raised_by_participant_id,
        resolution_version,
        resolution_action,
        resolved_by_participant_id::text as resolved_by_participant_id,
        resolution_note,
        created_at,
        resolved_at
      from public.memory_conflicts
      where workspace_id = ${principal.workspaceId}::uuid
        and memory_id = ${memoryId}::uuid
        and status = 'open'
      limit 1
    `);
    const firstConflict = conflictRows[0];
    if (isRecord(firstConflict)) {
      const parsedConflict = parseMemoryConflictRow(firstConflict);
      if (!parsedConflict.ok) return parsedConflict;
      openConflict = parsedConflict.value;
    }
  }

  const described = await addFactStates(tx, [parsedRecord.value], includeFact);
  if (!described.ok) return described;
  return {
    ok: true,
    value: {
      record: described.value[0] ?? parsedRecord.value,
      latestSources,
      openConflict,
    },
  };
}

export async function listMemoriesInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  query: ListMemoriesDbQuery,
): Promise<Result<ListMemoriesDbResult, MemoryDbFailure>> {
  const access = await assertMemoryReadAccessInTx(tx, principal);
  if (!access.ok) return access;

  const statusesLiteral = toPgTextArrayLiteral(query.filters.statuses);
  const kindsLiteral =
    query.filters.kinds === null
      ? null
      : toPgTextArrayLiteral(query.filters.kinds);
  const tagsLiteral =
    query.filters.tags === null
      ? "{}"
      : toPgTextArrayLiteral(query.filters.tags);
  const domainsLiteral =
    query.filters.knowledgeDomains === null
      ? "{}"
      : toPgTextArrayLiteral(query.filters.knowledgeDomains);
  const cursorUpdatedAt = query.cursor?.updatedAtText ?? null;
  const cursorId = query.cursor?.id ?? null;

  const rows = await tx.execute(sql`
    select
      r.id::text as id,
      r.workspace_id::text as workspace_id,
      r.scope,
      r.conversation_id::text as conversation_id,
      r.owner_participant_id::text as owner_participant_id,
      r.kind,
      r.status,
      r.origin,
      r.current_version,
      r.title,
      r.summary,
      r.body,
      r.tags,
      r.knowledge_domains,
      r.replaces_memory_id::text as replaces_memory_id,
      r.superseded_by_memory_id::text as superseded_by_memory_id,
      r.confirmed_by_participant_id::text as confirmed_by_participant_id,
      r.confirmed_at,
      r.created_at,
      r.updated_at,
      r.terminal_at,
      pg_catalog.to_char(r.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as updated_at_text
    from public.memory_records r
    where r.workspace_id = ${principal.workspaceId}::uuid
      and r.status = any(${statusesLiteral}::text[])
      and (r.ends_at is null or r.ends_at > now())
      and (${kindsLiteral}::text[] is null or r.kind = any(${kindsLiteral}::text[]))
      and (${query.filters.scope}::text is null or r.scope = ${query.filters.scope}::text)
      and (${query.filters.conversationId}::uuid is null or r.conversation_id = ${query.filters.conversationId}::uuid)
      and r.tags @> ${tagsLiteral}::text[]
      and r.knowledge_domains @> ${domainsLiteral}::text[]
      and (
        ${cursorUpdatedAt}::text is null
        or r.updated_at < ${cursorUpdatedAt}::timestamptz
        or (r.updated_at = ${cursorUpdatedAt}::timestamptz and r.id < ${cursorId}::uuid)
      )
    order by r.updated_at desc, r.id desc
    limit ${query.limit + 1}
  `);

  const parsedRows: {
    readonly record: MemoryDbRecord;
    readonly updatedAtText: string;
  }[] = [];
  for (const row of rows) {
    if (!isRecord(row) || typeof row.updated_at_text !== "string") {
      return {
        ok: false,
        error: storageFailure("corrupt listMemoriesInTx row"),
      };
    }
    const record = parseMemoryRecordRow(row);
    if (!record.ok) return record;
    parsedRows.push({
      record: record.value,
      updatedAtText: row.updated_at_text,
    });
  }

  const hasMore = parsedRows.length > query.limit;
  const page = hasMore ? parsedRows.slice(0, query.limit) : parsedRows;
  const last = page[page.length - 1];
  const records = await addFactStates(
    tx,
    page.map((p) => p.record),
    query.includeFact === true,
  );
  if (!records.ok) return records;

  return {
    ok: true,
    value: {
      records: records.value,
      hasMore,
      nextCursor:
        hasMore && last !== undefined
          ? { updatedAtText: last.updatedAtText, id: last.record.id }
          : null,
    },
  };
}

export async function searchMemories(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  query: SearchMemoriesDbQuery,
): Promise<Result<SearchMemoriesDbResult, MemoryDbFailure>> {
  const trimmedText = query.text.trim();
  if (trimmedText.includes("\u0000")) {
    return {
      ok: false,
      error: {
        _tag: "InvalidInput",
        reason: "search text must not contain NUL characters",
      },
    };
  }
  const codePoints = Array.from(trimmedText).length;
  if (codePoints < 1 || codePoints > 256) {
    return {
      ok: false,
      error: {
        _tag: "InvalidInput",
        reason: "search text must be between 1 and 256 characters",
      },
    };
  }

  return withRlsTransaction<SearchMemoriesDbResult, MemoryDbFailure>(
    rlsDb,
    principal,
    async (tx) => {
      await tx.execute(sql`set local statement_timeout = '5s'`);
      await tx.execute(sql`set local extra_float_digits = 3`);
      const access = await assertMemoryReadAccessInTx(tx, principal);
      if (!access.ok) return access;

      const normalizedSearchExpr = sql`
        normalize(
          pg_catalog.translate(
            pg_catalog.replace(
              pg_catalog.regexp_replace(
                pg_catalog.lower(normalize(${trimmedText}, NFD)),
                ${"i\u0307+"},
                ${"i"},
                ${"g"}
              ),
              ${"\u03C2"},
              ${"\u03C3"}
            ),
            ${"\uA7CB\uA7D2\uA7D4\uA7DC"},
            ${"\u0264\uA7D3\uA7D5\u019B"}
          ),
          NFC
        )
      `;
      const parsedQueryRows = await tx.execute(sql`
        select
          pg_catalog.numnode(q) as node_count,
          pg_catalog.querytree(q) as query_tree
        from (
          select pg_catalog.websearch_to_tsquery('english', ${normalizedSearchExpr}) as q
        ) parsed
      `);
      const parsedQuery = parsedQueryRows[0];
      if (!isRecord(parsedQuery)) {
        return {
          ok: false,
          error: storageFailure("failed to parse memory search query"),
        };
      }
      const nodeCount = Number(parsedQuery.node_count ?? 0);
      const queryTree =
        typeof parsedQuery.query_tree === "string"
          ? parsedQuery.query_tree
          : "";
      if (nodeCount === 0 || queryTree === "T" || queryTree === "") {
        return {
          ok: true,
          value: { hits: [], hasMore: false, nextCursor: null },
        };
      }

      const statusesLiteral = toPgTextArrayLiteral(query.filters.statuses);
      const kindsLiteral =
        query.filters.kinds === null
          ? null
          : toPgTextArrayLiteral(query.filters.kinds);
      const tagsLiteral =
        query.filters.tags === null
          ? "{}"
          : toPgTextArrayLiteral(query.filters.tags);
      const domainsLiteral =
        query.filters.knowledgeDomains === null
          ? "{}"
          : toPgTextArrayLiteral(query.filters.knowledgeDomains);
      const cursorRank = query.cursor?.rankText ?? null;
      const cursorUpdatedAt = query.cursor?.updatedAtText ?? null;
      const cursorId = query.cursor?.id ?? null;

      const rows = await tx.execute(sql`
        with q as (
          select pg_catalog.websearch_to_tsquery('english', ${normalizedSearchExpr}) as query
        ),
        scored as (
          select
            r.id,
            r.workspace_id,
            r.scope,
            r.conversation_id,
            r.owner_participant_id,
            r.kind,
            r.status,
            r.origin,
            r.current_version,
            r.title,
            r.summary,
            r.body,
            r.tags,
            r.knowledge_domains,
            r.replaces_memory_id,
            r.superseded_by_memory_id,
            r.confirmed_by_participant_id,
            r.confirmed_at,
            r.created_at,
            r.updated_at,
            r.terminal_at,
            pg_catalog.ts_rank_cd('{0.1, 0.2, 0.4, 1.0}'::real[], r.search_vector, q.query) as rank
          from public.memory_records r, q
          where r.workspace_id = ${principal.workspaceId}::uuid
            and r.search_vector @@ q.query
            and r.status = any(${statusesLiteral}::text[])
            and (r.ends_at is null or r.ends_at > now())
            and (${kindsLiteral}::text[] is null or r.kind = any(${kindsLiteral}::text[]))
            and (${query.filters.scope}::text is null or r.scope = ${query.filters.scope}::text)
            and (${query.filters.conversationId}::uuid is null or r.conversation_id = ${query.filters.conversationId}::uuid)
            and r.tags @> ${tagsLiteral}::text[]
            and r.knowledge_domains @> ${domainsLiteral}::text[]
        )
        select
          s.id::text as id,
          s.workspace_id::text as workspace_id,
          s.scope,
          s.conversation_id::text as conversation_id,
          s.owner_participant_id::text as owner_participant_id,
          s.kind,
          s.status,
          s.origin,
          s.current_version,
          s.title,
          s.summary,
          s.body,
          s.tags,
          s.knowledge_domains,
          s.replaces_memory_id::text as replaces_memory_id,
          s.superseded_by_memory_id::text as superseded_by_memory_id,
          s.confirmed_by_participant_id::text as confirmed_by_participant_id,
          s.confirmed_at,
          s.created_at,
          s.updated_at,
          s.terminal_at,
          s.rank::text as rank_text,
          pg_catalog.to_char(s.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as updated_at_text
        from scored s
        where ${cursorRank}::text is null
           or s.rank < ${cursorRank}::real
           or (
             s.rank = ${cursorRank}::real
             and (
               s.updated_at < ${cursorUpdatedAt}::timestamptz
               or (s.updated_at = ${cursorUpdatedAt}::timestamptz and s.id > ${cursorId}::uuid)
             )
           )
        order by s.rank desc, s.updated_at desc, s.id asc
        limit ${query.limit + 1}
      `);

      const hits: SearchMemoriesDbHit[] = [];
      for (const row of rows) {
        if (
          !isRecord(row) ||
          typeof row.rank_text !== "string" ||
          typeof row.updated_at_text !== "string"
        ) {
          return {
            ok: false,
            error: storageFailure("corrupt searchMemories row"),
          };
        }
        const record = parseMemoryRecordRow(row);
        if (!record.ok) return record;
        const rankNum = Number(row.rank_text);
        if (!Number.isFinite(rankNum)) {
          return {
            ok: false,
            error: storageFailure("corrupt searchMemories rank"),
          };
        }
        hits.push({
          record: record.value,
          rank: rankNum,
          rankText: row.rank_text,
          updatedAtText: row.updated_at_text,
        });
      }

      const hasMore = hits.length > query.limit;
      const page = hasMore ? hits.slice(0, query.limit) : hits;
      const last = page[page.length - 1];
      const records = await addFactStates(
        tx,
        page.map((hit) => hit.record),
        query.includeFact === true,
      );
      if (!records.ok) return records;

      return {
        ok: true,
        value: {
          hits: page.map((hit, index) => ({
            ...hit,
            record: records.value[index] ?? hit.record,
          })),
          hasMore,
          nextCursor:
            hasMore && last !== undefined
              ? {
                  rankText: last.rankText,
                  updatedAtText: last.updatedAtText,
                  id: last.record.id,
                }
              : null,
        },
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

export async function listMemoryVersionsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  query: ListMemoryVersionsDbQuery,
): Promise<Result<ListMemoryVersionsDbResult, MemoryDbFailure>> {
  const access = await assertMemoryReadAccessInTx(tx, principal);
  if (!access.ok) return access;

  const headRows = await tx
    .select({ id: memoryRecords.id })
    .from(memoryRecords)
    .where(
      and(
        eq(memoryRecords.workspaceId, principal.workspaceId),
        eq(memoryRecords.id, query.memoryId),
      ),
    )
    .limit(1);

  if (headRows.length === 0) {
    return {
      ok: false,
      error: {
        _tag: "MemoryUnavailable",
        reason: "memory record is unavailable",
      },
    };
  }

  const conditions = [
    eq(memoryVersions.workspaceId, principal.workspaceId),
    eq(memoryVersions.memoryId, query.memoryId),
  ];
  if (query.beforeVersion !== null) {
    conditions.push(lt(memoryVersions.version, query.beforeVersion));
  }

  const rows = await tx
    .select({
      memoryId: memoryVersions.memoryId,
      version: memoryVersions.version,
      fromStatus: memoryVersions.fromStatus,
      action: memoryVersions.action,
      status: memoryVersions.status,
      title: memoryVersions.title,
      summary: memoryVersions.summary,
      body: memoryVersions.body,
      tags: memoryVersions.tags,
      knowledgeDomains: memoryVersions.knowledgeDomains,
      confirmedByParticipantId: memoryVersions.confirmedByParticipantId,
      confirmedAt: memoryVersions.confirmedAt,
      authorParticipantId: memoryVersions.authorParticipantId,
      authorKind: memoryVersions.authorKind,
      changeReason: memoryVersions.changeReason,
      relatedMemoryId: memoryVersions.relatedMemoryId,
      createdAt: memoryVersions.createdAt,
    })
    .from(memoryVersions)
    .where(and(...conditions))
    .orderBy(desc(memoryVersions.version))
    .limit(query.limit + 1);

  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  const versionNums = page.map((r) => r.version);
  const sourcesMap = await readVersionSourcesMapInTx(
    tx,
    query.memoryId,
    versionNums,
  );
  if (!sourcesMap.ok) return sourcesMap;

  const versions: MemoryVersionViewDbRecord[] = [];
  for (const row of page) {
    const memoryId = parseMemoryId(row.memoryId);
    const authorParticipantId = parseParticipantId(row.authorParticipantId);
    const confirmedBy = parseOptionalUuid(
      row.confirmedByParticipantId,
      parseParticipantId,
    );
    const relatedMemoryId = parseOptionalUuid(
      row.relatedMemoryId,
      parseMemoryId,
    );
    if (
      !memoryId.ok ||
      !authorParticipantId.ok ||
      !confirmedBy.ok ||
      !relatedMemoryId.ok ||
      (row.fromStatus !== null && !isMemoryStatus(row.fromStatus)) ||
      !isMemoryVersionAction(row.action) ||
      !isMemoryStatus(row.status) ||
      !isMemoryAuthorKind(row.authorKind)
    ) {
      return {
        ok: false,
        error: storageFailure("corrupt memory_versions row"),
      };
    }
    versions.push({
      memoryId: memoryId.value,
      version: row.version,
      fromStatus: row.fromStatus,
      action: row.action,
      status: row.status,
      content: {
        title: row.title,
        summary: row.summary,
        body: row.body,
        tags: [...row.tags],
        knowledgeDomains: [...row.knowledgeDomains],
      },
      confirmedByParticipantId: confirmedBy.value,
      confirmedAt:
        row.confirmedAt === null ? null : row.confirmedAt.toISOString(),
      authorParticipantId: authorParticipantId.value,
      authorKind: row.authorKind,
      changeReason: row.changeReason,
      relatedMemoryId: relatedMemoryId.value,
      sources: sourcesMap.value.get(row.version) ?? [],
      createdAt: row.createdAt.toISOString(),
    });
  }

  const last = versions[versions.length - 1];
  return {
    ok: true,
    value: {
      versions,
      hasMore,
      nextBeforeVersion: hasMore && last !== undefined ? last.version : null,
    },
  };
}

export async function listMemoryConflictsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  query: ListMemoryConflictsDbQuery,
): Promise<Result<ListMemoryConflictsDbResult, MemoryDbFailure>> {
  const access = await assertMemoryReadAccessInTx(tx, principal);
  if (!access.ok) return access;

  const cursorCreatedAt = query.cursor?.createdAtText ?? null;
  const cursorId = query.cursor?.id ?? null;

  const rows = await tx.execute(sql`
    select
      c.id::text as id,
      c.workspace_id::text as workspace_id,
      c.memory_id::text as memory_id,
      c.scope,
      c.kind,
      c.conflicting_memory_id::text as conflicting_memory_id,
      c.reason,
      c.claim,
      c.status,
      c.opened_version,
      c.opened_action,
      c.raised_by_participant_id::text as raised_by_participant_id,
      c.resolution_version,
      c.resolution_action,
      c.resolved_by_participant_id::text as resolved_by_participant_id,
      c.resolution_note,
      c.created_at,
      c.resolved_at,
      pg_catalog.to_char(c.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at_text
    from public.memory_conflicts c
    where c.workspace_id = ${principal.workspaceId}::uuid
      and (${query.memoryId}::uuid is null or c.memory_id = ${query.memoryId}::uuid)
      and (${query.status}::text is null or c.status = ${query.status}::text)
      and (${query.scope}::text is null or c.scope = ${query.scope}::text)
      and (
        ${query.conversationId}::uuid is null
        or (c.scope = 'conversation' and c.anchor_id = ${query.conversationId}::uuid)
      )
      and (
        ${cursorCreatedAt}::text is null
        or c.created_at < ${cursorCreatedAt}::timestamptz
        or (c.created_at = ${cursorCreatedAt}::timestamptz and c.id < ${cursorId}::uuid)
      )
    order by c.created_at desc, c.id desc
    limit ${query.limit + 1}
  `);

  const parsedRows: {
    readonly conflict: MemoryConflictDbRecord;
    readonly createdAtText: string;
  }[] = [];
  for (const row of rows) {
    if (!isRecord(row) || typeof row.created_at_text !== "string") {
      return {
        ok: false,
        error: storageFailure("corrupt listMemoryConflictsInTx row"),
      };
    }
    const conflict = parseMemoryConflictRow(row);
    if (!conflict.ok) return conflict;
    parsedRows.push({
      conflict: conflict.value,
      createdAtText: row.created_at_text,
    });
  }

  const hasMore = parsedRows.length > query.limit;
  const page = hasMore ? parsedRows.slice(0, query.limit) : parsedRows;
  const last = page[page.length - 1];

  return {
    ok: true,
    value: {
      conflicts: page.map((p) => p.conflict),
      hasMore,
      nextCursor:
        hasMore && last !== undefined
          ? { createdAtText: last.createdAtText, id: last.conflict.id }
          : null,
    },
  };
}

export async function findMemoryExtractionAndLoadMessagesInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: FindMemoryExtractionDbInput,
): Promise<Result<FindMemoryExtractionDbResult, MemoryDbFailure>> {
  if (principal.kind === "external-contact") {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "external contacts cannot extract memories",
      },
    };
  }
  if (
    !principal.scopes.includes("memory:write") ||
    !principal.scopes.includes("memory:read") ||
    !principal.scopes.includes("messages:read")
  ) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason:
          "memory extraction requires memory:write, memory:read, and messages:read scopes",
      },
    };
  }
  if (
    !Number.isSafeInteger(input.maxTotalCodePoints) ||
    input.maxTotalCodePoints <= 0
  ) {
    return {
      ok: false,
      error: {
        _tag: "InvalidInput",
        reason: "maxTotalCodePoints must be a positive safe integer",
      },
    };
  }

  const idsLiteral = `{${input.messageIds.join(",")}}`;
  let rows: Iterable<unknown>;
  try {
    rows = await tx.execute(sql`
      select outcome, receipt_json
        from private.find_memory_extraction_in_tx(
          ${input.conversationId}::uuid,
          ${input.scope}::text,
          ${idsLiteral}::uuid[],
          ${input.idempotencyKey}::text
        )
    `);
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        storageFailure(
          `find_memory_extraction_in_tx failed (${readPgErrorCode(error) ?? "unknown"})`,
        ),
    };
  }

  const [row] = Array.from(rows);
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return {
      ok: false,
      error: storageFailure("corrupt find_memory_extraction_in_tx response"),
    };
  }

  switch (row.outcome) {
    case "ok": {
      const receipt = parseMemoryExtractionReceipt(row.receipt_json, true);
      if (!receipt.ok) return receipt;
      return {
        ok: true,
        value: { kind: "replayed", receipt: receipt.value },
      };
    }
    case "absent":
      break;
    case "invalid_input":
      return {
        ok: false,
        error: { _tag: "InvalidInput", reason: "invalid extraction input" },
      };
    case "forbidden_actor":
    case "forbidden_participant":
    case "forbidden_scope":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "principal is not authorized for memory extraction",
        },
      };
    case "human_confirmation_required":
      return {
        ok: false,
        error: {
          _tag: "HumanConfirmationRequired",
          reason: "personal memory extraction requires a human principal",
        },
      };
    case "forbidden_membership":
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
          reason: "cannot extract memories from an archived conversation",
        },
      };
    case "idempotency_conflict":
      return {
        ok: false,
        error: {
          _tag: "IdempotencyConflict",
          reason: "idempotencyKey already used with a different payload",
        },
      };
    default:
      return {
        ok: false,
        error: storageFailure(
          `unexpected find_memory_extraction_in_tx outcome: ${row.outcome}`,
        ),
      };
  }

  let loadedRows: Iterable<unknown>;
  try {
    await tx.execute(sql`set local statement_timeout = '5s'`);
    loadedRows = await tx.execute(sql`
      with matched as materialized (
        select
          m.id,
          m.posted_at,
          m.blocks,
          m.revision_count,
          p.kind as author_kind,
          coalesce((
            select
              coalesce(sum(pg_catalog.char_length(elem->>'text')), 0)::bigint
              + greatest(0, count(*) - 1)::bigint
            from pg_catalog.jsonb_array_elements(m.blocks) elem
            where elem->>'type' = 'text'
          ), 0)::bigint as message_code_points
        from public.messages m
        inner join public.participants p
          on p.workspace_id = m.workspace_id
         and p.id = m.sender_participant_id
        where m.workspace_id = ${principal.workspaceId}::uuid
          and m.conversation_id = ${input.conversationId}::uuid
          and m.id = any(${idsLiteral}::uuid[])
          and m.deleted_at is null
      ),
      totals as (
        select
          count(*)::int as matched_count,
          coalesce(sum(message_code_points), 0)::bigint as total_code_points
        from matched
      )
      select
        t.matched_count,
        t.total_code_points,
        m.id::text as id,
        m.posted_at,
        case
          when t.matched_count = ${input.messageIds.length}
           and t.total_code_points <= ${input.maxTotalCodePoints}::bigint
          then m.blocks
          else null::jsonb
        end as blocks,
        m.revision_count,
        m.author_kind
      from totals t
      left join matched m
        on t.matched_count = ${input.messageIds.length}
       and t.total_code_points <= ${input.maxTotalCodePoints}::bigint
    `);
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        storageFailure(
          `load extraction messages failed (${readPgErrorCode(error) ?? "unknown"})`,
        ),
    };
  }

  const rowList = Array.from(loadedRows);
  const firstRow = rowList[0];
  if (!isRecord(firstRow)) {
    return {
      ok: false,
      error: storageFailure("corrupt extraction message snapshot"),
    };
  }
  const matchedCount = Number(firstRow.matched_count);
  const totalCodePoints = Number(firstRow.total_code_points);
  if (
    !Number.isSafeInteger(matchedCount) ||
    matchedCount < 0 ||
    !Number.isSafeInteger(totalCodePoints) ||
    totalCodePoints < 0
  ) {
    return {
      ok: false,
      error: storageFailure("corrupt extraction code point count"),
    };
  }
  if (matchedCount !== input.messageIds.length) {
    return {
      ok: false,
      error: {
        _tag: "MessageUnavailable",
        reason: "one or more source messages are unavailable in conversation",
      },
    };
  }
  if (totalCodePoints > input.maxTotalCodePoints) {
    return {
      ok: false,
      error: {
        _tag: "InvalidInput",
        reason: `selected messages exceed maximum extraction size of ${input.maxTotalCodePoints} code points`,
      },
    };
  }
  if (rowList.length !== input.messageIds.length) {
    return {
      ok: false,
      error: storageFailure("corrupt extraction message count"),
    };
  }

  const captured: CapturedExtractionMessageDb[] = [];
  const loaded: LoadedExtractionMessageDb[] = [];
  for (const m of rowList) {
    if (!isRecord(m) || typeof m.id !== "string") {
      return {
        ok: false,
        error: storageFailure("corrupt message row during extraction"),
      };
    }
    const revCount = Number(m.revision_count);
    const parsedId = parseMessageId(m.id);
    const parsedPostedAt = parseOptionalDate(m.posted_at);
    const parsedBlocks = parseStoredBlocks(m.blocks);
    if (
      !Number.isSafeInteger(revCount) ||
      revCount < 0 ||
      !parsedId.ok ||
      !parsedPostedAt.ok ||
      parsedPostedAt.value === null ||
      !parsedBlocks.ok ||
      !isParticipantKind(m.author_kind)
    ) {
      return {
        ok: false,
        error: storageFailure("corrupt message row during extraction"),
      };
    }
    const text = parsedBlocks.value
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("\n");
    captured.push({
      messageId: parsedId.value,
      revision: revCount,
    });
    loaded.push({
      id: parsedId.value,
      authorKind: m.author_kind,
      postedAt: parsedPostedAt.value.toISOString(),
      text,
    });
  }

  captured.sort((a, b) =>
    a.messageId < b.messageId ? -1 : a.messageId > b.messageId ? 1 : 0,
  );
  loaded.sort((a, b) => {
    if (a.postedAt < b.postedAt) return -1;
    if (a.postedAt > b.postedAt) return 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  return {
    ok: true,
    value: {
      kind: "loaded",
      captured,
      messages: loaded,
    },
  };
}

export async function recordMemoryExtractionInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: RecordMemoryExtractionDbInput,
): Promise<Result<MemoryExtractionReceiptDbRecord, MemoryDbFailure>> {
  if (principal.kind === "external-contact") {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "external contacts cannot record memory extractions",
      },
    };
  }
  if (
    !principal.scopes.includes("memory:write") ||
    !principal.scopes.includes("memory:read") ||
    !principal.scopes.includes("messages:read")
  ) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason:
          "memory extraction requires memory:write, memory:read, and messages:read scopes",
      },
    };
  }

  let rows: Iterable<unknown>;
  try {
    await tx.execute(sql`set local lock_timeout = '2s'`);
    await tx.execute(sql`set local statement_timeout = '5s'`);
    rows = await tx.execute(sql`
      select outcome, receipt_json, replayed
        from private.record_memory_extraction_in_tx(
          ${input.conversationId}::uuid,
          ${input.scope}::text,
          ${JSON.stringify(input.captured)}::jsonb,
          ${JSON.stringify(input.extractionUsage)}::jsonb,
          ${input.detectionUsage === null ? null : JSON.stringify(input.detectionUsage)}::jsonb,
          ${JSON.stringify(input.candidates)}::jsonb,
          ${input.idempotencyKey}::text
        )
    `);
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        storageFailure(
          `record_memory_extraction_in_tx failed (${readPgErrorCode(error) ?? "unknown"})`,
        ),
    };
  }

  const [row] = Array.from(rows);
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return {
      ok: false,
      error: storageFailure("corrupt record_memory_extraction_in_tx response"),
    };
  }

  switch (row.outcome) {
    case "ok": {
      if (typeof row.replayed !== "boolean") {
        return {
          ok: false,
          error: storageFailure(
            "corrupt record_memory_extraction_in_tx replayed flag",
          ),
        };
      }
      return parseMemoryExtractionReceipt(row.receipt_json, row.replayed);
    }
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "invalid memory extraction commit payload",
        },
      };
    case "forbidden_actor":
    case "forbidden_credential":
    case "forbidden_connection":
    case "forbidden_participant":
    case "forbidden_scope":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "principal is not authorized for memory extraction",
        },
      };
    case "human_confirmation_required":
      return {
        ok: false,
        error: {
          _tag: "HumanConfirmationRequired",
          reason: "personal memory extraction requires a human principal",
        },
      };
    case "forbidden_membership":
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
          reason: "cannot extract memories from an archived conversation",
        },
      };
    case "messages_changed":
      return {
        ok: false,
        error: {
          _tag: "Conflict",
          reason: "source messages changed during extraction",
        },
      };
    case "idempotency_conflict":
      return {
        ok: false,
        error: {
          _tag: "IdempotencyConflict",
          reason: "idempotencyKey already used with a different payload",
        },
      };
    default:
      return {
        ok: false,
        error: storageFailure(
          `unexpected record_memory_extraction_in_tx outcome: ${row.outcome}`,
        ),
      };
  }
}

export async function createMemory(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: CreateMemoryDbInput,
): Promise<Result<MemoryWriteDbResult, MemoryDbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    createMemoryInTx(tx, principal, input),
  );
}

export async function transitionMemory(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: TransitionMemoryDbInput,
): Promise<Result<MemoryWriteDbResult, MemoryDbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    transitionMemoryInTx(tx, principal, input),
  );
}

export async function getMemory(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  memoryId: MemoryId,
): Promise<Result<MemoryDetailDbRecord, MemoryDbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    getMemoryInTx(tx, principal, memoryId),
  );
}

export async function listMemories(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  query: ListMemoriesDbQuery,
): Promise<Result<ListMemoriesDbResult, MemoryDbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    listMemoriesInTx(tx, principal, query),
  );
}

export async function listMemoryVersions(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  query: ListMemoryVersionsDbQuery,
): Promise<Result<ListMemoryVersionsDbResult, MemoryDbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    listMemoryVersionsInTx(tx, principal, query),
  );
}

export async function listMemoryConflicts(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  query: ListMemoryConflictsDbQuery,
): Promise<Result<ListMemoryConflictsDbResult, MemoryDbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    listMemoryConflictsInTx(tx, principal, query),
  );
}

export async function findMemoryExtractionAndLoadMessages(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: FindMemoryExtractionDbInput,
): Promise<Result<FindMemoryExtractionDbResult, MemoryDbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    findMemoryExtractionAndLoadMessagesInTx(tx, principal, input),
  );
}

export async function recordMemoryExtraction(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: RecordMemoryExtractionDbInput,
): Promise<Result<MemoryExtractionReceiptDbRecord, MemoryDbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    recordMemoryExtractionInTx(tx, principal, input),
  );
}

export { memoryConflicts };
