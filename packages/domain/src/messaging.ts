import { parseChannelGroupPrefix } from "./channel-group";
import type { QuotaExceeded } from "./billing";
import type { PolicyBudgetExceeded } from "./governance";
import {
  parseArtefactVersionId,
  parseConversationId,
  parseIdempotencyKey,
  parseMessageId,
  parseParticipantId,
  type ArtefactVersionId,
  type ConnectionId,
  type ConversationId,
  type IdempotencyKey,
  type MessageId,
  type MessageRevisionId,
  type OutboxId,
  type ParticipantId,
  type WorkspaceId,
} from "@nech/auth";
import {
  type DataPayload,
  isDataBlock,
  withinDataBlockLimits,
  isDataPayload,
  isDataTitle,
  DATA_SCHEMA_PATTERN,
  MAX_SENDER_HARNESS_CODE_POINTS,
  normalizeSenderHarness,
  toPlainMessagePreview,
  type PreviewMentionLike,
} from "@nech/contracts";
import { Data, Effect, Schema, SchemaGetter } from "effect";
import type { ArtefactUnavailable } from "./artefacts";
import { isServerKey } from "./message-keys";
import { MAX_PICTURE_POINTS } from "./pictures";

export const MAX_MESSAGE_MENTIONS = 50;
export const MAX_RAW_MESSAGE_MENTIONS = 200;
export const MAX_MESSAGE_BLOCKS = 64;
export const MAX_MESSAGE_ARTEFACT_ATTACHMENTS = 10;
export const MAX_STORED_MESSAGE_BLOCKS =
  MAX_MESSAGE_BLOCKS + MAX_MESSAGE_ARTEFACT_ATTACHMENTS;
export const MAX_TEXT_BLOCK_CODE_POINTS = 16000;
export const DEFAULT_THREAD_REPLY_LIMIT = 50;
export const MAX_THREAD_REPLY_LIMIT = 100;
export const DEFAULT_FEED_PAGE_LIMIT = 50;
export const MAX_FEED_PAGE_LIMIT = 100;
export const MAX_REPLY_SNIPPET_CODE_POINTS = 160;
export const DEFAULT_SEARCH_LIMIT = 20;
export const MAX_SEARCH_LIMIT = 50;
export const MAX_SEARCH_QUERY_CODE_POINTS = 256;
export const MAX_BIGINT_SEQUENCE = 9_223_372_036_854_775_807n;
export const MAX_INT4 = 2_147_483_647;

const POSITIVE_INT64_PATTERN =
  "^(?:[1-9][0-9]{0,17}|[1-8][0-9]{18}|9[01][0-9]{17}|92[01][0-9]{16}|922[0-2][0-9]{15}|9223[0-2][0-9]{14}|92233[0-6][0-9]{13}|922337[01][0-9]{12}|92233720[0-2][0-9]{10}|922337203[0-5][0-9]{9}|9223372036[0-7][0-9]{8}|92233720368[0-4][0-9]{7}|922337203685[0-3][0-9]{6}|9223372036854[0-6][0-9]{5}|92233720368547[0-6][0-9]{4}|922337203685477[0-4][0-9]{3}|9223372036854775[0-7][0-9]{2}|922337203685477580[0-7])$";

const NON_NEGATIVE_INT64_PATTERN = `^(?:0|${POSITIVE_INT64_PATTERN.slice(4)}`;

const POSITIVE_INT64_REGEX = new RegExp(POSITIVE_INT64_PATTERN);
const NON_NEGATIVE_INT64_REGEX = new RegExp(NON_NEGATIVE_INT64_PATTERN);

export const UuidStringSchema = Schema.String.check(Schema.isUUID());

export const SequenceStringSchema = Schema.String.check(
  Schema.isPattern(POSITIVE_INT64_REGEX, {
    toJsonSchema: () => ({ pattern: POSITIVE_INT64_PATTERN }),
  }),
);

export const NonNegativeSequenceStringSchema = Schema.String.check(
  Schema.isPattern(NON_NEGATIVE_INT64_REGEX, {
    toJsonSchema: () => ({ pattern: NON_NEGATIVE_INT64_PATTERN }),
  }),
);

export const IsoUtcTimestampSchema = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/, {
    toJsonSchema: () => ({ format: "date-time" }),
  }),
);

const NonNegativeIntSchema = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(MAX_INT4),
);

const NonBlankDisplayNameSchema = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(120),
  Schema.isPattern(/^\s*\S[\s\S]*$/, {
    toJsonSchema: () => ({ pattern: "^\\s*\\S[\\s\\S]*$" }),
  }),
);

export const MIN_HANDLE_LENGTH = 2;
export const MAX_HANDLE_LENGTH = 32;
export const RESERVED_HANDLES = [
  "all",
  "channel",
  "everyone",
  "here",
  "nech",
  "system",
] as const;
export const RESERVED_HANDLE_SET: ReadonlySet<string> = new Set(
  RESERVED_HANDLES,
);
export const HANDLE_PATTERN = /^[a-z0-9](?:[a-z0-9_-]{0,30}[a-z0-9])$/;
export const TAG_PATTERN = /^[a-z0-9](?:[a-z0-9._:-]{0,62}[a-z0-9])?$/;

export const HandleSchema = Schema.String.check(
  Schema.isMinLength(MIN_HANDLE_LENGTH),
  Schema.isMaxLength(MAX_HANDLE_LENGTH),
  Schema.isPattern(HANDLE_PATTERN, {
    toJsonSchema: () => ({ pattern: HANDLE_PATTERN.source }),
  }),
  Schema.makeFilter((value: string) => !RESERVED_HANDLE_SET.has(value), {
    description: "handle must not be reserved",
    toJsonSchema: () => ({}),
  }),
);

export const TagSchema = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(64),
  Schema.isPattern(TAG_PATTERN, {
    toJsonSchema: () => ({ pattern: TAG_PATTERN.source }),
  }),
);

export const REQUEST_STATUS_VALUES = [
  "requested",
  "accepted",
  "needs_input",
  "submitted",
  "completed",
  "declined",
  "failed",
  "cancelled",
  "expired",
] as const;
export const RequestStatusSchema = Schema.Literals([...REQUEST_STATUS_VALUES]);
export type RequestStatus = (typeof REQUEST_STATUS_VALUES)[number];

export const REQUEST_ACTION_VALUES = [
  "create",
  "accept",
  "decline",
  "ask_input",
  "provide_input",
  "respond",
  "complete",
  "return",
  "fail",
  "cancel",
  "expire",
  "claim",
  "release",
  "lease_expire",
] as const;
export const RequestActionSchema = Schema.Literals([...REQUEST_ACTION_VALUES]);
export type RequestAction = (typeof REQUEST_ACTION_VALUES)[number];

export const HANDOFF_STATUS_VALUES = [
  "open",
  "accepted",
  "needs_clarification",
  "returned",
  "completed",
  "declined",
  "cancelled",
] as const;
export const HandoffStatusSchema = Schema.Literals([...HANDOFF_STATUS_VALUES]);
export type HandoffStatus = (typeof HANDOFF_STATUS_VALUES)[number];

export const HANDOFF_ACTION_VALUES = [
  "create",
  "accept",
  "ask_clarification",
  "provide_clarification",
  "return_result",
  "complete",
  "decline",
  "cancel",
] as const;
export const HandoffActionSchema = Schema.Literals([...HANDOFF_ACTION_VALUES]);
export type HandoffAction = (typeof HANDOFF_ACTION_VALUES)[number];

export const KNOWLEDGE_STATUS_VALUES = [
  "open",
  "responded",
  "cancelled",
  "expired",
] as const;
export const KnowledgeStatusSchema = Schema.Literals([
  ...KNOWLEDGE_STATUS_VALUES,
]);
export type KnowledgeStatus = (typeof KNOWLEDGE_STATUS_VALUES)[number];

export const KNOWLEDGE_OUTCOME_VALUES = [
  "answered",
  "partial",
  "unknown",
  "restricted",
  "declined",
] as const;
export const KnowledgeOutcomeSchema = Schema.Literals([
  ...KNOWLEDGE_OUTCOME_VALUES,
]);
export type KnowledgeOutcome = (typeof KNOWLEDGE_OUTCOME_VALUES)[number];

export const KNOWLEDGE_ACTION_VALUES = ["ask", "answer", "cancel"] as const;
export const KnowledgeActionSchema = Schema.Literals([
  ...KNOWLEDGE_ACTION_VALUES,
]);
export type KnowledgeAction = (typeof KNOWLEDGE_ACTION_VALUES)[number];

export const MESSAGE_KIND_VALUES = [
  "message",
  "request",
  "response",
  "event",
  "handoff",
  "knowledge_request",
  "knowledge_response",
  "approval_request",
  "approval_response",
] as const;
export const MessageKindSchema = Schema.Literals([...MESSAGE_KIND_VALUES]);
export type MessageKind = (typeof MESSAGE_KIND_VALUES)[number];

export const TextBlockSchema = Schema.Struct({
  type: Schema.Literal("text"),
  text: Schema.String.check(
    Schema.isMinCodePoints(1),
    Schema.isMaxCodePoints(MAX_TEXT_BLOCK_CODE_POINTS),
  ),
});

export const RequestRefBlockSchema = Schema.Struct({
  type: Schema.Literal("request_ref"),
  requestId: UuidStringSchema,
  action: RequestActionSchema,
  status: RequestStatusSchema,
});

const PicturePointsSchema = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(1),
  Schema.isLessThanOrEqualTo(MAX_PICTURE_POINTS),
);

export const SHARED_FILE_STATE_VALUES = [
  "checking",
  "ready",
  "wrong_type",
  "program",
  "virus",
  "check_failed",
  "revoked",
] as const;
export type SharedFileState = (typeof SHARED_FILE_STATE_VALUES)[number];

export const ArtefactRefBlockSchema = Schema.Struct({
  type: Schema.Literal("artefact_ref"),
  artefactId: UuidStringSchema,
  versionId: UuidStringSchema,
  versionNumber: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(1),
    Schema.isLessThanOrEqualTo(MAX_INT4),
  ),
  filename: Schema.String.check(
    Schema.isMinCodePoints(1),
    Schema.isMaxCodePoints(255),
  ),
  detectedMimeType: Schema.String.check(
    Schema.isMinCodePoints(1),
    Schema.isMaxCodePoints(128),
  ),
  sizeBytes: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(1),
    Schema.isLessThanOrEqualTo(104_857_600),
  ),
  sha256: Schema.String.check(
    Schema.isPattern(/^[0-9a-f]{64}$/, {
      toJsonSchema: () => ({ pattern: "^[0-9a-f]{64}$" }),
    }),
  ),
  state: Schema.optionalKey(Schema.Literals([...SHARED_FILE_STATE_VALUES])),
  picture: Schema.optionalKey(
    Schema.Struct({ width: PicturePointsSchema, height: PicturePointsSchema }),
  ),
});

export const HandoffRefBlockSchema = Schema.Struct({
  type: Schema.Literal("handoff_ref"),
  handoffId: UuidStringSchema,
  action: HandoffActionSchema,
  status: HandoffStatusSchema,
});

export const KnowledgeRefBlockSchema = Schema.Struct({
  type: Schema.Literal("knowledge_ref"),
  knowledgeRequestId: UuidStringSchema,
  action: KnowledgeActionSchema,
  status: Schema.Literals(["open", "responded", "cancelled"]),
  outcome: Schema.NullOr(KnowledgeOutcomeSchema),
});

export const RedactedBlockSchema = Schema.Struct({
  type: Schema.Literal("redacted"),
  reason: Schema.Literal("correlated_redaction"),
});
export type RedactedBlock = Schema.Schema.Type<typeof RedactedBlockSchema>;

const DataBlockFields = Schema.Struct({
  type: Schema.Literal("data"),
  data: Schema.declare(isDataPayload, {
    toCodecJson: () =>
      Schema.link<DataPayload>()(
        Schema.Record(Schema.String, Schema.Unknown)
          .annotate({ title: "DataPayload" })
          .pipe(
            Schema.refine(isDataPayload, {
              description:
                "A nonempty JSON object up to 16384 UTF-8 bytes, six levels and 200 entries",
              toJsonSchema: () => ({ minProperties: 1, maxProperties: 200 }),
            }),
          ),
        {
          decode: SchemaGetter.passthrough(),
          encode: SchemaGetter.passthrough(),
        },
      ),
  }),
  title: Schema.optionalKey(
    Schema.String.check(
      Schema.makeFilter(isDataTitle, {
        toJsonSchema: () => ({ minLength: 1, maxLength: 120 }),
      }),
    ),
  ),
  schema: Schema.optionalKey(
    Schema.String.check(
      Schema.isPattern(DATA_SCHEMA_PATTERN, {
        toJsonSchema: () => ({ pattern: DATA_SCHEMA_PATTERN.source }),
      }),
    ),
  ),
});
export const DataBlockSchema = Schema.StructWithRest(DataBlockFields, [
  Schema.Record(Schema.String, Schema.Unknown),
]).check(
  Schema.makeFilter(isDataBlock, {
    toJsonSchema: () => ({
      propertyNames: {
        type: "string",
        enum: Object.keys(DataBlockFields.fields),
      },
    }),
  }),
);
export const ClientMessageBlockSchema = Schema.Union([
  TextBlockSchema,
  DataBlockSchema,
]);
export type ClientMessageBlock = typeof ClientMessageBlockSchema.Type;
const dataLimit = Schema.makeFilter(withinDataBlockLimits, {
  description: "At most eight data blocks",
  toJsonSchema: () => ({}),
});
export const StoredBlockSchema = Schema.Union([
  RedactedBlockSchema,
  TextBlockSchema,
  DataBlockSchema,
  RequestRefBlockSchema,
  ArtefactRefBlockSchema,
  HandoffRefBlockSchema,
  KnowledgeRefBlockSchema,
]);

export const LiveBlocksSchema = Schema.NonEmptyArray(
  ClientMessageBlockSchema,
).check(dataLimit, Schema.isMaxLength(MAX_MESSAGE_BLOCKS));

export const StoredBlocksSchema = Schema.NonEmptyArray(StoredBlockSchema).check(
  Schema.isMaxLength(MAX_STORED_MESSAGE_BLOCKS),
  dataLimit,
);

export const MESSAGE_MENTION_SOURCE_VALUES = ["explicit", "inline"] as const;
export type MessageMentionSource =
  (typeof MESSAGE_MENTION_SOURCE_VALUES)[number];

export const MessageMentionSourceSchema = Schema.Literals(
  MESSAGE_MENTION_SOURCE_VALUES,
);

export const MessageMentionSchema = Schema.Struct({
  participantId: UuidStringSchema,
  handle: Schema.NullOr(HandleSchema),
  displayName: NonBlankDisplayNameSchema,
  source: MessageMentionSourceSchema,
});

const LIVE_MESSAGE_CORE_FIELDS = {
  status: Schema.Literals(["live", "redacted"]),
  id: UuidStringSchema,
  conversationId: UuidStringSchema,
  senderParticipantId: UuidStringSchema,
  senderDisplayName: NonBlankDisplayNameSchema,
  sequence: SequenceStringSchema,
  kind: MessageKindSchema,
  requestId: Schema.NullOr(UuidStringSchema),
  handoffId: Schema.NullOr(UuidStringSchema),
  knowledgeRequestId: Schema.NullOr(UuidStringSchema),
  correlationId: Schema.NullOr(UuidStringSchema),
  causationId: Schema.NullOr(UuidStringSchema),
  postedAt: IsoUtcTimestampSchema,
  threadRootMessageId: Schema.NullOr(UuidStringSchema),
  syncExternal: Schema.Boolean,
  broadcastToChannel: Schema.Boolean,
  replyCount: NonNegativeIntSchema,
  latestReplyAt: Schema.NullOr(IsoUtcTimestampSchema),
  revisionCount: NonNegativeIntSchema,
  editedAt: Schema.NullOr(IsoUtcTimestampSchema),
  deletedAt: Schema.Null,
  blocks: StoredBlocksSchema,
  mentions: Schema.Array(MessageMentionSchema).check(
    Schema.isMaxLength(MAX_MESSAGE_MENTIONS),
  ),
};

const DELETED_MESSAGE_CORE_FIELDS = {
  status: Schema.Literal("deleted"),
  id: UuidStringSchema,
  conversationId: UuidStringSchema,
  senderParticipantId: UuidStringSchema,
  senderDisplayName: NonBlankDisplayNameSchema,
  sequence: SequenceStringSchema,
  kind: Schema.Literal("message"),
  requestId: Schema.Null,
  handoffId: Schema.Null,
  knowledgeRequestId: Schema.Null,
  correlationId: Schema.Null,
  causationId: Schema.Null,
  postedAt: IsoUtcTimestampSchema,
  threadRootMessageId: Schema.NullOr(UuidStringSchema),
  syncExternal: Schema.Boolean,
  broadcastToChannel: Schema.Boolean,
  replyCount: NonNegativeIntSchema,
  latestReplyAt: Schema.NullOr(IsoUtcTimestampSchema),
  revisionCount: NonNegativeIntSchema,
  editedAt: Schema.NullOr(IsoUtcTimestampSchema),
  deletedAt: IsoUtcTimestampSchema,
  blocks: Schema.Tuple([]),
  mentions: Schema.Tuple([]),
};

export const LiveDeliveryMessageSchema = Schema.Struct(
  LIVE_MESSAGE_CORE_FIELDS,
);

export const DeletedDeliveryMessageSchema = Schema.Struct(
  DELETED_MESSAGE_CORE_FIELDS,
);

export const DeliveryMessageSchema = Schema.Union([
  LiveDeliveryMessageSchema,
  DeletedDeliveryMessageSchema,
]);

export const MESSAGE_SENDER_KIND_VALUES = [
  "human",
  "agent",
  "service",
  "external_contact",
] as const;
export const MessageSenderKindSchema = Schema.Literals([
  ...MESSAGE_SENDER_KIND_VALUES,
]);
export type MessageSenderKind = (typeof MESSAGE_SENDER_KIND_VALUES)[number];

export const PrimaryProviderSchema = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(64),
);

export const SenderHarnessSchema = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(MAX_SENDER_HARNESS_CODE_POINTS),
);

export const SenderHarnessInputSchema = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(120),
  Schema.makeFilter((value: string) => normalizeSenderHarness(value).ok, {
    description: `senderHarness must normalize to 1..${MAX_SENDER_HARNESS_CODE_POINTS} visible characters without control, bidi, or separator characters`,
    toJsonSchema: () => ({}),
  }),
);

export const ThreadReplyPreviewSchema = Schema.Struct({
  messageId: UuidStringSchema,
  senderParticipantId: UuidStringSchema,
  senderDisplayName: NonBlankDisplayNameSchema,
  senderHandle: Schema.NullOr(HandleSchema),
  senderKind: Schema.optionalKey(MessageSenderKindSchema),
  senderPrimaryProvider: Schema.optionalKey(
    Schema.NullOr(PrimaryProviderSchema),
  ),
  senderHarness: Schema.optionalKey(Schema.NullOr(SenderHarnessSchema)),
  senderOwnerDisplayName: Schema.optionalKey(
    Schema.NullOr(NonBlankDisplayNameSchema),
  ),
  snippet: Schema.String.check(
    Schema.isMaxCodePoints(MAX_REPLY_SNIPPET_CODE_POINTS),
  ),
  postedAt: IsoUtcTimestampSchema,
});

const LabelKeySchema = Schema.String.check(
  Schema.isPattern(/^(?!nech\.)[a-z0-9][a-z0-9._-]{0,31}$/u),
);
const LabelValueSchema = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(64),
  Schema.isPattern(/^(?!\s)(?!.*\s$)[^\p{Cc}\u2028\u2029]+$/u),
);
export const ThreadTargetSchema = Schema.Struct({
  threadRootMessageId: UuidStringSchema,
});
export const SnoozeThreadInputSchema = Schema.Struct({
  ...ThreadTargetSchema.fields,
  until: IsoUtcTimestampSchema,
});
export const ThreadPreferenceSchema = Schema.Struct({
  following: Schema.Boolean,
  snoozedUntil: Schema.NullOr(IsoUtcTimestampSchema),
});
export const ThreadPreferenceResponseSchema = Schema.Struct({
  ...ThreadTargetSchema.fields,
  ...ThreadPreferenceSchema.fields,
});
export type ThreadTarget = Schema.Schema.Type<typeof ThreadTargetSchema>;
export type SnoozeThreadInput = Schema.Schema.Type<
  typeof SnoozeThreadInputSchema
>;
export type ThreadPreference = Schema.Schema.Type<
  typeof ThreadPreferenceSchema
>;
export type ThreadPreferenceResponse = Schema.Schema.Type<
  typeof ThreadPreferenceResponseSchema
>;
export type ThreadAction = "unsnooze" | "follow" | "unfollow";
export type ChangeThreadPreference = {
  readonly threadRootMessageId: MessageId;
} & (
  | { readonly action: ThreadAction }
  | { readonly action: "snooze"; readonly until: string }
);

export function parseThreadPreference(
  input:
    | (ThreadTarget & { readonly action: ThreadAction })
    | (SnoozeThreadInput & { readonly action: "snooze" }),
  now: number,
): Effect.Effect<ChangeThreadPreference, InvalidInput> {
  const root = parseMessageId(input.threadRootMessageId);
  if (!root.ok)
    return Effect.fail(
      new InvalidInput({ reason: root.error, issues: [root.error] }),
    );
  if (input.action !== "snooze")
    return Effect.succeed({
      threadRootMessageId: root.value,
      action: input.action,
    });
  return validateFutureTime(input.until, now).pipe(
    Effect.map(() => ({
      threadRootMessageId: root.value,
      action: "snooze" as const,
      until: input.until,
    })),
  );
}
function isUtcTimestamp(value: string): boolean {
  const time = Date.parse(value);
  return (
    Schema.is(IsoUtcTimestampSchema)(value) &&
    Number.isFinite(time) &&
    new Date(time).toISOString().slice(0, 19) === value.slice(0, 19)
  );
}

function validateFutureTime(
  until: string,
  now: number,
): Effect.Effect<void, InvalidInput> {
  const time = Date.parse(until);
  const transitAllowanceMs = 10_000;
  if (
    !isUtcTimestamp(until) ||
    time - now < 60_000 - transitAllowanceMs ||
    time - now > 30 * 86400000
  ) {
    const reason = "Choose a UTC time between one minute and 30 days from now.";
    return Effect.fail(new InvalidInput({ reason, issues: [reason] }));
  }
  return Effect.void;
}

const ThreadLabelSchema = Schema.Struct({
  key: LabelKeySchema,
  value: LabelValueSchema,
});
export type ThreadLabel = Schema.Schema.Type<typeof ThreadLabelSchema>;

export function parseGroupFilter(input: string | undefined) {
  if (input === undefined) return undefined;
  const prefix = parseChannelGroupPrefix(input);
  if (prefix !== null) return prefix;
  const reason = "Use a channel group such as ops/billing.";
  return new InvalidInput({ reason, issues: [reason] });
}

export function parseLabelFilter(label: string | undefined) {
  if (label === undefined) return undefined;
  const separator = label.indexOf("=");
  const pair = {
    key: label.slice(0, separator),
    value: label.slice(separator + 1),
  };
  if (separator > 0 && Schema.is(ThreadLabelSchema)(pair)) return pair;
  const reason = "Use a label such as invoice=paid.";
  return new InvalidInput({ reason, issues: [reason] });
}

const labelTarget = { messageId: UuidStringSchema, key: LabelKeySchema };
export const RemoveThreadLabelInputSchema = Schema.Struct({
  ...labelTarget,
  expectedValue: Schema.optionalKey(LabelValueSchema),
});
export const SetThreadLabelInputSchema = Schema.Struct({
  ...RemoveThreadLabelInputSchema.fields,
  value: LabelValueSchema,
  ifUnset: Schema.optionalKey(Schema.Boolean),
});
const labelReceipt = {
  ...labelTarget,
  labels: Schema.Array(ThreadLabelSchema),
};
export const SetThreadLabelResponseSchema = Schema.Struct({
  ...labelReceipt,
  value: LabelValueSchema,
  changed: Schema.Boolean,
});
export const RemoveThreadLabelResponseSchema = Schema.Struct({
  ...labelReceipt,
  removed: Schema.Boolean,
});
export type SetThreadLabelInput = Schema.Schema.Type<
  typeof SetThreadLabelInputSchema
>;
export type RemoveThreadLabelInput = Schema.Schema.Type<
  typeof RemoveThreadLabelInputSchema
>;
export type SetThreadLabelResponse = Schema.Schema.Type<
  typeof SetThreadLabelResponseSchema
>;
export type RemoveThreadLabelResponse = Schema.Schema.Type<
  typeof RemoveThreadLabelResponseSchema
>;
export type ChangeThreadLabel = {
  readonly messageId: MessageId;
  readonly key: string;
} & (
  | { readonly action: "remove"; readonly expectedValue?: string }
  | ({ readonly action: "set"; readonly value: string } & (
      | { readonly ifUnset: true; readonly expectedValue?: never }
      | { readonly ifUnset: false; readonly expectedValue?: string }
    ))
);
export interface LabelChange {
  readonly changed: boolean;
  readonly labels: readonly ThreadLabel[];
}
export function parseThreadLabel(
  input: SetThreadLabelInput | RemoveThreadLabelInput,
): Effect.Effect<ChangeThreadLabel, InvalidInput> {
  const id = parseMessageId(input.messageId);
  if (!id.ok)
    return Effect.fail(
      new InvalidInput({ reason: id.error, issues: [id.error] }),
    );
  const target = { messageId: id.value, key: input.key };
  const expected =
    input.expectedValue === undefined
      ? {}
      : { expectedValue: input.expectedValue };
  if (!("value" in input))
    return Effect.succeed({ ...target, action: "remove", ...expected });
  if (input.ifUnset) {
    if (input.expectedValue !== undefined) {
      const reason = "Choose either ifUnset or expectedValue.";
      return Effect.fail(new InvalidInput({ reason, issues: [reason] }));
    }
    return Effect.succeed({
      ...target,
      action: "set",
      value: input.value,
      ifUnset: true,
    });
  }
  return Effect.succeed({
    ...target,
    action: "set",
    value: input.value,
    ifUnset: false,
    ...expected,
  });
}

const ReactionSchema = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(32),
  Schema.isPattern(/^[^\s\p{Cc}]+$/u, {
    description: "Use 1 to 32 characters without spaces or control characters.",
  }),
);
const ReactionSummarySchema = Schema.Struct({
  reaction: ReactionSchema,
  count: NonNegativeIntSchema,
  reactedByMe: Schema.Boolean,
});
export type ReactionSummary = Schema.Schema.Type<typeof ReactionSummarySchema>;
export const MessageReactionInputSchema = Schema.Struct({
  messageId: UuidStringSchema,
  reaction: ReactionSchema,
});
export type MessageReactionInput = Schema.Schema.Type<
  typeof MessageReactionInputSchema
>;
const reactionReceipt = {
  messageId: UuidStringSchema,
  reaction: ReactionSchema,
  reactions: Schema.Array(ReactionSummarySchema),
};
export const ReactToMessageResponseSchema = Schema.Struct({
  ...reactionReceipt,
  added: Schema.Boolean,
});
export const UnreactToMessageResponseSchema = Schema.Struct({
  ...reactionReceipt,
  removed: Schema.Boolean,
});
export type ReactToMessageResponse = Schema.Schema.Type<
  typeof ReactToMessageResponseSchema
>;
export type UnreactToMessageResponse = Schema.Schema.Type<
  typeof UnreactToMessageResponseSchema
>;
export interface ChangeMessageReaction {
  readonly messageId: MessageId;
  readonly reaction: string;
  readonly action: "add" | "remove";
}
export interface ReactionChange {
  readonly changed: boolean;
  readonly reactions: readonly ReactionSummary[];
}
export function parseMessageReaction(
  input: MessageReactionInput,
  action: ChangeMessageReaction["action"],
): Effect.Effect<ChangeMessageReaction, InvalidInput> {
  const id = parseMessageId(input.messageId);
  return id.ok
    ? Effect.succeed({ messageId: id.value, reaction: input.reaction, action })
    : Effect.fail(new InvalidInput({ reason: id.error, issues: [id.error] }));
}

const HYDRATED_MESSAGE_FIELDS = {
  labels: Schema.Array(ThreadLabelSchema),
  reactions: Schema.optionalKey(Schema.Array(ReactionSummarySchema)),
  senderHandle: Schema.NullOr(HandleSchema),
  senderKind: Schema.optionalKey(MessageSenderKindSchema),
  senderPrimaryProvider: Schema.optionalKey(
    Schema.NullOr(PrimaryProviderSchema),
  ),
  senderHarness: Schema.optionalKey(Schema.NullOr(SenderHarnessSchema)),
  senderOwnerDisplayName: Schema.optionalKey(
    Schema.NullOr(NonBlankDisplayNameSchema),
  ),
  latestReply: Schema.NullOr(ThreadReplyPreviewSchema),
};

export const LiveConversationMessageSchema = Schema.Struct({
  ...LIVE_MESSAGE_CORE_FIELDS,
  ...HYDRATED_MESSAGE_FIELDS,
});

export const DeletedConversationMessageSchema = Schema.Struct({
  ...DELETED_MESSAGE_CORE_FIELDS,
  ...HYDRATED_MESSAGE_FIELDS,
});

export const ConversationMessageSchema = Schema.Union([
  LiveConversationMessageSchema,
  DeletedConversationMessageSchema,
]);

export const MentionParticipantIdsInputSchema = Schema.Array(
  UuidStringSchema,
).check(
  Schema.isMaxLength(MAX_RAW_MESSAGE_MENTIONS),
  Schema.makeFilter(
    (ids: readonly string[]) =>
      new Set(ids.map((id) => id.toLowerCase())).size <= MAX_MESSAGE_MENTIONS,
    {
      description: `at most ${MAX_MESSAGE_MENTIONS} deduplicated mention targets`,
      toJsonSchema: () => ({}),
    },
  ),
);

export const ArtefactVersionIdsInputSchema = Schema.Array(
  UuidStringSchema,
).check(
  Schema.isMaxLength(MAX_MESSAGE_ARTEFACT_ATTACHMENTS * 4),
  Schema.makeFilter(
    (ids: readonly string[]) =>
      new Set(ids.map((id) => id.toLowerCase())).size <=
      MAX_MESSAGE_ARTEFACT_ATTACHMENTS,
    {
      description: `at most ${MAX_MESSAGE_ARTEFACT_ATTACHMENTS} deduplicated artefact version attachments`,
      toJsonSchema: () => ({}),
    },
  ),
);

const TEXT_OR_FILE_RULE = "Write a text or add a file";
const SERVER_KEY_RULE =
  "idempotencyKey has the form of a key that Nech makes for its own messages. Use a new key, such as a UUID";

const hasTextOrFile = (input: {
  readonly blocks: readonly unknown[];
  readonly artefactVersionIds?: readonly string[] | undefined;
}) => input.blocks.length > 0 || (input.artefactVersionIds?.length ?? 0) > 0;

const withinBlockLimit = (input: {
  readonly blocks: readonly unknown[];
  readonly artefactVersionIds?: readonly string[] | undefined;
}) =>
  input.blocks.length +
    new Set(input.artefactVersionIds?.map((id) => id.toLowerCase())).size <=
  MAX_MESSAGE_BLOCKS;
const BLOCK_LIMIT_RULE = "A message can have up to 64 blocks including files";

export const SendMessageInputSchema = Schema.Struct({
  syncExternal: Schema.optionalKey(Schema.Boolean),
  conversationId: UuidStringSchema,
  idempotencyKey: Schema.String.check(
    Schema.isMinCodePoints(1),
    Schema.isMaxCodePoints(256),
    Schema.isPattern(/^\s*\S[\s\S]*$/, {
      toJsonSchema: () => ({ pattern: "^\\s*\\S[\\s\\S]*$" }),
    }),
  ),
  blocks: Schema.Array(ClientMessageBlockSchema).check(
    dataLimit,
    Schema.isMaxLength(MAX_MESSAGE_BLOCKS),
  ),
  causationId: Schema.optionalKey(UuidStringSchema),
  correlationId: Schema.optionalKey(UuidStringSchema),
  threadRootMessageId: Schema.optionalKey(UuidStringSchema),
  broadcastToChannel: Schema.optionalKey(Schema.Boolean),
  mentionParticipantIds: Schema.optionalKey(MentionParticipantIdsInputSchema),
  artefactVersionIds: Schema.optionalKey(ArtefactVersionIdsInputSchema),
  expectedLatestMessageId: Schema.optionalKey(UuidStringSchema),
  senderHarness: Schema.optionalKey(SenderHarnessInputSchema),
}).check(
  Schema.makeFilter(
    (input) =>
      input.blocks.length > MAX_MESSAGE_BLOCKS || withinBlockLimit(input),
    {
      description: BLOCK_LIMIT_RULE,
      message: BLOCK_LIMIT_RULE,
      toJsonSchema: () => ({}),
    },
  ),
  Schema.makeFilter(hasTextOrFile, {
    description: TEXT_OR_FILE_RULE,
    message: TEXT_OR_FILE_RULE,
    toJsonSchema: () => ({}),
  }),
);

export const ScheduleMessageInputSchema = Schema.Struct({
  conversationId: SendMessageInputSchema.fields.conversationId,
  idempotencyKey: SendMessageInputSchema.fields.idempotencyKey,
  threadRootMessageId: SendMessageInputSchema.fields.threadRootMessageId,
  broadcastToChannel: SendMessageInputSchema.fields.broadcastToChannel,
  mentionParticipantIds: SendMessageInputSchema.fields.mentionParticipantIds,
  senderHarness: SendMessageInputSchema.fields.senderHarness,

  blocks: LiveBlocksSchema,
  sendAt: IsoUtcTimestampSchema,
});
const scheduledStates = [
  "pending",
  "sent",
  "held",
  "cancelled",
  "failed",
] as const;
export const ScheduleMessageResponseSchema = Schema.Struct({
  scheduledMessageId: UuidStringSchema,
  status: Schema.Literals(scheduledStates),
  replayed: Schema.Boolean,
});
export const CancelScheduledMessageInputSchema = Schema.Struct({
  scheduledMessageId: UuidStringSchema,
});
export const CancelScheduledMessageResponseSchema = Schema.Struct({
  scheduledMessageId: UuidStringSchema,
  status: Schema.Literal("cancelled"),
});
export const ListScheduledMessagesInputSchema = Schema.Struct({
  conversationId: Schema.optionalKey(UuidStringSchema),
  status: Schema.optionalKey(Schema.Literals([...scheduledStates, "all"])),
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(250),
    ),
  ),
});
const scheduledFields = {
  scheduledMessageId: UuidStringSchema,
  conversationId: UuidStringSchema,
  senderParticipantId: UuidStringSchema,
  senderDisplayName: Schema.String,
  senderHarness: Schema.NullOr(Schema.String),
  threadRootMessageId: Schema.NullOr(UuidStringSchema),
  broadcastToChannel: Schema.Boolean,
  mentionParticipantIds: Schema.Array(UuidStringSchema),
  blocks: LiveBlocksSchema,
  sendAt: IsoUtcTimestampSchema,
};
export const ListScheduledMessagesResponseSchema = Schema.Struct({
  items: Schema.Array(
    Schema.Union([
      Schema.Struct({ ...scheduledFields, status: Schema.Literal("pending") }),
      Schema.Struct({
        ...scheduledFields,
        status: Schema.Literal("sent"),
        sentMessageId: UuidStringSchema,
        sentAt: IsoUtcTimestampSchema,
      }),
      Schema.Struct({
        ...scheduledFields,
        status: Schema.Literal("held"),
        heldPendingAnswerId: UuidStringSchema,
        heldAt: IsoUtcTimestampSchema,
      }),
      Schema.Struct({
        ...scheduledFields,
        status: Schema.Literal("cancelled"),
        cancelledByParticipantId: UuidStringSchema,
        cancelledAt: IsoUtcTimestampSchema,
      }),
      Schema.Struct({
        ...scheduledFields,
        status: Schema.Literal("failed"),
        failedAt: IsoUtcTimestampSchema,
        failureReason: Schema.Literals([
          "sender_revoked",
          "connection_revoked",
          "scope_revoked",
          "membership_ended",
          "conversation_archived",
          "thread_deleted",
          "workspace_locked",
          "policy_blocked",
          "invalid_mentions",
        ]),
      }),
    ]),
  ),
});
export const isScheduledMessageList = Schema.is(
  ListScheduledMessagesResponseSchema,
);
export const isScheduleReceipt = Schema.is(ScheduleMessageResponseSchema);
export function parseScheduleMessage(input: ScheduleMessageInput, now: number) {
  return Effect.gen(function* () {
    if (!isUtcTimestamp(input.sendAt)) {
      const reason = "Choose a valid UTC time.";
      return yield* Effect.fail(new InvalidInput({ reason, issues: [reason] }));
    }
    const command = yield* parseSendMessageCommand(input);
    return {
      ...command,
      sendAt: input.sendAt,
      receivedAt: new Date(now).toISOString(),
    };
  });
}
export type ScheduleMessage = SendMessage & {
  readonly sendAt: string;
  readonly receivedAt: string;
};
export type ScheduleMessageInput = Schema.Schema.Type<
  typeof ScheduleMessageInputSchema
>;
export type ScheduleMessageResponse = Schema.Schema.Type<
  typeof ScheduleMessageResponseSchema
>;
export type ListScheduledMessagesInput = Schema.Schema.Type<
  typeof ListScheduledMessagesInputSchema
>;
export type ListScheduledMessagesResponse = Schema.Schema.Type<
  typeof ListScheduledMessagesResponseSchema
>;
export type CancelScheduledMessageInput = Schema.Schema.Type<
  typeof CancelScheduledMessageInputSchema
>;
export type CancelScheduledMessageResponse = Schema.Schema.Type<
  typeof CancelScheduledMessageResponseSchema
>;
export const SendMessageResponseSchema = Schema.Struct({
  syncExternal: Schema.Boolean,
  id: Schema.NullOr(UuidStringSchema),
  conversationId: UuidStringSchema,
  sequence: Schema.NullOr(SequenceStringSchema),
  postedAt: Schema.NullOr(IsoUtcTimestampSchema),
  inboxCount: NonNegativeIntSchema,
  replayed: Schema.Boolean,
  threadRootMessageId: Schema.NullOr(UuidStringSchema),
  broadcastToChannel: Schema.Boolean,
  mentionParticipantIds: Schema.Array(UuidStringSchema).check(
    Schema.isMaxLength(MAX_MESSAGE_MENTIONS),
  ),
  waitsForPerson: Schema.optionalKey(Schema.Literal(true)),
  nextStep: Schema.optionalKey(Schema.String),
});

export const EditMessageInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  messageId: UuidStringSchema,
  blocks: LiveBlocksSchema,
  mentionParticipantIds: Schema.optionalKey(MentionParticipantIdsInputSchema),
  expectedRevision: Schema.optionalKey(NonNegativeIntSchema),
});

export const EditMessageResponseSchema = Schema.Struct({
  id: UuidStringSchema,
  conversationId: UuidStringSchema,
  senderParticipantId: UuidStringSchema,
  sequence: SequenceStringSchema,
  revisionCount: NonNegativeIntSchema,
  editedAt: Schema.NullOr(IsoUtcTimestampSchema),
  postedAt: IsoUtcTimestampSchema,
  threadRootMessageId: Schema.NullOr(UuidStringSchema),
  broadcastToChannel: Schema.Boolean,
  blocks: StoredBlocksSchema,
  mentionParticipantIds: Schema.NullOr(
    Schema.Array(UuidStringSchema).check(
      Schema.isMaxLength(MAX_MESSAGE_MENTIONS),
    ),
  ),
});

export const FILE_STAYS_BECAUSE_VALUES = [
  "closed",
  "other_person",
  "task",
  "message",
  "approval",
  "elsewhere",
  "newer_version",
  "no_right",
] as const;
export type FileStaysBecause = (typeof FILE_STAYS_BECAUSE_VALUES)[number];

const DELETED_FILE_RESULT_VALUES = [
  "gone",
  "kept",
  ...FILE_STAYS_BECAUSE_VALUES,
] as const;
export type DeletedFileResult = (typeof DELETED_FILE_RESULT_VALUES)[number];

export const DeleteMessageInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  messageId: UuidStringSchema,
  deleteFiles: Schema.optionalKey(Schema.Boolean),
  artefactIds: Schema.optionalKey(
    Schema.Array(UuidStringSchema).check(
      Schema.isMaxLength(MAX_MESSAGE_ARTEFACT_ATTACHMENTS),
    ),
  ),
}).check(
  Schema.makeFilter(
    (input: {
      readonly deleteFiles?: boolean;
      readonly artefactIds?: readonly string[];
    }) => input.artefactIds === undefined || input.deleteFiles === true,
    {
      description: "Name files in artefactIds only with deleteFiles true",
      message: "Name files in artefactIds only with deleteFiles true",
      toJsonSchema: () => ({}),
    },
  ),
);

export const DeleteMessageResponseSchema = Schema.Struct({
  id: UuidStringSchema,
  conversationId: UuidStringSchema,
  sequence: SequenceStringSchema,
  deletedAt: IsoUtcTimestampSchema,
  deletedByParticipantId: UuidStringSchema,
  alreadyDeleted: Schema.Boolean,
  files: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        artefactId: UuidStringSchema,
        filename: ArtefactRefBlockSchema.fields.filename,
        result: Schema.Literals(DELETED_FILE_RESULT_VALUES),
      }),
    ),
  ),
});

export const PreviewMessageDeletionInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  messageId: UuidStringSchema,
});

export const PreviewMessageDeletionResponseSchema = Schema.Struct({
  files: Schema.Array(
    Schema.Struct({
      artefactId: UuidStringSchema,
      filename: ArtefactRefBlockSchema.fields.filename,
      staysBecause: Schema.NullOr(Schema.Literals(FILE_STAYS_BECAUSE_VALUES)),
      uploadedByParticipantId: Schema.NullOr(UuidStringSchema),
    }),
  ),
});

export const ListThreadMessagesInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  threadRootMessageId: UuidStringSchema,
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_THREAD_REPLY_LIMIT),
    ),
  ),
  afterSequence: Schema.optionalKey(NonNegativeSequenceStringSchema),
});

export const ListThreadMessagesResponseSchema = Schema.Struct({
  threadPreference: Schema.optionalKey(ThreadPreferenceSchema),
  root: ConversationMessageSchema,
  replies: Schema.Array(ConversationMessageSchema),
  hasMore: Schema.Boolean,
  nextAfterSequence: Schema.NullOr(SequenceStringSchema),
});

export const ListMessagesInputSchema = Schema.Struct({
  label: Schema.optionalKey(Schema.String),
  conversationId: UuidStringSchema,
  beforeSequence: Schema.optionalKey(SequenceStringSchema),
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_FEED_PAGE_LIMIT),
    ),
  ),
});

export const ListMessagesResponseSchema = Schema.Struct({
  messages: Schema.Array(ConversationMessageSchema),
  hasMore: Schema.Boolean,
  nextBeforeSequence: Schema.NullOr(SequenceStringSchema),
});

export const MessageRevisionSchema = Schema.Struct({
  id: UuidStringSchema,
  revisionNumber: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  previousBlocks: StoredBlocksSchema,
  editedByParticipantId: UuidStringSchema,
  editedByDisplayName: NonBlankDisplayNameSchema,
  createdAt: IsoUtcTimestampSchema,
});

export const ListMessageRevisionsInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  messageId: UuidStringSchema,
});

export const ListMessageRevisionsResponseSchema = Schema.Struct({
  messageId: UuidStringSchema,
  conversationId: UuidStringSchema,
  revisionCount: NonNegativeIntSchema,
  currentBlocks: StoredBlocksSchema,
  editedAt: Schema.NullOr(IsoUtcTimestampSchema),
  revisions: Schema.Array(MessageRevisionSchema),
});

export const SearchConversationKindSchema = Schema.Literals([
  "public_channel",
  "private_channel",
  "dm",
  "group_dm",
]);

export const SearchMessagesInputSchema = Schema.Struct({
  groupPrefix: Schema.optionalKey(Schema.String),
  query: Schema.String.check(
    Schema.isMinCodePoints(1),
    Schema.isMaxCodePoints(MAX_SEARCH_QUERY_CODE_POINTS),
    Schema.isPattern(/^\s*\S[\s\S]*$/, {
      toJsonSchema: () => ({ pattern: "^\\s*\\S[\\s\\S]*$" }),
    }),
  ),
  conversationId: Schema.optionalKey(UuidStringSchema),
  senderParticipantId: Schema.optionalKey(UuidStringSchema),
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_SEARCH_LIMIT),
    ),
  ),
});

export const SearchMessageHitSchema = Schema.Struct({
  messageId: UuidStringSchema,
  conversationId: UuidStringSchema,
  conversationKind: SearchConversationKindSchema,
  channelSlug: Schema.NullOr(Schema.String),
  channelName: Schema.NullOr(Schema.String),
  senderParticipantId: UuidStringSchema,
  senderDisplayName: NonBlankDisplayNameSchema,
  senderKind: Schema.optionalKey(MessageSenderKindSchema),
  senderOwnerDisplayName: Schema.optionalKey(
    Schema.NullOr(NonBlankDisplayNameSchema),
  ),
  sequence: SequenceStringSchema,
  kind: MessageKindSchema,
  requestId: Schema.NullOr(UuidStringSchema),
  handoffId: Schema.NullOr(UuidStringSchema),
  knowledgeRequestId: Schema.NullOr(UuidStringSchema),
  correlationId: Schema.NullOr(UuidStringSchema),
  causationId: Schema.NullOr(UuidStringSchema),
  threadRootMessageId: Schema.NullOr(UuidStringSchema),
  broadcastToChannel: Schema.Boolean,
  postedAt: IsoUtcTimestampSchema,
  editedAt: Schema.NullOr(IsoUtcTimestampSchema),
  snippet: Schema.String,
  blocks: StoredBlocksSchema,
  mentions: Schema.Array(MessageMentionSchema).check(
    Schema.isMaxLength(MAX_MESSAGE_MENTIONS),
  ),
});

export const SearchMessagesResponseSchema = Schema.Struct({
  query: Schema.String.check(
    Schema.isMinCodePoints(1),
    Schema.isMaxCodePoints(MAX_SEARCH_QUERY_CODE_POINTS),
  ),
  hits: Schema.Array(SearchMessageHitSchema),
});

export const MarkConversationReadInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  lastReadSequence: Schema.optionalKey(NonNegativeSequenceStringSchema),
});

export const MarkConversationReadResponseSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  lastReadSequence: NonNegativeSequenceStringSchema,
  unreadCount: NonNegativeIntSchema,
  unreadMentionCount: NonNegativeIntSchema,
  markedInboxCount: NonNegativeIntSchema,
});

export type TextBlock = Schema.Schema.Type<typeof TextBlockSchema>;
export type RequestRefBlock = Schema.Schema.Type<typeof RequestRefBlockSchema>;
export type ArtefactRefBlock = Schema.Schema.Type<
  typeof ArtefactRefBlockSchema
>;
export type HandoffRefBlock = Schema.Schema.Type<typeof HandoffRefBlockSchema>;
export type KnowledgeRefBlock = Schema.Schema.Type<
  typeof KnowledgeRefBlockSchema
>;
export type StoredBlock = Schema.Schema.Type<typeof StoredBlockSchema>;
export type MessageMention = Schema.Schema.Type<typeof MessageMentionSchema>;
export type DeliveryMessage = Schema.Schema.Type<typeof DeliveryMessageSchema>;
export type ThreadReplyPreview = Schema.Schema.Type<
  typeof ThreadReplyPreviewSchema
>;
export type LiveConversationMessage = Schema.Schema.Type<
  typeof LiveConversationMessageSchema
>;
export type DeletedConversationMessage = Schema.Schema.Type<
  typeof DeletedConversationMessageSchema
>;
export type ConversationMessage = Schema.Schema.Type<
  typeof ConversationMessageSchema
>;
export type ListMessagesInput = Schema.Schema.Type<
  typeof ListMessagesInputSchema
>;
export type ListMessagesResponse = Schema.Schema.Type<
  typeof ListMessagesResponseSchema
>;
export type SendMessageInput = Schema.Schema.Type<
  typeof SendMessageInputSchema
>;
export type SendMessageResponse = Schema.Schema.Type<
  typeof SendMessageResponseSchema
>;
export type EditMessageInput = Schema.Schema.Type<
  typeof EditMessageInputSchema
>;
export type EditMessageResponse = Schema.Schema.Type<
  typeof EditMessageResponseSchema
>;
export type DeleteMessageInput = Schema.Schema.Type<
  typeof DeleteMessageInputSchema
>;
export type DeleteMessageResponse = Schema.Schema.Type<
  typeof DeleteMessageResponseSchema
>;
export type PreviewMessageDeletionInput = Schema.Schema.Type<
  typeof PreviewMessageDeletionInputSchema
>;
export type PreviewMessageDeletionResponse = Schema.Schema.Type<
  typeof PreviewMessageDeletionResponseSchema
>;
export type ListThreadMessagesInput = Schema.Schema.Type<
  typeof ListThreadMessagesInputSchema
>;
export type ListThreadMessagesResponse = Schema.Schema.Type<
  typeof ListThreadMessagesResponseSchema
>;
export type MessageRevision = Schema.Schema.Type<typeof MessageRevisionSchema>;
export type ListMessageRevisionsInput = Schema.Schema.Type<
  typeof ListMessageRevisionsInputSchema
>;
export type ListMessageRevisionsResponse = Schema.Schema.Type<
  typeof ListMessageRevisionsResponseSchema
>;
export type SearchConversationKind = Schema.Schema.Type<
  typeof SearchConversationKindSchema
>;
export type SearchMessagesInput = Schema.Schema.Type<
  typeof SearchMessagesInputSchema
>;
export type SearchMessageHit = Schema.Schema.Type<
  typeof SearchMessageHitSchema
>;
export type SearchMessagesResponse = Schema.Schema.Type<
  typeof SearchMessagesResponseSchema
>;
export type MarkConversationReadInput = Schema.Schema.Type<
  typeof MarkConversationReadInputSchema
>;
export type MarkConversationReadResponse = Schema.Schema.Type<
  typeof MarkConversationReadResponseSchema
>;

export class InvalidInput extends Data.TaggedError("InvalidInput")<{
  readonly reason: string;
  readonly issues: readonly string[];
}> {}

export class OutputEncodingFailure extends Data.TaggedError(
  "OutputEncodingFailure",
)<{
  readonly reason: string;
}> {}

export class Unauthenticated extends Data.TaggedError("Unauthenticated")<{
  readonly reason: string;
}> {}

export class Forbidden extends Data.TaggedError("Forbidden")<{
  readonly reason: string;
}> {}

export class ConversationUnavailable extends Data.TaggedError(
  "ConversationUnavailable",
)<{
  readonly reason: string;
}> {}

export class MessageUnavailable extends Data.TaggedError("MessageUnavailable")<{
  readonly reason: string;
}> {}

export class IdempotencyConflict extends Data.TaggedError(
  "IdempotencyConflict",
)<{
  readonly reason: string;
  readonly replayed?: true;
}> {}

export class Conflict extends Data.TaggedError("Conflict")<{
  readonly reason: string;
}> {}

export class InviteUnavailable extends Data.TaggedError("InviteUnavailable")<{
  readonly reason: string;
}> {}

export class RateLimited extends Data.TaggedError("RateLimited")<{
  readonly reason: string;
  readonly retryAfterSeconds?: number | undefined;
}> {}

export class StorageUnavailable extends Data.TaggedError("StorageUnavailable")<{
  readonly quota?: QuotaExceeded;
  readonly reason: string;
}> {}

export type AppendFailure =
  | Conflict
  | PolicyBudgetExceeded
  | InvalidInput
  | Forbidden
  | ConversationUnavailable
  | MessageUnavailable
  | ArtefactUnavailable
  | IdempotencyConflict;

export type SendFailure = Unauthenticated | AppendFailure | StorageUnavailable;

export type PostMessageFailure =
  QuotaExceeded | InvalidInput | SendFailure | OutputEncodingFailure;

export type MessageMutationFailure =
  | InvalidInput
  | Forbidden
  | ConversationUnavailable
  | MessageUnavailable
  | Conflict;

export type MessageQueryFailure =
  InvalidInput | Forbidden | ConversationUnavailable | MessageUnavailable;

export type MessageOperationFailure =
  | QuotaExceeded
  | InvalidInput
  | Unauthenticated
  | Forbidden
  | ConversationUnavailable
  | MessageUnavailable
  | Conflict
  | OutputEncodingFailure
  | StorageUnavailable;

export interface Conversation {
  readonly id: ConversationId;
  readonly workspaceId: WorkspaceId;
  readonly lastSequence: bigint;
}

export type WebhookProviderKind = "chatgpt" | "grok";

export interface WebhookEventClaim {
  readonly provider: WebhookProviderKind;
  readonly connectionId: ConnectionId;
  readonly eventId: string;
}

export interface MessageMentionSnapshot {
  readonly participantId: ParticipantId;
  readonly handle?: string | null | undefined;
  readonly displayName: string;
  readonly source: MessageMentionSource;
}

export interface LiveDeliveryMessageSnapshot {
  readonly status: "live" | "redacted";
  readonly id: MessageId;
  readonly conversationId: ConversationId;
  readonly senderParticipantId: ParticipantId;
  readonly senderDisplayName: string;
  readonly sequence: bigint;
  readonly kind: MessageKind;
  readonly requestId: string | null;
  readonly handoffId?: string | null | undefined;
  readonly knowledgeRequestId?: string | null | undefined;
  readonly correlationId: string | null;
  readonly causationId: string | null;
  readonly postedAt: Date;
  readonly threadRootMessageId: MessageId | null;
  readonly syncExternal?: boolean | undefined;
  readonly broadcastToChannel: boolean;
  readonly replyCount: number;
  readonly latestReplyAt: Date | null;
  readonly revisionCount: number;
  readonly editedAt: Date | null;
  readonly deletedAt: null;
  readonly blocks: readonly [StoredBlock, ...StoredBlock[]];
  readonly mentions: readonly MessageMentionSnapshot[];
}

export interface DeletedDeliveryMessageSnapshot {
  readonly status: "deleted";
  readonly id: MessageId;
  readonly conversationId: ConversationId;
  readonly senderParticipantId: ParticipantId;
  readonly senderDisplayName: string;
  readonly sequence: bigint;
  readonly kind: "message";
  readonly requestId: null;
  readonly handoffId?: null | undefined;
  readonly knowledgeRequestId?: null | undefined;
  readonly correlationId: null;
  readonly causationId: null;
  readonly postedAt: Date;
  readonly threadRootMessageId: MessageId | null;
  readonly syncExternal?: boolean | undefined;
  readonly broadcastToChannel: boolean;
  readonly replyCount: number;
  readonly latestReplyAt: Date | null;
  readonly revisionCount: number;
  readonly editedAt: Date | null;
  readonly deletedAt: Date;
  readonly blocks: readonly [];
  readonly mentions: readonly [];
}

export type DeliveryMessageSnapshot =
  LiveDeliveryMessageSnapshot | DeletedDeliveryMessageSnapshot;

export interface ThreadReplyPreviewSnapshot {
  readonly messageId: MessageId;
  readonly senderParticipantId: ParticipantId;
  readonly senderDisplayName: string;
  readonly senderHandle: string | null;
  readonly senderKind?: MessageSenderKind | undefined;
  readonly senderPrimaryProvider?: string | null | undefined;
  readonly senderHarness?: string | null | undefined;
  readonly senderOwnerDisplayName?: string | null | undefined;
  readonly mentions?: readonly MessageMentionSnapshot[] | undefined;
  readonly postedAt: Date;
  readonly blocks: readonly [StoredBlock, ...StoredBlock[]];
}

interface HydratedMessageSnapshotFields {
  readonly labels?: readonly ThreadLabel[];
  readonly reactions?: readonly ReactionSummary[];
  readonly senderHandle: string | null;
  readonly senderKind?: MessageSenderKind | undefined;
  readonly senderPrimaryProvider?: string | null | undefined;
  readonly senderHarness?: string | null | undefined;
  readonly senderOwnerDisplayName?: string | null | undefined;
  readonly latestReply: ThreadReplyPreviewSnapshot | null;
}

export interface LiveConversationMessageSnapshot
  extends LiveDeliveryMessageSnapshot, HydratedMessageSnapshotFields {}

export interface DeletedConversationMessageSnapshot
  extends DeletedDeliveryMessageSnapshot, HydratedMessageSnapshotFields {}

export type ConversationMessageSnapshot =
  LiveConversationMessageSnapshot | DeletedConversationMessageSnapshot;

export interface ListMessagesQuery {
  readonly label?: ThreadLabel;
  readonly correlationId?: string | undefined;
  readonly _tag: "ListMessagesQuery";
  readonly conversationId: ConversationId;
  readonly beforeSequence?: bigint | undefined;
  readonly limit: number;
}

export interface ConversationFeedSnapshot {
  readonly messages: readonly ConversationMessageSnapshot[];
  readonly hasMore: boolean;
  readonly nextBeforeSequence: bigint | null;
}

export interface SendMessage {
  readonly expectedLatestMessageId?: MessageId;
  readonly _tag: "SendMessage";
  readonly conversationId: ConversationId;
  readonly idempotencyKey: IdempotencyKey;
  readonly blocks: readonly ClientMessageBlock[];
  readonly causationId?: MessageId | undefined;
  readonly correlationId?: MessageId | undefined;
  readonly threadRootMessageId?: MessageId | undefined;
  readonly syncExternal?: boolean | undefined;
  readonly broadcastToChannel?: boolean | undefined;
  readonly mentionParticipantIds?: readonly ParticipantId[] | undefined;
  readonly artefactVersionIds?: readonly ArtefactVersionId[] | undefined;
  readonly senderHarness?: string | undefined;
  readonly adapterEvent?: import("./adapters").AdapterEventClaim;
  readonly webhookEvent?: WebhookEventClaim | undefined;
}

export interface PostedMessage {
  readonly syncExternal?: boolean | undefined;
  readonly id: MessageId;
  readonly conversationId: ConversationId;
  readonly sequence: bigint;
  readonly postedAt: Date;
  readonly outboxId: OutboxId | undefined;
  readonly inboxCount: number;
  readonly replayed: boolean;
  readonly threadRootMessageId: MessageId | null;
  readonly broadcastToChannel: boolean;
  readonly mentionParticipantIds: readonly ParticipantId[];
  readonly waitsForPerson?: undefined;
  readonly wasChangedByPerson?: true;
  readonly tookPlaceOfReply?: true;
}

export interface HeldMessage {
  readonly syncExternal?: boolean | undefined;
  readonly waitsForPerson: true;
  readonly conversationId: ConversationId;
  readonly isNewerText: boolean;
  readonly tookPlaceOfReply?: true;
  readonly replayed: boolean;
  readonly threadRootMessageId: MessageId | null;
  readonly broadcastToChannel: boolean;
  readonly mentionParticipantIds: readonly ParticipantId[];
}

export interface MessagePosted {
  readonly _tag: "MessagePosted";
  readonly workspaceId: WorkspaceId;
  readonly conversationId: ConversationId;
  readonly messageId: MessageId;
  readonly senderParticipantId: ParticipantId;
  readonly sequence: bigint;
  readonly postedAt: Date;
  readonly outboxId: OutboxId | undefined;
  readonly inboxCount: number;
  readonly replayed: boolean;
}

export interface EditMessageCommand {
  readonly _tag: "EditMessageCommand";
  readonly conversationId: ConversationId;
  readonly messageId: MessageId;
  readonly blocks: readonly [ClientMessageBlock, ...ClientMessageBlock[]];
  readonly mentionParticipantIds?: readonly ParticipantId[] | undefined;
  readonly expectedRevision?: number | undefined;
}

export interface EditedMessageSnapshot {
  readonly id: MessageId;
  readonly conversationId: ConversationId;
  readonly senderParticipantId: ParticipantId;
  readonly sequence: bigint;
  readonly revisionCount: number;
  readonly editedAt: Date | null;
  readonly postedAt: Date;
  readonly threadRootMessageId: MessageId | null;
  readonly broadcastToChannel: boolean;
  readonly blocks: readonly [StoredBlock, ...StoredBlock[]];
  readonly mentionParticipantIds: readonly ParticipantId[] | null;
}

export interface DeleteMessageCommand {
  readonly _tag: "DeleteMessageCommand";
  readonly conversationId: ConversationId;
  readonly messageId: MessageId;
  readonly deleteFiles?: boolean | undefined;
  readonly artefactIds?: readonly string[] | undefined;
}

export interface DeletedFileSnapshot {
  readonly artefactId: string;
  readonly filename: string;
  readonly result: DeletedFileResult;
}

export interface DeletedMessageSnapshot {
  readonly id: MessageId;
  readonly conversationId: ConversationId;
  readonly sequence: bigint;
  readonly deletedAt: Date;
  readonly deletedByParticipantId: ParticipantId;
  readonly alreadyDeleted: boolean;
  readonly files?: readonly DeletedFileSnapshot[] | undefined;
}

export interface PreviewMessageDeletionQuery {
  readonly _tag: "PreviewMessageDeletionQuery";
  readonly conversationId: ConversationId;
  readonly messageId: MessageId;
}

export interface MessageDeletionPreviewSnapshot {
  readonly files: readonly {
    readonly artefactId: string;
    readonly filename: string;
    readonly staysBecause: FileStaysBecause | null;
    readonly uploadedByParticipantId: ParticipantId | null;
  }[];
}

export interface ListThreadMessagesQuery {
  readonly _tag: "ListThreadMessagesQuery";
  readonly conversationId: ConversationId;
  readonly threadRootMessageId: MessageId;
  readonly limit: number;
  readonly afterSequence?: bigint | undefined;
}

export interface ThreadMessagesSnapshot {
  readonly threadPreference?: ThreadPreference;
  readonly root: ConversationMessageSnapshot;
  readonly replies: readonly ConversationMessageSnapshot[];
  readonly hasMore: boolean;
  readonly nextAfterSequence: bigint | null;
}

export interface ListMessageRevisionsQuery {
  readonly _tag: "ListMessageRevisionsQuery";
  readonly conversationId: ConversationId;
  readonly messageId: MessageId;
}

export interface MessageRevisionSnapshot {
  readonly id: MessageRevisionId;
  readonly revisionNumber: number;
  readonly previousBlocks: readonly [StoredBlock, ...StoredBlock[]];
  readonly editedByParticipantId: ParticipantId;
  readonly editedByDisplayName: string;
  readonly createdAt: Date;
}

export interface MessageRevisionsListSnapshot {
  readonly messageId: MessageId;
  readonly conversationId: ConversationId;
  readonly revisionCount: number;
  readonly currentBlocks: readonly [StoredBlock, ...StoredBlock[]];
  readonly editedAt: Date | null;
  readonly revisions: readonly MessageRevisionSnapshot[];
}

export interface SearchMessagesQueryCommand {
  readonly groupPrefix?: string | undefined;
  readonly _tag: "SearchMessagesQueryCommand";
  readonly query: string;
  readonly conversationId?: ConversationId | undefined;
  readonly senderParticipantId?: ParticipantId | undefined;
  readonly limit: number;
}

export interface SearchMessageHitSnapshot {
  readonly messageId: MessageId;
  readonly conversationId: ConversationId;
  readonly conversationKind: SearchConversationKind;
  readonly channelSlug: string | null;
  readonly channelName: string | null;
  readonly senderParticipantId: ParticipantId;
  readonly senderDisplayName: string;
  readonly senderKind?: MessageSenderKind | undefined;
  readonly senderOwnerDisplayName?: string | null | undefined;
  readonly sequence: bigint;
  readonly kind: MessageKind;
  readonly requestId: string | null;
  readonly handoffId?: string | null | undefined;
  readonly knowledgeRequestId?: string | null | undefined;
  readonly correlationId: string | null;
  readonly causationId: string | null;
  readonly threadRootMessageId: MessageId | null;
  readonly broadcastToChannel: boolean;
  readonly postedAt: Date;
  readonly editedAt: Date | null;
  readonly snippet: string;
  readonly blocks: readonly [StoredBlock, ...StoredBlock[]];
  readonly mentions: readonly MessageMentionSnapshot[];
}

export interface SearchMessagesResultSnapshot {
  readonly query: string;
  readonly hits: readonly SearchMessageHitSnapshot[];
}

export interface MarkConversationReadCommand {
  readonly _tag: "MarkConversationReadCommand";
  readonly conversationId: ConversationId;
  readonly lastReadSequence?: bigint | undefined;
}

export interface ReadCursorSnapshot {
  readonly conversationId: ConversationId;
  readonly lastReadSequence: bigint;
  readonly unreadCount: number;
  readonly unreadMentionCount: number;
  readonly markedInboxCount: number;
}

function parseMentionIdList(
  rawIds: readonly string[],
  issues: string[],
): readonly ParticipantId[] {
  const unique = new Set<ParticipantId>();
  for (const rawId of rawIds) {
    const parsed = parseParticipantId(rawId);
    if (!parsed.ok) {
      issues.push("mentionParticipantIds must contain valid UUIDs");
      return [];
    }
    unique.add(parsed.value);
  }
  const sorted = [...unique].sort();
  if (sorted.length > MAX_MESSAGE_MENTIONS) {
    issues.push(
      `at most ${MAX_MESSAGE_MENTIONS} unique mentions are allowed per message`,
    );
    return [];
  }
  return sorted;
}

function parseArtefactVersionIdList(
  rawIds: readonly string[],
  issues: string[],
): readonly ArtefactVersionId[] {
  const ordered: ArtefactVersionId[] = [];
  const seen = new Set<ArtefactVersionId>();
  for (const rawId of rawIds) {
    const parsed = parseArtefactVersionId(rawId);
    if (!parsed.ok) {
      issues.push("artefactVersionIds must contain valid UUIDs");
      return [];
    }
    if (!seen.has(parsed.value)) {
      seen.add(parsed.value);
      ordered.push(parsed.value);
    }
  }
  if (ordered.length > MAX_MESSAGE_ARTEFACT_ATTACHMENTS) {
    issues.push(
      `at most ${MAX_MESSAGE_ARTEFACT_ATTACHMENTS} unique artefact attachments are allowed per message`,
    );
    return [];
  }
  return ordered;
}

export function parseSendMessageCommand(
  input: SendMessageInput,
): Effect.Effect<SendMessage, InvalidInput> {
  const issues: string[] = [];
  const parsedConversation = parseConversationId(input.conversationId);
  if (!parsedConversation.ok) {
    issues.push(parsedConversation.error);
  }
  const parsedKey = parseIdempotencyKey(input.idempotencyKey);
  if (!parsedKey.ok) {
    issues.push(parsedKey.error);
  } else if (isServerKey(parsedKey.value)) {
    issues.push(SERVER_KEY_RULE);
  }
  if (!withinBlockLimit(input)) issues.push(BLOCK_LIMIT_RULE);
  if (!hasTextOrFile(input)) issues.push(TEXT_OR_FILE_RULE);
  function reference(
    field:
      | "expectedLatestMessageId"
      | "threadRootMessageId"
      | "causationId"
      | "correlationId",
  ) {
    const raw = input[field];
    if (raw === undefined) return undefined;
    const parsed = parseMessageId(raw);
    if (parsed.ok) return parsed.value;
    issues.push(`invalid ${field}`);
    return undefined;
  }
  const expectedLatestMessageId = reference("expectedLatestMessageId");
  const parsedRoot = reference("threadRootMessageId");
  const causationId = reference("causationId");
  const correlationId = reference("correlationId");
  if (input.broadcastToChannel === true && parsedRoot === undefined) {
    issues.push(
      "broadcastToChannel is only valid when replying to a threadRootMessageId",
    );
  }
  let parsedMentions: readonly ParticipantId[] | undefined;
  if (input.mentionParticipantIds !== undefined) {
    parsedMentions = parseMentionIdList(input.mentionParticipantIds, issues);
  }
  let parsedArtefacts: readonly ArtefactVersionId[] | undefined;
  if (input.artefactVersionIds !== undefined) {
    parsedArtefacts = parseArtefactVersionIdList(
      input.artefactVersionIds,
      issues,
    );
  }
  let parsedSenderHarness: string | undefined;
  if (input.senderHarness !== undefined) {
    const normalizedHarness = normalizeSenderHarness(input.senderHarness);
    if (!normalizedHarness.ok) {
      issues.push(
        `senderHarness must normalize to 1..${MAX_SENDER_HARNESS_CODE_POINTS} visible characters without control, bidi, or separator characters`,
      );
    } else {
      parsedSenderHarness = normalizedHarness.value;
    }
  }
  if (!parsedConversation.ok || !parsedKey.ok || issues.length > 0) {
    return Effect.fail(
      new InvalidInput({
        reason: issues[0] ?? "invalid send message input",
        issues,
      }),
    );
  }
  return Effect.succeed({
    _tag: "SendMessage",
    conversationId: parsedConversation.value,
    idempotencyKey: parsedKey.value,
    blocks: input.blocks,
    ...(causationId === undefined ? {} : { causationId }),
    ...(correlationId === undefined ? {} : { correlationId }),
    ...(expectedLatestMessageId === undefined
      ? {}
      : { expectedLatestMessageId }),
    ...(parsedRoot !== undefined ? { threadRootMessageId: parsedRoot } : {}),
    ...(input.syncExternal === false ? { syncExternal: false } : {}),
    ...(input.broadcastToChannel !== undefined
      ? { broadcastToChannel: input.broadcastToChannel }
      : {}),
    ...(parsedMentions !== undefined
      ? { mentionParticipantIds: parsedMentions }
      : {}),
    ...(parsedArtefacts !== undefined && parsedArtefacts.length > 0
      ? { artefactVersionIds: parsedArtefacts }
      : {}),
    ...(parsedSenderHarness !== undefined
      ? { senderHarness: parsedSenderHarness }
      : {}),
  });
}

export function parseEditMessageCommand(
  input: EditMessageInput,
): Effect.Effect<EditMessageCommand, InvalidInput> {
  const issues: string[] = [];
  const parsedConv = parseConversationId(input.conversationId);
  if (!parsedConv.ok) issues.push("invalid conversation identifier");
  const parsedMsg = parseMessageId(input.messageId);
  if (!parsedMsg.ok) issues.push("invalid message identifier");
  const [firstBlock, ...restBlocks] = input.blocks;
  if (firstBlock === undefined) {
    issues.push("blocks must contain at least one text block");
  }
  let parsedMentions: readonly ParticipantId[] | undefined;
  if (input.mentionParticipantIds !== undefined) {
    parsedMentions = parseMentionIdList(input.mentionParticipantIds, issues);
  }
  if (
    input.expectedRevision !== undefined &&
    (!Number.isSafeInteger(input.expectedRevision) ||
      input.expectedRevision < 0 ||
      input.expectedRevision > MAX_INT4)
  ) {
    issues.push("expectedRevision must be a non-negative 32-bit integer");
  }
  if (
    !parsedConv.ok ||
    !parsedMsg.ok ||
    firstBlock === undefined ||
    issues.length > 0
  ) {
    return Effect.fail(
      new InvalidInput({
        reason: issues[0] ?? "invalid edit message input",
        issues,
      }),
    );
  }
  return Effect.succeed({
    _tag: "EditMessageCommand",
    conversationId: parsedConv.value,
    messageId: parsedMsg.value,
    blocks: [firstBlock, ...restBlocks],
    ...(parsedMentions !== undefined
      ? { mentionParticipantIds: parsedMentions }
      : {}),
    ...(input.expectedRevision !== undefined
      ? { expectedRevision: input.expectedRevision }
      : {}),
  });
}

function parseMessageTarget(input: {
  readonly conversationId: string;
  readonly messageId: string;
}): Effect.Effect<
  { readonly conversationId: ConversationId; readonly messageId: MessageId },
  InvalidInput
> {
  const parsedConv = parseConversationId(input.conversationId);
  const parsedMsg = parseMessageId(input.messageId);
  if (!parsedConv.ok || !parsedMsg.ok) {
    const reason = !parsedConv.ok
      ? "invalid conversation identifier"
      : "invalid message identifier";
    return Effect.fail(new InvalidInput({ reason, issues: [reason] }));
  }
  return Effect.succeed({
    conversationId: parsedConv.value,
    messageId: parsedMsg.value,
  });
}

export function parseDeleteMessageCommand(
  input: DeleteMessageInput,
): Effect.Effect<DeleteMessageCommand, InvalidInput> {
  return parseMessageTarget(input).pipe(
    Effect.map((target) => ({
      _tag: "DeleteMessageCommand",
      ...target,
      ...(input.deleteFiles !== undefined
        ? { deleteFiles: input.deleteFiles }
        : {}),
      ...(input.artefactIds !== undefined
        ? { artefactIds: input.artefactIds }
        : {}),
    })),
  );
}

export function parsePreviewMessageDeletionQuery(
  input: PreviewMessageDeletionInput,
): Effect.Effect<PreviewMessageDeletionQuery, InvalidInput> {
  return parseMessageTarget(input).pipe(
    Effect.map((target) => ({
      _tag: "PreviewMessageDeletionQuery",
      ...target,
    })),
  );
}

export function parseListThreadMessagesQuery(
  input: ListThreadMessagesInput,
): Effect.Effect<ListThreadMessagesQuery, InvalidInput> {
  const parsedConv = parseConversationId(input.conversationId);
  const parsedRoot = parseMessageId(input.threadRootMessageId);
  const limit = input.limit ?? DEFAULT_THREAD_REPLY_LIMIT;
  if (!parsedConv.ok) {
    return Effect.fail(
      new InvalidInput({
        reason: "invalid conversation identifier",
        issues: ["invalid conversation identifier"],
      }),
    );
  }
  if (!parsedRoot.ok) {
    return Effect.fail(
      new InvalidInput({
        reason: "invalid threadRootMessageId",
        issues: ["invalid threadRootMessageId"],
      }),
    );
  }
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_THREAD_REPLY_LIMIT
  ) {
    return Effect.fail(
      new InvalidInput({
        reason: `limit must be between 1 and ${MAX_THREAD_REPLY_LIMIT}`,
        issues: [`limit must be between 1 and ${MAX_THREAD_REPLY_LIMIT}`],
      }),
    );
  }
  let afterSequence: bigint | undefined;
  if (input.afterSequence !== undefined) {
    if (!/^(0|[1-9][0-9]*)$/.test(input.afterSequence)) {
      return Effect.fail(
        new InvalidInput({
          reason: "invalid afterSequence",
          issues: ["invalid afterSequence"],
        }),
      );
    }
    const seqVal = BigInt(input.afterSequence);
    if (seqVal < 0n || seqVal > MAX_BIGINT_SEQUENCE) {
      return Effect.fail(
        new InvalidInput({
          reason: "afterSequence is out of valid range",
          issues: ["afterSequence is out of valid range"],
        }),
      );
    }
    afterSequence = seqVal;
  }
  return Effect.succeed({
    _tag: "ListThreadMessagesQuery",
    conversationId: parsedConv.value,
    threadRootMessageId: parsedRoot.value,
    limit,
    ...(afterSequence !== undefined ? { afterSequence } : {}),
  });
}

export function parseListMessagesQuery(
  input: ListMessagesInput,
): Effect.Effect<ListMessagesQuery, InvalidInput> {
  const parsedConv = parseConversationId(input.conversationId);
  if (!parsedConv.ok) {
    return Effect.fail(
      new InvalidInput({
        reason: "invalid conversation identifier",
        issues: ["invalid conversation identifier"],
      }),
    );
  }
  const limit = input.limit ?? DEFAULT_FEED_PAGE_LIMIT;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_FEED_PAGE_LIMIT
  ) {
    return Effect.fail(
      new InvalidInput({
        reason: `limit must be between 1 and ${MAX_FEED_PAGE_LIMIT}`,
        issues: [`limit must be between 1 and ${MAX_FEED_PAGE_LIMIT}`],
      }),
    );
  }
  if (
    input.beforeSequence !== undefined &&
    !POSITIVE_INT64_REGEX.test(input.beforeSequence)
  ) {
    return Effect.fail(
      new InvalidInput({
        reason: "invalid beforeSequence",
        issues: ["invalid beforeSequence"],
      }),
    );
  }
  const label = parseLabelFilter(input.label);
  if (label instanceof InvalidInput) return Effect.fail(label);
  return Effect.succeed({
    ...(label ? { label } : {}),
    _tag: "ListMessagesQuery",
    conversationId: parsedConv.value,
    limit,
    ...(input.beforeSequence !== undefined
      ? { beforeSequence: BigInt(input.beforeSequence) }
      : {}),
  });
}

export function parseListMessageRevisionsQuery(
  input: ListMessageRevisionsInput,
): Effect.Effect<ListMessageRevisionsQuery, InvalidInput> {
  const parsedConv = parseConversationId(input.conversationId);
  const parsedMsg = parseMessageId(input.messageId);
  if (!parsedConv.ok || !parsedMsg.ok) {
    const reason = !parsedConv.ok
      ? "invalid conversation identifier"
      : "invalid message identifier";
    return Effect.fail(new InvalidInput({ reason, issues: [reason] }));
  }
  return Effect.succeed({
    _tag: "ListMessageRevisionsQuery",
    conversationId: parsedConv.value,
    messageId: parsedMsg.value,
  });
}

export function parseSearchMessagesQuery(
  input: SearchMessagesInput,
): Effect.Effect<SearchMessagesQueryCommand, InvalidInput> {
  const groupPrefix = parseGroupFilter(input.groupPrefix);
  if (groupPrefix instanceof InvalidInput) return Effect.fail(groupPrefix);
  const trimmed = input.query.trim();
  const codePointLen = Array.from(trimmed).length;
  if (codePointLen < 1 || codePointLen > MAX_SEARCH_QUERY_CODE_POINTS) {
    return Effect.fail(
      new InvalidInput({
        reason: `query must be between 1 and ${MAX_SEARCH_QUERY_CODE_POINTS} characters`,
        issues: [
          `query must be between 1 and ${MAX_SEARCH_QUERY_CODE_POINTS} characters`,
        ],
      }),
    );
  }
  let parsedConv: ConversationId | undefined;
  if (input.conversationId !== undefined) {
    const checked = parseConversationId(input.conversationId);
    if (!checked.ok) {
      return Effect.fail(
        new InvalidInput({
          reason: "invalid conversation identifier",
          issues: ["invalid conversation identifier"],
        }),
      );
    }
    parsedConv = checked.value;
  }
  let parsedSender: ParticipantId | undefined;
  if (input.senderParticipantId !== undefined) {
    const checked = parseParticipantId(input.senderParticipantId);
    if (!checked.ok) {
      return Effect.fail(
        new InvalidInput({
          reason: "invalid senderParticipantId",
          issues: ["invalid senderParticipantId"],
        }),
      );
    }
    parsedSender = checked.value;
  }
  const limit = input.limit ?? DEFAULT_SEARCH_LIMIT;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_SEARCH_LIMIT) {
    return Effect.fail(
      new InvalidInput({
        reason: `limit must be between 1 and ${MAX_SEARCH_LIMIT}`,
        issues: [`limit must be between 1 and ${MAX_SEARCH_LIMIT}`],
      }),
    );
  }
  return Effect.succeed({
    _tag: "SearchMessagesQueryCommand",
    ...(groupPrefix !== undefined ? { groupPrefix } : {}),
    query: trimmed,
    ...(parsedConv !== undefined ? { conversationId: parsedConv } : {}),
    ...(parsedSender !== undefined
      ? { senderParticipantId: parsedSender }
      : {}),
    limit,
  });
}

export function parseMarkConversationReadCommand(
  input: MarkConversationReadInput,
): Effect.Effect<MarkConversationReadCommand, InvalidInput> {
  const parsedConv = parseConversationId(input.conversationId);
  if (!parsedConv.ok) {
    return Effect.fail(
      new InvalidInput({
        reason: "invalid conversation identifier",
        issues: ["invalid conversation identifier"],
      }),
    );
  }
  let parsedSeq: bigint | undefined;
  if (input.lastReadSequence !== undefined) {
    if (!/^(0|[1-9][0-9]*)$/.test(input.lastReadSequence)) {
      return Effect.fail(
        new InvalidInput({
          reason: "lastReadSequence must be a non-negative integer string",
          issues: ["lastReadSequence must be a non-negative integer string"],
        }),
      );
    }
    const seqVal = BigInt(input.lastReadSequence);
    if (seqVal < 0n || seqVal > MAX_BIGINT_SEQUENCE) {
      return Effect.fail(
        new InvalidInput({
          reason: "lastReadSequence is out of valid range",
          issues: ["lastReadSequence is out of valid range"],
        }),
      );
    }
    parsedSeq = seqVal;
  }
  return Effect.succeed({
    _tag: "MarkConversationReadCommand",
    conversationId: parsedConv.value,
    ...(parsedSeq !== undefined ? { lastReadSequence: parsedSeq } : {}),
  });
}

export function toMessagePosted(
  workspaceId: WorkspaceId,
  senderParticipantId: ParticipantId,
  posted: PostedMessage,
): MessagePosted {
  return {
    _tag: "MessagePosted",
    workspaceId,
    conversationId: posted.conversationId,
    messageId: posted.id,
    senderParticipantId,
    sequence: posted.sequence,
    postedAt: posted.postedAt,
    outboxId: posted.outboxId,
    inboxCount: posted.inboxCount,
    replayed: posted.replayed,
  };
}

export function applyMessagePosted(
  conversation: Conversation,
  event: MessagePosted,
): Conversation {
  return {
    ...conversation,
    lastSequence:
      event.sequence > conversation.lastSequence
        ? event.sequence
        : conversation.lastSequence,
  };
}

export function toReplySnippet(
  blocks: readonly StoredBlock[],
  mentions?: readonly PreviewMentionLike[] | undefined,
): string {
  return toPlainMessagePreview({
    blocks,
    mentions,
    maxCodePoints: MAX_REPLY_SNIPPET_CODE_POINTS,
  });
}

function toThreadReplyPreviewWireRecord(
  preview: ThreadReplyPreviewSnapshot,
): ThreadReplyPreview {
  return {
    messageId: preview.messageId,
    senderParticipantId: preview.senderParticipantId,
    senderDisplayName: preview.senderDisplayName,
    senderHandle: preview.senderHandle,
    ...(preview.senderKind !== undefined
      ? { senderKind: preview.senderKind }
      : {}),
    ...(preview.senderPrimaryProvider !== undefined
      ? { senderPrimaryProvider: preview.senderPrimaryProvider }
      : {}),
    ...(preview.senderHarness !== undefined
      ? { senderHarness: preview.senderHarness }
      : {}),
    ...(preview.senderOwnerDisplayName !== undefined
      ? { senderOwnerDisplayName: preview.senderOwnerDisplayName }
      : {}),
    snippet: toReplySnippet(preview.blocks, preview.mentions),
    postedAt: preview.postedAt.toISOString(),
  };
}

export function toConversationMessageWireRecord(
  message: ConversationMessageSnapshot,
): ConversationMessage {
  return {
    ...toDeliveryMessageWireRecord(message),
    labels: message.labels ?? [],
    ...(message.reactions === undefined
      ? {}
      : { reactions: message.reactions }),
    senderHandle: message.senderHandle,
    ...(message.senderKind !== undefined
      ? { senderKind: message.senderKind }
      : {}),
    ...(message.senderPrimaryProvider !== undefined
      ? { senderPrimaryProvider: message.senderPrimaryProvider }
      : {}),
    ...(message.senderHarness !== undefined
      ? { senderHarness: message.senderHarness }
      : {}),
    ...(message.senderOwnerDisplayName !== undefined
      ? { senderOwnerDisplayName: message.senderOwnerDisplayName }
      : {}),
    latestReply:
      message.latestReply === null
        ? null
        : toThreadReplyPreviewWireRecord(message.latestReply),
  };
}

export function toListMessagesWireRecord(
  feed: ConversationFeedSnapshot,
): ListMessagesResponse {
  return {
    messages: feed.messages.map(toConversationMessageWireRecord),
    hasMore: feed.hasMore,
    nextBeforeSequence:
      feed.nextBeforeSequence === null
        ? null
        : feed.nextBeforeSequence.toString(),
  };
}

export function toDeliveryMessageWireRecord(
  message: DeliveryMessageSnapshot,
): DeliveryMessage {
  switch (message.status) {
    case "redacted":
    case "live":
      return {
        status: message.blocks[0].type === "redacted" ? "redacted" : "live",
        id: message.id,
        conversationId: message.conversationId,
        senderParticipantId: message.senderParticipantId,
        senderDisplayName: message.senderDisplayName,
        sequence: message.sequence.toString(),
        kind: message.kind,
        requestId: message.requestId,
        handoffId: message.handoffId ?? null,
        knowledgeRequestId: message.knowledgeRequestId ?? null,
        correlationId: message.correlationId,
        causationId: message.causationId,
        postedAt: message.postedAt.toISOString(),
        threadRootMessageId: message.threadRootMessageId,
        syncExternal: message.syncExternal ?? true,
        broadcastToChannel: message.broadcastToChannel,
        replyCount: message.replyCount,
        latestReplyAt:
          message.latestReplyAt === null
            ? null
            : message.latestReplyAt.toISOString(),
        revisionCount: message.revisionCount,
        editedAt:
          message.editedAt === null ? null : message.editedAt.toISOString(),
        deletedAt: null,
        blocks: message.blocks,
        mentions: message.mentions.map((mention) => ({
          participantId: mention.participantId,
          handle: mention.handle ?? null,
          displayName: mention.displayName,
          source: mention.source,
        })),
      };
    case "deleted":
      return {
        status: "deleted",
        id: message.id,
        conversationId: message.conversationId,
        senderParticipantId: message.senderParticipantId,
        senderDisplayName: message.senderDisplayName,
        sequence: message.sequence.toString(),
        kind: "message",
        requestId: null,
        handoffId: null,
        knowledgeRequestId: null,
        correlationId: null,
        causationId: null,
        postedAt: message.postedAt.toISOString(),
        threadRootMessageId: message.threadRootMessageId,
        syncExternal: message.syncExternal ?? true,
        broadcastToChannel: message.broadcastToChannel,
        replyCount: message.replyCount,
        latestReplyAt:
          message.latestReplyAt === null
            ? null
            : message.latestReplyAt.toISOString(),
        revisionCount: message.revisionCount,
        editedAt:
          message.editedAt === null ? null : message.editedAt.toISOString(),
        deletedAt: message.deletedAt.toISOString(),
        blocks: [],
        mentions: [],
      };
    default: {
      const unhandled: never = message;
      return unhandled;
    }
  }
}

export const HELD_TEXT_PLACE = "Library, then Knowledge";
export const TOOK_THE_PLACE =
  "This text took the place of your earlier reply here, and nobody reads that reply now. If it had something more, send one text with all of it.";

const NEXT_STEP_OF_A_SEND = {
  waits: `Your person must say yes before this message goes out. Tell them where it waits: in Nech, under ${HELD_TEXT_PLACE}. Do not send it again. Do not write it in a different place. Continue with other work.`,
  waitsAsReply:
    "When this thread began with an open question to you, this message can become your answer after the yes.",
  newerText:
    "An earlier message of yours still waits here, so Nech did not keep this one. Your person sees that you wrote again. Wait for the decision, or tell your person what changed.",
  changedByPerson:
    "Your person sent a different text in place of yours. Read it with messages_list, and do not send your text again.",
} as const;

export function toSendMessageWireRecord(
  posted: PostedMessage | HeldMessage,
): SendMessageResponse {
  if (posted.waitsForPerson === true)
    return {
      id: null,
      conversationId: posted.conversationId,
      sequence: null,
      postedAt: null,
      inboxCount: 0,
      replayed: posted.replayed,
      threadRootMessageId: posted.threadRootMessageId,
      syncExternal: posted.syncExternal ?? true,
      broadcastToChannel: posted.broadcastToChannel,
      mentionParticipantIds: [...posted.mentionParticipantIds],
      waitsForPerson: true,
      nextStep: posted.isNewerText
        ? NEXT_STEP_OF_A_SEND.newerText
        : [
            NEXT_STEP_OF_A_SEND.waits,
            ...(posted.threadRootMessageId === null
              ? []
              : [NEXT_STEP_OF_A_SEND.waitsAsReply]),
            ...(posted.tookPlaceOfReply === true ? [TOOK_THE_PLACE] : []),
          ].join(" "),
    };
  return {
    id: posted.id,
    conversationId: posted.conversationId,
    sequence: posted.sequence.toString(),
    postedAt: posted.postedAt.toISOString(),
    inboxCount: posted.inboxCount,
    replayed: posted.replayed,
    threadRootMessageId: posted.threadRootMessageId,
    syncExternal: posted.syncExternal ?? true,
    broadcastToChannel: posted.broadcastToChannel,
    mentionParticipantIds: [...posted.mentionParticipantIds],
    ...(posted.wasChangedByPerson === true
      ? { nextStep: NEXT_STEP_OF_A_SEND.changedByPerson }
      : posted.tookPlaceOfReply === true
        ? { nextStep: TOOK_THE_PLACE }
        : {}),
  };
}

export function toEditMessageWireRecord(
  edited: EditedMessageSnapshot,
): EditMessageResponse {
  return {
    id: edited.id,
    conversationId: edited.conversationId,
    senderParticipantId: edited.senderParticipantId,
    sequence: edited.sequence.toString(),
    revisionCount: edited.revisionCount,
    editedAt: edited.editedAt === null ? null : edited.editedAt.toISOString(),
    postedAt: edited.postedAt.toISOString(),
    threadRootMessageId: edited.threadRootMessageId,
    broadcastToChannel: edited.broadcastToChannel,
    blocks: edited.blocks,
    mentionParticipantIds:
      edited.mentionParticipantIds === null
        ? null
        : [...edited.mentionParticipantIds],
  };
}

export function toDeleteMessageWireRecord(
  deleted: DeletedMessageSnapshot,
): DeleteMessageResponse {
  return {
    id: deleted.id,
    conversationId: deleted.conversationId,
    sequence: deleted.sequence.toString(),
    deletedAt: deleted.deletedAt.toISOString(),
    deletedByParticipantId: deleted.deletedByParticipantId,
    alreadyDeleted: deleted.alreadyDeleted,
    ...(deleted.files !== undefined
      ? {
          files: deleted.files.map(({ artefactId, filename, result }) => ({
            artefactId,
            filename,
            result,
          })),
        }
      : {}),
  };
}

export function toPreviewMessageDeletionWireRecord(
  preview: MessageDeletionPreviewSnapshot,
): PreviewMessageDeletionResponse {
  return {
    files: preview.files.map((file) => ({
      artefactId: file.artefactId,
      filename: file.filename,
      staysBecause: file.staysBecause,
      uploadedByParticipantId: file.uploadedByParticipantId,
    })),
  };
}

export function toListThreadMessagesWireRecord(
  thread: ThreadMessagesSnapshot,
): ListThreadMessagesResponse {
  return {
    ...(thread.threadPreference
      ? { threadPreference: thread.threadPreference }
      : {}),
    root: toConversationMessageWireRecord(thread.root),
    replies: thread.replies.map(toConversationMessageWireRecord),
    hasMore: thread.hasMore,
    nextAfterSequence:
      thread.nextAfterSequence === null
        ? null
        : thread.nextAfterSequence.toString(),
  };
}

export function toListMessageRevisionsWireRecord(
  list: MessageRevisionsListSnapshot,
): ListMessageRevisionsResponse {
  return {
    messageId: list.messageId,
    conversationId: list.conversationId,
    revisionCount: list.revisionCount,
    currentBlocks: list.currentBlocks,
    editedAt: list.editedAt === null ? null : list.editedAt.toISOString(),
    revisions: list.revisions.map((rev) => ({
      id: rev.id,
      revisionNumber: rev.revisionNumber,
      previousBlocks: rev.previousBlocks,
      editedByParticipantId: rev.editedByParticipantId,
      editedByDisplayName: rev.editedByDisplayName,
      createdAt: rev.createdAt.toISOString(),
    })),
  };
}

export function toSearchMessagesWireRecord(
  result: SearchMessagesResultSnapshot,
): SearchMessagesResponse {
  return {
    query: result.query,
    hits: result.hits.map((hit) => ({
      messageId: hit.messageId,
      conversationId: hit.conversationId,
      conversationKind: hit.conversationKind,
      channelSlug: hit.channelSlug,
      channelName: hit.channelName,
      senderParticipantId: hit.senderParticipantId,
      senderDisplayName: hit.senderDisplayName,
      ...(hit.senderKind !== undefined ? { senderKind: hit.senderKind } : {}),
      ...(hit.senderOwnerDisplayName !== undefined
        ? { senderOwnerDisplayName: hit.senderOwnerDisplayName }
        : {}),
      sequence: hit.sequence.toString(),
      kind: hit.kind,
      requestId: hit.requestId,
      handoffId: hit.handoffId ?? null,
      knowledgeRequestId: hit.knowledgeRequestId ?? null,
      correlationId: hit.correlationId,
      causationId: hit.causationId,
      threadRootMessageId: hit.threadRootMessageId,
      broadcastToChannel: hit.broadcastToChannel,
      postedAt: hit.postedAt.toISOString(),
      editedAt: hit.editedAt === null ? null : hit.editedAt.toISOString(),
      snippet: hit.snippet,
      blocks: hit.blocks,
      mentions: hit.mentions.map((mention) => ({
        participantId: mention.participantId,
        handle: mention.handle ?? null,
        displayName: mention.displayName,
        source: mention.source,
      })),
    })),
  };
}

export function toMarkConversationReadWireRecord(
  cursor: ReadCursorSnapshot,
): MarkConversationReadResponse {
  return {
    conversationId: cursor.conversationId,
    lastReadSequence: cursor.lastReadSequence.toString(),
    unreadCount: cursor.unreadCount,
    unreadMentionCount: cursor.unreadMentionCount,
    markedInboxCount: cursor.markedInboxCount,
  };
}
