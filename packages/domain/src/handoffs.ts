import type { QuotaExceeded } from "./billing";
import type { PolicyBudgetExceeded } from "./governance";
import {
  computeSha256Hex,
  parseArtefactId,
  parseArtefactVersionId,
  parseConversationId,
  parseHandoffExportId,
  parseHandoffId,
  parseIdempotencyKey,
  parseMemoryId,
  parseMessageId,
  parseParticipantId,
  parseRequestId,
  type ArtefactId,
  type ArtefactVersionId,
  type ConversationId,
  type HandoffExportId,
  type HandoffId,
  type HandoffTransitionId,
  type IdempotencyKey,
  type MemoryId,
  type MessageId,
  type OutboxId,
  type ParticipantId,
  type RequestId,
  type Result,
  type WorkspaceId,
} from "@nech/auth";
import { nameMessageFiles } from "@nech/contracts";
import { Data, Effect, Schema } from "effect";
import { MAX_ARTEFACT_STORAGE_BYTES } from "./artefacts";
import {
  Conflict,
  ConversationUnavailable,
  Forbidden,
  HANDOFF_ACTION_VALUES,
  HANDOFF_STATUS_VALUES,
  HandoffActionSchema,
  HandoffStatusSchema,
  IdempotencyConflict,
  InvalidInput,
  IsoUtcTimestampSchema,
  MAX_INT4,
  MessageUnavailable,
  OutputEncodingFailure,
  SearchConversationKindSchema,
  SequenceStringSchema,
  StorageUnavailable,
  StoredBlocksSchema,
  Unauthenticated,
  UuidStringSchema,
  type HandoffAction,
  type HandoffStatus,
  type StoredBlock,
} from "./messaging";
import type { ArtefactUnavailable } from "./artefacts";
import {
  countUnicodeCodePoints,
  isWellFormedUnicode,
  MAX_HANDOFF_MEMORIES,
  MemoryKindSchema,
  MemoryStatusSchema,
  type MemoryKind,
  type MemoryUnavailable,
  type MemoryVersionConflict,
} from "./memory";
import type { RequestUnavailable } from "./requests";
import {
  assembleDeterministicZip,
  prepareDeterministicZipEntry,
  sanitizeZipFilename,
  zipPreparedEntryWireBytes,
  type PreparedZipEntry,
  type ZipError,
} from "./zip";

export {
  HANDOFF_ACTION_VALUES,
  HANDOFF_STATUS_VALUES,
  HandoffActionSchema,
  HandoffStatusSchema,
  type HandoffAction,
  type HandoffStatus,
};

export const HANDOFF_SCHEMA_VERSION = "nech.handoff.v1" as const;
export const MAX_HANDOFF_TITLE_CODE_POINTS = 200;
export const MAX_HANDOFF_OBJECTIVE_CODE_POINTS = 2_000;
export const MAX_HANDOFF_SUMMARY_CODE_POINTS = 12_000;
export const MAX_HANDOFF_EXPECTED_RESULT_CODE_POINTS = 4_000;
export const MAX_HANDOFF_RESULT_SUMMARY_CODE_POINTS = 12_000;
export const MAX_HANDOFF_NOTE_CODE_POINTS = 4_000;
export const MAX_HANDOFF_ITEM_NOTE_CODE_POINTS = 500;
export const MAX_HANDOFF_LIST_FIELD_ITEMS = 50;
export const MAX_HANDOFF_LIST_FIELD_CODE_POINTS = 500;
export const MAX_HANDOFF_CITATION_LABEL_CODE_POINTS = 200;
export const MAX_HANDOFF_CITATION_REFERENCE_CODE_POINTS = 500;
export const MAX_HANDOFF_ITEMS = 50;
export const DEFAULT_HANDOFF_LIST_LIMIT = 50;
export const MAX_HANDOFF_LIST_LIMIT = 100;
export const MAX_HANDOFF_EXPORT_ATTEMPTS = 5;
export const HANDOFF_EXPORT_LEASE_SECONDS = 90;
export const MIN_HANDOFF_EXPORT_LEASE_SECONDS = 30;
export const MAX_HANDOFF_EXPORT_LEASE_SECONDS = 600;
export const HANDOFF_EXPORT_SWEEP_PAGE_SIZE = 200;
export const HANDOFF_EXPORT_SWEEP_BUDGET_MS = 45_000;
export const HANDOFF_EXPORT_RETRY_BACKOFF_SECONDS = [15, 60, 180, 600] as const;

export const HANDOFF_OPEN_STATUSES = [
  "open",
  "accepted",
  "needs_clarification",
  "returned",
] as const;
export type OpenHandoffStatus = (typeof HANDOFF_OPEN_STATUSES)[number];

export const HANDOFF_TERMINAL_STATUSES = [
  "completed",
  "declined",
  "cancelled",
] as const;
export type TerminalHandoffStatus = (typeof HANDOFF_TERMINAL_STATUSES)[number];

export const HANDOFF_PARTICIPANT_ACTION_VALUES = [
  "accept",
  "ask_clarification",
  "provide_clarification",
  "return_result",
  "complete",
  "decline",
  "cancel",
] as const;
export const HandoffParticipantActionSchema = Schema.Literals([
  ...HANDOFF_PARTICIPANT_ACTION_VALUES,
]);
export type HandoffParticipantAction =
  (typeof HANDOFF_PARTICIPANT_ACTION_VALUES)[number];

export const HANDOFF_ACTOR_ROLE_VALUES = [
  "sender",
  "recipient",
  "admin",
] as const;
export type HandoffActorRole = (typeof HANDOFF_ACTOR_ROLE_VALUES)[number];

export const HANDOFF_ITEM_KIND_VALUES = [
  "message",
  "artefact_version",
] as const;
export const HandoffItemKindSchema = Schema.Literals([
  ...HANDOFF_ITEM_KIND_VALUES,
]);
export type HandoffItemKind = (typeof HANDOFF_ITEM_KIND_VALUES)[number];

export const HANDOFF_REDACTION_REASON_VALUES = [
  "access_lost",
  "deleted",
  "revoked",
  "quarantined",
] as const;
export const HandoffRedactionReasonSchema = Schema.Literals([
  ...HANDOFF_REDACTION_REASON_VALUES,
]);
export type HandoffRedactionReason =
  (typeof HANDOFF_REDACTION_REASON_VALUES)[number];

export const HANDOFF_EXPORT_STATUS_VALUES = [
  "pending",
  "exporting",
  "ready",
  "failed",
] as const;
export const HandoffExportStatusSchema = Schema.Literals([
  ...HANDOFF_EXPORT_STATUS_VALUES,
]);
export type HandoffExportStatus = (typeof HANDOFF_EXPORT_STATUS_VALUES)[number];

export const HANDOFF_LIST_ROLE_VALUES = ["sender", "recipient", "any"] as const;
export const HandoffListRoleSchema = Schema.Literals([
  ...HANDOFF_LIST_ROLE_VALUES,
]);
export type HandoffListRole = (typeof HANDOFF_LIST_ROLE_VALUES)[number];

export const HANDOFF_LIST_STATUS_FILTER_VALUES = [
  ...HANDOFF_STATUS_VALUES,
  "active",
  "terminal",
] as const;
export const HandoffListStatusFilterSchema = Schema.Literals([
  ...HANDOFF_LIST_STATUS_FILTER_VALUES,
]);
export type HandoffListStatusFilter =
  (typeof HANDOFF_LIST_STATUS_FILTER_VALUES)[number];

export class HandoffUnavailable extends Data.TaggedError("HandoffUnavailable")<{
  readonly reason: string;
}> {}

export class HandoffExportUnavailable extends Data.TaggedError(
  "HandoffExportUnavailable",
)<{
  readonly reason: string;
}> {}

export type HandoffOperationFailure =
  | QuotaExceeded
  | InvalidInput
  | Unauthenticated
  | Forbidden
  | ConversationUnavailable
  | RequestUnavailable
  | MessageUnavailable
  | ArtefactUnavailable
  | MemoryUnavailable
  | MemoryVersionConflict
  | HandoffUnavailable
  | HandoffExportUnavailable
  | PolicyBudgetExceeded
  | IdempotencyConflict
  | Conflict
  | StorageUnavailable
  | OutputEncodingFailure;

const NonNegativeIntSchema = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(MAX_INT4),
);

const Sha256HexSchema = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{64}$/, {
    toJsonSchema: () => ({ pattern: "^[0-9a-f]{64}$" }),
  }),
);

const ValidUnicodeTextCheck = Schema.makeFilter(
  (value: string) => !value.includes("\u0000") && isWellFormedUnicode(value),
  {
    description:
      "string must contain well-formed Unicode without NUL characters",
    toJsonSchema: () => ({}),
  },
);

function nonBlankStringSchema(maxCodePoints: number) {
  return Schema.String.check(
    Schema.isMinCodePoints(1),
    Schema.isMaxCodePoints(maxCodePoints),
    ValidUnicodeTextCheck,
    Schema.isPattern(/^\s*\S[\s\S]*$/, {
      toJsonSchema: () => ({ pattern: "^\\s*\\S[\\s\\S]*$" }),
    }),
  );
}

export const HandoffCitationSchema = Schema.Struct({
  label: nonBlankStringSchema(MAX_HANDOFF_CITATION_LABEL_CODE_POINTS),
  reference: nonBlankStringSchema(MAX_HANDOFF_CITATION_REFERENCE_CODE_POINTS),
});
export type HandoffCitation = Schema.Schema.Type<typeof HandoffCitationSchema>;

export interface HandoffAggregate {
  readonly id: HandoffId;
  readonly workspaceId: WorkspaceId;
  readonly conversationId: ConversationId;
  readonly requestId: RequestId | null;
  readonly senderParticipantId: ParticipantId;
  readonly recipientParticipantId: ParticipantId;
  readonly status: HandoffStatus;
  readonly title: string;
  readonly objective: string;
  readonly summary: string;
  readonly expectedResult: string;
  readonly decisions: readonly string[];
  readonly constraints: readonly string[];
  readonly openQuestions: readonly string[];
  readonly citations: readonly HandoffCitation[];
  readonly resultSummary: string | null;
  readonly originMessageId: MessageId | null;
  readonly latestMessageId: MessageId | null;
  readonly closedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface HandoffTransitionCheck {
  readonly fromStatus: HandoffStatus;
  readonly action: HandoffParticipantAction;
  readonly actorRole: HandoffActorRole;
}

export type HandoffTransitionVerdict =
  | {
      readonly ok: true;
      readonly toStatus: HandoffStatus;
      readonly closesHandoff: boolean;
    }
  | {
      readonly ok: false;
      readonly reason:
        "terminal_status" | "forbidden_actor" | "invalid_transition";
    };

export function isTerminalHandoffStatus(
  status: HandoffStatus,
): status is TerminalHandoffStatus {
  return (
    status === "completed" || status === "declined" || status === "cancelled"
  );
}

function transitionTargetFor(
  fromStatus: OpenHandoffStatus,
  action: HandoffParticipantAction,
  actorRole: HandoffActorRole,
): HandoffStatus | null {
  switch (fromStatus) {
    case "open": {
      switch (action) {
        case "accept":
          return actorRole === "recipient" ? "accepted" : null;
        case "ask_clarification":
          return actorRole === "recipient" ? "needs_clarification" : null;
        case "return_result":
          return actorRole === "recipient" ? "returned" : null;
        case "decline":
          return actorRole === "recipient" ? "declined" : null;
        case "cancel":
          return actorRole === "sender" || actorRole === "admin"
            ? "cancelled"
            : null;
        case "provide_clarification":
        case "complete":
          return null;
        default: {
          const unhandled: never = action;
          return unhandled;
        }
      }
    }
    case "accepted": {
      switch (action) {
        case "ask_clarification":
          return actorRole === "recipient" ? "needs_clarification" : null;
        case "return_result":
          return actorRole === "recipient" ? "returned" : null;
        case "decline":
          return actorRole === "recipient" ? "declined" : null;
        case "cancel":
          return actorRole === "sender" || actorRole === "admin"
            ? "cancelled"
            : null;
        case "accept":
        case "provide_clarification":
        case "complete":
          return null;
        default: {
          const unhandled: never = action;
          return unhandled;
        }
      }
    }
    case "needs_clarification": {
      switch (action) {
        case "provide_clarification":
          return actorRole === "sender" ? "accepted" : null;
        case "return_result":
          return actorRole === "recipient" ? "returned" : null;
        case "decline":
          return actorRole === "recipient" ? "declined" : null;
        case "cancel":
          return actorRole === "sender" || actorRole === "admin"
            ? "cancelled"
            : null;
        case "accept":
        case "ask_clarification":
        case "complete":
          return null;
        default: {
          const unhandled: never = action;
          return unhandled;
        }
      }
    }
    case "returned": {
      switch (action) {
        case "complete":
          return actorRole === "sender" ? "completed" : null;
        case "cancel":
          return actorRole === "sender" || actorRole === "admin"
            ? "cancelled"
            : null;
        case "accept":
        case "ask_clarification":
        case "provide_clarification":
        case "return_result":
        case "decline":
          return null;
        default: {
          const unhandled: never = action;
          return unhandled;
        }
      }
    }
    default: {
      const unhandled: never = fromStatus;
      return unhandled;
    }
  }
}

export function nextHandoffState(
  check: HandoffTransitionCheck,
): HandoffTransitionVerdict {
  if (isTerminalHandoffStatus(check.fromStatus)) {
    return { ok: false, reason: "terminal_status" };
  }
  const next = transitionTargetFor(
    check.fromStatus,
    check.action,
    check.actorRole,
  );
  if (next !== null) {
    return {
      ok: true,
      toStatus: next,
      closesHandoff: isTerminalHandoffStatus(next),
    };
  }
  for (const candidateRole of HANDOFF_ACTOR_ROLE_VALUES) {
    if (
      candidateRole !== check.actorRole &&
      transitionTargetFor(check.fromStatus, check.action, candidateRole) !==
        null
    ) {
      return { ok: false, reason: "forbidden_actor" };
    }
  }
  return { ok: false, reason: "invalid_transition" };
}

export function computeHandoffExportRetryDelaySeconds(attempt: number): number {
  const index = Math.max(
    0,
    Math.min(
      HANDOFF_EXPORT_RETRY_BACKOFF_SECONDS.length - 1,
      Math.floor(attempt) - 1,
    ),
  );
  return HANDOFF_EXPORT_RETRY_BACKOFF_SECONDS[index] ?? 600;
}

export const HandoffManifestRedactedItemSchema = Schema.Struct({
  itemId: UuidStringSchema,
  position: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(1),
    Schema.isLessThanOrEqualTo(MAX_HANDOFF_ITEMS),
  ),
  itemKind: HandoffItemKindSchema,
  redacted: Schema.Literal(true),
  reason: HandoffRedactionReasonSchema,
  sourceConversationId: Schema.optionalKey(UuidStringSchema),
  messageId: Schema.optionalKey(UuidStringSchema),
  artefactId: Schema.optionalKey(UuidStringSchema),
  artefactVersionId: Schema.optionalKey(UuidStringSchema),
});

export const HandoffManifestMessageItemSchema = Schema.Struct({
  itemId: UuidStringSchema,
  position: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(1),
    Schema.isLessThanOrEqualTo(MAX_HANDOFF_ITEMS),
  ),
  itemKind: Schema.Literal("message"),
  redacted: Schema.Literal(false),
  sourceConversationId: UuidStringSchema,
  messageId: UuidStringSchema,
  sequence: SequenceStringSchema,
  senderParticipantId: UuidStringSchema,
  senderDisplayName: Schema.String,
  postedAt: IsoUtcTimestampSchema,
  blocks: StoredBlocksSchema,
  note: Schema.NullOr(Schema.String),
});

export const HandoffManifestArtefactItemSchema = Schema.Struct({
  itemId: UuidStringSchema,
  position: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(1),
    Schema.isLessThanOrEqualTo(MAX_HANDOFF_ITEMS),
  ),
  itemKind: Schema.Literal("artefact_version"),
  redacted: Schema.Literal(false),
  sourceConversationId: UuidStringSchema,
  artefactId: UuidStringSchema,
  artefactVersionId: UuidStringSchema,
  versionNumber: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(1),
    Schema.isLessThanOrEqualTo(MAX_INT4),
  ),
  title: Schema.String,
  filename: Schema.String,
  declaredMimeType: Schema.String,
  detectedMimeType: Schema.String,
  sizeBytes: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(1),
    Schema.isLessThanOrEqualTo(MAX_ARTEFACT_STORAGE_BYTES),
  ),
  sha256: Sha256HexSchema,
  archivePath: Schema.NullOr(Schema.String),
  note: Schema.NullOr(Schema.String),
});

export const HandoffManifestItemSchema = Schema.Union([
  HandoffManifestRedactedItemSchema,
  HandoffManifestMessageItemSchema,
  HandoffManifestArtefactItemSchema,
]);
export type HandoffManifestItem = Schema.Schema.Type<
  typeof HandoffManifestItemSchema
>;
export type HandoffManifestRedactedItem = Schema.Schema.Type<
  typeof HandoffManifestRedactedItemSchema
>;
export type HandoffManifestMessageItem = Schema.Schema.Type<
  typeof HandoffManifestMessageItemSchema
>;
export type HandoffManifestArtefactItem = Schema.Schema.Type<
  typeof HandoffManifestArtefactItemSchema
>;

export const HandoffTransitionWireSchema = Schema.Struct({
  id: UuidStringSchema,
  actorParticipantId: UuidStringSchema,
  actorDisplayName: Schema.NullOr(Schema.String),
  viaAdmin: Schema.Boolean,
  action: HandoffActionSchema,
  fromStatus: Schema.NullOr(HandoffStatusSchema),
  toStatus: HandoffStatusSchema,
  note: Schema.NullOr(Schema.String),
  messageId: Schema.NullOr(UuidStringSchema),
  createdAt: IsoUtcTimestampSchema,
});
export type HandoffTransitionWire = Schema.Schema.Type<
  typeof HandoffTransitionWireSchema
>;

export const HandoffSummaryWireSchema = Schema.Struct({
  id: UuidStringSchema,
  workspaceId: UuidStringSchema,
  conversationId: UuidStringSchema,
  requestId: Schema.NullOr(UuidStringSchema),
  senderParticipantId: UuidStringSchema,
  senderDisplayName: Schema.NullOr(Schema.String),
  recipientParticipantId: UuidStringSchema,
  recipientDisplayName: Schema.NullOr(Schema.String),
  status: HandoffStatusSchema,
  title: Schema.String,
  objective: Schema.String,
  summary: Schema.String,
  expectedResult: Schema.String,
  decisions: Schema.Array(Schema.String),
  constraints: Schema.Array(Schema.String),
  openQuestions: Schema.Array(Schema.String),
  citations: Schema.Array(HandoffCitationSchema),
  resultSummary: Schema.NullOr(Schema.String),
  originMessageId: Schema.NullOr(UuidStringSchema),
  latestMessageId: Schema.NullOr(UuidStringSchema),
  closedAt: Schema.NullOr(IsoUtcTimestampSchema),
  createdAt: IsoUtcTimestampSchema,
  updatedAt: IsoUtcTimestampSchema,
});
export type HandoffSummaryWire = Schema.Schema.Type<
  typeof HandoffSummaryWireSchema
>;

export const HandoffExportWireSchema = Schema.Struct({
  id: UuidStringSchema,
  handoffId: UuidStringSchema,
  conversationId: UuidStringSchema,
  requestedByParticipantId: UuidStringSchema,
  status: HandoffExportStatusSchema,
  schemaVersion: Schema.Literal(HANDOFF_SCHEMA_VERSION),
  artefactId: Schema.NullOr(UuidStringSchema),
  artefactVersionId: Schema.NullOr(UuidStringSchema),
  artefactScanStatus: Schema.NullOr(
    Schema.Literals([
      "pending",
      "scanning",
      "clean",
      "quarantined",
      "scan_failed",
    ]),
  ),
  manifestSha256: Schema.NullOr(Sha256HexSchema),
  archiveSha256: Schema.NullOr(Sha256HexSchema),
  archiveSizeBytes: Schema.NullOr(NonNegativeIntSchema),
  redactedItemCount: NonNegativeIntSchema,
  errorReason: Schema.NullOr(Schema.String),
  completedAt: Schema.NullOr(IsoUtcTimestampSchema),
  createdAt: IsoUtcTimestampSchema,
  updatedAt: IsoUtcTimestampSchema,
});
export type HandoffExportWire = Schema.Schema.Type<
  typeof HandoffExportWireSchema
>;

export const HandoffReturnConversationSchema = Schema.Struct({
  id: UuidStringSchema,
  kind: SearchConversationKindSchema,
  slug: Schema.NullOr(Schema.String),
  name: Schema.NullOr(Schema.String),
});
export type HandoffReturnConversation = Schema.Schema.Type<
  typeof HandoffReturnConversationSchema
>;

export const HandoffManifestRedactedMemorySchema = Schema.Struct({
  memoryItemId: UuidStringSchema,
  position: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(1),
    Schema.isLessThanOrEqualTo(MAX_HANDOFF_MEMORIES),
  ),
  redacted: Schema.Literal(true),
  reason: Schema.Literal("access_lost"),
});

export const HandoffManifestMemorySchema = Schema.Struct({
  memoryItemId: UuidStringSchema,
  position: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(1),
    Schema.isLessThanOrEqualTo(MAX_HANDOFF_MEMORIES),
  ),
  redacted: Schema.Literal(false),
  id: UuidStringSchema,
  title: Schema.String,
  version: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(1),
    Schema.isLessThanOrEqualTo(MAX_INT4),
  ),
  kind: MemoryKindSchema,
  scope: Schema.Literals(["conversation", "workspace"]),
  conversationId: Schema.NullOr(UuidStringSchema),
  summary: Schema.NullOr(Schema.String),
  body: Schema.NullOr(Schema.String),
  tags: Schema.Array(Schema.String),
  knowledgeDomains: Schema.Array(Schema.String),
  versionCreatedAt: IsoUtcTimestampSchema,
  currentStatus: MemoryStatusSchema,
  currentVersion: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(1),
    Schema.isLessThanOrEqualTo(MAX_INT4),
  ),
  note: Schema.NullOr(Schema.String),
});

export const HandoffManifestMemoryEntrySchema = Schema.Union([
  HandoffManifestRedactedMemorySchema,
  HandoffManifestMemorySchema,
]);
export type HandoffManifestRedactedMemory = Schema.Schema.Type<
  typeof HandoffManifestRedactedMemorySchema
>;
export type HandoffManifestMemory = Schema.Schema.Type<
  typeof HandoffManifestMemorySchema
>;
export type HandoffManifestMemoryEntry = Schema.Schema.Type<
  typeof HandoffManifestMemoryEntrySchema
>;

export const HandoffManifestSchema = Schema.Struct({
  schemaVersion: Schema.Literal(HANDOFF_SCHEMA_VERSION),
  handoff: HandoffSummaryWireSchema,
  returnConversation: HandoffReturnConversationSchema,
  items: Schema.Array(HandoffManifestItemSchema),
  transitions: Schema.Array(HandoffTransitionWireSchema),
  memories: Schema.optionalKey(
    Schema.Array(HandoffManifestMemoryEntrySchema).check(
      Schema.isMaxLength(MAX_HANDOFF_MEMORIES),
    ),
  ),
  redactedItemCount: NonNegativeIntSchema,
});
export type HandoffManifest = Schema.Schema.Type<typeof HandoffManifestSchema>;

export function countHandoffRedactions(manifest: {
  readonly items: readonly { readonly redacted: boolean }[];
  readonly memories?: readonly { readonly redacted: boolean }[] | undefined;
}): number {
  const redactedItems = manifest.items.filter((i) => i.redacted).length;
  const redactedMemories = (manifest.memories ?? []).filter(
    (m) => m.redacted,
  ).length;
  return redactedItems + redactedMemories;
}

export type EvaluateHandoffItemInput =
  | {
      readonly itemId: string;
      readonly position: number;
      readonly itemKind: "message";
      readonly isActiveSourceMember: boolean;
      readonly hasRequiredScope: boolean;
      readonly sourceConversationId: string;
      readonly messageId: string;
      readonly note: string | null;
      readonly liveMessage: {
        readonly sequence: string;
        readonly senderParticipantId: string;
        readonly senderDisplayName: string;
        readonly postedAt: string;
        readonly blocks: readonly [StoredBlock, ...StoredBlock[]];
      } | null;
    }
  | {
      readonly itemId: string;
      readonly position: number;
      readonly itemKind: "artefact_version";
      readonly isActiveSourceMember: boolean;
      readonly hasRequiredScope: boolean;
      readonly sourceConversationId: string;
      readonly artefactId: string;
      readonly artefactVersionId: string;
      readonly note: string | null;
      readonly state:
        | { readonly kind: "revoked" }
        | { readonly kind: "quarantined" }
        | {
            readonly kind: "clean";
            readonly versionNumber: number;
            readonly title: string;
            readonly filename: string;
            readonly declaredMimeType: string;
            readonly detectedMimeType: string;
            readonly sizeBytes: number;
            readonly sha256: string;
            readonly archivePath: string | null;
          };
    };

export function evaluateHandoffItemVisibility(
  input: EvaluateHandoffItemInput,
): HandoffManifestItem {
  if (!input.isActiveSourceMember || !input.hasRequiredScope) {
    return {
      itemId: input.itemId,
      position: input.position,
      itemKind: input.itemKind,
      redacted: true,
      reason: "access_lost",
    };
  }
  switch (input.itemKind) {
    case "message": {
      if (input.liveMessage === null) {
        return {
          itemId: input.itemId,
          position: input.position,
          itemKind: "message",
          redacted: true,
          reason: "deleted",
          sourceConversationId: input.sourceConversationId,
          messageId: input.messageId,
        };
      }
      return {
        itemId: input.itemId,
        position: input.position,
        itemKind: "message",
        redacted: false,
        sourceConversationId: input.sourceConversationId,
        messageId: input.messageId,
        sequence: input.liveMessage.sequence,
        senderParticipantId: input.liveMessage.senderParticipantId,
        senderDisplayName: input.liveMessage.senderDisplayName,
        postedAt: input.liveMessage.postedAt,
        blocks: input.liveMessage.blocks,
        note: input.note,
      };
    }
    case "artefact_version": {
      switch (input.state.kind) {
        case "revoked":
          return {
            itemId: input.itemId,
            position: input.position,
            itemKind: "artefact_version",
            redacted: true,
            reason: "revoked",
            sourceConversationId: input.sourceConversationId,
            artefactId: input.artefactId,
            artefactVersionId: input.artefactVersionId,
          };
        case "quarantined":
          return {
            itemId: input.itemId,
            position: input.position,
            itemKind: "artefact_version",
            redacted: true,
            reason: "quarantined",
            sourceConversationId: input.sourceConversationId,
            artefactId: input.artefactId,
            artefactVersionId: input.artefactVersionId,
          };
        case "clean":
          return {
            itemId: input.itemId,
            position: input.position,
            itemKind: "artefact_version",
            redacted: false,
            sourceConversationId: input.sourceConversationId,
            artefactId: input.artefactId,
            artefactVersionId: input.artefactVersionId,
            versionNumber: input.state.versionNumber,
            title: input.state.title,
            filename: input.state.filename,
            declaredMimeType: input.state.declaredMimeType,
            detectedMimeType: input.state.detectedMimeType,
            sizeBytes: input.state.sizeBytes,
            sha256: input.state.sha256,
            archivePath: input.state.archivePath,
            note: input.note,
          };
        default: {
          const unhandledState: never = input.state;
          return unhandledState;
        }
      }
    }
    default: {
      const unhandled: never = input;
      return unhandled;
    }
  }
}

export function buildHandoffArchivePath(
  position: number,
  filename: string,
): string {
  const padded = String(position).padStart(2, "0");
  return `files/${padded}_${sanitizeZipFilename(filename)}`;
}

function formatMemoryKindLabel(kind: MemoryKind): string {
  switch (kind) {
    case "fact":
      return "Fact";
    case "decision":
      return "Decision";
    case "instruction":
      return "Instruction";
    case "preference":
      return "Preference";
    case "procedure":
      return "Procedure";
    default: {
      const unhandled: never = kind;
      return unhandled;
    }
  }
}

export function renderHandoffMarkdown(manifest: HandoffManifest): string {
  const lines: string[] = [];
  const h = manifest.handoff;
  lines.push(`# ${h.title}`);
  lines.push("");
  lines.push(`- Schema: \`${manifest.schemaVersion}\``);
  lines.push(`- Handoff ID: \`${h.id}\``);
  lines.push(`- Status: \`${h.status}\``);
  lines.push(
    `- Sender: ${h.senderDisplayName ?? h.senderParticipantId} (\`${h.senderParticipantId}\`)`,
  );
  lines.push(
    `- Recipient: ${h.recipientDisplayName ?? h.recipientParticipantId} (\`${h.recipientParticipantId}\`)`,
  );
  if (h.requestId !== null) {
    lines.push(`- Linked Request: \`${h.requestId}\``);
  }
  lines.push(
    `- Return Conversation: ${manifest.returnConversation.name ?? manifest.returnConversation.slug ?? manifest.returnConversation.id} (\`${manifest.returnConversation.id}\`)`,
  );
  lines.push(`- Created: ${h.createdAt}`);
  if (h.closedAt !== null) {
    lines.push(`- Closed: ${h.closedAt}`);
  }
  lines.push("");
  lines.push("## Objective");
  lines.push("");
  lines.push(h.objective);
  lines.push("");
  lines.push("## Summary");
  lines.push("");
  lines.push(h.summary);
  lines.push("");
  lines.push("## Expected Result");
  lines.push("");
  lines.push(h.expectedResult);
  if (h.resultSummary !== null) {
    lines.push("");
    lines.push("## Returned Result");
    lines.push("");
    lines.push(h.resultSummary);
  }
  if (h.decisions.length > 0) {
    lines.push("");
    lines.push("## Decisions");
    lines.push("");
    for (const d of h.decisions) {
      lines.push(`- ${d}`);
    }
  }
  if (h.constraints.length > 0) {
    lines.push("");
    lines.push("## Constraints");
    lines.push("");
    for (const c of h.constraints) {
      lines.push(`- ${c}`);
    }
  }
  if (h.openQuestions.length > 0) {
    lines.push("");
    lines.push("## Open Questions");
    lines.push("");
    for (const q of h.openQuestions) {
      lines.push(`- ${q}`);
    }
  }
  if (h.citations.length > 0) {
    lines.push("");
    lines.push("## Citations");
    lines.push("");
    for (const c of h.citations) {
      lines.push(`- ${c.label}: \`${c.reference}\``);
    }
  }
  lines.push("");
  lines.push("## Evidence Items");
  lines.push("");
  if (manifest.items.length === 0) {
    lines.push("_No bundled items._");
  } else {
    for (const item of manifest.items) {
      if (item.redacted) {
        lines.push(
          `${item.position}. [Redacted: \`${item.reason}\`] (${item.itemKind}, item \`${item.itemId}\`)`,
        );
      } else if (item.itemKind === "message") {
        const textPreview =
          item.blocks
            .filter((b) => b.type === "text")
            .map((b) => b.text)
            .join(" ") || nameMessageFiles(item.blocks);
        lines.push(
          `${item.position}. Message \`${item.messageId}\` by ${item.senderDisplayName} at ${item.postedAt}: ${textPreview}`,
        );
        if (item.note !== null) {
          lines.push(`   Note: ${item.note}`);
        }
      } else {
        const pathLabel =
          item.archivePath !== null ? `\`${item.archivePath}\`` : "(preview)";
        lines.push(
          `${item.position}. Artefact \`${item.filename}\` v${item.versionNumber} (${item.detectedMimeType}, ${item.sizeBytes} bytes, sha256 \`${item.sha256}\`) -> ${pathLabel}`,
        );
        if (item.note !== null) {
          lines.push(`   Note: ${item.note}`);
        }
      }
    }
  }
  if (manifest.memories !== undefined && manifest.memories.length > 0) {
    lines.push("");
    lines.push("## Memories");
    lines.push("");
    for (const mem of manifest.memories) {
      if (mem.redacted) {
        lines.push(
          `${mem.position}. [Redacted: \`${mem.reason}\`] (memory item \`${mem.memoryItemId}\`)`,
        );
      } else {
        lines.push(
          `${mem.position}. ${formatMemoryKindLabel(mem.kind)} \`${mem.id}\` v${mem.version} (${mem.scope}, ${mem.currentStatus}): ${mem.title}`,
        );
        if (mem.summary !== null) {
          lines.push(`   ${mem.summary}`);
        }
        if (mem.note !== null) {
          lines.push(`   Note: ${mem.note}`);
        }
      }
    }
  }
  lines.push("");
  lines.push("## Transitions");
  lines.push("");
  for (const t of manifest.transitions) {
    const noteSuffix = t.note !== null ? ` — ${t.note}` : "";
    lines.push(
      `- ${t.createdAt} \`${t.action}\` (${t.fromStatus ?? "none"} -> ${t.toStatus}) by ${t.actorDisplayName ?? t.actorParticipantId}${t.viaAdmin ? " [admin]" : ""}${noteSuffix}`,
    );
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
}

export interface HandoffExportBundledFile {
  readonly archivePath: string;
  readonly bytes: Uint8Array;
  readonly expectedSha256: string;
}

export interface BuildDeterministicHandoffZipInput {
  readonly manifest: HandoffManifest;
  readonly files: readonly HandoffExportBundledFile[];
  readonly maxArchiveBytes?: number | undefined;
}

export interface BuiltHandoffZip {
  readonly archiveBytes: Uint8Array;
  readonly archiveSha256: string;
  readonly archiveSizeBytes: number;
  readonly manifestJson: string;
  readonly manifestSha256: string;
  readonly markdown: string;
  readonly redactedItemCount: number;
  readonly entryPaths: readonly string[];
}

export interface AssembleDeterministicHandoffZipInput {
  readonly manifest: HandoffManifest;
  readonly preparedFiles: readonly PreparedZipEntry[];
  readonly maxArchiveBytes?: number | undefined;
}

export function assembleDeterministicHandoffZip(
  input: AssembleDeterministicHandoffZipInput,
): Result<BuiltHandoffZip, ZipError> {
  const maxArchiveBytes = input.maxArchiveBytes ?? MAX_ARTEFACT_STORAGE_BYTES;
  const normalizedManifest: HandoffManifest = {
    ...input.manifest,
    memories: input.manifest.memories ?? [],
    redactedItemCount: countHandoffRedactions(input.manifest),
  };
  const manifestJson = `${JSON.stringify(normalizedManifest, null, 2)}\n`;
  const manifestBytes = Buffer.from(manifestJson, "utf8");
  const manifestSha256 = computeSha256Hex(manifestBytes);
  const markdown = renderHandoffMarkdown(normalizedManifest);
  const markdownBytes = Buffer.from(markdown, "utf8");

  const preparedMarkdown = prepareDeterministicZipEntry(
    { path: "HANDOFF.md", bytes: markdownBytes },
    maxArchiveBytes,
  );
  if (!preparedMarkdown.ok) return preparedMarkdown;

  const preparedManifest = prepareDeterministicZipEntry(
    { path: "manifest.json", bytes: manifestBytes },
    maxArchiveBytes,
  );
  if (!preparedManifest.ok) return preparedManifest;

  const allEntries: readonly PreparedZipEntry[] = [
    preparedMarkdown.value,
    preparedManifest.value,
    ...input.preparedFiles,
  ];
  const created = assembleDeterministicZip(allEntries, { maxArchiveBytes });
  if (!created.ok) return created;

  const entryPaths = allEntries.map((e) => e.path).sort();
  return {
    ok: true,
    value: {
      archiveBytes: created.value,
      archiveSha256: computeSha256Hex(created.value),
      archiveSizeBytes: created.value.byteLength,
      manifestJson,
      manifestSha256,
      markdown,
      redactedItemCount: normalizedManifest.redactedItemCount,
      entryPaths,
    },
  };
}

export function buildDeterministicHandoffZip(
  input: BuildDeterministicHandoffZipInput,
): Result<BuiltHandoffZip, ZipError> {
  const maxArchiveBytes = input.maxArchiveBytes ?? MAX_ARTEFACT_STORAGE_BYTES;
  const preparedFiles: PreparedZipEntry[] = [];
  let runningArchiveBytes = 22;

  for (const file of input.files) {
    const actualSha = computeSha256Hex(file.bytes);
    if (actualSha !== file.expectedSha256) {
      return {
        ok: false,
        error: {
          _tag: "InvalidZipEntry",
          reason: `SHA-256 mismatch while bundling ${file.archivePath}`,
        },
      };
    }
    const prepared = prepareDeterministicZipEntry(
      { path: file.archivePath, bytes: file.bytes },
      maxArchiveBytes,
    );
    if (!prepared.ok) return prepared;
    runningArchiveBytes += zipPreparedEntryWireBytes(prepared.value);
    if (runningArchiveBytes > maxArchiveBytes) {
      return {
        ok: false,
        error: { _tag: "ArchiveTooLarge", maxBytes: maxArchiveBytes },
      };
    }
    preparedFiles.push(prepared.value);
  }

  return assembleDeterministicHandoffZip({
    manifest: input.manifest,
    preparedFiles,
    maxArchiveBytes,
  });
}

export const CreateHandoffMessageItemInputSchema = Schema.Struct({
  itemKind: Schema.Literal("message"),
  sourceConversationId: UuidStringSchema,
  messageId: UuidStringSchema,
  note: Schema.optionalKey(
    Schema.NullOr(nonBlankStringSchema(MAX_HANDOFF_ITEM_NOTE_CODE_POINTS)),
  ),
});

export const CreateHandoffArtefactItemInputSchema = Schema.Struct({
  itemKind: Schema.Literal("artefact_version"),
  sourceConversationId: UuidStringSchema,
  artefactId: UuidStringSchema,
  artefactVersionId: UuidStringSchema,
  note: Schema.optionalKey(
    Schema.NullOr(nonBlankStringSchema(MAX_HANDOFF_ITEM_NOTE_CODE_POINTS)),
  ),
});

export const CreateHandoffItemInputSchema = Schema.Union([
  CreateHandoffMessageItemInputSchema,
  CreateHandoffArtefactItemInputSchema,
]);
export type CreateHandoffItemInput = Schema.Schema.Type<
  typeof CreateHandoffItemInputSchema
>;

export const CreateHandoffMemoryInputSchema = Schema.Struct({
  memoryId: UuidStringSchema,
  expectedVersion: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_INT4),
    ),
  ),
  note: Schema.optionalKey(
    Schema.NullOr(nonBlankStringSchema(MAX_HANDOFF_ITEM_NOTE_CODE_POINTS)),
  ),
});
export type CreateHandoffMemoryInput = Schema.Schema.Type<
  typeof CreateHandoffMemoryInputSchema
>;

export const CreateHandoffInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  recipientParticipantId: UuidStringSchema,
  requestId: Schema.optionalKey(UuidStringSchema),
  title: nonBlankStringSchema(MAX_HANDOFF_TITLE_CODE_POINTS),
  objective: nonBlankStringSchema(MAX_HANDOFF_OBJECTIVE_CODE_POINTS),
  summary: nonBlankStringSchema(MAX_HANDOFF_SUMMARY_CODE_POINTS),
  expectedResult: nonBlankStringSchema(MAX_HANDOFF_EXPECTED_RESULT_CODE_POINTS),
  decisions: Schema.optionalKey(
    Schema.Array(
      nonBlankStringSchema(MAX_HANDOFF_LIST_FIELD_CODE_POINTS),
    ).check(Schema.isMaxLength(MAX_HANDOFF_LIST_FIELD_ITEMS)),
  ),
  constraints: Schema.optionalKey(
    Schema.Array(
      nonBlankStringSchema(MAX_HANDOFF_LIST_FIELD_CODE_POINTS),
    ).check(Schema.isMaxLength(MAX_HANDOFF_LIST_FIELD_ITEMS)),
  ),
  openQuestions: Schema.optionalKey(
    Schema.Array(
      nonBlankStringSchema(MAX_HANDOFF_LIST_FIELD_CODE_POINTS),
    ).check(Schema.isMaxLength(MAX_HANDOFF_LIST_FIELD_ITEMS)),
  ),
  citations: Schema.optionalKey(
    Schema.Array(HandoffCitationSchema).check(
      Schema.isMaxLength(MAX_HANDOFF_LIST_FIELD_ITEMS),
    ),
  ),
  items: Schema.optionalKey(
    Schema.Array(CreateHandoffItemInputSchema).check(
      Schema.isMaxLength(MAX_HANDOFF_ITEMS),
    ),
  ),
  memories: Schema.optionalKey(
    Schema.Array(CreateHandoffMemoryInputSchema).check(
      Schema.isMaxLength(MAX_HANDOFF_MEMORIES),
    ),
  ),
  idempotencyKey: nonBlankStringSchema(256),
});
export type CreateHandoffInput = Schema.Schema.Type<
  typeof CreateHandoffInputSchema
>;

export const CreateHandoffResponseSchema = Schema.Struct({
  handoff: HandoffSummaryWireSchema,
  originMessageId: UuidStringSchema,
  messageSequence: SequenceStringSchema,
  inboxCount: NonNegativeIntSchema,
  replayed: Schema.Boolean,
});
export type CreateHandoffResponse = Schema.Schema.Type<
  typeof CreateHandoffResponseSchema
>;

export const ListHandoffsInputSchema = Schema.Struct({
  conversationId: Schema.optionalKey(UuidStringSchema),
  role: Schema.optionalKey(HandoffListRoleSchema),
  status: Schema.optionalKey(HandoffListStatusFilterSchema),
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_HANDOFF_LIST_LIMIT),
    ),
  ),
  cursor: Schema.optionalKey(nonBlankStringSchema(256)),
});
export type ListHandoffsInput = Schema.Schema.Type<
  typeof ListHandoffsInputSchema
>;

export const ListHandoffsResponseSchema = Schema.Struct({
  handoffs: Schema.Array(HandoffSummaryWireSchema),
  hasMore: Schema.Boolean,
  nextCursor: Schema.NullOr(Schema.String),
});
export type ListHandoffsResponse = Schema.Schema.Type<
  typeof ListHandoffsResponseSchema
>;

export const GetHandoffInputSchema = Schema.Struct({
  handoffId: UuidStringSchema,
});
export type GetHandoffInput = Schema.Schema.Type<typeof GetHandoffInputSchema>;

export const GetHandoffResponseSchema = Schema.Struct({
  handoff: HandoffSummaryWireSchema,
  returnConversation: HandoffReturnConversationSchema,
  items: Schema.Array(HandoffManifestItemSchema),
  transitions: Schema.Array(HandoffTransitionWireSchema),
  exports: Schema.Array(HandoffExportWireSchema),
  manifest: HandoffManifestSchema,
  markdown: Schema.String,
});
export type GetHandoffResponse = Schema.Schema.Type<
  typeof GetHandoffResponseSchema
>;

export const AcceptHandoffInputSchema = Schema.Struct({
  handoffId: UuidStringSchema,
  note: Schema.optionalKey(nonBlankStringSchema(MAX_HANDOFF_NOTE_CODE_POINTS)),
  idempotencyKey: nonBlankStringSchema(256),
});
export type AcceptHandoffInput = Schema.Schema.Type<
  typeof AcceptHandoffInputSchema
>;

export const AskHandoffClarificationInputSchema = Schema.Struct({
  handoffId: UuidStringSchema,
  note: nonBlankStringSchema(MAX_HANDOFF_NOTE_CODE_POINTS),
  idempotencyKey: nonBlankStringSchema(256),
});
export type AskHandoffClarificationInput = Schema.Schema.Type<
  typeof AskHandoffClarificationInputSchema
>;

export const ProvideHandoffClarificationInputSchema = Schema.Struct({
  handoffId: UuidStringSchema,
  note: nonBlankStringSchema(MAX_HANDOFF_NOTE_CODE_POINTS),
  idempotencyKey: nonBlankStringSchema(256),
});
export type ProvideHandoffClarificationInput = Schema.Schema.Type<
  typeof ProvideHandoffClarificationInputSchema
>;

export const ReturnHandoffResultInputSchema = Schema.Struct({
  handoffId: UuidStringSchema,
  resultSummary: nonBlankStringSchema(MAX_HANDOFF_RESULT_SUMMARY_CODE_POINTS),
  note: Schema.optionalKey(nonBlankStringSchema(MAX_HANDOFF_NOTE_CODE_POINTS)),
  idempotencyKey: nonBlankStringSchema(256),
});
export type ReturnHandoffResultInput = Schema.Schema.Type<
  typeof ReturnHandoffResultInputSchema
>;

export const CompleteHandoffInputSchema = Schema.Struct({
  handoffId: UuidStringSchema,
  note: Schema.optionalKey(nonBlankStringSchema(MAX_HANDOFF_NOTE_CODE_POINTS)),
  idempotencyKey: nonBlankStringSchema(256),
});
export type CompleteHandoffInput = Schema.Schema.Type<
  typeof CompleteHandoffInputSchema
>;

export const DeclineHandoffInputSchema = Schema.Struct({
  handoffId: UuidStringSchema,
  note: Schema.optionalKey(nonBlankStringSchema(MAX_HANDOFF_NOTE_CODE_POINTS)),
  idempotencyKey: nonBlankStringSchema(256),
});
export type DeclineHandoffInput = Schema.Schema.Type<
  typeof DeclineHandoffInputSchema
>;

export const CancelHandoffInputSchema = Schema.Struct({
  handoffId: UuidStringSchema,
  note: Schema.optionalKey(nonBlankStringSchema(MAX_HANDOFF_NOTE_CODE_POINTS)),
  idempotencyKey: nonBlankStringSchema(256),
});
export type CancelHandoffInput = Schema.Schema.Type<
  typeof CancelHandoffInputSchema
>;

export const AdminCancelHandoffInputSchema = Schema.Struct({
  handoffId: UuidStringSchema,
  reason: Schema.optionalKey(
    nonBlankStringSchema(MAX_HANDOFF_NOTE_CODE_POINTS),
  ),
  idempotencyKey: nonBlankStringSchema(256),
});
export type AdminCancelHandoffInput = Schema.Schema.Type<
  typeof AdminCancelHandoffInputSchema
>;

export const TransitionHandoffResponseSchema = Schema.Struct({
  handoffId: UuidStringSchema,
  transitionId: UuidStringSchema,
  fromStatus: HandoffStatusSchema,
  toStatus: HandoffStatusSchema,
  messageId: Schema.NullOr(UuidStringSchema),
  messageSequence: Schema.NullOr(SequenceStringSchema),
  inboxCount: NonNegativeIntSchema,
  closedAt: Schema.NullOr(IsoUtcTimestampSchema),
  updatedAt: IsoUtcTimestampSchema,
  replayed: Schema.Boolean,
});
export type TransitionHandoffResponse = Schema.Schema.Type<
  typeof TransitionHandoffResponseSchema
>;

export const ExportHandoffInputSchema = Schema.Struct({
  handoffId: UuidStringSchema,
  idempotencyKey: nonBlankStringSchema(256),
});
export type ExportHandoffInput = Schema.Schema.Type<
  typeof ExportHandoffInputSchema
>;

export const ExportHandoffResponseSchema = Schema.Struct({
  export: HandoffExportWireSchema,
  replayed: Schema.Boolean,
});
export type ExportHandoffResponse = Schema.Schema.Type<
  typeof ExportHandoffResponseSchema
>;

export const GetHandoffExportInputSchema = Schema.Struct({
  handoffId: UuidStringSchema,
  exportId: UuidStringSchema,
});
export type GetHandoffExportInput = Schema.Schema.Type<
  typeof GetHandoffExportInputSchema
>;

export const GetHandoffExportResponseSchema = Schema.Struct({
  export: HandoffExportWireSchema,
});
export type GetHandoffExportResponse = Schema.Schema.Type<
  typeof GetHandoffExportResponseSchema
>;

export interface HandoffListCursor {
  readonly createdAt: string;
  readonly id: HandoffId;
}

const HANDOFF_CURSOR_BASE64URL_PATTERN = /^[A-Za-z0-9_-]{1,512}$/;
const HANDOFF_CURSOR_ISO_UTC_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?Z$/;

function isValidHandoffCursorTimestamp(value: string): boolean {
  const match = HANDOFF_CURSOR_ISO_UTC_PATTERN.exec(value);
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  if (hour > 23 || minute > 59 || second > 59) {
    return false;
  }
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  date.setUTCFullYear(year);
  return (
    !Number.isNaN(date.getTime()) &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day &&
    date.getUTCHours() === hour &&
    date.getUTCMinutes() === minute &&
    date.getUTCSeconds() === second
  );
}

export function encodeHandoffListCursor(cursor: HandoffListCursor): string {
  return Buffer.from(
    JSON.stringify({ c: cursor.createdAt, i: cursor.id }),
    "utf8",
  ).toString("base64url");
}

export function decodeHandoffListCursor(
  raw: string,
): Result<HandoffListCursor, string> {
  if (!HANDOFF_CURSOR_BASE64URL_PATTERN.test(raw)) {
    return { ok: false, error: "malformed handoff cursor" };
  }
  try {
    const decoded = Buffer.from(raw, "base64url").toString("utf8");
    const parsed: unknown = JSON.parse(decoded);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed) ||
      Object.keys(parsed).length !== 2
    ) {
      return { ok: false, error: "invalid handoff cursor" };
    }
    const cVal = Reflect.get(parsed, "c");
    const iVal = Reflect.get(parsed, "i");
    if (typeof cVal !== "string" || typeof iVal !== "string") {
      return { ok: false, error: "invalid handoff cursor fields" };
    }
    if (!isValidHandoffCursorTimestamp(cVal)) {
      return { ok: false, error: "invalid handoff cursor timestamp" };
    }
    const id = parseHandoffId(iVal);
    if (!id.ok) {
      return { ok: false, error: "invalid handoff cursor identifier" };
    }
    return { ok: true, value: { createdAt: cVal, id: id.value } };
  } catch {
    return { ok: false, error: "malformed handoff cursor" };
  }
}

export type CreateHandoffItemCommand =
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

export interface CreateHandoffMemoryCommand {
  readonly memoryId: MemoryId;
  readonly expectedVersion: number | null;
  readonly note: string | null;
}

export interface CreateHandoffCommand {
  readonly _tag: "CreateHandoffCommand";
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
  readonly citations: readonly HandoffCitation[];
  readonly items: readonly CreateHandoffItemCommand[];
  readonly memories: readonly CreateHandoffMemoryCommand[];
  readonly idempotencyKey: IdempotencyKey;
}

export interface ListHandoffsQuery {
  readonly _tag: "ListHandoffsQuery";
  readonly conversationId: ConversationId | null;
  readonly role: HandoffListRole;
  readonly status: HandoffListStatusFilter | null;
  readonly limit: number;
  readonly cursor: HandoffListCursor | null;
}

export interface GetHandoffQuery {
  readonly _tag: "GetHandoffQuery";
  readonly handoffId: HandoffId;
}

export interface TransitionHandoffCommand {
  readonly _tag: "TransitionHandoffCommand";
  readonly handoffId: HandoffId;
  readonly action: HandoffParticipantAction;
  readonly note: string | null;
  readonly resultSummary: string | null;
  readonly idempotencyKey: IdempotencyKey;
}

export interface AdminCancelHandoffCommand {
  readonly _tag: "AdminCancelHandoffCommand";
  readonly handoffId: HandoffId;
  readonly reason: string | null;
  readonly idempotencyKey: IdempotencyKey;
}

export interface RequestHandoffExportCommand {
  readonly _tag: "RequestHandoffExportCommand";
  readonly handoffId: HandoffId;
  readonly idempotencyKey: IdempotencyKey;
}

export interface GetHandoffExportQuery {
  readonly _tag: "GetHandoffExportQuery";
  readonly handoffId: HandoffId;
  readonly exportId: HandoffExportId;
}

export interface ExportHandoffZipInput {
  readonly workspaceId: WorkspaceId;
  readonly handoffExportId: HandoffExportId;
  readonly deadlineMs?: number | undefined;
}

export type ExportHandoffZipOutcome =
  | "ready"
  | "failed"
  | "requeued"
  | "requester_access_lost"
  | "stale_lease"
  | "already_terminal"
  | "not_due"
  | "busy"
  | "not_found"
  | "exhausted";

export interface ExportHandoffZipResult {
  readonly workspaceId: WorkspaceId;
  readonly handoffExportId: HandoffExportId;
  readonly outcome: ExportHandoffZipOutcome;
  readonly artefactId: ArtefactId | null;
  readonly artefactVersionId: ArtefactVersionId | null;
  readonly status: HandoffExportStatus | null;
}

export interface HandoffDueExportItem {
  readonly workspaceId: WorkspaceId;
  readonly handoffExportId: HandoffExportId;
  readonly handoffId: HandoffId;
  readonly conversationId: ConversationId;
  readonly status: "pending" | "exporting";
}

export interface HandoffExportSweepResult {
  readonly scanned: number;
  readonly processed: number;
  readonly ready: number;
  readonly failed: number;
  readonly requeued: number;
  readonly skipped: number;
  readonly stoppedBy: "drained" | "deadline";
}

export interface HandoffSummarySnapshot extends HandoffAggregate {
  readonly senderDisplayName: string | null;
  readonly recipientDisplayName: string | null;
}

export interface HandoffTransitionSnapshot {
  readonly id: HandoffTransitionId;
  readonly actorParticipantId: ParticipantId;
  readonly actorDisplayName: string | null;
  readonly viaAdmin: boolean;
  readonly action: HandoffAction;
  readonly fromStatus: HandoffStatus | null;
  readonly toStatus: HandoffStatus;
  readonly note: string | null;
  readonly messageId: MessageId | null;
  readonly createdAt: Date;
}

export interface HandoffExportSnapshot {
  readonly id: HandoffExportId;
  readonly handoffId: HandoffId;
  readonly conversationId: ConversationId;
  readonly requestedByParticipantId: ParticipantId;
  readonly status: HandoffExportStatus;
  readonly schemaVersion: typeof HANDOFF_SCHEMA_VERSION;
  readonly artefactId: ArtefactId | null;
  readonly artefactVersionId: ArtefactVersionId | null;
  readonly artefactScanStatus:
    "pending" | "scanning" | "clean" | "quarantined" | "scan_failed" | null;
  readonly manifestSha256: string | null;
  readonly archiveSha256: string | null;
  readonly archiveSizeBytes: number | null;
  readonly redactedItemCount: number;
  readonly errorReason: string | null;
  readonly completedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface CreatedHandoffSnapshot {
  readonly handoff: HandoffSummarySnapshot;
  readonly originMessageId: MessageId;
  readonly messageSequence: bigint;
  readonly outboxId: OutboxId | null;
  readonly inboxCount: number;
  readonly replayed: boolean;
}

export interface TransitionedHandoffSnapshot {
  readonly handoffId: HandoffId;
  readonly transitionId: HandoffTransitionId;
  readonly fromStatus: HandoffStatus;
  readonly toStatus: HandoffStatus;
  readonly messageId: MessageId | null;
  readonly messageSequence: bigint | null;
  readonly outboxId: OutboxId | null;
  readonly inboxCount: number;
  readonly closedAt: Date | null;
  readonly updatedAt: Date;
  readonly replayed: boolean;
}

export interface HandoffDetailSnapshot {
  readonly handoff: HandoffSummarySnapshot;
  readonly returnConversation: HandoffReturnConversation;
  readonly items: readonly HandoffManifestItem[];
  readonly transitions: readonly HandoffTransitionSnapshot[];
  readonly exports: readonly HandoffExportSnapshot[];
  readonly manifest: HandoffManifest;
  readonly markdown: string;
}

export interface ListHandoffsSnapshot {
  readonly handoffs: readonly HandoffSummarySnapshot[];
  readonly hasMore: boolean;
  readonly nextCursor: string | null;
}

export interface RequestedHandoffExportSnapshot {
  readonly export: HandoffExportSnapshot;
  readonly replayed: boolean;
}

function normalizeTrimmedText(
  raw: string,
  field: string,
  maxCodePoints: number,
  issues: string[],
): string {
  if (raw.includes("\u0000") || !isWellFormedUnicode(raw)) {
    issues.push(
      `${field} must contain well-formed Unicode without NUL characters`,
    );
  }
  const trimmed = raw.trim();
  const len = countUnicodeCodePoints(trimmed);
  if (len < 1 || len > maxCodePoints) {
    issues.push(`${field} must be between 1 and ${maxCodePoints} characters`);
  }
  return trimmed;
}

export function parseCreateHandoffCommand(
  input: CreateHandoffInput,
): Effect.Effect<CreateHandoffCommand, InvalidInput> {
  const issues: string[] = [];
  const conv = parseConversationId(input.conversationId);
  if (!conv.ok) issues.push("invalid conversationId");
  const recipient = parseParticipantId(input.recipientParticipantId);
  if (!recipient.ok) issues.push("invalid recipientParticipantId");
  const key = parseIdempotencyKey(input.idempotencyKey);
  if (!key.ok) issues.push(key.error);

  let requestId: RequestId | null = null;
  if (input.requestId !== undefined) {
    const parsedReq = parseRequestId(input.requestId);
    if (!parsedReq.ok) issues.push("invalid requestId");
    else requestId = parsedReq.value;
  }

  const title = normalizeTrimmedText(
    input.title,
    "title",
    MAX_HANDOFF_TITLE_CODE_POINTS,
    issues,
  );
  const objective = normalizeTrimmedText(
    input.objective,
    "objective",
    MAX_HANDOFF_OBJECTIVE_CODE_POINTS,
    issues,
  );
  const summary = normalizeTrimmedText(
    input.summary,
    "summary",
    MAX_HANDOFF_SUMMARY_CODE_POINTS,
    issues,
  );
  const expectedResult = normalizeTrimmedText(
    input.expectedResult,
    "expectedResult",
    MAX_HANDOFF_EXPECTED_RESULT_CODE_POINTS,
    issues,
  );

  const normalizeTextList = (
    values: readonly string[] | undefined,
    field: string,
  ): readonly string[] => {
    if (values === undefined) return [];
    if (values.length > MAX_HANDOFF_LIST_FIELD_ITEMS) {
      issues.push(
        `${field} cannot exceed ${MAX_HANDOFF_LIST_FIELD_ITEMS} items`,
      );
      return [];
    }
    return values.map((v) =>
      normalizeTrimmedText(
        v,
        field,
        MAX_HANDOFF_LIST_FIELD_CODE_POINTS,
        issues,
      ),
    );
  };

  const decisions = normalizeTextList(input.decisions, "decisions");
  const constraints = normalizeTextList(input.constraints, "constraints");
  const openQuestions = normalizeTextList(input.openQuestions, "openQuestions");

  const citations: HandoffCitation[] = [];
  if (input.citations !== undefined) {
    if (input.citations.length > MAX_HANDOFF_LIST_FIELD_ITEMS) {
      issues.push(
        `citations cannot exceed ${MAX_HANDOFF_LIST_FIELD_ITEMS} items`,
      );
    } else {
      for (const c of input.citations) {
        citations.push({
          label: normalizeTrimmedText(
            c.label,
            "citations.label",
            MAX_HANDOFF_CITATION_LABEL_CODE_POINTS,
            issues,
          ),
          reference: normalizeTrimmedText(
            c.reference,
            "citations.reference",
            MAX_HANDOFF_CITATION_REFERENCE_CODE_POINTS,
            issues,
          ),
        });
      }
    }
  }

  const items: CreateHandoffItemCommand[] = [];
  const seenMsgIds = new Set<MessageId>();
  const seenVerIds = new Set<ArtefactVersionId>();

  if (input.items !== undefined) {
    if (input.items.length > MAX_HANDOFF_ITEMS) {
      issues.push(`items cannot exceed ${MAX_HANDOFF_ITEMS} items`);
    } else {
      for (const item of input.items) {
        const srcConv = parseConversationId(item.sourceConversationId);
        if (!srcConv.ok) {
          issues.push("invalid item sourceConversationId");
          continue;
        }
        const note =
          item.note !== undefined && item.note !== null
            ? normalizeTrimmedText(
                item.note,
                "items.note",
                MAX_HANDOFF_ITEM_NOTE_CODE_POINTS,
                issues,
              )
            : null;
        switch (item.itemKind) {
          case "message": {
            const msgId = parseMessageId(item.messageId);
            if (!msgId.ok) {
              issues.push("invalid item messageId");
              continue;
            }
            if (seenMsgIds.has(msgId.value)) {
              issues.push("duplicate messageId in handoff items");
              continue;
            }
            seenMsgIds.add(msgId.value);
            items.push({
              itemKind: "message",
              sourceConversationId: srcConv.value,
              messageId: msgId.value,
              note,
            });
            break;
          }
          case "artefact_version": {
            const artId = parseArtefactId(item.artefactId);
            const verId = parseArtefactVersionId(item.artefactVersionId);
            if (!artId.ok || !verId.ok) {
              issues.push("invalid item artefact identifiers");
              continue;
            }
            if (seenVerIds.has(verId.value)) {
              issues.push("duplicate artefactVersionId in handoff items");
              continue;
            }
            seenVerIds.add(verId.value);
            items.push({
              itemKind: "artefact_version",
              sourceConversationId: srcConv.value,
              artefactId: artId.value,
              artefactVersionId: verId.value,
              note,
            });
            break;
          }
          default: {
            const unhandled: never = item;
            return unhandled;
          }
        }
      }
    }
  }

  const memories: CreateHandoffMemoryCommand[] = [];
  const seenMemoryIds = new Set<MemoryId>();
  if (input.memories !== undefined) {
    if (input.memories.length > MAX_HANDOFF_MEMORIES) {
      issues.push(`memories cannot exceed ${MAX_HANDOFF_MEMORIES} items`);
    } else {
      for (const mem of input.memories) {
        const memId = parseMemoryId(mem.memoryId);
        if (!memId.ok) {
          issues.push("invalid memoryId in handoff memories");
          continue;
        }
        if (seenMemoryIds.has(memId.value)) {
          issues.push("duplicate memoryId in handoff memories");
          continue;
        }
        seenMemoryIds.add(memId.value);
        let expectedVersion: number | null = null;
        if (mem.expectedVersion !== undefined) {
          if (
            !Number.isSafeInteger(mem.expectedVersion) ||
            mem.expectedVersion < 1 ||
            mem.expectedVersion > MAX_INT4
          ) {
            issues.push("invalid expectedVersion in handoff memories");
            continue;
          }
          expectedVersion = mem.expectedVersion;
        }
        const note =
          mem.note !== undefined && mem.note !== null
            ? normalizeTrimmedText(
                mem.note,
                "memories.note",
                MAX_HANDOFF_ITEM_NOTE_CODE_POINTS,
                issues,
              )
            : null;
        memories.push({
          memoryId: memId.value,
          expectedVersion,
          note,
        });
      }
    }
  }

  if (!conv.ok || !recipient.ok || !key.ok || issues.length > 0) {
    return Effect.fail(
      new InvalidInput({
        reason: issues[0] ?? "invalid create handoff input",
        issues,
      }),
    );
  }

  return Effect.succeed({
    _tag: "CreateHandoffCommand",
    conversationId: conv.value,
    recipientParticipantId: recipient.value,
    requestId,
    title,
    objective,
    summary,
    expectedResult,
    decisions,
    constraints,
    openQuestions,
    citations,
    items,
    memories,
    idempotencyKey: key.value,
  });
}

export function parseListHandoffsQuery(
  input: ListHandoffsInput,
): Effect.Effect<ListHandoffsQuery, InvalidInput> {
  const issues: string[] = [];
  let conversationId: ConversationId | null = null;
  if (input.conversationId !== undefined) {
    const parsed = parseConversationId(input.conversationId);
    if (!parsed.ok) issues.push("invalid conversationId");
    else conversationId = parsed.value;
  }
  const limit = input.limit ?? DEFAULT_HANDOFF_LIST_LIMIT;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_HANDOFF_LIST_LIMIT
  ) {
    issues.push(`limit must be between 1 and ${MAX_HANDOFF_LIST_LIMIT}`);
  }
  let cursor: HandoffListCursor | null = null;
  if (input.cursor !== undefined) {
    const decoded = decodeHandoffListCursor(input.cursor);
    if (!decoded.ok) issues.push(decoded.error);
    else cursor = decoded.value;
  }
  if (issues.length > 0) {
    return Effect.fail(
      new InvalidInput({
        reason: issues[0] ?? "invalid list handoffs query",
        issues,
      }),
    );
  }
  return Effect.succeed({
    _tag: "ListHandoffsQuery",
    conversationId,
    role: input.role ?? "any",
    status: input.status ?? null,
    limit,
    cursor,
  });
}

export function parseGetHandoffQuery(
  input: GetHandoffInput,
): Effect.Effect<GetHandoffQuery, InvalidInput> {
  const parsed = parseHandoffId(input.handoffId);
  if (!parsed.ok) {
    return Effect.fail(
      new InvalidInput({
        reason: "invalid handoffId",
        issues: ["invalid handoffId"],
      }),
    );
  }
  return Effect.succeed({ _tag: "GetHandoffQuery", handoffId: parsed.value });
}

export function parseTransitionHandoffCommand(
  action: HandoffParticipantAction,
  input: {
    readonly handoffId: string;
    readonly note?: string | undefined;
    readonly resultSummary?: string | undefined;
    readonly idempotencyKey: string;
  },
): Effect.Effect<TransitionHandoffCommand, InvalidInput> {
  const issues: string[] = [];
  const handoff = parseHandoffId(input.handoffId);
  if (!handoff.ok) issues.push("invalid handoffId");
  const key = parseIdempotencyKey(input.idempotencyKey);
  if (!key.ok) issues.push(key.error);

  const note =
    input.note !== undefined
      ? normalizeTrimmedText(
          input.note,
          "note",
          MAX_HANDOFF_NOTE_CODE_POINTS,
          issues,
        )
      : null;
  const resultSummary =
    input.resultSummary !== undefined
      ? normalizeTrimmedText(
          input.resultSummary,
          "resultSummary",
          MAX_HANDOFF_RESULT_SUMMARY_CODE_POINTS,
          issues,
        )
      : null;

  if (
    (action === "ask_clarification" || action === "provide_clarification") &&
    note === null
  ) {
    issues.push(`note is required for ${action}`);
  }
  if (action === "return_result" && resultSummary === null) {
    issues.push("resultSummary is required for return_result");
  }
  if (action !== "return_result" && resultSummary !== null) {
    issues.push(`resultSummary is not valid for ${action}`);
  }

  if (!handoff.ok || !key.ok || issues.length > 0) {
    return Effect.fail(
      new InvalidInput({
        reason: issues[0] ?? "invalid handoff transition input",
        issues,
      }),
    );
  }
  return Effect.succeed({
    _tag: "TransitionHandoffCommand",
    handoffId: handoff.value,
    action,
    note,
    resultSummary,
    idempotencyKey: key.value,
  });
}

export function parseAdminCancelHandoffCommand(
  input: AdminCancelHandoffInput,
): Effect.Effect<AdminCancelHandoffCommand, InvalidInput> {
  const issues: string[] = [];
  const handoff = parseHandoffId(input.handoffId);
  if (!handoff.ok) issues.push("invalid handoffId");
  const key = parseIdempotencyKey(input.idempotencyKey);
  if (!key.ok) issues.push(key.error);
  const reason =
    input.reason !== undefined
      ? normalizeTrimmedText(
          input.reason,
          "reason",
          MAX_HANDOFF_NOTE_CODE_POINTS,
          issues,
        )
      : null;
  if (!handoff.ok || !key.ok || issues.length > 0) {
    return Effect.fail(
      new InvalidInput({
        reason: issues[0] ?? "invalid admin cancel handoff input",
        issues,
      }),
    );
  }
  return Effect.succeed({
    _tag: "AdminCancelHandoffCommand",
    handoffId: handoff.value,
    reason,
    idempotencyKey: key.value,
  });
}

export function parseRequestHandoffExportCommand(
  input: ExportHandoffInput,
): Effect.Effect<RequestHandoffExportCommand, InvalidInput> {
  const issues: string[] = [];
  const handoff = parseHandoffId(input.handoffId);
  if (!handoff.ok) issues.push("invalid handoffId");
  const key = parseIdempotencyKey(input.idempotencyKey);
  if (!key.ok) issues.push(key.error);
  if (!handoff.ok || !key.ok || issues.length > 0) {
    return Effect.fail(
      new InvalidInput({
        reason: issues[0] ?? "invalid export handoff input",
        issues,
      }),
    );
  }
  return Effect.succeed({
    _tag: "RequestHandoffExportCommand",
    handoffId: handoff.value,
    idempotencyKey: key.value,
  });
}

export function parseGetHandoffExportQuery(
  input: GetHandoffExportInput,
): Effect.Effect<GetHandoffExportQuery, InvalidInput> {
  const handoff = parseHandoffId(input.handoffId);
  const exp = parseHandoffExportId(input.exportId);
  if (!handoff.ok || !exp.ok) {
    const reason = !handoff.ok ? "invalid handoffId" : "invalid exportId";
    return Effect.fail(new InvalidInput({ reason, issues: [reason] }));
  }
  return Effect.succeed({
    _tag: "GetHandoffExportQuery",
    handoffId: handoff.value,
    exportId: exp.value,
  });
}

export function toHandoffSummaryWireRecord(
  handoff: HandoffSummarySnapshot,
): HandoffSummaryWire {
  return {
    id: handoff.id,
    workspaceId: handoff.workspaceId,
    conversationId: handoff.conversationId,
    requestId: handoff.requestId,
    senderParticipantId: handoff.senderParticipantId,
    senderDisplayName: handoff.senderDisplayName,
    recipientParticipantId: handoff.recipientParticipantId,
    recipientDisplayName: handoff.recipientDisplayName,
    status: handoff.status,
    title: handoff.title,
    objective: handoff.objective,
    summary: handoff.summary,
    expectedResult: handoff.expectedResult,
    decisions: [...handoff.decisions],
    constraints: [...handoff.constraints],
    openQuestions: [...handoff.openQuestions],
    citations: handoff.citations.map((c) => ({
      label: c.label,
      reference: c.reference,
    })),
    resultSummary: handoff.resultSummary,
    originMessageId: handoff.originMessageId,
    latestMessageId: handoff.latestMessageId,
    closedAt: handoff.closedAt === null ? null : handoff.closedAt.toISOString(),
    createdAt: handoff.createdAt.toISOString(),
    updatedAt: handoff.updatedAt.toISOString(),
  };
}

export function toHandoffTransitionWireRecord(
  t: HandoffTransitionSnapshot,
): HandoffTransitionWire {
  return {
    id: t.id,
    actorParticipantId: t.actorParticipantId,
    actorDisplayName: t.actorDisplayName,
    viaAdmin: t.viaAdmin,
    action: t.action,
    fromStatus: t.fromStatus,
    toStatus: t.toStatus,
    note: t.note,
    messageId: t.messageId,
    createdAt: t.createdAt.toISOString(),
  };
}

export function toHandoffExportWireRecord(
  exp: HandoffExportSnapshot,
): HandoffExportWire {
  return {
    id: exp.id,
    handoffId: exp.handoffId,
    conversationId: exp.conversationId,
    requestedByParticipantId: exp.requestedByParticipantId,
    status: exp.status,
    schemaVersion: exp.schemaVersion,
    artefactId: exp.artefactId,
    artefactVersionId: exp.artefactVersionId,
    artefactScanStatus: exp.artefactScanStatus,
    manifestSha256: exp.manifestSha256,
    archiveSha256: exp.archiveSha256,
    archiveSizeBytes: exp.archiveSizeBytes,
    redactedItemCount: exp.redactedItemCount,
    errorReason: exp.errorReason,
    completedAt:
      exp.completedAt === null ? null : exp.completedAt.toISOString(),
    createdAt: exp.createdAt.toISOString(),
    updatedAt: exp.updatedAt.toISOString(),
  };
}

export function toCreateHandoffWireRecord(
  created: CreatedHandoffSnapshot,
): CreateHandoffResponse {
  return {
    handoff: toHandoffSummaryWireRecord(created.handoff),
    originMessageId: created.originMessageId,
    messageSequence: created.messageSequence.toString(),
    inboxCount: created.inboxCount,
    replayed: created.replayed,
  };
}

export function toListHandoffsWireRecord(
  list: ListHandoffsSnapshot,
): ListHandoffsResponse {
  return {
    handoffs: list.handoffs.map(toHandoffSummaryWireRecord),
    hasMore: list.hasMore,
    nextCursor: list.nextCursor,
  };
}

export function toGetHandoffWireRecord(
  detail: HandoffDetailSnapshot,
): GetHandoffResponse {
  return {
    handoff: toHandoffSummaryWireRecord(detail.handoff),
    returnConversation: detail.returnConversation,
    items: [...detail.items],
    transitions: detail.transitions.map(toHandoffTransitionWireRecord),
    exports: detail.exports.map(toHandoffExportWireRecord),
    manifest: detail.manifest,
    markdown: detail.markdown,
  };
}

export function toTransitionHandoffWireRecord(
  t: TransitionedHandoffSnapshot,
): TransitionHandoffResponse {
  return {
    handoffId: t.handoffId,
    transitionId: t.transitionId,
    fromStatus: t.fromStatus,
    toStatus: t.toStatus,
    messageId: t.messageId,
    messageSequence:
      t.messageSequence === null ? null : t.messageSequence.toString(),
    inboxCount: t.inboxCount,
    closedAt: t.closedAt === null ? null : t.closedAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    replayed: t.replayed,
  };
}

export function toExportHandoffWireRecord(
  req: RequestedHandoffExportSnapshot,
): ExportHandoffResponse {
  return {
    export: toHandoffExportWireRecord(req.export),
    replayed: req.replayed,
  };
}

export function toGetHandoffExportWireRecord(
  exp: HandoffExportSnapshot,
): GetHandoffExportResponse {
  return {
    export: toHandoffExportWireRecord(exp),
  };
}
