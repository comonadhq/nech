import type { QuotaExceeded } from "./billing";
import {
  computeSha256Hex,
  parseArtefactVersionId,
  parseConversationId,
  parseIdempotencyKey,
  parseKnowledgeRequestId,
  parseMemoryConflictId,
  parseMemoryId,
  parseMessageId,
  type ArtefactId,
  type ArtefactVersionId,
  type ConversationId,
  type IdempotencyKey,
  type KnowledgeRequestId,
  type MemoryConflictId,
  type MemoryId,
  type MessageId,
  type ParticipantId,
  type Result,
  type WorkspaceId,
} from "@nech/auth";
import { Data, Effect, Schema } from "effect";
import {
  Conflict,
  ConversationUnavailable,
  Forbidden,
  IdempotencyConflict,
  InvalidInput,
  IsoUtcTimestampSchema,
  MAX_INT4,
  MessageUnavailable,
  OutputEncodingFailure,
  StorageUnavailable,
  TagSchema,
  Unauthenticated,
  UuidStringSchema,
} from "./messaging";
import { normalizeTags } from "./participant-profiles";
import { InvalidTransition } from "./requests";

export const MEMORY_SCOPE_VALUES = [
  "personal",
  "conversation",
  "workspace",
] as const;
export const MemoryScopeSchema = Schema.Literals([...MEMORY_SCOPE_VALUES]);
export type MemoryScope = (typeof MEMORY_SCOPE_VALUES)[number];

export const MEMORY_SHARED_SCOPE_VALUES = [
  "conversation",
  "workspace",
] as const;
export const MemorySharedScopeSchema = Schema.Literals([
  ...MEMORY_SHARED_SCOPE_VALUES,
]);
export type MemorySharedScope = (typeof MEMORY_SHARED_SCOPE_VALUES)[number];

export const MEMORY_EXTRACT_SCOPE_VALUES = [
  "conversation",
  "personal",
] as const;
export const MemoryExtractScopeSchema = Schema.Literals([
  ...MEMORY_EXTRACT_SCOPE_VALUES,
]);
export type MemoryExtractScope = (typeof MEMORY_EXTRACT_SCOPE_VALUES)[number];

export const MEMORY_KIND_VALUES = [
  "fact",
  "decision",
  "instruction",
  "preference",
  "procedure",
] as const;
export const MemoryKindSchema = Schema.Literals([...MEMORY_KIND_VALUES]);
export type MemoryKind = (typeof MEMORY_KIND_VALUES)[number];

export const MEMORY_GOVERNED_KIND_VALUES = ["decision", "instruction"] as const;
export type MemoryGovernedKind = (typeof MEMORY_GOVERNED_KIND_VALUES)[number];

export const MEMORY_STATUS_VALUES = [
  "proposed",
  "active",
  "disputed",
  "superseded",
  "archived",
] as const;
export const MemoryStatusSchema = Schema.Literals([...MEMORY_STATUS_VALUES]);
export type MemoryStatus = (typeof MEMORY_STATUS_VALUES)[number];

export const MEMORY_CREATE_STATUS_VALUES = ["active", "proposed"] as const;
export const MemoryCreateStatusSchema = Schema.Literals([
  ...MEMORY_CREATE_STATUS_VALUES,
]);
export type MemoryCreateStatus = (typeof MEMORY_CREATE_STATUS_VALUES)[number];

export const MEMORY_ORIGIN_VALUES = ["direct", "ai_extracted"] as const;
export const MemoryOriginSchema = Schema.Literals([...MEMORY_ORIGIN_VALUES]);
export type MemoryOrigin = (typeof MEMORY_ORIGIN_VALUES)[number];

export const MEMORY_ACTION_VALUES = [
  "update",
  "confirm",
  "reject",
  "dispute",
  "resolve",
  "supersede",
  "archive",
] as const;
export const MemoryActionSchema = Schema.Literals([...MEMORY_ACTION_VALUES]);
export type MemoryAction = (typeof MEMORY_ACTION_VALUES)[number];

export const MEMORY_VERSION_ACTION_VALUES = [
  "create",
  "extract",
  ...MEMORY_ACTION_VALUES,
] as const;
export const MemoryVersionActionSchema = Schema.Literals([
  ...MEMORY_VERSION_ACTION_VALUES,
]);
export type MemoryVersionAction = (typeof MEMORY_VERSION_ACTION_VALUES)[number];

export const MEMORY_CONFLICT_STATUS_VALUES = [
  "open",
  "resolved_kept",
  "resolved_updated",
  "resolved_superseded",
  "resolved_archived",
] as const;
export const MemoryConflictStatusSchema = Schema.Literals([
  ...MEMORY_CONFLICT_STATUS_VALUES,
]);
export type MemoryConflictStatus =
  (typeof MEMORY_CONFLICT_STATUS_VALUES)[number];

export const MEMORY_RESOLUTION_VALUES = ["kept", "updated"] as const;
export const MemoryResolutionSchema = Schema.Literals([
  ...MEMORY_RESOLUTION_VALUES,
]);
export type MemoryResolution = (typeof MEMORY_RESOLUTION_VALUES)[number];

export const MEMORY_SOURCE_KIND_VALUES = [
  "message",
  "artefact_version",
  "knowledge_request",
  "url",
] as const;
export const MemorySourceKindSchema = Schema.Literals([
  ...MEMORY_SOURCE_KIND_VALUES,
]);
export type MemorySourceKind = (typeof MEMORY_SOURCE_KIND_VALUES)[number];

export const MEMORY_REDACTION_REASON_VALUES = [
  "access_lost",
  "deleted",
  "revoked",
  "quarantined",
] as const;
export const MemoryRedactionReasonSchema = Schema.Literals([
  ...MEMORY_REDACTION_REASON_VALUES,
]);
export type MemoryRedactionReason =
  (typeof MEMORY_REDACTION_REASON_VALUES)[number];

export const MEMORY_AUTHOR_KIND_VALUES = ["human", "agent", "service"] as const;
export const MemoryAuthorKindSchema = Schema.Literals([
  ...MEMORY_AUTHOR_KIND_VALUES,
]);
export type MemoryAuthorKind = (typeof MEMORY_AUTHOR_KIND_VALUES)[number];

export const AI_FAILURE_CODE_VALUES = [
  "timeout",
  "provider_error",
  "invalid_output",
  "disabled",
] as const;
export const AiFailureCodeSchema = Schema.Literals([...AI_FAILURE_CODE_VALUES]);
export type AiFailureCode = (typeof AI_FAILURE_CODE_VALUES)[number];

export const MAX_MEMORY_TITLE_CODE_POINTS = 200;
export const MAX_MEMORY_SUMMARY_CODE_POINTS = 2_000;
export const MAX_MEMORY_BODY_CODE_POINTS = 16_000;
export const MAX_MEMORY_NOTE_CODE_POINTS = 2_000;
export const MAX_MEMORY_CONFLICT_REASON_CODE_POINTS = 2_000;
export const MAX_MEMORY_CONFLICT_CLAIM_CODE_POINTS = 4_000;
export const MAX_MEMORY_TAGS = 16;
export const MAX_MEMORY_KNOWLEDGE_DOMAINS = 8;
export const MAX_MEMORY_SOURCES = 20;
export const MAX_MEMORY_SOURCE_URL_LENGTH = 2_048;
export const MAX_HANDOFF_MEMORIES = 20;
export const MAX_MEMORY_EXTRACT_MESSAGES = 50;
export const MAX_MEMORY_EXTRACT_TOTAL_CODE_POINTS = 200_000;
export const DEFAULT_MEMORY_LIST_LIMIT = 50;
export const MAX_MEMORY_LIST_LIMIT = 100;
export const DEFAULT_MEMORY_VERSIONS_LIMIT = 50;
export const MAX_MEMORY_VERSIONS_LIMIT = 50;
export const DEFAULT_MEMORY_CONFLICTS_LIMIT = 50;
export const MAX_MEMORY_CONFLICTS_LIMIT = 100;
export const DEFAULT_MEMORY_SEARCH_LIMIT = 20;
export const MAX_MEMORY_SEARCH_LIMIT = 50;
export const MAX_MEMORY_SEARCH_QUERY_CODE_POINTS = 256;

export type MemoryAuthority = "governance" | "human" | "machine";

export interface MemoryAuthorityInput {
  readonly principalKind: "human" | "machine";
  readonly scope: MemoryScope;
  readonly isOwner: boolean;
  readonly isActiveConversationMember: boolean;
  readonly isWorkspaceAdmin: boolean;
}

export type MemoryAnchor =
  | { readonly _tag: "personal"; readonly ownerParticipantId: ParticipantId }
  | { readonly _tag: "conversation"; readonly conversationId: ConversationId }
  | { readonly _tag: "workspace" };

export interface MemoryContent {
  readonly title: string;
  readonly summary: string | null;
  readonly body: string | null;
  readonly tags: readonly string[];
  readonly knowledgeDomains: readonly string[];
}

export interface MemoryRecordAggregate {
  readonly id: MemoryId;
  readonly workspaceId: WorkspaceId;
  readonly anchor: MemoryAnchor;
  readonly kind: MemoryKind;
  readonly status: MemoryStatus;
  readonly origin: MemoryOrigin;
  readonly currentVersion: number;
  readonly content: MemoryContent;
  readonly replacesMemoryId: MemoryId | null;
  readonly supersededByMemoryId: MemoryId | null;
  readonly confirmedByParticipantId: ParticipantId | null;
  readonly confirmedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly terminalAt: Date | null;
  readonly fact?: FactState;
}

export interface MemoryCreateCheck {
  readonly kind: MemoryKind;
  readonly scope: MemoryScope;
  readonly authority: MemoryAuthority;
  readonly requestedStatus: MemoryCreateStatus;
  readonly origin: MemoryOrigin;
}

export type MemoryCreateVerdict =
  | { readonly allowed: true; readonly status: MemoryCreateStatus }
  | {
      readonly allowed: false;
      readonly errorCode: "human_confirmation_required";
    };

export interface MemoryTransitionCheck {
  readonly fromStatus: MemoryStatus;
  readonly action: MemoryAction;
  readonly kind: MemoryKind;
  readonly authority: MemoryAuthority;
}

export type MemoryTransitionVerdict =
  | { readonly allowed: true; readonly toStatus: MemoryStatus }
  | {
      readonly allowed: false;
      readonly errorCode:
        | "invalid_transition"
        | "human_confirmation_required"
        | "forbidden_authority";
    };

export function isMemoryTerminal(status: MemoryStatus): boolean {
  switch (status) {
    case "superseded":
    case "archived":
      return true;
    case "proposed":
    case "active":
    case "disputed":
      return false;
    default: {
      const unhandled: never = status;
      return unhandled;
    }
  }
}

export function isMemoryGovernedKind(
  kind: MemoryKind,
): kind is MemoryGovernedKind {
  switch (kind) {
    case "decision":
    case "instruction":
      return true;
    case "fact":
    case "preference":
    case "procedure":
      return false;
    default: {
      const unhandled: never = kind;
      return unhandled;
    }
  }
}

export function resolveMemoryAuthority(
  input: MemoryAuthorityInput,
): MemoryAuthority {
  if (input.principalKind === "machine") {
    return "machine";
  }
  switch (input.scope) {
    case "personal":
      return input.isOwner ? "governance" : "human";
    case "conversation":
      return input.isActiveConversationMember ? "governance" : "human";
    case "workspace":
      return input.isWorkspaceAdmin ? "governance" : "human";
    default: {
      const unhandled: never = input.scope;
      return unhandled;
    }
  }
}

export function memoryCreateStatus(
  check: MemoryCreateCheck,
): MemoryCreateVerdict {
  if (check.origin === "ai_extracted") {
    if (check.scope === "personal" && check.authority === "machine") {
      return { allowed: false, errorCode: "human_confirmation_required" };
    }
    return { allowed: true, status: "proposed" };
  }
  if (check.scope === "personal" && check.authority === "machine") {
    if (
      isMemoryGovernedKind(check.kind) ||
      check.requestedStatus === "proposed"
    ) {
      return { allowed: false, errorCode: "human_confirmation_required" };
    }
    return { allowed: true, status: "active" };
  }
  if (isMemoryGovernedKind(check.kind) && check.authority !== "governance") {
    return { allowed: true, status: "proposed" };
  }
  return { allowed: true, status: check.requestedStatus };
}

function checkGovernanceGate(
  kind: MemoryKind,
  authority: MemoryAuthority,
): "ok" | "human_confirmation_required" | "forbidden_authority" {
  if (!isMemoryGovernedKind(kind)) return "ok";
  switch (authority) {
    case "governance":
      return "ok";
    case "machine":
      return "human_confirmation_required";
    case "human":
      return "forbidden_authority";
    default: {
      const unhandled: never = authority;
      return unhandled;
    }
  }
}

export function nextMemoryState(
  check: MemoryTransitionCheck,
): MemoryTransitionVerdict {
  switch (check.fromStatus) {
    case "proposed": {
      switch (check.action) {
        case "update":
          return { allowed: true, toStatus: "proposed" };
        case "confirm":
        case "reject": {
          if (check.authority === "machine") {
            return { allowed: false, errorCode: "human_confirmation_required" };
          }
          if (
            isMemoryGovernedKind(check.kind) &&
            check.authority !== "governance"
          ) {
            return { allowed: false, errorCode: "forbidden_authority" };
          }
          return {
            allowed: true,
            toStatus: check.action === "confirm" ? "active" : "archived",
          };
        }
        case "dispute":
        case "resolve":
        case "supersede":
        case "archive":
          return { allowed: false, errorCode: "invalid_transition" };
        default: {
          const unhandled: never = check.action;
          return unhandled;
        }
      }
    }
    case "active": {
      switch (check.action) {
        case "update":
        case "dispute":
        case "supersede":
        case "archive": {
          const gate = checkGovernanceGate(check.kind, check.authority);
          if (gate !== "ok") {
            return { allowed: false, errorCode: gate };
          }
          switch (check.action) {
            case "update":
              return { allowed: true, toStatus: "active" };
            case "dispute":
              return { allowed: true, toStatus: "disputed" };
            case "supersede":
              return { allowed: true, toStatus: "superseded" };
            case "archive":
              return { allowed: true, toStatus: "archived" };
            default: {
              const unhandledActive: never = check.action;
              return unhandledActive;
            }
          }
        }
        case "confirm":
        case "reject":
        case "resolve":
          return { allowed: false, errorCode: "invalid_transition" };
        default: {
          const unhandled: never = check.action;
          return unhandled;
        }
      }
    }
    case "disputed": {
      switch (check.action) {
        case "resolve":
        case "supersede":
        case "archive": {
          const gate = checkGovernanceGate(check.kind, check.authority);
          if (gate !== "ok") {
            return { allowed: false, errorCode: gate };
          }
          switch (check.action) {
            case "resolve":
              return { allowed: true, toStatus: "active" };
            case "supersede":
              return { allowed: true, toStatus: "superseded" };
            case "archive":
              return { allowed: true, toStatus: "archived" };
            default: {
              const unhandledDisputed: never = check.action;
              return unhandledDisputed;
            }
          }
        }
        case "update":
        case "confirm":
        case "reject":
        case "dispute":
          return { allowed: false, errorCode: "invalid_transition" };
        default: {
          const unhandled: never = check.action;
          return unhandled;
        }
      }
    }
    case "superseded":
    case "archived":
      return { allowed: false, errorCode: "invalid_transition" };
    default: {
      const unhandled: never = check.fromStatus;
      return unhandled;
    }
  }
}

export type MemorySourceRef =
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

export type MemorySourceView =
  | {
      readonly index: number;
      readonly redacted: true;
      readonly reason: MemoryRedactionReason;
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

export type MemoryScopeInput =
  | { readonly _tag: "personal" }
  | { readonly _tag: "conversation"; readonly conversationId: ConversationId }
  | { readonly _tag: "workspace" };

export interface CreateMemoryCommand {
  readonly _tag: "CreateMemoryCommand";
  readonly scope: MemoryScopeInput;
  readonly kind: MemoryKind;
  readonly requestedStatus: MemoryCreateStatus;
  readonly content: MemoryContent;
  readonly sources: readonly MemorySourceRef[];
  readonly replacesMemoryId: MemoryId | null;
  readonly idempotencyKey: IdempotencyKey;
}

export type TransitionMemoryCommand =
  | {
      readonly _tag: "UpdateMemoryCommand";
      readonly memoryId: MemoryId;
      readonly expectedVersion: number;
      readonly content: MemoryContent;
      readonly sources: readonly MemorySourceRef[] | null;
      readonly changeReason: string | null;
      readonly idempotencyKey: IdempotencyKey;
    }
  | {
      readonly _tag: "ConfirmMemoryCommand";
      readonly memoryId: MemoryId;
      readonly expectedVersion: number;
      readonly expectedReplacedVersion: number | null;
      readonly note: string | null;
      readonly idempotencyKey: IdempotencyKey;
    }
  | {
      readonly _tag: "RejectMemoryCommand";
      readonly memoryId: MemoryId;
      readonly expectedVersion: number;
      readonly note: string | null;
      readonly idempotencyKey: IdempotencyKey;
    }
  | {
      readonly _tag: "DisputeMemoryCommand";
      readonly memoryId: MemoryId;
      readonly expectedVersion: number;
      readonly reason: string;
      readonly claim: string | null;
      readonly conflictingMemoryId: MemoryId | null;
      readonly idempotencyKey: IdempotencyKey;
    }
  | {
      readonly _tag: "ResolveMemoryCommand";
      readonly memoryId: MemoryId;
      readonly expectedVersion: number;
      readonly resolution:
        | { readonly _tag: "kept" }
        | {
            readonly _tag: "updated";
            readonly content: MemoryContent;
            readonly sources: readonly MemorySourceRef[] | null;
          };
      readonly note: string | null;
      readonly idempotencyKey: IdempotencyKey;
    }
  | {
      readonly _tag: "SupersedeMemoryCommand";
      readonly memoryId: MemoryId;
      readonly expectedVersion: number;
      readonly replacementMemoryId: MemoryId;
      readonly note: string | null;
      readonly idempotencyKey: IdempotencyKey;
    }
  | {
      readonly _tag: "ArchiveMemoryCommand";
      readonly memoryId: MemoryId;
      readonly expectedVersion: number;
      readonly note: string | null;
      readonly idempotencyKey: IdempotencyKey;
    };

export interface ExtractMemoriesCommand {
  readonly _tag: "ExtractMemoriesCommand";
  readonly conversationId: ConversationId;
  readonly scope: MemoryExtractScope;
  readonly messageIds: readonly [MessageId, ...MessageId[]];
  readonly idempotencyKey: IdempotencyKey;
}

export interface MemoryVersionSnapshot {
  readonly id: MemoryId;
  readonly workspaceId: WorkspaceId;
  readonly anchor: MemoryAnchor;
  readonly kind: MemoryKind;
  readonly origin: MemoryOrigin;
  readonly replacesMemoryId: MemoryId | null;
  readonly recordCreatedAt: string;
  readonly version: number;
  readonly status: MemoryStatus;
  readonly content: MemoryContent;
  readonly confirmedByParticipantId: ParticipantId | null;
  readonly confirmedAt: string | null;
  readonly supersededByMemoryId: MemoryId | null;
  readonly authorParticipantId: ParticipantId;
  readonly versionCreatedAt: string;
}

export interface MemoryWriteResult {
  readonly record: MemoryVersionSnapshot;
  readonly replaced: MemoryVersionSnapshot | null;
  readonly replayed: boolean;
}

export interface MemoryVersionView {
  readonly memoryId: MemoryId;
  readonly version: number;
  readonly fromStatus: MemoryStatus | null;
  readonly action: MemoryVersionAction;
  readonly status: MemoryStatus;
  readonly content: MemoryContent;
  readonly confirmedByParticipantId: ParticipantId | null;
  readonly confirmedAt: string | null;
  readonly authorParticipantId: ParticipantId;
  readonly authorKind: MemoryAuthorKind;
  readonly changeReason: string | null;
  readonly relatedMemoryId: MemoryId | null;
  readonly sources: readonly MemorySourceView[];
  readonly createdAt: string;
}

export interface MemoryConflictView {
  readonly id: MemoryConflictId;
  readonly workspaceId: WorkspaceId;
  readonly memoryId: MemoryId;
  readonly scope: MemoryScope;
  readonly kind: MemoryKind;
  readonly conflictingMemoryId: MemoryId | null;
  readonly reason: string;
  readonly claim: string | null;
  readonly status: MemoryConflictStatus;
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

export class MemoryUnavailable extends Data.TaggedError("MemoryUnavailable")<{
  readonly reason: string;
}> {}

export class MemoryVersionConflict extends Data.TaggedError(
  "MemoryVersionConflict",
)<{
  readonly reason: string;
  readonly memoryId: MemoryId;
  readonly currentVersion: number;
}> {}

export class HumanConfirmationRequired extends Data.TaggedError(
  "HumanConfirmationRequired",
)<{
  readonly reason: string;
}> {}

export type MemoryOperationFailure =
  | QuotaExceeded
  | InvalidInput
  | Unauthenticated
  | Forbidden
  | ConversationUnavailable
  | MessageUnavailable
  | MemoryUnavailable
  | MemoryVersionConflict
  | HumanConfirmationRequired
  | InvalidTransition
  | IdempotencyConflict
  | Conflict
  | OutputEncodingFailure
  | StorageUnavailable;

const PositiveIntSchema = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(1),
  Schema.isLessThanOrEqualTo(MAX_INT4),
);

const NonNegativeIntSchema = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(MAX_INT4),
);

const Sha256HexSchema = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{64}$/, {
    toJsonSchema: () => ({ pattern: "^[0-9a-f]{64}$" }),
  }),
);

export function isWellFormedUnicode(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 >= text.length) return false;
      const next = text.charCodeAt(i + 1);
      if (next < 0xdc00 || next > 0xdfff) return false;
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return false;
    }
  }
  return true;
}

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

const HttpsSourceUrlSchema = Schema.String.check(
  Schema.isMinCodePoints(9),
  Schema.isMaxCodePoints(MAX_MEMORY_SOURCE_URL_LENGTH),
  ValidUnicodeTextCheck,
  Schema.isPattern(/^https:\/\/\S+$/, {
    toJsonSchema: () => ({ pattern: "^https://\\S+$" }),
  }),
);

export const MemorySourceRefInputSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("message"),
    messageId: UuidStringSchema,
  }),
  Schema.Struct({
    kind: Schema.Literal("artefact_version"),
    artefactVersionId: UuidStringSchema,
  }),
  Schema.Struct({
    kind: Schema.Literal("knowledge_request"),
    knowledgeRequestId: UuidStringSchema,
  }),
  Schema.Struct({
    kind: Schema.Literal("url"),
    url: HttpsSourceUrlSchema,
  }),
]);
export type MemorySourceRefInput = Schema.Schema.Type<
  typeof MemorySourceRefInputSchema
>;

export const MemorySourceViewWireSchema = Schema.Union([
  Schema.Struct({
    index: Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(0),
      Schema.isLessThanOrEqualTo(MAX_MEMORY_SOURCES - 1),
    ),
    redacted: Schema.Literal(true),
    reason: MemoryRedactionReasonSchema,
  }),
  Schema.Struct({
    index: Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(0),
      Schema.isLessThanOrEqualTo(MAX_MEMORY_SOURCES - 1),
    ),
    redacted: Schema.Literal(false),
    kind: Schema.Literal("message"),
    messageId: UuidStringSchema,
    conversationId: UuidStringSchema,
  }),
  Schema.Struct({
    index: Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(0),
      Schema.isLessThanOrEqualTo(MAX_MEMORY_SOURCES - 1),
    ),
    redacted: Schema.Literal(false),
    kind: Schema.Literal("artefact_version"),
    artefactId: UuidStringSchema,
    artefactVersionId: UuidStringSchema,
    versionNumber: PositiveIntSchema,
    filename: Schema.String,
  }),
  Schema.Struct({
    index: Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(0),
      Schema.isLessThanOrEqualTo(MAX_MEMORY_SOURCES - 1),
    ),
    redacted: Schema.Literal(false),
    kind: Schema.Literal("knowledge_request"),
    knowledgeRequestId: UuidStringSchema,
    conversationId: UuidStringSchema,
  }),
  Schema.Struct({
    index: Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(0),
      Schema.isLessThanOrEqualTo(MAX_MEMORY_SOURCES - 1),
    ),
    redacted: Schema.Literal(false),
    kind: Schema.Literal("url"),
    url: Schema.String,
    verified: Schema.Literal(false),
  }),
]);
export type MemorySourceViewWire = Schema.Schema.Type<
  typeof MemorySourceViewWireSchema
>;

const factStateFields = {
  endsAt: Schema.NullOr(IsoUtcTimestampSchema),
  answerMessageId: Schema.NullOr(UuidStringSchema),
  saidByDisplayName: Schema.NullOr(Schema.String),
  confirmedByDisplayName: Schema.NullOr(Schema.String),
  doesNotAgreeWith: Schema.NullOr(
    Schema.Struct({
      memoryId: Schema.NullOr(UuidStringSchema),
      text: Schema.NullOr(Schema.String),
      reason: Schema.String,
    }),
  ),
};
export const FactStateWireSchema = Schema.Struct(factStateFields);

export const SimilarFactWireSchema = Schema.Struct({
  memoryId: UuidStringSchema,
  question: Schema.String,
  answer: Schema.String,
  isAnswerCut: Schema.optionalKey(Schema.Literal(true)),
  isSaidToBeWrong: Schema.optionalKey(Schema.Literal(true)),
  saidByParticipantId: UuidStringSchema,
  keptAt: IsoUtcTimestampSchema,
  confirmedByParticipantId: Schema.NullOr(UuidStringSchema),
  confirmedAt: Schema.NullOr(IsoUtcTimestampSchema),
  ...factStateFields,
});

export interface FactState {
  readonly endsAt: Date | null;
  readonly answerMessageId: MessageId | null;
  readonly saidByDisplayName: string | null;
  readonly confirmedByDisplayName: string | null;
  readonly doesNotAgreeWith: {
    readonly memoryId: MemoryId | null;
    readonly text: string | null;
    readonly reason: string;
  } | null;
}

export interface SimilarFact extends FactState {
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

const toFactStateWireRecord = ({
  endsAt,
  answerMessageId,
  saidByDisplayName,
  confirmedByDisplayName,
  doesNotAgreeWith,
}: FactState): typeof FactStateWireSchema.Type => ({
  endsAt: endsAt?.toISOString() ?? null,
  answerMessageId,
  saidByDisplayName,
  confirmedByDisplayName,
  doesNotAgreeWith,
});

export const toSimilarFactWireRecord = (
  fact: SimilarFact,
): typeof SimilarFactWireSchema.Type => ({
  memoryId: fact.memoryId,
  question: fact.question,
  answer: fact.answer,
  ...(fact.isAnswerCut ? { isAnswerCut: true as const } : {}),
  ...(fact.isSaidToBeWrong ? { isSaidToBeWrong: true as const } : {}),
  saidByParticipantId: fact.saidByParticipantId,
  keptAt: fact.keptAt.toISOString(),
  confirmedByParticipantId: fact.confirmedByParticipantId,
  confirmedAt: fact.confirmedAt?.toISOString() ?? null,
  ...toFactStateWireRecord(fact),
});

export const MemoryRecordWireSchema = Schema.Struct({
  id: UuidStringSchema,
  workspaceId: UuidStringSchema,
  scope: MemoryScopeSchema,
  conversationId: Schema.NullOr(UuidStringSchema),
  ownerParticipantId: Schema.NullOr(UuidStringSchema),
  kind: MemoryKindSchema,
  status: MemoryStatusSchema,
  origin: MemoryOriginSchema,
  currentVersion: PositiveIntSchema,
  title: Schema.String,
  summary: Schema.NullOr(Schema.String),
  body: Schema.NullOr(Schema.String),
  tags: Schema.Array(TagSchema).check(Schema.isMaxLength(MAX_MEMORY_TAGS)),
  knowledgeDomains: Schema.Array(TagSchema).check(
    Schema.isMaxLength(MAX_MEMORY_KNOWLEDGE_DOMAINS),
  ),
  replacesMemoryId: Schema.NullOr(UuidStringSchema),
  supersededByMemoryId: Schema.NullOr(UuidStringSchema),
  confirmedByParticipantId: Schema.NullOr(UuidStringSchema),
  confirmedAt: Schema.NullOr(IsoUtcTimestampSchema),
  createdAt: IsoUtcTimestampSchema,
  updatedAt: IsoUtcTimestampSchema,
  terminalAt: Schema.NullOr(IsoUtcTimestampSchema),
  fact: Schema.optionalKey(FactStateWireSchema),
});
export type MemoryRecordWire = Schema.Schema.Type<
  typeof MemoryRecordWireSchema
>;

export const MemoryVersionSnapshotWireSchema = Schema.Struct({
  id: UuidStringSchema,
  workspaceId: UuidStringSchema,
  scope: MemoryScopeSchema,
  conversationId: Schema.NullOr(UuidStringSchema),
  ownerParticipantId: Schema.NullOr(UuidStringSchema),
  kind: MemoryKindSchema,
  origin: MemoryOriginSchema,
  replacesMemoryId: Schema.NullOr(UuidStringSchema),
  recordCreatedAt: IsoUtcTimestampSchema,
  version: PositiveIntSchema,
  status: MemoryStatusSchema,
  title: Schema.String,
  summary: Schema.NullOr(Schema.String),
  body: Schema.NullOr(Schema.String),
  tags: Schema.Array(TagSchema).check(Schema.isMaxLength(MAX_MEMORY_TAGS)),
  knowledgeDomains: Schema.Array(TagSchema).check(
    Schema.isMaxLength(MAX_MEMORY_KNOWLEDGE_DOMAINS),
  ),
  confirmedByParticipantId: Schema.NullOr(UuidStringSchema),
  confirmedAt: Schema.NullOr(IsoUtcTimestampSchema),
  supersededByMemoryId: Schema.NullOr(UuidStringSchema),
  authorParticipantId: UuidStringSchema,
  versionCreatedAt: IsoUtcTimestampSchema,
});
export type MemoryVersionSnapshotWire = Schema.Schema.Type<
  typeof MemoryVersionSnapshotWireSchema
>;

export const MemoryWriteResponseSchema = Schema.Struct({
  record: MemoryVersionSnapshotWireSchema,
  replaced: Schema.NullOr(MemoryVersionSnapshotWireSchema),
  replayed: Schema.Boolean,
});
export type MemoryWriteResponse = Schema.Schema.Type<
  typeof MemoryWriteResponseSchema
>;

export const MemoryVersionViewWireSchema = Schema.Struct({
  memoryId: UuidStringSchema,
  version: PositiveIntSchema,
  fromStatus: Schema.NullOr(MemoryStatusSchema),
  action: MemoryVersionActionSchema,
  status: MemoryStatusSchema,
  title: Schema.String,
  summary: Schema.NullOr(Schema.String),
  body: Schema.NullOr(Schema.String),
  tags: Schema.Array(TagSchema).check(Schema.isMaxLength(MAX_MEMORY_TAGS)),
  knowledgeDomains: Schema.Array(TagSchema).check(
    Schema.isMaxLength(MAX_MEMORY_KNOWLEDGE_DOMAINS),
  ),
  confirmedByParticipantId: Schema.NullOr(UuidStringSchema),
  confirmedAt: Schema.NullOr(IsoUtcTimestampSchema),
  authorParticipantId: UuidStringSchema,
  authorKind: MemoryAuthorKindSchema,
  changeReason: Schema.NullOr(Schema.String),
  relatedMemoryId: Schema.NullOr(UuidStringSchema),
  sources: Schema.Array(MemorySourceViewWireSchema).check(
    Schema.isMaxLength(MAX_MEMORY_SOURCES),
  ),
  createdAt: IsoUtcTimestampSchema,
});
export type MemoryVersionViewWire = Schema.Schema.Type<
  typeof MemoryVersionViewWireSchema
>;

export const MemoryConflictWireSchema = Schema.Struct({
  id: UuidStringSchema,
  workspaceId: UuidStringSchema,
  memoryId: UuidStringSchema,
  scope: MemoryScopeSchema,
  kind: MemoryKindSchema,
  conflictingMemoryId: Schema.NullOr(UuidStringSchema),
  reason: Schema.String,
  claim: Schema.NullOr(Schema.String),
  status: MemoryConflictStatusSchema,
  openedVersion: PositiveIntSchema,
  openedAction: Schema.Literal("dispute"),
  raisedByParticipantId: UuidStringSchema,
  resolutionVersion: Schema.NullOr(PositiveIntSchema),
  resolutionAction: Schema.NullOr(
    Schema.Literals(["resolve", "supersede", "archive"]),
  ),
  resolvedByParticipantId: Schema.NullOr(UuidStringSchema),
  resolutionNote: Schema.NullOr(Schema.String),
  createdAt: IsoUtcTimestampSchema,
  resolvedAt: Schema.NullOr(IsoUtcTimestampSchema),
});
export type MemoryConflictWire = Schema.Schema.Type<
  typeof MemoryConflictWireSchema
>;

export const AiUsageWireSchema = Schema.Struct({
  operation: Schema.Literals([
    "memory.extract_candidates",
    "memory.detect_conflicts",
  ]),
  promptVersion: PositiveIntSchema,
  promptSha256: Sha256HexSchema,
  provider: Schema.String,
  model: Schema.String,
  inputTokens: NonNegativeIntSchema,
  outputTokens: NonNegativeIntSchema,
  latencyMs: NonNegativeIntSchema,
});
export type AiUsageWire = Schema.Schema.Type<typeof AiUsageWireSchema>;

export const AiStepReportWireSchema = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("completed"),
    usage: AiUsageWireSchema,
  }),
  Schema.Struct({
    status: Schema.Literal("fell_back"),
    errorCode: AiFailureCodeSchema,
    usage: AiUsageWireSchema,
  }),
]);
export type AiStepReportWire = Schema.Schema.Type<
  typeof AiStepReportWireSchema
>;

export const ConflictDetectionReportWireSchema = Schema.Union([
  AiStepReportWireSchema,
  Schema.Struct({
    status: Schema.Literal("not_run"),
  }),
]);
export type ConflictDetectionReportWire = Schema.Schema.Type<
  typeof ConflictDetectionReportWireSchema
>;

export const CreateMemoryInputSchema = Schema.Struct({
  scope: MemoryScopeSchema,
  conversationId: Schema.optionalKey(UuidStringSchema),
  kind: MemoryKindSchema,
  requestedStatus: Schema.optionalKey(MemoryCreateStatusSchema),
  title: nonBlankStringSchema(MAX_MEMORY_TITLE_CODE_POINTS),
  summary: Schema.optionalKey(
    Schema.NullOr(nonBlankStringSchema(MAX_MEMORY_SUMMARY_CODE_POINTS)),
  ),
  body: Schema.optionalKey(
    Schema.NullOr(nonBlankStringSchema(MAX_MEMORY_BODY_CODE_POINTS)),
  ),
  tags: Schema.optionalKey(
    Schema.Array(Schema.String).check(Schema.isMaxLength(MAX_MEMORY_TAGS * 2)),
  ),
  knowledgeDomains: Schema.optionalKey(
    Schema.Array(Schema.String).check(
      Schema.isMaxLength(MAX_MEMORY_KNOWLEDGE_DOMAINS * 2),
    ),
  ),
  sources: Schema.optionalKey(
    Schema.Array(MemorySourceRefInputSchema).check(
      Schema.isMaxLength(MAX_MEMORY_SOURCES),
    ),
  ),
  replacesMemoryId: Schema.optionalKey(UuidStringSchema),
  idempotencyKey: nonBlankStringSchema(256),
});
export type CreateMemoryInput = Schema.Schema.Type<
  typeof CreateMemoryInputSchema
>;

export const ListMemoriesInputSchema = Schema.Struct({
  includeFact: Schema.optionalKey(Schema.Boolean),
  scope: Schema.optionalKey(MemoryScopeSchema),
  conversationId: Schema.optionalKey(UuidStringSchema),
  kinds: Schema.optionalKey(
    Schema.Array(MemoryKindSchema).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MEMORY_KIND_VALUES.length),
    ),
  ),
  statuses: Schema.optionalKey(
    Schema.Array(MemoryStatusSchema).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MEMORY_STATUS_VALUES.length),
    ),
  ),
  tags: Schema.optionalKey(
    Schema.Array(TagSchema).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_MEMORY_TAGS),
    ),
  ),
  knowledgeDomains: Schema.optionalKey(
    Schema.Array(TagSchema).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_MEMORY_KNOWLEDGE_DOMAINS),
    ),
  ),
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_MEMORY_LIST_LIMIT),
    ),
  ),
  cursor: Schema.optionalKey(nonBlankStringSchema(512)),
});
export type ListMemoriesInput = Schema.Schema.Type<
  typeof ListMemoriesInputSchema
>;

export const ListMemoriesResponseSchema = Schema.Struct({
  records: Schema.Array(MemoryRecordWireSchema),
  hasMore: Schema.Boolean,
  nextCursor: Schema.NullOr(Schema.String),
});
export type ListMemoriesResponse = Schema.Schema.Type<
  typeof ListMemoriesResponseSchema
>;

export const GetMemoryInputSchema = Schema.Struct({
  includeFact: Schema.optionalKey(Schema.Boolean),
  memoryId: UuidStringSchema,
});
export type GetMemoryInput = Schema.Schema.Type<typeof GetMemoryInputSchema>;

export const GetMemoryResponseSchema = Schema.Struct({
  record: MemoryRecordWireSchema,
  latestSources: Schema.Array(MemorySourceViewWireSchema).check(
    Schema.isMaxLength(MAX_MEMORY_SOURCES),
  ),
  openConflict: Schema.NullOr(MemoryConflictWireSchema),
});
export type GetMemoryResponse = Schema.Schema.Type<
  typeof GetMemoryResponseSchema
>;

export const MemorySearchInputSchema = Schema.Struct({
  includeFact: Schema.optionalKey(Schema.Boolean),
  text: nonBlankStringSchema(MAX_MEMORY_SEARCH_QUERY_CODE_POINTS),
  scope: Schema.optionalKey(MemoryScopeSchema),
  conversationId: Schema.optionalKey(UuidStringSchema),
  kinds: Schema.optionalKey(
    Schema.Array(MemoryKindSchema).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MEMORY_KIND_VALUES.length),
    ),
  ),
  statuses: Schema.optionalKey(
    Schema.Array(MemoryStatusSchema).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MEMORY_STATUS_VALUES.length),
    ),
  ),
  tags: Schema.optionalKey(
    Schema.Array(TagSchema).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_MEMORY_TAGS),
    ),
  ),
  knowledgeDomains: Schema.optionalKey(
    Schema.Array(TagSchema).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_MEMORY_KNOWLEDGE_DOMAINS),
    ),
  ),
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_MEMORY_SEARCH_LIMIT),
    ),
  ),
  cursor: Schema.optionalKey(nonBlankStringSchema(512)),
});
export type MemorySearchInput = Schema.Schema.Type<
  typeof MemorySearchInputSchema
>;

export const MemorySearchHitWireSchema = Schema.Struct({
  record: MemoryRecordWireSchema,
  rank: Schema.Finite,
});
export type MemorySearchHitWire = Schema.Schema.Type<
  typeof MemorySearchHitWireSchema
>;

export const MemorySearchResponseSchema = Schema.Struct({
  hits: Schema.Array(MemorySearchHitWireSchema),
  hasMore: Schema.Boolean,
  nextCursor: Schema.NullOr(Schema.String),
});
export type MemorySearchResponse = Schema.Schema.Type<
  typeof MemorySearchResponseSchema
>;

export const UpdateMemoryInputSchema = Schema.Struct({
  memoryId: UuidStringSchema,
  expectedVersion: PositiveIntSchema,
  title: nonBlankStringSchema(MAX_MEMORY_TITLE_CODE_POINTS),
  summary: Schema.optionalKey(
    Schema.NullOr(nonBlankStringSchema(MAX_MEMORY_SUMMARY_CODE_POINTS)),
  ),
  body: Schema.optionalKey(
    Schema.NullOr(nonBlankStringSchema(MAX_MEMORY_BODY_CODE_POINTS)),
  ),
  tags: Schema.optionalKey(
    Schema.Array(Schema.String).check(Schema.isMaxLength(MAX_MEMORY_TAGS * 2)),
  ),
  knowledgeDomains: Schema.optionalKey(
    Schema.Array(Schema.String).check(
      Schema.isMaxLength(MAX_MEMORY_KNOWLEDGE_DOMAINS * 2),
    ),
  ),
  sources: Schema.optionalKey(
    Schema.NullOr(
      Schema.Array(MemorySourceRefInputSchema).check(
        Schema.isMaxLength(MAX_MEMORY_SOURCES),
      ),
    ),
  ),
  changeReason: Schema.optionalKey(
    nonBlankStringSchema(MAX_MEMORY_NOTE_CODE_POINTS),
  ),
  idempotencyKey: nonBlankStringSchema(256),
});
export type UpdateMemoryInput = Schema.Schema.Type<
  typeof UpdateMemoryInputSchema
>;

export const ConfirmMemoryInputSchema = Schema.Struct({
  memoryId: UuidStringSchema,
  expectedVersion: PositiveIntSchema,
  expectedReplacedVersion: Schema.optionalKey(Schema.NullOr(PositiveIntSchema)),
  note: Schema.optionalKey(nonBlankStringSchema(MAX_MEMORY_NOTE_CODE_POINTS)),
  idempotencyKey: nonBlankStringSchema(256),
});
export type ConfirmMemoryInput = Schema.Schema.Type<
  typeof ConfirmMemoryInputSchema
>;

export const RejectMemoryInputSchema = Schema.Struct({
  memoryId: UuidStringSchema,
  expectedVersion: PositiveIntSchema,
  note: Schema.optionalKey(nonBlankStringSchema(MAX_MEMORY_NOTE_CODE_POINTS)),
  idempotencyKey: nonBlankStringSchema(256),
});
export type RejectMemoryInput = Schema.Schema.Type<
  typeof RejectMemoryInputSchema
>;

export const DisputeMemoryInputSchema = Schema.Struct({
  memoryId: UuidStringSchema,
  expectedVersion: PositiveIntSchema,
  reason: nonBlankStringSchema(MAX_MEMORY_CONFLICT_REASON_CODE_POINTS),
  claim: Schema.optionalKey(
    nonBlankStringSchema(MAX_MEMORY_CONFLICT_CLAIM_CODE_POINTS),
  ),
  conflictingMemoryId: Schema.optionalKey(UuidStringSchema),
  idempotencyKey: nonBlankStringSchema(256),
});
export type DisputeMemoryInput = Schema.Schema.Type<
  typeof DisputeMemoryInputSchema
>;

export const ResolveMemoryInputSchema = Schema.Struct({
  memoryId: UuidStringSchema,
  expectedVersion: PositiveIntSchema,
  resolution: MemoryResolutionSchema,
  title: Schema.optionalKey(nonBlankStringSchema(MAX_MEMORY_TITLE_CODE_POINTS)),
  summary: Schema.optionalKey(
    Schema.NullOr(nonBlankStringSchema(MAX_MEMORY_SUMMARY_CODE_POINTS)),
  ),
  body: Schema.optionalKey(
    Schema.NullOr(nonBlankStringSchema(MAX_MEMORY_BODY_CODE_POINTS)),
  ),
  tags: Schema.optionalKey(
    Schema.Array(Schema.String).check(Schema.isMaxLength(MAX_MEMORY_TAGS * 2)),
  ),
  knowledgeDomains: Schema.optionalKey(
    Schema.Array(Schema.String).check(
      Schema.isMaxLength(MAX_MEMORY_KNOWLEDGE_DOMAINS * 2),
    ),
  ),
  sources: Schema.optionalKey(
    Schema.NullOr(
      Schema.Array(MemorySourceRefInputSchema).check(
        Schema.isMaxLength(MAX_MEMORY_SOURCES),
      ),
    ),
  ),
  note: Schema.optionalKey(nonBlankStringSchema(MAX_MEMORY_NOTE_CODE_POINTS)),
  idempotencyKey: nonBlankStringSchema(256),
});
export type ResolveMemoryInput = Schema.Schema.Type<
  typeof ResolveMemoryInputSchema
>;

export const SupersedeMemoryInputSchema = Schema.Struct({
  memoryId: UuidStringSchema,
  expectedVersion: PositiveIntSchema,
  replacementMemoryId: UuidStringSchema,
  note: Schema.optionalKey(nonBlankStringSchema(MAX_MEMORY_NOTE_CODE_POINTS)),
  idempotencyKey: nonBlankStringSchema(256),
});
export type SupersedeMemoryInput = Schema.Schema.Type<
  typeof SupersedeMemoryInputSchema
>;

export const ArchiveMemoryInputSchema = Schema.Struct({
  memoryId: UuidStringSchema,
  expectedVersion: PositiveIntSchema,
  note: Schema.optionalKey(nonBlankStringSchema(MAX_MEMORY_NOTE_CODE_POINTS)),
  idempotencyKey: nonBlankStringSchema(256),
});
export type ArchiveMemoryInput = Schema.Schema.Type<
  typeof ArchiveMemoryInputSchema
>;

export const ListMemoryVersionsInputSchema = Schema.Struct({
  memoryId: UuidStringSchema,
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_MEMORY_VERSIONS_LIMIT),
    ),
  ),
  beforeVersion: Schema.optionalKey(PositiveIntSchema),
});
export type ListMemoryVersionsInput = Schema.Schema.Type<
  typeof ListMemoryVersionsInputSchema
>;

export const ListMemoryVersionsResponseSchema = Schema.Struct({
  versions: Schema.Array(MemoryVersionViewWireSchema),
  hasMore: Schema.Boolean,
  nextBeforeVersion: Schema.NullOr(PositiveIntSchema),
});
export type ListMemoryVersionsResponse = Schema.Schema.Type<
  typeof ListMemoryVersionsResponseSchema
>;

export const ListMemoryConflictsInputSchema = Schema.Struct({
  memoryId: Schema.optionalKey(UuidStringSchema),
  status: Schema.optionalKey(MemoryConflictStatusSchema),
  scope: Schema.optionalKey(MemoryScopeSchema),
  conversationId: Schema.optionalKey(UuidStringSchema),
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_MEMORY_CONFLICTS_LIMIT),
    ),
  ),
  cursor: Schema.optionalKey(nonBlankStringSchema(512)),
});
export type ListMemoryConflictsInput = Schema.Schema.Type<
  typeof ListMemoryConflictsInputSchema
>;

export const ListMemoryConflictsResponseSchema = Schema.Struct({
  conflicts: Schema.Array(MemoryConflictWireSchema),
  hasMore: Schema.Boolean,
  nextCursor: Schema.NullOr(Schema.String),
});
export type ListMemoryConflictsResponse = Schema.Schema.Type<
  typeof ListMemoryConflictsResponseSchema
>;

export const ExtractMemoriesInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  scope: MemoryExtractScopeSchema,
  messageIds: Schema.Array(UuidStringSchema).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_MEMORY_EXTRACT_MESSAGES),
  ),
  idempotencyKey: nonBlankStringSchema(256),
});
export type ExtractMemoriesInput = Schema.Schema.Type<
  typeof ExtractMemoriesInputSchema
>;

export const ExtractMemoriesResponseSchema = Schema.Struct({
  records: Schema.Array(MemoryVersionSnapshotWireSchema),
  extraction: AiStepReportWireSchema,
  conflictDetection: ConflictDetectionReportWireSchema,
  replayed: Schema.Boolean,
});
export type ExtractMemoriesResponse = Schema.Schema.Type<
  typeof ExtractMemoriesResponseSchema
>;

const CURSOR_BASE64URL_PATTERN = /^[A-Za-z0-9_-]{1,512}$/;
const MICROSECOND_ISO_UTC_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.\d{6}Z$/;
const REAL_RANK_PATTERN = /^(0|[1-9][0-9]*)(\.[0-9]+)?(e[+-]?[0-9]+)?$/;

function isValidMicrosecondIsoUtc(value: string): boolean {
  const match = MICROSECOND_ISO_UTC_PATTERN.exec(value);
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

function isPlainRecord(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function compareAscii(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export interface MemorySearchFilters {
  readonly scope: MemoryScope | null;
  readonly conversationId: ConversationId | null;
  readonly kinds: readonly [MemoryKind, ...MemoryKind[]] | null;
  readonly statuses: readonly [MemoryStatus, ...MemoryStatus[]];
  readonly tags: readonly [string, ...string[]] | null;
  readonly knowledgeDomains: readonly [string, ...string[]] | null;
}

export interface MemorySearchCursor {
  readonly rankText: string;
  readonly updatedAtText: string;
  readonly id: MemoryId;
  readonly queryHash: string;
}

export interface MemoryListCursor {
  readonly updatedAtText: string;
  readonly id: MemoryId;
  readonly queryHash: string;
}

export interface MemoryConflictCursor {
  readonly createdAtText: string;
  readonly id: MemoryConflictId;
  readonly queryHash: string;
}

export interface GetMemoryQuery {
  readonly _tag: "GetMemoryQuery";
  readonly includeFact: boolean;
  readonly memoryId: MemoryId;
}

export interface ListMemoriesQuery {
  readonly _tag: "ListMemoriesQuery";
  readonly includeFact: boolean;
  readonly filters: MemorySearchFilters;
  readonly limit: number;
  readonly cursor: MemoryListCursor | null;
  readonly queryHash: string;
}

export interface SearchMemoriesQuery {
  readonly _tag: "SearchMemoriesQuery";
  readonly includeFact: boolean;
  readonly mode: "fts";
  readonly text: string;
  readonly filters: MemorySearchFilters;
  readonly limit: number;
  readonly cursor: MemorySearchCursor | null;
  readonly queryHash: string;
}

export interface ListMemoryVersionsQuery {
  readonly _tag: "ListMemoryVersionsQuery";
  readonly memoryId: MemoryId;
  readonly limit: number;
  readonly beforeVersion: number | null;
}

export interface ListMemoryConflictsQuery {
  readonly _tag: "ListMemoryConflictsQuery";
  readonly memoryId: MemoryId | null;
  readonly status: MemoryConflictStatus | null;
  readonly scope: MemoryScope | null;
  readonly conversationId: ConversationId | null;
  readonly limit: number;
  readonly cursor: MemoryConflictCursor | null;
  readonly queryHash: string;
}

export interface MemoryDetailSnapshot {
  readonly record: MemoryRecordAggregate;
  readonly latestSources: readonly MemorySourceView[];
  readonly openConflict: MemoryConflictView | null;
}

export interface ListMemoriesSnapshot {
  readonly records: readonly MemoryRecordAggregate[];
  readonly hasMore: boolean;
  readonly nextCursor: string | null;
}

export interface MemorySearchHit {
  readonly record: MemoryRecordAggregate;
  readonly rank: number;
}

export interface MemorySearchPage {
  readonly hits: readonly MemorySearchHit[];
  readonly nextCursor: string | null;
}

export interface ListMemoryVersionsSnapshot {
  readonly versions: readonly MemoryVersionView[];
  readonly hasMore: boolean;
  readonly nextBeforeVersion: number | null;
}

export interface ListMemoryConflictsSnapshot {
  readonly conflicts: readonly MemoryConflictView[];
  readonly hasMore: boolean;
  readonly nextCursor: string | null;
}

export function computeMemorySearchQueryHash(input: {
  readonly text: string;
  readonly filters: MemorySearchFilters;
}): string {
  const payload = JSON.stringify({
    v: 1,
    op: "search",
    text: input.text,
    scope: input.filters.scope,
    conversationId: input.filters.conversationId,
    kinds:
      input.filters.kinds === null
        ? null
        : [...input.filters.kinds].sort(compareAscii),
    statuses: [...input.filters.statuses].sort(compareAscii),
    tags:
      input.filters.tags === null
        ? null
        : [...input.filters.tags].sort(compareAscii),
    knowledgeDomains:
      input.filters.knowledgeDomains === null
        ? null
        : [...input.filters.knowledgeDomains].sort(compareAscii),
  });
  return computeSha256Hex(Buffer.from(payload, "utf8"));
}

export function computeMemoryListQueryHash(
  filters: MemorySearchFilters,
): string {
  const payload = JSON.stringify({
    v: 1,
    op: "list",
    scope: filters.scope,
    conversationId: filters.conversationId,
    kinds:
      filters.kinds === null ? null : [...filters.kinds].sort(compareAscii),
    statuses: [...filters.statuses].sort(compareAscii),
    tags: filters.tags === null ? null : [...filters.tags].sort(compareAscii),
    knowledgeDomains:
      filters.knowledgeDomains === null
        ? null
        : [...filters.knowledgeDomains].sort(compareAscii),
  });
  return computeSha256Hex(Buffer.from(payload, "utf8"));
}

export function computeMemoryConflictListQueryHash(input: {
  readonly memoryId: MemoryId | null;
  readonly status: MemoryConflictStatus | null;
  readonly scope: MemoryScope | null;
  readonly conversationId: ConversationId | null;
}): string {
  const payload = JSON.stringify({
    v: 1,
    op: "conflicts",
    memoryId: input.memoryId,
    status: input.status,
    scope: input.scope,
    conversationId: input.conversationId,
  });
  return computeSha256Hex(Buffer.from(payload, "utf8"));
}

export function encodeMemorySearchCursor(cursor: MemorySearchCursor): string {
  return Buffer.from(
    JSON.stringify({
      v: 1,
      r: cursor.rankText,
      u: cursor.updatedAtText,
      i: cursor.id,
      h: cursor.queryHash,
    }),
    "utf8",
  ).toString("base64url");
}

export function decodeMemorySearchCursor(
  raw: string,
  expectedQueryHash: string,
): Result<MemorySearchCursor, string> {
  if (!CURSOR_BASE64URL_PATTERN.test(raw)) {
    return { ok: false, error: "cursor does not match query" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
  } catch {
    return { ok: false, error: "cursor does not match query" };
  }
  if (!isPlainRecord(parsed)) {
    return { ok: false, error: "cursor does not match query" };
  }
  const keys = Object.keys(parsed);
  if (keys.length !== 5) {
    return { ok: false, error: "cursor does not match query" };
  }
  const v = parsed.v;
  const r = parsed.r;
  const u = parsed.u;
  const i = parsed.i;
  const h = parsed.h;
  if (
    v !== 1 ||
    typeof r !== "string" ||
    typeof u !== "string" ||
    typeof i !== "string" ||
    typeof h !== "string"
  ) {
    return { ok: false, error: "cursor does not match query" };
  }
  if (!REAL_RANK_PATTERN.test(r)) {
    return { ok: false, error: "cursor does not match query" };
  }
  const float32 = Math.fround(Number(r));
  if (!Number.isFinite(float32) || (r !== "0" && float32 === 0)) {
    return { ok: false, error: "cursor does not match query" };
  }
  if (!isValidMicrosecondIsoUtc(u)) {
    return { ok: false, error: "cursor does not match query" };
  }
  const parsedId = parseMemoryId(i);
  if (!parsedId.ok || parsedId.value !== i) {
    return { ok: false, error: "cursor does not match query" };
  }
  if (h !== expectedQueryHash) {
    return { ok: false, error: "cursor does not match query" };
  }
  return {
    ok: true,
    value: {
      rankText: r,
      updatedAtText: u,
      id: parsedId.value,
      queryHash: h,
    },
  };
}

export function encodeMemoryListCursor(cursor: MemoryListCursor): string {
  return Buffer.from(
    JSON.stringify({
      v: 1,
      u: cursor.updatedAtText,
      i: cursor.id,
      h: cursor.queryHash,
    }),
    "utf8",
  ).toString("base64url");
}

export function decodeMemoryListCursor(
  raw: string,
  expectedQueryHash: string,
): Result<MemoryListCursor, string> {
  if (!CURSOR_BASE64URL_PATTERN.test(raw)) {
    return { ok: false, error: "cursor does not match query" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
  } catch {
    return { ok: false, error: "cursor does not match query" };
  }
  if (!isPlainRecord(parsed) || Object.keys(parsed).length !== 4) {
    return { ok: false, error: "cursor does not match query" };
  }
  const v = parsed.v;
  const u = parsed.u;
  const i = parsed.i;
  const h = parsed.h;
  if (
    v !== 1 ||
    typeof u !== "string" ||
    typeof i !== "string" ||
    typeof h !== "string"
  ) {
    return { ok: false, error: "cursor does not match query" };
  }
  if (!isValidMicrosecondIsoUtc(u)) {
    return { ok: false, error: "cursor does not match query" };
  }
  const parsedId = parseMemoryId(i);
  if (!parsedId.ok || parsedId.value !== i) {
    return { ok: false, error: "cursor does not match query" };
  }
  if (h !== expectedQueryHash) {
    return { ok: false, error: "cursor does not match query" };
  }
  return {
    ok: true,
    value: {
      updatedAtText: u,
      id: parsedId.value,
      queryHash: h,
    },
  };
}

export function encodeMemoryConflictCursor(
  cursor: MemoryConflictCursor,
): string {
  return Buffer.from(
    JSON.stringify({
      v: 1,
      c: cursor.createdAtText,
      i: cursor.id,
      h: cursor.queryHash,
    }),
    "utf8",
  ).toString("base64url");
}

export function decodeMemoryConflictCursor(
  raw: string,
  expectedQueryHash: string,
): Result<MemoryConflictCursor, string> {
  if (!CURSOR_BASE64URL_PATTERN.test(raw)) {
    return { ok: false, error: "cursor does not match query" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
  } catch {
    return { ok: false, error: "cursor does not match query" };
  }
  if (!isPlainRecord(parsed) || Object.keys(parsed).length !== 4) {
    return { ok: false, error: "cursor does not match query" };
  }
  const v = parsed.v;
  const c = parsed.c;
  const i = parsed.i;
  const h = parsed.h;
  if (
    v !== 1 ||
    typeof c !== "string" ||
    typeof i !== "string" ||
    typeof h !== "string"
  ) {
    return { ok: false, error: "cursor does not match query" };
  }
  if (!isValidMicrosecondIsoUtc(c)) {
    return { ok: false, error: "cursor does not match query" };
  }
  const parsedId = parseMemoryConflictId(i);
  if (!parsedId.ok || parsedId.value !== i) {
    return { ok: false, error: "cursor does not match query" };
  }
  if (h !== expectedQueryHash) {
    return { ok: false, error: "cursor does not match query" };
  }
  return {
    ok: true,
    value: {
      createdAtText: c,
      id: parsedId.value,
      queryHash: h,
    },
  };
}

function hasControlOrWhitespace(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return /\s/.test(value);
}

export function countUnicodeCodePoints(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        i += 1;
      }
    }
    count += 1;
  }
  return count;
}

export function truncateUnicodeCodePoints(text: string, max: number): string {
  if (max <= 0) return "";
  let count = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    const isPair =
      code >= 0xd800 &&
      code <= 0xdbff &&
      i + 1 < text.length &&
      text.charCodeAt(i + 1) >= 0xdc00 &&
      text.charCodeAt(i + 1) <= 0xdfff;
    count += 1;
    if (isPair) {
      i += 1;
    }
    if (count >= max) {
      return i + 1 >= text.length ? text : text.slice(0, i + 1).trim();
    }
  }
  return text;
}

export function normalizeMemorySearchKey(text: string): string {
  return text
    .normalize("NFD")
    .toLowerCase()
    .replace(/i\u0307+/g, "i")
    .replace(/\u03C2/g, "\u03C3")
    .normalize("NFC");
}

export function validateMemorySourceUrl(raw: string): Result<string, string> {
  if (!isWellFormedUnicode(raw)) {
    return {
      ok: false,
      error: "source url must contain well-formed Unicode",
    };
  }
  const codePoints = countUnicodeCodePoints(raw);
  if (codePoints < 9 || codePoints > MAX_MEMORY_SOURCE_URL_LENGTH) {
    return {
      ok: false,
      error: `source url must be between 9 and ${MAX_MEMORY_SOURCE_URL_LENGTH} characters`,
    };
  }
  if (!raw.startsWith("https://") || hasControlOrWhitespace(raw)) {
    return {
      ok: false,
      error: "source url must be an https URL without whitespace",
    };
  }
  const rest = raw.slice("https://".length);
  const authority = rest.split(/[/?#]/, 1)[0] ?? "";
  if (authority.length < 1 || authority.includes("@")) {
    return {
      ok: false,
      error: "source url must have a host without userinfo",
    };
  }
  try {
    const parsed = new URL(raw);
    if (
      parsed.protocol !== "https:" ||
      parsed.username.length > 0 ||
      parsed.password.length > 0
    ) {
      return {
        ok: false,
        error: "source url must be an https URL without userinfo",
      };
    }
  } catch {
    return { ok: false, error: "invalid source url" };
  }
  return { ok: true, value: raw };
}

export function validateMemoryIdempotencyKey(
  raw: string,
): Result<IdempotencyKey, string> {
  const key = parseIdempotencyKey(raw);
  if (!key.ok) return key;
  if (key.value.startsWith("extract:")) {
    return {
      ok: false,
      error: 'idempotencyKey must not start with "extract:"',
    };
  }
  return key;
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

function parseSourceRefs(
  rawSources: readonly MemorySourceRefInput[],
  issues: string[],
): readonly MemorySourceRef[] {
  if (rawSources.length > MAX_MEMORY_SOURCES) {
    issues.push(`sources cannot exceed ${MAX_MEMORY_SOURCES} items`);
    return [];
  }
  const out: MemorySourceRef[] = [];
  for (const src of rawSources) {
    switch (src.kind) {
      case "message": {
        const parsed = parseMessageId(src.messageId);
        if (!parsed.ok) issues.push("invalid message source messageId");
        else out.push({ kind: "message", messageId: parsed.value });
        break;
      }
      case "artefact_version": {
        const parsed = parseArtefactVersionId(src.artefactVersionId);
        if (!parsed.ok)
          issues.push("invalid artefact_version source artefactVersionId");
        else
          out.push({
            kind: "artefact_version",
            artefactVersionId: parsed.value,
          });
        break;
      }
      case "knowledge_request": {
        const parsed = parseKnowledgeRequestId(src.knowledgeRequestId);
        if (!parsed.ok)
          issues.push("invalid knowledge_request source knowledgeRequestId");
        else
          out.push({
            kind: "knowledge_request",
            knowledgeRequestId: parsed.value,
          });
        break;
      }
      case "url": {
        const parsed = validateMemorySourceUrl(src.url);
        if (!parsed.ok) issues.push(parsed.error);
        else out.push({ kind: "url", url: parsed.value });
        break;
      }
      default: {
        const unhandled: never = src;
        return unhandled;
      }
    }
  }
  return out;
}

function parseContentFields(
  input: {
    readonly title: string;
    readonly summary?: string | null | undefined;
    readonly body?: string | null | undefined;
    readonly tags?: readonly string[] | undefined;
    readonly knowledgeDomains?: readonly string[] | undefined;
  },
  issues: string[],
): MemoryContent {
  const title = normalizeTrimmedText(
    input.title,
    "title",
    MAX_MEMORY_TITLE_CODE_POINTS,
    issues,
  );
  const summary =
    input.summary !== undefined && input.summary !== null
      ? normalizeTrimmedText(
          input.summary,
          "summary",
          MAX_MEMORY_SUMMARY_CODE_POINTS,
          issues,
        )
      : null;
  const body =
    input.body !== undefined && input.body !== null
      ? normalizeTrimmedText(
          input.body,
          "body",
          MAX_MEMORY_BODY_CODE_POINTS,
          issues,
        )
      : null;

  let tags: readonly string[] = [];
  if (input.tags !== undefined) {
    const normalized = normalizeTags(input.tags, MAX_MEMORY_TAGS, "tags");
    if (!normalized.ok) issues.push(normalized.error);
    else tags = normalized.value;
  }

  let knowledgeDomains: readonly string[] = [];
  if (input.knowledgeDomains !== undefined) {
    const normalized = normalizeTags(
      input.knowledgeDomains,
      MAX_MEMORY_KNOWLEDGE_DOMAINS,
      "knowledgeDomains",
    );
    if (!normalized.ok) issues.push(normalized.error);
    else knowledgeDomains = normalized.value;
  }

  return { title, summary, body, tags, knowledgeDomains };
}

function parseUniqueFilterList<T extends string>(
  raw: readonly T[] | undefined,
  max: number,
  field: string,
  issues: string[],
): readonly [T, ...T[]] | null {
  if (raw === undefined) return null;
  if (raw.length < 1 || raw.length > max) {
    issues.push(`${field} must contain between 1 and ${max} entries`);
    return null;
  }
  const seen = new Set<T>();
  for (const item of raw) {
    if (seen.has(item)) {
      issues.push(`${field} must contain unique entries`);
      return null;
    }
    seen.add(item);
  }
  const first = raw[0];
  if (first === undefined) {
    issues.push(`${field} must not be empty`);
    return null;
  }
  return [first, ...raw.slice(1)];
}

function parseUniqueLabelFilterList(
  raw: readonly string[] | undefined,
  max: number,
  field: string,
  issues: string[],
): readonly [string, ...string[]] | null {
  if (raw === undefined) return null;
  if (raw.length < 1 || raw.length > max) {
    issues.push(`${field} must contain between 1 and ${max} entries`);
    return null;
  }
  const normalized = normalizeTags(raw, max, field);
  if (!normalized.ok) {
    issues.push(normalized.error);
    return null;
  }
  if (normalized.value.length !== raw.length) {
    issues.push(`${field} must contain unique entries`);
    return null;
  }
  for (let idx = 0; idx < raw.length; idx += 1) {
    const item = raw[idx];
    if (item === undefined || item !== item.trim().toLowerCase()) {
      issues.push(`${field} entries must be canonical lowercase labels`);
      return null;
    }
  }
  const first = normalized.value[0];
  if (first === undefined) {
    issues.push(`${field} must not be empty`);
    return null;
  }
  return [first, ...normalized.value.slice(1)];
}

function parseMemoryFilters(
  input: {
    readonly scope?: MemoryScope | undefined;
    readonly conversationId?: string | undefined;
    readonly kinds?: readonly MemoryKind[] | undefined;
    readonly statuses?: readonly MemoryStatus[] | undefined;
    readonly tags?: readonly string[] | undefined;
    readonly knowledgeDomains?: readonly string[] | undefined;
  },
  issues: string[],
): MemorySearchFilters {
  let conversationId: ConversationId | null = null;
  if (input.conversationId !== undefined) {
    const parsed = parseConversationId(input.conversationId);
    if (!parsed.ok) issues.push("invalid conversationId");
    else conversationId = parsed.value;
  }
  if (
    conversationId !== null &&
    input.scope !== undefined &&
    input.scope !== "conversation"
  ) {
    issues.push(
      "conversationId is only allowed when scope is conversation or omitted",
    );
  }
  const kinds = parseUniqueFilterList(
    input.kinds,
    MEMORY_KIND_VALUES.length,
    "kinds",
    issues,
  );
  const parsedStatuses = parseUniqueFilterList(
    input.statuses,
    MEMORY_STATUS_VALUES.length,
    "statuses",
    issues,
  );
  const statuses: readonly [MemoryStatus, ...MemoryStatus[]] =
    parsedStatuses ?? ["active", "disputed"];
  const tags = parseUniqueLabelFilterList(
    input.tags,
    MAX_MEMORY_TAGS,
    "tags",
    issues,
  );
  const knowledgeDomains = parseUniqueLabelFilterList(
    input.knowledgeDomains,
    MAX_MEMORY_KNOWLEDGE_DOMAINS,
    "knowledgeDomains",
    issues,
  );

  return {
    scope: input.scope ?? null,
    conversationId,
    kinds,
    statuses,
    tags,
    knowledgeDomains,
  };
}

export function parseCreateMemoryCommand(
  input: CreateMemoryInput,
): Effect.Effect<CreateMemoryCommand, InvalidInput> {
  const issues: string[] = [];
  const key = validateMemoryIdempotencyKey(input.idempotencyKey);
  if (!key.ok) issues.push(key.error);

  let scope: MemoryScopeInput | null = null;
  switch (input.scope) {
    case "personal":
      if (input.conversationId !== undefined) {
        issues.push("conversationId must be omitted for personal scope");
      } else {
        scope = { _tag: "personal" };
      }
      break;
    case "workspace":
      if (input.conversationId !== undefined) {
        issues.push("conversationId must be omitted for workspace scope");
      } else {
        scope = { _tag: "workspace" };
      }
      break;
    case "conversation":
      if (input.conversationId === undefined) {
        issues.push("conversationId is required for conversation scope");
      } else {
        const conv = parseConversationId(input.conversationId);
        if (!conv.ok) issues.push("invalid conversationId");
        else scope = { _tag: "conversation", conversationId: conv.value };
      }
      break;
    default: {
      const unhandled: never = input.scope;
      return unhandled;
    }
  }

  const content = parseContentFields(input, issues);
  const sources =
    input.sources !== undefined ? parseSourceRefs(input.sources, issues) : [];

  let replacesMemoryId: MemoryId | null = null;
  if (input.replacesMemoryId !== undefined) {
    const parsed = parseMemoryId(input.replacesMemoryId);
    if (!parsed.ok) issues.push("invalid replacesMemoryId");
    else replacesMemoryId = parsed.value;
  }

  if (!key.ok || scope === null || issues.length > 0) {
    return Effect.fail(
      new InvalidInput({
        reason: issues[0] ?? "invalid create memory input",
        issues,
      }),
    );
  }

  return Effect.succeed({
    _tag: "CreateMemoryCommand",
    scope,
    kind: input.kind,
    requestedStatus: input.requestedStatus ?? "active",
    content,
    sources,
    replacesMemoryId,
    idempotencyKey: key.value,
  });
}

export function parseGetMemoryQuery(
  input: GetMemoryInput,
): Effect.Effect<GetMemoryQuery, InvalidInput> {
  const parsed = parseMemoryId(input.memoryId);
  if (!parsed.ok) {
    return Effect.fail(
      new InvalidInput({
        reason: "invalid memoryId",
        issues: ["invalid memoryId"],
      }),
    );
  }
  return Effect.succeed({
    _tag: "GetMemoryQuery",
    includeFact: input.includeFact ?? false,
    memoryId: parsed.value,
  });
}

export function parseListMemoriesQuery(
  input: ListMemoriesInput,
): Effect.Effect<ListMemoriesQuery, InvalidInput> {
  const issues: string[] = [];
  const filters = parseMemoryFilters(input, issues);
  const limit = input.limit ?? DEFAULT_MEMORY_LIST_LIMIT;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_MEMORY_LIST_LIMIT
  ) {
    issues.push(`limit must be between 1 and ${MAX_MEMORY_LIST_LIMIT}`);
  }
  const queryHash = computeMemoryListQueryHash(filters);
  let cursor: MemoryListCursor | null = null;
  if (input.cursor !== undefined) {
    const decoded = decodeMemoryListCursor(input.cursor, queryHash);
    if (!decoded.ok) issues.push(decoded.error);
    else cursor = decoded.value;
  }
  if (issues.length > 0) {
    return Effect.fail(
      new InvalidInput({
        reason: issues[0] ?? "invalid list memories query",
        issues,
      }),
    );
  }
  return Effect.succeed({
    _tag: "ListMemoriesQuery",
    includeFact: input.includeFact ?? false,
    filters,
    limit,
    cursor,
    queryHash,
  });
}

export function parseSearchMemoriesQuery(
  input: MemorySearchInput,
): Effect.Effect<SearchMemoriesQuery, InvalidInput> {
  const issues: string[] = [];
  const text = normalizeTrimmedText(
    input.text,
    "text",
    MAX_MEMORY_SEARCH_QUERY_CODE_POINTS,
    issues,
  );
  const filters = parseMemoryFilters(input, issues);
  const limit = input.limit ?? DEFAULT_MEMORY_SEARCH_LIMIT;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_MEMORY_SEARCH_LIMIT
  ) {
    issues.push(`limit must be between 1 and ${MAX_MEMORY_SEARCH_LIMIT}`);
  }
  const queryHash = computeMemorySearchQueryHash({ text, filters });
  let cursor: MemorySearchCursor | null = null;
  if (input.cursor !== undefined) {
    const decoded = decodeMemorySearchCursor(input.cursor, queryHash);
    if (!decoded.ok) issues.push(decoded.error);
    else cursor = decoded.value;
  }
  if (issues.length > 0) {
    return Effect.fail(
      new InvalidInput({
        reason: issues[0] ?? "invalid search memories query",
        issues,
      }),
    );
  }
  return Effect.succeed({
    _tag: "SearchMemoriesQuery",
    includeFact: input.includeFact ?? false,
    mode: "fts",
    text,
    filters,
    limit,
    cursor,
    queryHash,
  });
}

function validatePositiveVersion(
  version: number,
  field: string,
  issues: string[],
): number {
  if (!Number.isSafeInteger(version) || version < 1 || version > MAX_INT4) {
    issues.push(`${field} must be a positive integer`);
  }
  return version;
}

export function parseUpdateMemoryCommand(
  input: UpdateMemoryInput,
): Effect.Effect<
  Extract<TransitionMemoryCommand, { readonly _tag: "UpdateMemoryCommand" }>,
  InvalidInput
> {
  const issues: string[] = [];
  const memoryId = parseMemoryId(input.memoryId);
  if (!memoryId.ok) issues.push("invalid memoryId");
  const expectedVersion = validatePositiveVersion(
    input.expectedVersion,
    "expectedVersion",
    issues,
  );
  const key = validateMemoryIdempotencyKey(input.idempotencyKey);
  if (!key.ok) issues.push(key.error);
  const content = parseContentFields(input, issues);
  const sources =
    input.sources !== undefined && input.sources !== null
      ? parseSourceRefs(input.sources, issues)
      : null;
  const changeReason =
    input.changeReason !== undefined
      ? normalizeTrimmedText(
          input.changeReason,
          "changeReason",
          MAX_MEMORY_NOTE_CODE_POINTS,
          issues,
        )
      : null;

  if (!memoryId.ok || !key.ok || issues.length > 0) {
    return Effect.fail(
      new InvalidInput({
        reason: issues[0] ?? "invalid update memory input",
        issues,
      }),
    );
  }
  return Effect.succeed({
    _tag: "UpdateMemoryCommand",
    memoryId: memoryId.value,
    expectedVersion,
    content,
    sources,
    changeReason,
    idempotencyKey: key.value,
  });
}

export function parseConfirmMemoryCommand(
  input: ConfirmMemoryInput,
): Effect.Effect<
  Extract<TransitionMemoryCommand, { readonly _tag: "ConfirmMemoryCommand" }>,
  InvalidInput
> {
  const issues: string[] = [];
  const memoryId = parseMemoryId(input.memoryId);
  if (!memoryId.ok) issues.push("invalid memoryId");
  const expectedVersion = validatePositiveVersion(
    input.expectedVersion,
    "expectedVersion",
    issues,
  );
  let expectedReplacedVersion: number | null = null;
  if (
    input.expectedReplacedVersion !== undefined &&
    input.expectedReplacedVersion !== null
  ) {
    expectedReplacedVersion = validatePositiveVersion(
      input.expectedReplacedVersion,
      "expectedReplacedVersion",
      issues,
    );
  }
  const key = validateMemoryIdempotencyKey(input.idempotencyKey);
  if (!key.ok) issues.push(key.error);
  const note =
    input.note !== undefined
      ? normalizeTrimmedText(
          input.note,
          "note",
          MAX_MEMORY_NOTE_CODE_POINTS,
          issues,
        )
      : null;

  if (!memoryId.ok || !key.ok || issues.length > 0) {
    return Effect.fail(
      new InvalidInput({
        reason: issues[0] ?? "invalid confirm memory input",
        issues,
      }),
    );
  }
  return Effect.succeed({
    _tag: "ConfirmMemoryCommand",
    memoryId: memoryId.value,
    expectedVersion,
    expectedReplacedVersion,
    note,
    idempotencyKey: key.value,
  });
}

export function parseRejectMemoryCommand(
  input: RejectMemoryInput,
): Effect.Effect<
  Extract<TransitionMemoryCommand, { readonly _tag: "RejectMemoryCommand" }>,
  InvalidInput
> {
  const issues: string[] = [];
  const memoryId = parseMemoryId(input.memoryId);
  if (!memoryId.ok) issues.push("invalid memoryId");
  const expectedVersion = validatePositiveVersion(
    input.expectedVersion,
    "expectedVersion",
    issues,
  );
  const key = validateMemoryIdempotencyKey(input.idempotencyKey);
  if (!key.ok) issues.push(key.error);
  const note =
    input.note !== undefined
      ? normalizeTrimmedText(
          input.note,
          "note",
          MAX_MEMORY_NOTE_CODE_POINTS,
          issues,
        )
      : null;

  if (!memoryId.ok || !key.ok || issues.length > 0) {
    return Effect.fail(
      new InvalidInput({
        reason: issues[0] ?? "invalid reject memory input",
        issues,
      }),
    );
  }
  return Effect.succeed({
    _tag: "RejectMemoryCommand",
    memoryId: memoryId.value,
    expectedVersion,
    note,
    idempotencyKey: key.value,
  });
}

export function parseDisputeMemoryCommand(
  input: DisputeMemoryInput,
): Effect.Effect<
  Extract<TransitionMemoryCommand, { readonly _tag: "DisputeMemoryCommand" }>,
  InvalidInput
> {
  const issues: string[] = [];
  const memoryId = parseMemoryId(input.memoryId);
  if (!memoryId.ok) issues.push("invalid memoryId");
  const expectedVersion = validatePositiveVersion(
    input.expectedVersion,
    "expectedVersion",
    issues,
  );
  const key = validateMemoryIdempotencyKey(input.idempotencyKey);
  if (!key.ok) issues.push(key.error);
  const reason = normalizeTrimmedText(
    input.reason,
    "reason",
    MAX_MEMORY_CONFLICT_REASON_CODE_POINTS,
    issues,
  );
  const claim =
    input.claim !== undefined
      ? normalizeTrimmedText(
          input.claim,
          "claim",
          MAX_MEMORY_CONFLICT_CLAIM_CODE_POINTS,
          issues,
        )
      : null;
  let conflictingMemoryId: MemoryId | null = null;
  if (input.conflictingMemoryId !== undefined) {
    const parsed = parseMemoryId(input.conflictingMemoryId);
    if (!parsed.ok) issues.push("invalid conflictingMemoryId");
    else conflictingMemoryId = parsed.value;
  }

  if (!memoryId.ok || !key.ok || issues.length > 0) {
    return Effect.fail(
      new InvalidInput({
        reason: issues[0] ?? "invalid dispute memory input",
        issues,
      }),
    );
  }
  return Effect.succeed({
    _tag: "DisputeMemoryCommand",
    memoryId: memoryId.value,
    expectedVersion,
    reason,
    claim,
    conflictingMemoryId,
    idempotencyKey: key.value,
  });
}

export function parseResolveMemoryCommand(
  input: ResolveMemoryInput,
): Effect.Effect<
  Extract<TransitionMemoryCommand, { readonly _tag: "ResolveMemoryCommand" }>,
  InvalidInput
> {
  const issues: string[] = [];
  const memoryId = parseMemoryId(input.memoryId);
  if (!memoryId.ok) issues.push("invalid memoryId");
  const expectedVersion = validatePositiveVersion(
    input.expectedVersion,
    "expectedVersion",
    issues,
  );
  const key = validateMemoryIdempotencyKey(input.idempotencyKey);
  if (!key.ok) issues.push(key.error);
  const note =
    input.note !== undefined
      ? normalizeTrimmedText(
          input.note,
          "note",
          MAX_MEMORY_NOTE_CODE_POINTS,
          issues,
        )
      : null;

  let resolution:
    | { readonly _tag: "kept" }
    | {
        readonly _tag: "updated";
        readonly content: MemoryContent;
        readonly sources: readonly MemorySourceRef[] | null;
      };

  switch (input.resolution) {
    case "kept": {
      if (
        input.title !== undefined ||
        input.summary !== undefined ||
        input.body !== undefined ||
        input.tags !== undefined ||
        input.knowledgeDomains !== undefined ||
        input.sources !== undefined
      ) {
        issues.push(
          "content fields and sources must be omitted when resolution is kept",
        );
      }
      resolution = { _tag: "kept" };
      break;
    }
    case "updated": {
      if (input.title === undefined) {
        issues.push("title is required when resolution is updated");
        resolution = { _tag: "kept" };
      } else {
        const content = parseContentFields(
          {
            title: input.title,
            summary: input.summary,
            body: input.body,
            tags: input.tags,
            knowledgeDomains: input.knowledgeDomains,
          },
          issues,
        );
        const sources =
          input.sources !== undefined && input.sources !== null
            ? parseSourceRefs(input.sources, issues)
            : null;
        resolution = { _tag: "updated", content, sources };
      }
      break;
    }
    default: {
      const unhandled: never = input.resolution;
      return unhandled;
    }
  }

  if (!memoryId.ok || !key.ok || issues.length > 0) {
    return Effect.fail(
      new InvalidInput({
        reason: issues[0] ?? "invalid resolve memory input",
        issues,
      }),
    );
  }
  return Effect.succeed({
    _tag: "ResolveMemoryCommand",
    memoryId: memoryId.value,
    expectedVersion,
    resolution,
    note,
    idempotencyKey: key.value,
  });
}

export function parseSupersedeMemoryCommand(
  input: SupersedeMemoryInput,
): Effect.Effect<
  Extract<TransitionMemoryCommand, { readonly _tag: "SupersedeMemoryCommand" }>,
  InvalidInput
> {
  const issues: string[] = [];
  const memoryId = parseMemoryId(input.memoryId);
  if (!memoryId.ok) issues.push("invalid memoryId");
  const expectedVersion = validatePositiveVersion(
    input.expectedVersion,
    "expectedVersion",
    issues,
  );
  const replacementMemoryId = parseMemoryId(input.replacementMemoryId);
  if (!replacementMemoryId.ok) issues.push("invalid replacementMemoryId");
  const key = validateMemoryIdempotencyKey(input.idempotencyKey);
  if (!key.ok) issues.push(key.error);
  const note =
    input.note !== undefined
      ? normalizeTrimmedText(
          input.note,
          "note",
          MAX_MEMORY_NOTE_CODE_POINTS,
          issues,
        )
      : null;

  if (!memoryId.ok || !replacementMemoryId.ok || !key.ok || issues.length > 0) {
    return Effect.fail(
      new InvalidInput({
        reason: issues[0] ?? "invalid supersede memory input",
        issues,
      }),
    );
  }
  return Effect.succeed({
    _tag: "SupersedeMemoryCommand",
    memoryId: memoryId.value,
    expectedVersion,
    replacementMemoryId: replacementMemoryId.value,
    note,
    idempotencyKey: key.value,
  });
}

export function parseArchiveMemoryCommand(
  input: ArchiveMemoryInput,
): Effect.Effect<
  Extract<TransitionMemoryCommand, { readonly _tag: "ArchiveMemoryCommand" }>,
  InvalidInput
> {
  const issues: string[] = [];
  const memoryId = parseMemoryId(input.memoryId);
  if (!memoryId.ok) issues.push("invalid memoryId");
  const expectedVersion = validatePositiveVersion(
    input.expectedVersion,
    "expectedVersion",
    issues,
  );
  const key = validateMemoryIdempotencyKey(input.idempotencyKey);
  if (!key.ok) issues.push(key.error);
  const note =
    input.note !== undefined
      ? normalizeTrimmedText(
          input.note,
          "note",
          MAX_MEMORY_NOTE_CODE_POINTS,
          issues,
        )
      : null;

  if (!memoryId.ok || !key.ok || issues.length > 0) {
    return Effect.fail(
      new InvalidInput({
        reason: issues[0] ?? "invalid archive memory input",
        issues,
      }),
    );
  }
  return Effect.succeed({
    _tag: "ArchiveMemoryCommand",
    memoryId: memoryId.value,
    expectedVersion,
    note,
    idempotencyKey: key.value,
  });
}

export function parseListMemoryVersionsQuery(
  input: ListMemoryVersionsInput,
): Effect.Effect<ListMemoryVersionsQuery, InvalidInput> {
  const issues: string[] = [];
  const memoryId = parseMemoryId(input.memoryId);
  if (!memoryId.ok) issues.push("invalid memoryId");
  const limit = input.limit ?? DEFAULT_MEMORY_VERSIONS_LIMIT;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_MEMORY_VERSIONS_LIMIT
  ) {
    issues.push(`limit must be between 1 and ${MAX_MEMORY_VERSIONS_LIMIT}`);
  }
  let beforeVersion: number | null = null;
  if (input.beforeVersion !== undefined) {
    beforeVersion = validatePositiveVersion(
      input.beforeVersion,
      "beforeVersion",
      issues,
    );
  }
  if (!memoryId.ok || issues.length > 0) {
    return Effect.fail(
      new InvalidInput({
        reason: issues[0] ?? "invalid list memory versions query",
        issues,
      }),
    );
  }
  return Effect.succeed({
    _tag: "ListMemoryVersionsQuery",
    memoryId: memoryId.value,
    limit,
    beforeVersion,
  });
}

export function parseListMemoryConflictsQuery(
  input: ListMemoryConflictsInput,
): Effect.Effect<ListMemoryConflictsQuery, InvalidInput> {
  const issues: string[] = [];
  let memoryId: MemoryId | null = null;
  if (input.memoryId !== undefined) {
    const parsed = parseMemoryId(input.memoryId);
    if (!parsed.ok) issues.push("invalid memoryId");
    else memoryId = parsed.value;
  }
  let conversationId: ConversationId | null = null;
  if (input.conversationId !== undefined) {
    const parsed = parseConversationId(input.conversationId);
    if (!parsed.ok) issues.push("invalid conversationId");
    else conversationId = parsed.value;
  }
  if (
    conversationId !== null &&
    input.scope !== undefined &&
    input.scope !== "conversation"
  ) {
    issues.push(
      "conversationId is only allowed when scope is conversation or omitted",
    );
  }
  const limit = input.limit ?? DEFAULT_MEMORY_CONFLICTS_LIMIT;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_MEMORY_CONFLICTS_LIMIT
  ) {
    issues.push(`limit must be between 1 and ${MAX_MEMORY_CONFLICTS_LIMIT}`);
  }
  const status = input.status ?? null;
  const scope = input.scope ?? null;
  const queryHash = computeMemoryConflictListQueryHash({
    memoryId,
    status,
    scope,
    conversationId,
  });
  let cursor: MemoryConflictCursor | null = null;
  if (input.cursor !== undefined) {
    const decoded = decodeMemoryConflictCursor(input.cursor, queryHash);
    if (!decoded.ok) issues.push(decoded.error);
    else cursor = decoded.value;
  }
  if (issues.length > 0) {
    return Effect.fail(
      new InvalidInput({
        reason: issues[0] ?? "invalid list memory conflicts query",
        issues,
      }),
    );
  }
  return Effect.succeed({
    _tag: "ListMemoryConflictsQuery",
    memoryId,
    status,
    scope,
    conversationId,
    limit,
    cursor,
    queryHash,
  });
}

export function parseExtractMemoriesCommand(
  input: ExtractMemoriesInput,
): Effect.Effect<ExtractMemoriesCommand, InvalidInput> {
  const issues: string[] = [];
  const conversationId = parseConversationId(input.conversationId);
  if (!conversationId.ok) issues.push("invalid conversationId");
  const key = validateMemoryIdempotencyKey(input.idempotencyKey);
  if (!key.ok) issues.push(key.error);

  const parsedIds: MessageId[] = [];
  const seen = new Set<MessageId>();
  if (
    input.messageIds.length < 1 ||
    input.messageIds.length > MAX_MEMORY_EXTRACT_MESSAGES
  ) {
    issues.push(
      `messageIds must contain between 1 and ${MAX_MEMORY_EXTRACT_MESSAGES} entries`,
    );
  } else {
    for (const rawId of input.messageIds) {
      const parsed = parseMessageId(rawId);
      if (!parsed.ok) {
        issues.push("invalid messageId in messageIds");
        continue;
      }
      if (seen.has(parsed.value)) {
        issues.push("duplicate messageId in messageIds");
        continue;
      }
      seen.add(parsed.value);
      parsedIds.push(parsed.value);
    }
  }

  const firstId = parsedIds[0];
  if (
    !conversationId.ok ||
    !key.ok ||
    firstId === undefined ||
    issues.length > 0
  ) {
    return Effect.fail(
      new InvalidInput({
        reason: issues[0] ?? "invalid extract memories input",
        issues,
      }),
    );
  }
  return Effect.succeed({
    _tag: "ExtractMemoriesCommand",
    conversationId: conversationId.value,
    scope: input.scope,
    messageIds: [firstId, ...parsedIds.slice(1)],
    idempotencyKey: key.value,
  });
}

function anchorToWireFields(anchor: MemoryAnchor): {
  readonly scope: MemoryScope;
  readonly conversationId: ConversationId | null;
  readonly ownerParticipantId: ParticipantId | null;
} {
  switch (anchor._tag) {
    case "personal":
      return {
        scope: "personal",
        conversationId: null,
        ownerParticipantId: anchor.ownerParticipantId,
      };
    case "conversation":
      return {
        scope: "conversation",
        conversationId: anchor.conversationId,
        ownerParticipantId: null,
      };
    case "workspace":
      return {
        scope: "workspace",
        conversationId: null,
        ownerParticipantId: null,
      };
    default: {
      const unhandled: never = anchor;
      return unhandled;
    }
  }
}

export function toMemoryRecordWireRecord(
  record: MemoryRecordAggregate,
): MemoryRecordWire {
  const anchorFields = anchorToWireFields(record.anchor);
  return {
    id: record.id,
    workspaceId: record.workspaceId,
    scope: anchorFields.scope,
    conversationId: anchorFields.conversationId,
    ownerParticipantId: anchorFields.ownerParticipantId,
    kind: record.kind,
    status: record.status,
    origin: record.origin,
    currentVersion: record.currentVersion,
    title: record.content.title,
    summary: record.content.summary,
    body: record.content.body,
    tags: [...record.content.tags],
    knowledgeDomains: [...record.content.knowledgeDomains],
    replacesMemoryId: record.replacesMemoryId,
    supersededByMemoryId: record.supersededByMemoryId,
    confirmedByParticipantId: record.confirmedByParticipantId,
    confirmedAt:
      record.confirmedAt === null ? null : record.confirmedAt.toISOString(),
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    terminalAt:
      record.terminalAt === null ? null : record.terminalAt.toISOString(),
    ...(record.fact === undefined
      ? {}
      : { fact: toFactStateWireRecord(record.fact) }),
  };
}

export function toMemoryVersionSnapshotWireRecord(
  snapshot: MemoryVersionSnapshot,
): MemoryVersionSnapshotWire {
  const anchorFields = anchorToWireFields(snapshot.anchor);
  return {
    id: snapshot.id,
    workspaceId: snapshot.workspaceId,
    scope: anchorFields.scope,
    conversationId: anchorFields.conversationId,
    ownerParticipantId: anchorFields.ownerParticipantId,
    kind: snapshot.kind,
    origin: snapshot.origin,
    replacesMemoryId: snapshot.replacesMemoryId,
    recordCreatedAt: snapshot.recordCreatedAt,
    version: snapshot.version,
    status: snapshot.status,
    title: snapshot.content.title,
    summary: snapshot.content.summary,
    body: snapshot.content.body,
    tags: [...snapshot.content.tags],
    knowledgeDomains: [...snapshot.content.knowledgeDomains],
    confirmedByParticipantId: snapshot.confirmedByParticipantId,
    confirmedAt: snapshot.confirmedAt,
    supersededByMemoryId: snapshot.supersededByMemoryId,
    authorParticipantId: snapshot.authorParticipantId,
    versionCreatedAt: snapshot.versionCreatedAt,
  };
}

export function toMemoryWriteWireRecord(
  result: MemoryWriteResult,
): MemoryWriteResponse {
  return {
    record: toMemoryVersionSnapshotWireRecord(result.record),
    replaced:
      result.replaced === null
        ? null
        : toMemoryVersionSnapshotWireRecord(result.replaced),
    replayed: result.replayed,
  };
}

export function toMemoryVersionViewWireRecord(
  view: MemoryVersionView,
): MemoryVersionViewWire {
  return {
    memoryId: view.memoryId,
    version: view.version,
    fromStatus: view.fromStatus,
    action: view.action,
    status: view.status,
    title: view.content.title,
    summary: view.content.summary,
    body: view.content.body,
    tags: [...view.content.tags],
    knowledgeDomains: [...view.content.knowledgeDomains],
    confirmedByParticipantId: view.confirmedByParticipantId,
    confirmedAt: view.confirmedAt,
    authorParticipantId: view.authorParticipantId,
    authorKind: view.authorKind,
    changeReason: view.changeReason,
    relatedMemoryId: view.relatedMemoryId,
    sources: [...view.sources],
    createdAt: view.createdAt,
  };
}

export function toMemoryConflictWireRecord(
  conflict: MemoryConflictView,
): MemoryConflictWire {
  return {
    id: conflict.id,
    workspaceId: conflict.workspaceId,
    memoryId: conflict.memoryId,
    scope: conflict.scope,
    kind: conflict.kind,
    conflictingMemoryId: conflict.conflictingMemoryId,
    reason: conflict.reason,
    claim: conflict.claim,
    status: conflict.status,
    openedVersion: conflict.openedVersion,
    openedAction: conflict.openedAction,
    raisedByParticipantId: conflict.raisedByParticipantId,
    resolutionVersion: conflict.resolutionVersion,
    resolutionAction: conflict.resolutionAction,
    resolvedByParticipantId: conflict.resolvedByParticipantId,
    resolutionNote: conflict.resolutionNote,
    createdAt: conflict.createdAt.toISOString(),
    resolvedAt:
      conflict.resolvedAt === null ? null : conflict.resolvedAt.toISOString(),
  };
}

export function toGetMemoryWireRecord(
  detail: MemoryDetailSnapshot,
): GetMemoryResponse {
  return {
    record: toMemoryRecordWireRecord(detail.record),
    latestSources: [...detail.latestSources],
    openConflict:
      detail.openConflict === null
        ? null
        : toMemoryConflictWireRecord(detail.openConflict),
  };
}

export function toListMemoriesWireRecord(
  list: ListMemoriesSnapshot,
): ListMemoriesResponse {
  return {
    records: list.records.map(toMemoryRecordWireRecord),
    hasMore: list.hasMore,
    nextCursor: list.nextCursor,
  };
}

export function toSearchMemoriesWireRecord(
  page: MemorySearchPage,
): MemorySearchResponse {
  return {
    hits: page.hits.map((hit) => ({
      record: toMemoryRecordWireRecord(hit.record),
      rank: hit.rank,
    })),
    hasMore: page.nextCursor !== null,
    nextCursor: page.nextCursor,
  };
}

export function toListMemoryVersionsWireRecord(
  list: ListMemoryVersionsSnapshot,
): ListMemoryVersionsResponse {
  return {
    versions: list.versions.map(toMemoryVersionViewWireRecord),
    hasMore: list.hasMore,
    nextBeforeVersion: list.nextBeforeVersion,
  };
}

export function toListMemoryConflictsWireRecord(
  list: ListMemoryConflictsSnapshot,
): ListMemoryConflictsResponse {
  return {
    conflicts: list.conflicts.map(toMemoryConflictWireRecord),
    hasMore: list.hasMore,
    nextCursor: list.nextCursor,
  };
}

export type AiPromptOperation =
  "memory.extract_candidates" | "memory.detect_conflicts";

export interface AiUsage {
  readonly operation: AiPromptOperation;
  readonly promptVersion: number;
  readonly promptSha256: string;
  readonly provider: string;
  readonly model: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly latencyMs: number;
}

export type AiStepReport =
  | { readonly _tag: "Completed"; readonly usage: AiUsage }
  | {
      readonly _tag: "FellBack";
      readonly errorCode: AiFailureCode;
      readonly usage: AiUsage;
    };

export type ConflictDetectionReport =
  AiStepReport | { readonly _tag: "NotRun" };

export interface ExtractMemoriesResult {
  readonly records: readonly MemoryVersionSnapshot[];
  readonly extraction: AiStepReport;
  readonly conflictDetection: ConflictDetectionReport;
  readonly replayed: boolean;
}

function toAiStepReportWire(report: AiStepReport): AiStepReportWire {
  switch (report._tag) {
    case "Completed":
      return { status: "completed", usage: report.usage };
    case "FellBack":
      return {
        status: "fell_back",
        errorCode: report.errorCode,
        usage: report.usage,
      };
    default: {
      const unhandled: never = report;
      return unhandled;
    }
  }
}

export function toExtractMemoriesWireRecord(
  result: ExtractMemoriesResult,
): ExtractMemoriesResponse {
  const conflictDetection: ConflictDetectionReportWire =
    result.conflictDetection._tag === "NotRun"
      ? { status: "not_run" }
      : toAiStepReportWire(result.conflictDetection);
  return {
    records: result.records.map(toMemoryVersionSnapshotWireRecord),
    extraction: toAiStepReportWire(result.extraction),
    conflictDetection,
    replayed: result.replayed,
  };
}
