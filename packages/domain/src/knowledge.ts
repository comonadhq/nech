import type { QuotaExceeded } from "./billing";
import type { PolicyBudgetExceeded } from "./governance";
import {
  parseConversationId,
  parseIdempotencyKey,
  parseKnowledgeRequestId,
  parseParticipantId,
  type ArtefactId,
  type ArtefactVersionId,
  type ConversationId,
  type IdempotencyKey,
  type KnowledgeRequestId,
  type MemoryId,
  type KnowledgeResponseId,
  type MessageId,
  type OutboxId,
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
  KNOWLEDGE_ACTION_VALUES,
  KNOWLEDGE_OUTCOME_VALUES,
  KNOWLEDGE_STATUS_VALUES,
  KnowledgeActionSchema,
  KnowledgeOutcomeSchema,
  KnowledgeStatusSchema,
  HELD_TEXT_PLACE,
  TOOK_THE_PLACE,
  MAX_INT4,
  OutputEncodingFailure,
  SequenceStringSchema,
  StorageUnavailable,
  TagSchema,
  Unauthenticated,
  UuidStringSchema,
  type KnowledgeAction,
  type KnowledgeOutcome,
  type KnowledgeStatus,
} from "./messaging";
import {
  SimilarFactWireSchema,
  toSimilarFactWireRecord,
  type SimilarFact,
} from "./memory";
import { MAX_KNOWLEDGE_DOMAINS, normalizeTags } from "./participant-profiles";
import { InvalidTransition } from "./requests";

export {
  KNOWLEDGE_ACTION_VALUES,
  KNOWLEDGE_OUTCOME_VALUES,
  KNOWLEDGE_STATUS_VALUES,
  KnowledgeActionSchema,
  KnowledgeOutcomeSchema,
  KnowledgeStatusSchema,
  type KnowledgeAction,
  type KnowledgeOutcome,
  type KnowledgeStatus,
};

export const MIN_KNOWLEDGE_TTL_SECONDS = 60;
export const PERSON_DECISIONS = ["sent", "changed", "refused"] as const;
export type PersonDecision = (typeof PERSON_DECISIONS)[number];

export const MAX_KNOWLEDGE_TTL_SECONDS = 604_800;
export const EARLIER_DEFAULT_KNOWLEDGE_TTL_SECONDS = 86_400;
export const DEFAULT_KNOWLEDGE_TTL_SECONDS = MAX_KNOWLEDGE_TTL_SECONDS;
export const MAX_KNOWLEDGE_QUESTION_CODE_POINTS = 4_000;
export const MAX_KNOWLEDGE_PURPOSE_CODE_POINTS = 1_000;
export const MAX_KNOWLEDGE_ANSWER_CODE_POINTS = 12_000;
export const MAX_KNOWLEDGE_NOTE_CODE_POINTS = 2_000;
export const MAX_KNOWLEDGE_SOURCES = 20;
export const MAX_KNOWLEDGE_UNCERTAINTIES = 10;
export const MAX_KNOWLEDGE_UNCERTAINTY_CODE_POINTS = 500;
export const MAX_KNOWLEDGE_SOURCE_URL_LENGTH = 2_048;
export const MAX_KNOWLEDGE_AS_OF_FUTURE_SKEW_MS = 5 * 60 * 1_000;
export const DEFAULT_KNOWLEDGE_LIST_LIMIT = 50;
export const MAX_KNOWLEDGE_LIST_LIMIT = 100;
export const KNOWLEDGE_SWEEP_PAGE_SIZE = 200;
export const KNOWLEDGE_SWEEP_BUDGET_MS = 45_000;

export const KNOWLEDGE_TERMINAL_STATUSES = [
  "responded",
  "cancelled",
  "expired",
] as const;
export type TerminalKnowledgeStatus =
  (typeof KNOWLEDGE_TERMINAL_STATUSES)[number];

export const KNOWLEDGE_SUBSTANTIVE_OUTCOMES = ["answered", "partial"] as const;
export type SubstantiveKnowledgeOutcome =
  (typeof KNOWLEDGE_SUBSTANTIVE_OUTCOMES)[number];

export const KNOWLEDGE_WITHHELD_OUTCOMES = [
  "unknown",
  "restricted",
  "declined",
] as const;
export type WithheldKnowledgeOutcome =
  (typeof KNOWLEDGE_WITHHELD_OUTCOMES)[number];

export const KNOWLEDGE_PERSISTENCE_PREFERENCE_VALUES = [
  "none",
  "thread",
  "personal",
  "shared",
] as const;
export const KnowledgePersistencePreferenceSchema = Schema.Literals([
  ...KNOWLEDGE_PERSISTENCE_PREFERENCE_VALUES,
]);
export type KnowledgePersistencePreference =
  (typeof KNOWLEDGE_PERSISTENCE_PREFERENCE_VALUES)[number];

export const KNOWLEDGE_REDACTION_REASON_VALUES = [
  "access_lost",
  "deleted",
  "revoked",
  "quarantined",
] as const;
export const KnowledgeRedactionReasonSchema = Schema.Literals([
  ...KNOWLEDGE_REDACTION_REASON_VALUES,
]);
export type KnowledgeRedactionReason =
  (typeof KNOWLEDGE_REDACTION_REASON_VALUES)[number];

export const KNOWLEDGE_ACTOR_ROLE_VALUES = [
  "requester",
  "recipient",
  "system",
] as const;
export type KnowledgeActorRole = (typeof KNOWLEDGE_ACTOR_ROLE_VALUES)[number];

export const KNOWLEDGE_TRANSITION_ACTION_VALUES = [
  "answer",
  "cancel",
  "expire",
] as const;
export type KnowledgeTransitionAction =
  (typeof KNOWLEDGE_TRANSITION_ACTION_VALUES)[number];

export const KNOWLEDGE_EXPIRY_TRIGGER_VALUES = ["lazy", "sweep"] as const;
export const KnowledgeExpiryTriggerSchema = Schema.Literals([
  ...KNOWLEDGE_EXPIRY_TRIGGER_VALUES,
]);
export type KnowledgeExpiryTrigger =
  (typeof KNOWLEDGE_EXPIRY_TRIGGER_VALUES)[number];

export const KNOWLEDGE_LIST_ROLE_VALUES = [
  "requester",
  "recipient",
  "any",
] as const;
export const KnowledgeListRoleSchema = Schema.Literals([
  ...KNOWLEDGE_LIST_ROLE_VALUES,
]);
export type KnowledgeListRole = (typeof KNOWLEDGE_LIST_ROLE_VALUES)[number];

export const KNOWLEDGE_LIST_STATUS_FILTER_VALUES = [
  ...KNOWLEDGE_STATUS_VALUES,
  "terminal",
] as const;
export const KnowledgeListStatusFilterSchema = Schema.Literals([
  ...KNOWLEDGE_LIST_STATUS_FILTER_VALUES,
]);
export type KnowledgeListStatusFilter =
  (typeof KNOWLEDGE_LIST_STATUS_FILTER_VALUES)[number];

export interface KnowledgeRequestAggregate {
  readonly id: KnowledgeRequestId;
  readonly workspaceId: WorkspaceId;
  readonly conversationId: ConversationId;
  readonly requesterParticipantId: ParticipantId;
  readonly recipientParticipantId: ParticipantId;
  readonly question: string;
  readonly purpose: string;
  readonly domains: readonly string[];
  readonly sourcesRequested: boolean;
  readonly followUpAllowed: boolean;
  readonly persistencePreference: KnowledgePersistencePreference;
  readonly status: KnowledgeStatus;
  readonly expiryTrigger: KnowledgeExpiryTrigger | null;
  readonly originMessageId: MessageId | null;
  readonly correlationId: string;
  readonly expiresAt: Date;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly terminalAt: Date | null;
}

export interface KnowledgeTransitionCheck {
  readonly fromStatus: KnowledgeStatus;
  readonly action: KnowledgeTransitionAction;
  readonly actorRole: KnowledgeActorRole;
}

export type KnowledgeTransitionVerdict =
  | {
      readonly allowed: true;
      readonly toStatus: KnowledgeStatus;
      readonly messageKind: "knowledge_request" | "knowledge_response" | null;
    }
  | {
      readonly allowed: false;
      readonly errorCode: "forbidden_actor" | "invalid_transition";
    };

export function isKnowledgeTerminal(status: KnowledgeStatus): boolean {
  switch (status) {
    case "responded":
    case "cancelled":
    case "expired":
      return true;
    case "open":
      return false;
    default: {
      const unhandled: never = status;
      return unhandled;
    }
  }
}

export function isKnowledgeOverdue(
  status: KnowledgeStatus,
  expiresAt: Date,
  now: Date,
): boolean {
  return status === "open" && expiresAt.getTime() <= now.getTime();
}

export function nextKnowledgeState(
  check: KnowledgeTransitionCheck,
): KnowledgeTransitionVerdict {
  const { fromStatus, action, actorRole } = check;
  switch (action) {
    case "answer":
      if (actorRole !== "recipient") {
        return { allowed: false, errorCode: "forbidden_actor" };
      }
      break;
    case "cancel":
      if (actorRole !== "requester") {
        return { allowed: false, errorCode: "forbidden_actor" };
      }
      break;
    case "expire":
      if (actorRole !== "system") {
        return { allowed: false, errorCode: "forbidden_actor" };
      }
      break;
    default: {
      const unhandledAction: never = action;
      return unhandledAction;
    }
  }

  switch (fromStatus) {
    case "open": {
      switch (action) {
        case "answer":
          return {
            allowed: true,
            toStatus: "responded",
            messageKind: "knowledge_response",
          };
        case "cancel":
          return {
            allowed: true,
            toStatus: "cancelled",
            messageKind: "knowledge_request",
          };
        case "expire":
          return {
            allowed: true,
            toStatus: "expired",
            messageKind: null,
          };
        default: {
          const unhandledOpen: never = action;
          return unhandledOpen;
        }
      }
    }
    case "responded":
    case "cancelled":
    case "expired":
      return { allowed: false, errorCode: "invalid_transition" };
    default: {
      const unhandledStatus: never = fromStatus;
      return unhandledStatus;
    }
  }
}

export class KnowledgeRequestUnavailable extends Data.TaggedError(
  "KnowledgeRequestUnavailable",
)<{
  readonly reason: string;
}> {}

export class KnowledgeRequestExpired extends Data.TaggedError(
  "KnowledgeRequestExpired",
)<{
  readonly reason: string;
}> {}

export type KnowledgeOperationFailure =
  | QuotaExceeded
  | InvalidInput
  | Unauthenticated
  | Forbidden
  | ConversationUnavailable
  | KnowledgeRequestUnavailable
  | KnowledgeRequestExpired
  | InvalidTransition
  | PolicyBudgetExceeded
  | IdempotencyConflict
  | Conflict
  | OutputEncodingFailure
  | StorageUnavailable;

const NonNegativeIntSchema = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(MAX_INT4),
);

const NON_BLANK_PATTERN = /^\s*\S[\s\S]*$/;

function hasControlChar(value: string): boolean {
  for (let idx = 0; idx < value.length; idx += 1) {
    const code = value.charCodeAt(idx);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function nonBlankStringSchema(maxCodePoints: number) {
  return Schema.String.check(
    Schema.isMinCodePoints(1),
    Schema.isMaxCodePoints(maxCodePoints),
    Schema.isPattern(NON_BLANK_PATTERN, {
      toJsonSchema: () => ({ pattern: "^\\s*\\S[\\s\\S]*$" }),
    }),
  );
}

export function isValidKnowledgeSourceUrl(raw: string): boolean {
  if (
    raw.length < 9 ||
    raw.length > MAX_KNOWLEDGE_SOURCE_URL_LENGTH ||
    hasControlChar(raw) ||
    !/^https:\/\//i.test(raw)
  ) {
    return false;
  }
  try {
    const parsed = new URL(raw);
    return (
      parsed.protocol === "https:" &&
      parsed.hostname.length > 0 &&
      parsed.username === "" &&
      parsed.password === ""
    );
  } catch {
    return false;
  }
}

const KnowledgeSourceUrlSchema = Schema.String.check(
  Schema.isMinLength(9),
  Schema.isMaxLength(MAX_KNOWLEDGE_SOURCE_URL_LENGTH),
  Schema.makeFilter(isValidKnowledgeSourceUrl, {
    description: "valid https URL without userinfo or control characters",
    toJsonSchema: () => ({ format: "uri" }),
  }),
);

export const KnowledgeMessageSourceRefSchema = Schema.Struct({
  kind: Schema.Literal("message"),
  messageId: UuidStringSchema,
});

export const KnowledgeArtefactVersionSourceRefSchema = Schema.Struct({
  kind: Schema.Literal("artefact_version"),
  artefactVersionId: UuidStringSchema,
});

export const KnowledgeUrlSourceRefSchema = Schema.Struct({
  kind: Schema.Literal("url"),
  url: KnowledgeSourceUrlSchema,
});

export const KnowledgeSourceRefSchema = Schema.Union([
  KnowledgeMessageSourceRefSchema,
  KnowledgeArtefactVersionSourceRefSchema,
  KnowledgeUrlSourceRefSchema,
]);
export type KnowledgeSourceRef = Schema.Schema.Type<
  typeof KnowledgeSourceRefSchema
>;

const Sha256HexSchema = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{64}$/, {
    toJsonSchema: () => ({ pattern: "^[0-9a-f]{64}$" }),
  }),
);

export const VisibleMessageKnowledgeSourceViewSchema = Schema.Struct({
  index: NonNegativeIntSchema,
  redacted: Schema.Literal(false),
  kind: Schema.Literal("message"),
  messageId: UuidStringSchema,
  conversationId: UuidStringSchema,
  senderParticipantId: UuidStringSchema,
  postedAt: IsoUtcTimestampSchema,
});

export const VisibleArtefactKnowledgeSourceViewSchema = Schema.Struct({
  index: NonNegativeIntSchema,
  redacted: Schema.Literal(false),
  kind: Schema.Literal("artefact_version"),
  artefactId: UuidStringSchema,
  artefactVersionId: UuidStringSchema,
  versionNumber: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(1),
    Schema.isLessThanOrEqualTo(MAX_INT4),
  ),
  conversationId: UuidStringSchema,
  filename: Schema.String,
  detectedMimeType: Schema.String,
  sizeBytes: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(1),
    Schema.isLessThanOrEqualTo(104_857_600),
  ),
  sha256: Sha256HexSchema,
});

export const VisibleUrlKnowledgeSourceViewSchema = Schema.Struct({
  index: NonNegativeIntSchema,
  redacted: Schema.Literal(false),
  kind: Schema.Literal("url"),
  url: KnowledgeSourceUrlSchema,
  verified: Schema.Literal(false),
});

export const RedactedKnowledgeSourceViewSchema = Schema.Struct({
  index: NonNegativeIntSchema,
  redacted: Schema.Literal(true),
  reason: KnowledgeRedactionReasonSchema,
});

export const KnowledgeSourceViewSchema = Schema.Union([
  VisibleMessageKnowledgeSourceViewSchema,
  VisibleArtefactKnowledgeSourceViewSchema,
  VisibleUrlKnowledgeSourceViewSchema,
  RedactedKnowledgeSourceViewSchema,
]);
export type KnowledgeSourceView = Schema.Schema.Type<
  typeof KnowledgeSourceViewSchema
>;

export type KnowledgeSourceProbe =
  | {
      readonly kind: "message";
      readonly index: number;
      readonly hasAccess: boolean;
      readonly defect: "deleted" | null;
      readonly visible: {
        readonly messageId: MessageId;
        readonly conversationId: ConversationId;
        readonly senderParticipantId: ParticipantId;
        readonly postedAt: Date;
      } | null;
    }
  | {
      readonly kind: "artefact_version";
      readonly index: number;
      readonly hasAccess: boolean;
      readonly defect: "revoked" | "quarantined" | null;
      readonly visible: {
        readonly artefactId: ArtefactId;
        readonly artefactVersionId: ArtefactVersionId;
        readonly versionNumber: number;
        readonly conversationId: ConversationId;
        readonly filename: string;
        readonly detectedMimeType: string;
        readonly sizeBytes: number;
        readonly sha256: string;
      } | null;
    }
  | {
      readonly kind: "url";
      readonly index: number;
      readonly url: string;
    };

export function redactKnowledgeSources(
  probes: readonly KnowledgeSourceProbe[],
): readonly KnowledgeSourceView[] {
  return probes.map((probe): KnowledgeSourceView => {
    switch (probe.kind) {
      case "url":
        return {
          index: probe.index,
          redacted: false,
          kind: "url",
          url: probe.url,
          verified: false,
        };
      case "message": {
        if (!probe.hasAccess) {
          return {
            index: probe.index,
            redacted: true,
            reason: "access_lost",
          };
        }
        if (probe.defect !== null) {
          return {
            index: probe.index,
            redacted: true,
            reason: probe.defect,
          };
        }
        if (probe.visible === null) {
          return {
            index: probe.index,
            redacted: true,
            reason: "access_lost",
          };
        }
        return {
          index: probe.index,
          redacted: false,
          kind: "message",
          messageId: probe.visible.messageId,
          conversationId: probe.visible.conversationId,
          senderParticipantId: probe.visible.senderParticipantId,
          postedAt: probe.visible.postedAt.toISOString(),
        };
      }
      case "artefact_version": {
        if (!probe.hasAccess) {
          return {
            index: probe.index,
            redacted: true,
            reason: "access_lost",
          };
        }
        if (probe.defect !== null) {
          return {
            index: probe.index,
            redacted: true,
            reason: probe.defect,
          };
        }
        if (probe.visible === null) {
          return {
            index: probe.index,
            redacted: true,
            reason: "access_lost",
          };
        }
        return {
          index: probe.index,
          redacted: false,
          kind: "artefact_version",
          artefactId: probe.visible.artefactId,
          artefactVersionId: probe.visible.artefactVersionId,
          versionNumber: probe.visible.versionNumber,
          conversationId: probe.visible.conversationId,
          filename: probe.visible.filename,
          detectedMimeType: probe.visible.detectedMimeType,
          sizeBytes: probe.visible.sizeBytes,
          sha256: probe.visible.sha256,
        };
      }
      default: {
        const unhandled: never = probe;
        return unhandled;
      }
    }
  });
}

const KnowledgeIdempotencyKeySchema = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(256),
  Schema.isPattern(NON_BLANK_PATTERN, {
    toJsonSchema: () => ({ pattern: "^\\s*\\S[\\s\\S]*$" }),
  }),
);

const KnowledgeTtlSecondsSchema = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(MIN_KNOWLEDGE_TTL_SECONDS),
  Schema.isLessThanOrEqualTo(MAX_KNOWLEDGE_TTL_SECONDS),
);

export const KnowledgeResponseWireSchema = Schema.Struct({
  id: UuidStringSchema,
  responderParticipantId: UuidStringSchema,
  outcome: KnowledgeOutcomeSchema,
  answer: Schema.NullOr(Schema.String),
  note: Schema.NullOr(Schema.String),
  sources: Schema.Array(KnowledgeSourceViewSchema),
  uncertainties: Schema.Array(Schema.String),
  asOfAt: Schema.NullOr(IsoUtcTimestampSchema),
  messageId: UuidStringSchema,
  createdAt: IsoUtcTimestampSchema,
  personDecision: Schema.optionalKey(
    Schema.Struct({
      decision: Schema.Literals(PERSON_DECISIONS),
      displayName: Schema.NullOr(Schema.String),
    }),
  ),
  laterReplyMessageId: Schema.optionalKey(UuidStringSchema),
});

export const KnowledgeRequestSummarySchema = Schema.Struct({
  id: UuidStringSchema,
  conversationId: UuidStringSchema,
  requesterParticipantId: UuidStringSchema,
  recipientParticipantId: UuidStringSchema,
  question: Schema.String,
  purpose: Schema.String,
  domains: Schema.Array(TagSchema),
  sourcesRequested: Schema.Boolean,
  followUpAllowed: Schema.Boolean,
  persistencePreference: KnowledgePersistencePreferenceSchema,
  status: KnowledgeStatusSchema,
  expiryTrigger: Schema.NullOr(KnowledgeExpiryTriggerSchema),
  originMessageId: Schema.NullOr(UuidStringSchema),
  correlationId: UuidStringSchema,
  expiresAt: IsoUtcTimestampSchema,
  overdue: Schema.Boolean,
  createdAt: IsoUtcTimestampSchema,
  updatedAt: IsoUtcTimestampSchema,
  terminalAt: Schema.NullOr(IsoUtcTimestampSchema),
  responseOutcome: Schema.NullOr(KnowledgeOutcomeSchema),
  waitsForPerson: Schema.optionalKey(Schema.Literal(true)),
  similarFacts: Schema.optionalKey(Schema.Array(SimilarFactWireSchema)),
});

export const KnowledgeRequestDetailSchema = Schema.Struct({
  request: KnowledgeRequestSummarySchema,
  response: Schema.NullOr(KnowledgeResponseWireSchema),
  citedFacts: Schema.optionalKey(Schema.Array(SimilarFactWireSchema)),
  nextStep: Schema.optionalKey(Schema.String),
});

export const AskKnowledgeInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  recipientParticipantId: UuidStringSchema,
  question: nonBlankStringSchema(MAX_KNOWLEDGE_QUESTION_CODE_POINTS),
  purpose: nonBlankStringSchema(MAX_KNOWLEDGE_PURPOSE_CODE_POINTS),
  domains: Schema.optionalKey(
    Schema.Array(Schema.String).check(
      Schema.isMaxLength(MAX_KNOWLEDGE_DOMAINS * 2),
    ),
  ),
  sourcesRequested: Schema.optionalKey(Schema.Boolean),
  followUpAllowed: Schema.optionalKey(Schema.Boolean),
  persistencePreference: Schema.optionalKey(
    KnowledgePersistencePreferenceSchema,
  ),
  expiresInSeconds: Schema.optionalKey(KnowledgeTtlSecondsSchema),
  idempotencyKey: KnowledgeIdempotencyKeySchema,
});

export const AskKnowledgeResponseSchema = Schema.Struct({
  request: KnowledgeRequestSummarySchema,
  messageId: UuidStringSchema,
  sequence: SequenceStringSchema,
  replayed: Schema.Boolean,
  nextStep: Schema.optionalKey(Schema.String),
});

export const ListKnowledgeRequestsInputSchema = Schema.Struct({
  role: Schema.optionalKey(KnowledgeListRoleSchema),
  status: Schema.optionalKey(KnowledgeListStatusFilterSchema),
  conversationId: Schema.optionalKey(UuidStringSchema),
  cursor: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)),
  ),
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_KNOWLEDGE_LIST_LIMIT),
    ),
  ),
});

export const ListKnowledgeRequestsResponseSchema = Schema.Struct({
  requests: Schema.Array(KnowledgeRequestSummarySchema),
  hasMore: Schema.Boolean,
  nextCursor: Schema.NullOr(Schema.String),
  nextStep: Schema.optionalKey(Schema.String),
});

export const GetKnowledgeRequestInputSchema = Schema.Struct({
  includeFact: Schema.optionalKey(Schema.Boolean),
  includeLaterReply: Schema.optionalKey(Schema.Boolean),
  knowledgeRequestId: UuidStringSchema,
});

export const GetKnowledgeRequestResponseSchema = KnowledgeRequestDetailSchema;

export const SubstantiveAnswerKnowledgeInputSchema = Schema.Struct({
  knowledgeRequestId: UuidStringSchema,
  outcome: Schema.Literals([...KNOWLEDGE_SUBSTANTIVE_OUTCOMES]),
  answer: nonBlankStringSchema(MAX_KNOWLEDGE_ANSWER_CODE_POINTS),
  note: Schema.optionalKey(
    nonBlankStringSchema(MAX_KNOWLEDGE_NOTE_CODE_POINTS),
  ),
  sources: Schema.optionalKey(
    Schema.Array(KnowledgeSourceRefSchema).check(
      Schema.isMaxLength(MAX_KNOWLEDGE_SOURCES),
    ),
  ),
  uncertainties: Schema.optionalKey(
    Schema.Array(
      nonBlankStringSchema(MAX_KNOWLEDGE_UNCERTAINTY_CODE_POINTS),
    ).check(Schema.isMaxLength(MAX_KNOWLEDGE_UNCERTAINTIES)),
  ),
  asOfAt: Schema.optionalKey(IsoUtcTimestampSchema),
  idempotencyKey: KnowledgeIdempotencyKeySchema,
});

export const WithheldAnswerKnowledgeInputSchema = Schema.Struct({
  knowledgeRequestId: UuidStringSchema,
  outcome: Schema.Literals([...KNOWLEDGE_WITHHELD_OUTCOMES]),
  idempotencyKey: KnowledgeIdempotencyKeySchema,
});

export const AnswerKnowledgeInputSchema = Schema.Union([
  SubstantiveAnswerKnowledgeInputSchema,
  WithheldAnswerKnowledgeInputSchema,
]);

export const AnswerKnowledgeResponseSchema = Schema.Struct({
  knowledgeRequestId: UuidStringSchema,
  responseId: Schema.NullOr(UuidStringSchema),
  status: KnowledgeStatusSchema,
  outcome: KnowledgeOutcomeSchema,
  messageId: Schema.NullOr(UuidStringSchema),
  sequence: Schema.NullOr(SequenceStringSchema),
  asOfAt: Schema.NullOr(IsoUtcTimestampSchema),
  createdAt: IsoUtcTimestampSchema,
  replayed: Schema.Boolean,
  waitsForPerson: Schema.optionalKey(Schema.Literal(true)),
  keptFact: Schema.optionalKey(
    Schema.Struct({
      memoryId: UuidStringSchema,
      endsAt: Schema.NullOr(IsoUtcTimestampSchema),
    }),
  ),
  similarFacts: Schema.optionalKey(Schema.Array(SimilarFactWireSchema)),
  nextStep: Schema.optionalKey(Schema.String),
});

export const CancelKnowledgeRequestInputSchema = Schema.Struct({
  knowledgeRequestId: UuidStringSchema,
});

export const CancelKnowledgeRequestResponseSchema = Schema.Struct({
  knowledgeRequestId: UuidStringSchema,
  status: KnowledgeStatusSchema,
  messageId: Schema.NullOr(UuidStringSchema),
  sequence: Schema.NullOr(SequenceStringSchema),
  terminalAt: IsoUtcTimestampSchema,
  replayed: Schema.Boolean,
});

export type KnowledgeResponseWire = Schema.Schema.Type<
  typeof KnowledgeResponseWireSchema
>;
export type KnowledgeRequestSummaryWire = Schema.Schema.Type<
  typeof KnowledgeRequestSummarySchema
>;
export type KnowledgeRequestDetailWire = Schema.Schema.Type<
  typeof KnowledgeRequestDetailSchema
>;
export type AskKnowledgeInput = Schema.Schema.Type<
  typeof AskKnowledgeInputSchema
>;
export type AskKnowledgeResponse = Schema.Schema.Type<
  typeof AskKnowledgeResponseSchema
>;
export type ListKnowledgeRequestsInput = Schema.Schema.Type<
  typeof ListKnowledgeRequestsInputSchema
>;
export type ListKnowledgeRequestsResponse = Schema.Schema.Type<
  typeof ListKnowledgeRequestsResponseSchema
>;
export type GetKnowledgeRequestInput = Schema.Schema.Type<
  typeof GetKnowledgeRequestInputSchema
>;
export type GetKnowledgeRequestResponse = Schema.Schema.Type<
  typeof GetKnowledgeRequestResponseSchema
>;
export type SubstantiveAnswerKnowledgeInput = Schema.Schema.Type<
  typeof SubstantiveAnswerKnowledgeInputSchema
>;
export type WithheldAnswerKnowledgeInput = Schema.Schema.Type<
  typeof WithheldAnswerKnowledgeInputSchema
>;
export type AnswerKnowledgeInput = Schema.Schema.Type<
  typeof AnswerKnowledgeInputSchema
>;
export type AnswerKnowledgeResponse = Schema.Schema.Type<
  typeof AnswerKnowledgeResponseSchema
>;
export type CancelKnowledgeRequestInput = Schema.Schema.Type<
  typeof CancelKnowledgeRequestInputSchema
>;
export type CancelKnowledgeRequestResponse = Schema.Schema.Type<
  typeof CancelKnowledgeRequestResponseSchema
>;

export interface KnowledgeListCursor {
  readonly createdAt: string;
  readonly id: KnowledgeRequestId;
}

const BASE64URL_CURSOR_PATTERN = /^[A-Za-z0-9_-]{1,512}$/;
const ISO_UTC_TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?Z$/;

function isValidIsoUtcTimestamp(value: string): boolean {
  const match = ISO_UTC_TIMESTAMP_PATTERN.exec(value);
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

function isPlainObject(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function encodeKnowledgeListCursor(cursor: KnowledgeListCursor): string {
  return Buffer.from(
    JSON.stringify({ createdAt: cursor.createdAt, id: cursor.id }),
    "utf8",
  ).toString("base64url");
}

export function decodeKnowledgeListCursor(
  raw: string,
): Result<KnowledgeListCursor, string> {
  if (!BASE64URL_CURSOR_PATTERN.test(raw)) {
    return { ok: false, error: "invalid knowledge list cursor" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
  } catch {
    return { ok: false, error: "invalid knowledge list cursor" };
  }
  if (!isPlainObject(parsed) || Object.keys(parsed).length !== 2) {
    return { ok: false, error: "invalid knowledge list cursor" };
  }
  const rawCreatedAt = parsed.createdAt;
  const rawId = parsed.id;
  if (
    typeof rawCreatedAt !== "string" ||
    !isValidIsoUtcTimestamp(rawCreatedAt) ||
    typeof rawId !== "string"
  ) {
    return { ok: false, error: "invalid knowledge list cursor" };
  }
  const id = parseKnowledgeRequestId(rawId);
  if (!id.ok) {
    return { ok: false, error: "invalid knowledge list cursor" };
  }
  return { ok: true, value: { createdAt: rawCreatedAt, id: id.value } };
}

export interface AskKnowledgeCommand {
  readonly _tag: "AskKnowledgeCommand";
  readonly conversationId: ConversationId;
  readonly recipientParticipantId: ParticipantId;
  readonly question: string;
  readonly purpose: string;
  readonly domains: readonly string[];
  readonly sourcesRequested: boolean;
  readonly followUpAllowed: boolean;
  readonly persistencePreference: KnowledgePersistencePreference;
  readonly expiresInSeconds: number;
  readonly hasUsualTime: boolean;
  readonly idempotencyKey: IdempotencyKey;
}

export interface ListKnowledgeRequestsQuery {
  readonly _tag: "ListKnowledgeRequestsQuery";
  readonly role: KnowledgeListRole;
  readonly status: KnowledgeListStatusFilter | undefined;
  readonly conversationId: ConversationId | undefined;
  readonly cursor: KnowledgeListCursor | undefined;
  readonly limit: number;
}

export interface GetKnowledgeRequestQuery {
  readonly _tag: "GetKnowledgeRequestQuery";
  readonly includeFact: boolean;
  readonly includeLaterReply: boolean;
  readonly knowledgeRequestId: KnowledgeRequestId;
}

export interface AnswerKnowledgeCommand {
  readonly _tag: "AnswerKnowledgeCommand";
  readonly knowledgeRequestId: KnowledgeRequestId;
  readonly outcome: KnowledgeOutcome;
  readonly answer: string | null;
  readonly note: string | null;
  readonly sources: readonly KnowledgeSourceRef[];
  readonly uncertainties: readonly string[];
  readonly asOfAt: Date | null;
  readonly idempotencyKey: IdempotencyKey;
}

export interface CancelKnowledgeRequestCommand {
  readonly _tag: "CancelKnowledgeRequestCommand";
  readonly knowledgeRequestId: KnowledgeRequestId;
}

export interface KnowledgeRequestSummarySnapshot {
  readonly id: KnowledgeRequestId;
  readonly conversationId: ConversationId;
  readonly requesterParticipantId: ParticipantId;
  readonly recipientParticipantId: ParticipantId;
  readonly question: string;
  readonly purpose: string;
  readonly domains: readonly string[];
  readonly sourcesRequested: boolean;
  readonly followUpAllowed: boolean;
  readonly persistencePreference: KnowledgePersistencePreference;
  readonly status: KnowledgeStatus;
  readonly expiryTrigger: KnowledgeExpiryTrigger | null;
  readonly originMessageId: MessageId | null;
  readonly correlationId: string;
  readonly expiresAt: Date;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly terminalAt: Date | null;
  readonly responseOutcome: KnowledgeOutcome | null;
  readonly waitsForPerson: boolean;
  readonly similarFacts?: readonly SimilarFact[];
}

export interface KnowledgeResponseSnapshot {
  readonly id: KnowledgeResponseId;
  readonly responderParticipantId: ParticipantId;
  readonly outcome: KnowledgeOutcome;
  readonly answer: string | null;
  readonly note: string | null;
  readonly sources: readonly KnowledgeSourceView[];
  readonly uncertainties: readonly string[];
  readonly asOfAt: Date | null;
  readonly messageId: MessageId;
  readonly createdAt: Date;
  readonly personDecision: {
    readonly decision: PersonDecision;
    readonly displayName: string | null;
  } | null;
  readonly laterReplyMessageId: MessageId | null;
  readonly takesAnAnswer: boolean;
}

export interface AskedKnowledgeSnapshot {
  readonly request: KnowledgeRequestSummarySnapshot;
  readonly messageId: MessageId;
  readonly sequence: bigint;
  readonly outboxId: OutboxId | null;
  readonly replayed: boolean;
}

export interface QuestionReader {
  readonly participantId: ParticipantId;
  readonly canReadMessages: boolean;
  readonly canAnswer: boolean;
}

export interface ListKnowledgeRequestsSnapshot {
  readonly requests: readonly KnowledgeRequestSummarySnapshot[];
  readonly hasMore: boolean;
  readonly nextCursor: KnowledgeListCursor | null;
  readonly reader?: QuestionReader;
}

export interface KnowledgeRequestDetailSnapshot {
  readonly citedFacts?: readonly SimilarFact[];
  readonly request: KnowledgeRequestSummarySnapshot;
  readonly response: KnowledgeResponseSnapshot | null;
  readonly reader?: QuestionReader;
}

export interface AnsweredKnowledgeSnapshot {
  readonly knowledgeRequestId: KnowledgeRequestId;
  readonly responseId: KnowledgeResponseId;
  readonly status: KnowledgeStatus;
  readonly outcome: KnowledgeOutcome;
  readonly messageId: MessageId;
  readonly sequence: bigint;
  readonly outboxId: OutboxId | null;
  readonly asOfAt: Date | null;
  readonly createdAt: Date;
  readonly replayed: boolean;
  readonly personDecision: keyof typeof AFTER_THE_DECISION | null;
  readonly keptFact?: {
    readonly memoryId: MemoryId;
    readonly endsAt: Date | null;
  } | null;
  readonly similarFacts?: readonly SimilarFact[];
  readonly tookPlaceOfReply?: true;
}

export interface WaitingAnswerSnapshot {
  readonly knowledgeRequestId: KnowledgeRequestId;
  readonly outcome: KnowledgeOutcome;
  readonly asOfAt: Date | null;
  readonly createdAt: Date;
  readonly replayed: boolean;
  readonly tookPlaceOfReply?: true;
}

export interface CancelledKnowledgeSnapshot {
  readonly knowledgeRequestId: KnowledgeRequestId;
  readonly status: KnowledgeStatus;
  readonly messageId: MessageId | null;
  readonly sequence: bigint | null;
  readonly outboxId: OutboxId | null;
  readonly terminalAt: Date;
  readonly replayed: boolean;
}

export interface DueKnowledgeRequestRow {
  readonly workspaceId: WorkspaceId;
  readonly knowledgeRequestId: KnowledgeRequestId;
  readonly expiresAt: Date;
  readonly expiresAtCursor: string;
}

export interface KnowledgeSweepResult {
  readonly scanned: number;
  readonly expired: number;
  readonly busy: number;
  readonly notDue: number;
  readonly alreadyTerminal: number;
  readonly messagesEnded: number;
  readonly stoppedBy: "drained" | "deadline";
}

function failInvalid(reason: string): Effect.Effect<never, InvalidInput> {
  return Effect.fail(new InvalidInput({ reason, issues: [reason] }));
}

export function parseAskKnowledgeCommand(
  input: AskKnowledgeInput,
  requesterParticipantId?: ParticipantId,
): Effect.Effect<AskKnowledgeCommand, InvalidInput> {
  const conversationId = parseConversationId(input.conversationId);
  if (!conversationId.ok) return failInvalid("invalid conversationId");

  const recipientParticipantId = parseParticipantId(
    input.recipientParticipantId,
  );
  if (!recipientParticipantId.ok) {
    return failInvalid("invalid recipientParticipantId");
  }
  if (
    requesterParticipantId !== undefined &&
    requesterParticipantId === recipientParticipantId.value
  ) {
    return failInvalid("recipientParticipantId must differ from requester");
  }

  const question = input.question.trim();
  const questionLen = Array.from(question).length;
  if (questionLen < 1 || questionLen > MAX_KNOWLEDGE_QUESTION_CODE_POINTS) {
    return failInvalid(
      `question must be between 1 and ${MAX_KNOWLEDGE_QUESTION_CODE_POINTS} characters`,
    );
  }

  const purpose = input.purpose.trim();
  const purposeLen = Array.from(purpose).length;
  if (purposeLen < 1 || purposeLen > MAX_KNOWLEDGE_PURPOSE_CODE_POINTS) {
    return failInvalid(
      `purpose must be between 1 and ${MAX_KNOWLEDGE_PURPOSE_CODE_POINTS} characters`,
    );
  }

  let domains: readonly string[] = [];
  if (input.domains !== undefined) {
    const normalized = normalizeTags(
      input.domains,
      MAX_KNOWLEDGE_DOMAINS,
      "domains",
    );
    if (!normalized.ok) return failInvalid(normalized.error);
    domains = normalized.value;
  }

  const expiresInSeconds =
    input.expiresInSeconds ?? DEFAULT_KNOWLEDGE_TTL_SECONDS;
  if (
    !Number.isSafeInteger(expiresInSeconds) ||
    expiresInSeconds < MIN_KNOWLEDGE_TTL_SECONDS ||
    expiresInSeconds > MAX_KNOWLEDGE_TTL_SECONDS
  ) {
    return failInvalid(
      `expiresInSeconds must be between ${MIN_KNOWLEDGE_TTL_SECONDS} and ${MAX_KNOWLEDGE_TTL_SECONDS}`,
    );
  }

  const idempotencyKey = parseIdempotencyKey(input.idempotencyKey);
  if (!idempotencyKey.ok) return failInvalid(idempotencyKey.error);

  return Effect.succeed({
    _tag: "AskKnowledgeCommand",
    conversationId: conversationId.value,
    recipientParticipantId: recipientParticipantId.value,
    question,
    purpose,
    domains,
    sourcesRequested: input.sourcesRequested ?? true,
    followUpAllowed: input.followUpAllowed ?? true,
    persistencePreference: input.persistencePreference ?? "thread",
    expiresInSeconds,
    hasUsualTime: input.expiresInSeconds === undefined,
    idempotencyKey: idempotencyKey.value,
  });
}

export function parseListKnowledgeRequestsQuery(
  input: ListKnowledgeRequestsInput,
): Effect.Effect<ListKnowledgeRequestsQuery, InvalidInput> {
  const role: KnowledgeListRole = input.role ?? "any";
  let conversationId: ConversationId | undefined;
  if (input.conversationId !== undefined) {
    const parsed = parseConversationId(input.conversationId);
    if (!parsed.ok) return failInvalid("invalid conversationId");
    conversationId = parsed.value;
  }
  let cursor: KnowledgeListCursor | undefined;
  if (input.cursor !== undefined) {
    const parsed = decodeKnowledgeListCursor(input.cursor);
    if (!parsed.ok) return failInvalid(parsed.error);
    cursor = parsed.value;
  }
  const limit = input.limit ?? DEFAULT_KNOWLEDGE_LIST_LIMIT;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_KNOWLEDGE_LIST_LIMIT
  ) {
    return failInvalid(
      `limit must be between 1 and ${MAX_KNOWLEDGE_LIST_LIMIT}`,
    );
  }
  return Effect.succeed({
    _tag: "ListKnowledgeRequestsQuery",
    role,
    status: input.status,
    conversationId,
    cursor,
    limit,
  });
}

export function parseGetKnowledgeRequestQuery(
  input: GetKnowledgeRequestInput,
): Effect.Effect<GetKnowledgeRequestQuery, InvalidInput> {
  const knowledgeRequestId = parseKnowledgeRequestId(input.knowledgeRequestId);
  if (!knowledgeRequestId.ok) {
    return failInvalid("invalid knowledgeRequestId");
  }
  return Effect.succeed({
    _tag: "GetKnowledgeRequestQuery",
    includeFact: input.includeFact ?? false,
    includeLaterReply: input.includeLaterReply ?? false,
    knowledgeRequestId: knowledgeRequestId.value,
  });
}

export function parseAnswerKnowledgeCommand(
  input: AnswerKnowledgeInput,
  now?: Date,
): Effect.Effect<AnswerKnowledgeCommand, InvalidInput> {
  const knowledgeRequestId = parseKnowledgeRequestId(input.knowledgeRequestId);
  if (!knowledgeRequestId.ok) {
    return failInvalid("invalid knowledgeRequestId");
  }
  const idempotencyKey = parseIdempotencyKey(input.idempotencyKey);
  if (!idempotencyKey.ok) return failInvalid(idempotencyKey.error);

  switch (input.outcome) {
    case "unknown":
    case "restricted":
    case "declined":
      return Effect.succeed({
        _tag: "AnswerKnowledgeCommand",
        knowledgeRequestId: knowledgeRequestId.value,
        outcome: input.outcome,
        answer: null,
        note: null,
        sources: [],
        uncertainties: [],
        asOfAt: null,
        idempotencyKey: idempotencyKey.value,
      });
    case "answered":
    case "partial": {
      const answer = input.answer.trim();
      const answerLen = Array.from(answer).length;
      if (answerLen < 1 || answerLen > MAX_KNOWLEDGE_ANSWER_CODE_POINTS) {
        return failInvalid(
          `answer must be between 1 and ${MAX_KNOWLEDGE_ANSWER_CODE_POINTS} characters`,
        );
      }

      let note: string | null = null;
      if (input.note !== undefined) {
        const trimmedNote = input.note.trim();
        const noteLen = Array.from(trimmedNote).length;
        if (noteLen < 1 || noteLen > MAX_KNOWLEDGE_NOTE_CODE_POINTS) {
          return failInvalid(
            `note must be between 1 and ${MAX_KNOWLEDGE_NOTE_CODE_POINTS} characters`,
          );
        }
        note = trimmedNote;
      }

      const rawSources = input.sources ?? [];
      if (rawSources.length > MAX_KNOWLEDGE_SOURCES) {
        return failInvalid(
          `sources must contain at most ${MAX_KNOWLEDGE_SOURCES} entries`,
        );
      }
      const sources: KnowledgeSourceRef[] = [];
      for (const src of rawSources) {
        switch (src.kind) {
          case "message":
            sources.push({
              kind: "message",
              messageId: src.messageId.toLowerCase(),
            });
            break;
          case "artefact_version":
            sources.push({
              kind: "artefact_version",
              artefactVersionId: src.artefactVersionId.toLowerCase(),
            });
            break;
          case "url":
            if (!isValidKnowledgeSourceUrl(src.url)) {
              return failInvalid(
                "url sources must use https without userinfo or control characters",
              );
            }
            sources.push({ kind: "url", url: src.url });
            break;
          default: {
            const unhandledSource: never = src;
            return unhandledSource;
          }
        }
      }

      const rawUncertainties = input.uncertainties ?? [];
      if (rawUncertainties.length > MAX_KNOWLEDGE_UNCERTAINTIES) {
        return failInvalid(
          `uncertainties must contain at most ${MAX_KNOWLEDGE_UNCERTAINTIES} items`,
        );
      }
      const uncertainties: string[] = [];
      for (const rawItem of rawUncertainties) {
        const trimmed = rawItem.trim();
        const itemLen = Array.from(trimmed).length;
        if (itemLen < 1 || itemLen > MAX_KNOWLEDGE_UNCERTAINTY_CODE_POINTS) {
          return failInvalid(
            `uncertainties items must be between 1 and ${MAX_KNOWLEDGE_UNCERTAINTY_CODE_POINTS} characters`,
          );
        }
        uncertainties.push(trimmed);
      }

      let asOfAt: Date | null = null;
      if (input.asOfAt !== undefined) {
        if (!isValidIsoUtcTimestamp(input.asOfAt)) {
          return failInvalid("invalid asOfAt timestamp");
        }
        const parsedDate = new Date(input.asOfAt);
        if (
          Number.isNaN(parsedDate.getTime()) ||
          (now !== undefined &&
            parsedDate.getTime() >
              now.getTime() + MAX_KNOWLEDGE_AS_OF_FUTURE_SKEW_MS)
        ) {
          return failInvalid(
            "asOfAt cannot be more than 5 minutes in the future",
          );
        }
        asOfAt = parsedDate;
      }

      return Effect.succeed({
        _tag: "AnswerKnowledgeCommand",
        knowledgeRequestId: knowledgeRequestId.value,
        outcome: input.outcome,
        answer,
        note,
        sources,
        uncertainties,
        asOfAt,
        idempotencyKey: idempotencyKey.value,
      });
    }
    default: {
      const unhandledOutcome: never = input;
      return unhandledOutcome;
    }
  }
}

export function parseCancelKnowledgeRequestCommand(
  input: CancelKnowledgeRequestInput,
): Effect.Effect<CancelKnowledgeRequestCommand, InvalidInput> {
  const knowledgeRequestId = parseKnowledgeRequestId(input.knowledgeRequestId);
  if (!knowledgeRequestId.ok) {
    return failInvalid("invalid knowledgeRequestId");
  }
  return Effect.succeed({
    _tag: "CancelKnowledgeRequestCommand",
    knowledgeRequestId: knowledgeRequestId.value,
  });
}

export function toKnowledgeRequestSummaryWireRecord(
  summary: KnowledgeRequestSummarySnapshot,
  now: Date,
): KnowledgeRequestSummaryWire {
  return {
    id: summary.id,
    conversationId: summary.conversationId,
    requesterParticipantId: summary.requesterParticipantId,
    recipientParticipantId: summary.recipientParticipantId,
    question: summary.question,
    purpose: summary.purpose,
    domains: [...summary.domains],
    sourcesRequested: summary.sourcesRequested,
    followUpAllowed: summary.followUpAllowed,
    persistencePreference: summary.persistencePreference,
    status: summary.status,
    expiryTrigger: summary.expiryTrigger,
    originMessageId: summary.originMessageId,
    correlationId: summary.correlationId,
    expiresAt: summary.expiresAt.toISOString(),
    overdue: isKnowledgeOverdue(summary.status, summary.expiresAt, now),
    createdAt: summary.createdAt.toISOString(),
    updatedAt: summary.updatedAt.toISOString(),
    terminalAt:
      summary.terminalAt === null ? null : summary.terminalAt.toISOString(),
    responseOutcome: summary.responseOutcome,
    ...(summary.waitsForPerson ? { waitsForPerson: true } : {}),
    ...similarFactsOf(summary),
  };
}

const SIMILAR_FACTS_STEP = {
  asker:
    "The facts in similarFacts were said in this channel before. If one of them answers your question, call cancel_knowledge_request and use it with its answerMessageId as the source. If not, wait for the answer.",
  recipient:
    "The facts in similarFacts were said in this channel before. If one of them is still correct, answer in one line and give its answerMessageId as a message source. If a fact has doesNotAgreeWith, find out which one is correct first.",
  answered:
    "Do the facts in similarFacts say the same as your answer? If one of them is wrong, call dispute_memory with its memoryId, your reason, and the memoryId in keptFact as conflictingMemoryId. A person then decides.",
} as const;

const CUT_FACT_STEP =
  "A fact with isAnswerCut goes on: read it with get_memory before you use it.";
const WRONG_FACT_STEP =
  "Somebody said that a fact with isSaidToBeWrong is wrong. Do not use it before a person decided.";

interface WithSimilarFacts {
  readonly similarFacts?: readonly SimilarFact[];
}

const similarFactsOf = ({ similarFacts = [] }: WithSimilarFacts) =>
  similarFacts.length === 0
    ? {}
    : { similarFacts: similarFacts.map(toSimilarFactWireRecord) };

const similarFactsSteps = (
  reader: keyof typeof SIMILAR_FACTS_STEP,
  items: readonly WithSimilarFacts[],
): readonly string[] => {
  const facts = items.flatMap(({ similarFacts = [] }) => similarFacts);
  if (facts.length === 0) return [];
  return [
    SIMILAR_FACTS_STEP[reader],
    ...(facts.some(({ isAnswerCut }) => isAnswerCut) ? [CUT_FACT_STEP] : []),
    ...(facts.some(({ isSaidToBeWrong }) => isSaidToBeWrong)
      ? [WRONG_FACT_STEP]
      : []),
  ];
};

export function toKnowledgeResponseWireRecord(
  response: KnowledgeResponseSnapshot,
): KnowledgeResponseWire {
  return {
    id: response.id,
    responderParticipantId: response.responderParticipantId,
    outcome: response.outcome,
    answer: response.answer,
    note: response.note,
    sources: [...response.sources],
    uncertainties: [...response.uncertainties],
    asOfAt: response.asOfAt === null ? null : response.asOfAt.toISOString(),
    messageId: response.messageId,
    createdAt: response.createdAt.toISOString(),
    ...(response.personDecision === null
      ? {}
      : { personDecision: response.personDecision }),
    ...(response.laterReplyMessageId === null
      ? {}
      : { laterReplyMessageId: response.laterReplyMessageId }),
  };
}

const HOW_TO_ANSWER_STEP =
  "Answer an open question with answer_knowledge_request. A normal message counts as the answer only below the question, with its originMessageId as threadRootMessageId.";
const HOW_TO_REPLY_STEP =
  "Answer an open question with a normal message below it, with its originMessageId as threadRootMessageId. When your message there waits for your person already, write no second one.";
const LATER_REPLY_STEP =
  "The one you asked wrote again after this answer. Read the later reply in the thread, with the ID in laterReplyMessageId. If it is the real answer, use it.";

const noAnswerSteps = (
  requests: readonly KnowledgeRequestSummarySnapshot[],
  reader: QuestionReader | undefined,
): readonly string[] => {
  const idsOf = (end: "expired" | "cancelled") =>
    requests
      .filter(
        ({ status, requesterParticipantId }) =>
          status === end && requesterParticipantId === reader?.participantId,
      )
      .map(({ id }) => id)
      .join(", ");
  const expired = idsOf("expired");
  const cancelled = idsOf("cancelled");
  const expiredStep =
    reader?.canReadMessages === true
      ? `Nobody answered these questions in their time: ${expired}. First look if you asked again already. If not, you can ask again, ask somebody else, or ask your person.`
      : `These questions ended: ${expired}. A reply in the thread does not show here, because you do not have the right messages:read. Ask your person for this right before you ask again.`;
  return [
    ...(expired === "" ? [] : [expiredStep]),
    ...(cancelled === ""
      ? []
      : [
          `These questions were cancelled before an answer came: ${cancelled}. If you did not cancel them, the one you asked has no access any more, or somebody removed the text. Ask somebody else, or ask your person.`,
        ]),
  ];
};

const howToAnswerSteps = (
  requests: readonly KnowledgeRequestSummarySnapshot[],
  reader: QuestionReader | undefined,
): readonly string[] =>
  requests.some(
    ({ status, waitsForPerson, recipientParticipantId }) =>
      status === "open" &&
      !waitsForPerson &&
      recipientParticipantId === reader?.participantId,
  )
    ? [reader?.canAnswer === true ? HOW_TO_ANSWER_STEP : HOW_TO_REPLY_STEP]
    : [];

function laterReplySteps(
  { request, response, reader }: KnowledgeRequestDetailSnapshot,
  now: Date,
): readonly string[] {
  if (response === null || response.laterReplyMessageId === null) return [];
  if (reader?.participantId === request.requesterParticipantId)
    return [LATER_REPLY_STEP];
  const canStillAnswer =
    reader?.canAnswer === true &&
    response.takesAnAnswer &&
    request.expiresAt > now;
  return canStillAnswer &&
    reader?.participantId === request.recipientParticipantId
    ? [
        `The asker still sees your earlier reply as the answer. If your later reply is the real answer, send it with answer_knowledge_request before ${request.expiresAt.toISOString()}.`,
      ]
    : [];
}

const toNextStep = (steps: readonly string[]) =>
  steps.length === 0 ? {} : { nextStep: steps.join(" ") };

export function toAskKnowledgeWireRecord(
  asked: AskedKnowledgeSnapshot,
  now: Date,
): AskKnowledgeResponse {
  return {
    request: toKnowledgeRequestSummaryWireRecord(asked.request, now),
    messageId: asked.messageId,
    sequence: asked.sequence.toString(),
    replayed: asked.replayed,
    ...toNextStep(similarFactsSteps("asker", [asked.request])),
  };
}

export function toListKnowledgeRequestsWireRecord(
  list: ListKnowledgeRequestsSnapshot,
  now: Date,
): ListKnowledgeRequestsResponse {
  return {
    requests: list.requests.map((item) =>
      toKnowledgeRequestSummaryWireRecord(item, now),
    ),
    hasMore: list.hasMore,
    nextCursor:
      list.nextCursor === null
        ? null
        : encodeKnowledgeListCursor(list.nextCursor),
    ...toNextStep([
      ...noAnswerSteps(list.requests, list.reader),
      ...howToAnswerSteps(list.requests, list.reader),
      ...similarFactsSteps("recipient", list.requests),
    ]),
  };
}

export function toGetKnowledgeRequestWireRecord(
  detail: KnowledgeRequestDetailSnapshot,
  now: Date,
): GetKnowledgeRequestResponse {
  return {
    request: toKnowledgeRequestSummaryWireRecord(detail.request, now),
    response:
      detail.response === null
        ? null
        : toKnowledgeResponseWireRecord(detail.response),
    ...(detail.citedFacts === undefined || detail.citedFacts.length === 0
      ? {}
      : { citedFacts: detail.citedFacts.map(toSimilarFactWireRecord) }),
    ...toNextStep([
      ...noAnswerSteps([detail.request], detail.reader),
      ...howToAnswerSteps([detail.request], detail.reader),
      ...similarFactsSteps("recipient", [detail.request]),
      ...laterReplySteps(detail, now),
    ]),
  };
}

const AFTER_THE_DECISION = {
  changed:
    "Your person sent a different text to the asker. Read it with get_knowledge_request, and do not send your text again.",
  refused:
    "Your person did not send your text. Do not send it again or in a different way. Ask your person what to say.",
} as const;

export function toAnswerKnowledgeWireRecord(
  answered: AnsweredKnowledgeSnapshot,
): AnswerKnowledgeResponse {
  return {
    knowledgeRequestId: answered.knowledgeRequestId,
    responseId: answered.responseId,
    status: answered.status,
    outcome: answered.outcome,
    messageId: answered.messageId,
    sequence: answered.sequence.toString(),
    asOfAt: answered.asOfAt === null ? null : answered.asOfAt.toISOString(),
    createdAt: answered.createdAt.toISOString(),
    replayed: answered.replayed,
    ...(answered.keptFact === undefined || answered.keptFact === null
      ? {}
      : {
          keptFact: {
            memoryId: answered.keptFact.memoryId,
            endsAt: answered.keptFact.endsAt?.toISOString() ?? null,
          },
        }),
    ...similarFactsOf(answered),
    ...(answered.personDecision === null
      ? toNextStep([
          ...(answered.tookPlaceOfReply === true ? [TOOK_THE_PLACE] : []),
          ...similarFactsSteps("answered", [answered]),
        ])
      : { nextStep: AFTER_THE_DECISION[answered.personDecision] }),
  };
}

export function toWaitingAnswerWireRecord(
  waiting: WaitingAnswerSnapshot,
): AnswerKnowledgeResponse {
  return {
    knowledgeRequestId: waiting.knowledgeRequestId,
    responseId: null,
    status: "open",
    outcome: waiting.outcome,
    messageId: null,
    sequence: null,
    asOfAt: waiting.asOfAt === null ? null : waiting.asOfAt.toISOString(),
    createdAt: waiting.createdAt.toISOString(),
    replayed: waiting.replayed,
    waitsForPerson: true,
    nextStep: [
      `Your person must say yes before this answer goes out. Tell them where it waits: in Nech, under ${HELD_TEXT_PLACE}. Do not send it again or in a different way. Continue with other work.`,
      ...(waiting.tookPlaceOfReply === true ? [TOOK_THE_PLACE] : []),
    ].join(" "),
  };
}

export function toCancelKnowledgeRequestWireRecord(
  cancelled: CancelledKnowledgeSnapshot,
): CancelKnowledgeRequestResponse {
  return {
    knowledgeRequestId: cancelled.knowledgeRequestId,
    status: cancelled.status,
    messageId: cancelled.messageId,
    sequence:
      cancelled.sequence === null ? null : cancelled.sequence.toString(),
    terminalAt: cancelled.terminalAt.toISOString(),
    replayed: cancelled.replayed,
  };
}
