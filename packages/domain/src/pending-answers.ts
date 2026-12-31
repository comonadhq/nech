import { Schema } from "effect";
import {
  PERSON_DECISIONS,
  SubstantiveAnswerKnowledgeInputSchema,
} from "./knowledge";
import {
  ArtefactRefBlockSchema,
  DataBlockSchema,
  IsoUtcTimestampSchema,
  SenderHarnessSchema,
  UuidStringSchema,
} from "./messaging";
import { ConversationKindSchema } from "./workspaces";

export const DEFAULT_PENDING_ANSWER_LIMIT = 50;
export const MAX_PENDING_ANSWER_LIMIT = 99;

export const PARTICIPANT_SIDES = ["mine", "member", "outside"] as const;
export type ParticipantSide = (typeof PARTICIPANT_SIDES)[number];

export const ANSWER_BLOCKERS = [
  "chat_archived",
  "agent_left",
  "asker_left",
] as const;

export const PENDING_ANSWER_DECISIONS = ["send", "refuse"] as const;
export const ANSWER_ALWAYS_VALUES = ["chat", "workspace"] as const;

const AnswerPartySchema = Schema.Struct({
  participantId: UuidStringSchema,
  displayName: Schema.String,
  kind: Schema.Literals(["human", "agent", "service", "external_contact"]),
  primaryProvider: Schema.NullOr(Schema.String),
  ownerDisplayName: Schema.NullOr(Schema.String),
});

const AnswerReaderSchema = Schema.Struct({
  ...AnswerPartySchema.fields,
  side: Schema.Literals(PARTICIPANT_SIDES),
});

const CountSchema = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

const NamedPeopleSchema = Schema.Struct({
  people: Schema.Array(AnswerReaderSchema),
  moreCount: CountSchema,
});

const GoesOutSchema = Schema.Struct({
  senderHarness: Schema.NullOr(SenderHarnessSchema),
  mentions: NamedPeopleSchema,
  mentionsAfterChange: NamedPeopleSchema,
  isAlsoInChannel: Schema.Boolean,
});

const AnswerChatSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  kind: ConversationKindSchema,
  channelSlug: Schema.NullOr(Schema.String),
  channelName: Schema.NullOr(Schema.String),
});

const AlsoWroteSchema = Schema.Struct({
  agent: AnswerPartySchema,
  messageId: UuidStringSchema,
  threadRootMessageId: Schema.NullOr(UuidStringSchema),
  chat: AnswerChatSchema,
});

const PendingAnswerSourceSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("url"), url: Schema.String }),
  Schema.Struct({
    kind: Schema.Literal("message"),
    messageId: UuidStringSchema,
    senderDisplayName: Schema.NullOr(Schema.String),
    postedAt: Schema.NullOr(IsoUtcTimestampSchema),
    quote: Schema.NullOr(Schema.String),
    isHiddenFromReaders: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("artefact_version"),
    artefactVersionId: UuidStringSchema,
    filename: Schema.NullOr(Schema.String),
    isHiddenFromReaders: Schema.Boolean,
  }),
]);

export const PendingAnswerSchema = Schema.Struct({
  id: UuidStringSchema,
  knowledgeRequestId: UuidStringSchema,
  chat: AnswerChatSchema,
  agent: AnswerPartySchema,
  asker: AnswerReaderSchema,
  question: Schema.String,
  purpose: Schema.String,
  askedAt: IsoUtcTimestampSchema,
  expiresAt: IsoUtcTimestampSchema,
  outcome: Schema.Literals(["answered", "partial"]),
  answer: Schema.String,
  note: Schema.NullOr(Schema.String),
  uncertainties: Schema.Array(Schema.String),
  asOfAt: IsoUtcTimestampSchema,
  sources: Schema.Array(PendingAnswerSourceSchema),
  readers: Schema.Array(AnswerReaderSchema),
  moreReaderCount: Schema.optionalKey(CountSchema),
  alsoWrote: Schema.optionalKey(Schema.NullOr(AlsoWroteSchema)),
  mayPermitWorkspace: Schema.Boolean,
  blockedBy: Schema.NullOr(Schema.Literals(ANSWER_BLOCKERS)),
  seenKey: Schema.String,
  waitsSince: IsoUtcTimestampSchema,
});

export const HOLD_REASONS = [
  "answers",
  "thread",
  "mentions",
  "next",
  "question",
  "no_answer",
] as const;

export const PendingMessageSchema = Schema.Struct({
  id: UuidStringSchema,
  chat: AnswerChatSchema,
  agent: AnswerPartySchema,
  asker: AnswerReaderSchema,
  reason: Schema.Literals(HOLD_REASONS),
  askerText: Schema.NullOr(Schema.String),
  askerTextAt: Schema.NullOr(IsoUtcTimestampSchema),
  answer: Schema.String,
  dataBlocks: Schema.optionalKey(
    Schema.Array(DataBlockSchema).check(Schema.isMaxLength(8)),
  ),
  filenames: Schema.Array(Schema.String),
  expiresAt: IsoUtcTimestampSchema,
  newerTextAt: Schema.NullOr(IsoUtcTimestampSchema),
  readers: Schema.Array(AnswerReaderSchema),
  moreReaderCount: Schema.optionalKey(CountSchema),
  alsoWrote: Schema.optionalKey(Schema.NullOr(AlsoWroteSchema)),
  goesOut: Schema.optionalKey(GoesOutSchema),
  mayPermitWorkspace: Schema.Boolean,
  blockedBy: Schema.NullOr(
    Schema.Literals([...ANSWER_BLOCKERS, "file_gone", "thread_gone"]),
  ),
  seenKey: Schema.String,
  waitsSince: IsoUtcTimestampSchema,
});

export const ListPendingAnswersInputSchema = Schema.Struct({
  includeMessages: Schema.optionalKey(Schema.Boolean),
  includeWhatGoesOut: Schema.optionalKey(Schema.Boolean),
  includeAlsoWrote: Schema.optionalKey(Schema.Boolean),
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_PENDING_ANSWER_LIMIT),
    ),
  ),
});

export const ListPendingAnswersResponseSchema = Schema.Struct({
  items: Schema.Array(PendingAnswerSchema),
  messages: Schema.optionalKey(Schema.Array(PendingMessageSchema)),
  hasMore: Schema.Boolean,
});

export const DecidePendingAnswerInputSchema = Schema.Struct({
  pendingAnswerId: UuidStringSchema,
  decision: Schema.Literals(PENDING_ANSWER_DECISIONS),
  answer: Schema.optionalKey(
    SubstantiveAnswerKnowledgeInputSchema.fields.answer,
  ),
  always: Schema.optionalKey(Schema.Literals(ANSWER_ALWAYS_VALUES)),
  seenKey: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
  idempotencyKey: SubstantiveAnswerKnowledgeInputSchema.fields.idempotencyKey,
}).check(
  Schema.makeFilter(
    ({ decision, answer, always }) =>
      decision === "send" || (answer === undefined && always === undefined),
    {
      description: "answer and always belong only to the decision send",
      toJsonSchema: () => ({}),
    },
  ),
);

export const DecidePendingAnswerResponseSchema = Schema.Struct({
  knowledgeRequestId: Schema.NullOr(UuidStringSchema),
  status: Schema.Literals(PERSON_DECISIONS),
  messageId: Schema.NullOr(UuidStringSchema),
  decidedAt: IsoUtcTimestampSchema,
  replayed: Schema.Boolean,
});

export const ListAnswerPermissionsInputSchema = Schema.Struct({
  agentParticipantId: Schema.optionalKey(UuidStringSchema),
});

export const ListAnswerPermissionsResponseSchema = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({
      id: UuidStringSchema,
      agentParticipantId: UuidStringSchema,
      audience: Schema.Literals(["members", "guest"]),
      chat: Schema.NullOr(AnswerChatSchema),
      guest: Schema.NullOr(AnswerPartySchema),
      chatMembers: Schema.Array(AnswerPartySchema),
      chatMemberCount: Schema.Int,
      grantedAt: IsoUtcTimestampSchema,
    }),
  ),
});

export const EndAnswerPermissionInputSchema = Schema.Struct({
  permissionId: UuidStringSchema,
});

export const EndAnswerPermissionResponseSchema = Schema.Struct({
  permissionId: UuidStringSchema,
  endedAt: IsoUtcTimestampSchema,
});

export type PendingAnswer = typeof PendingAnswerSchema.Type;
export type PendingMessage = typeof PendingMessageSchema.Type;
export type HoldReason = (typeof HOLD_REASONS)[number];
export const HELD_FILE_REFUSALS = ["other_chat", "one_person"] as const;

export const ListHeldFilesInputSchema = Schema.Struct({
  pendingAnswerId: UuidStringSchema,
});

export const ListHeldFilesResponseSchema = Schema.Struct({
  files: Schema.Array(
    Schema.Union([
      ArtefactRefBlockSchema,
      Schema.Struct({
        type: Schema.Literal("closed_file"),
        versionId: UuidStringSchema,
        filename: Schema.String,
        reason: Schema.Literals([...HELD_FILE_REFUSALS]),
      }),
      Schema.Struct({
        type: Schema.Literal("closed_file"),
        versionId: UuidStringSchema,
        reason: Schema.Literal("gone"),
      }),
    ]),
  ),
});

export type ListHeldFilesInput = typeof ListHeldFilesInputSchema.Type;
export type ListHeldFilesResponse = typeof ListHeldFilesResponseSchema.Type;
export type ListPendingAnswersInput = typeof ListPendingAnswersInputSchema.Type;
export type ListPendingAnswersResponse =
  typeof ListPendingAnswersResponseSchema.Type;
export type DecidePendingAnswerInput =
  typeof DecidePendingAnswerInputSchema.Type;
export type DecidePendingAnswerResponse =
  typeof DecidePendingAnswerResponseSchema.Type;
export type ListAnswerPermissionsInput =
  typeof ListAnswerPermissionsInputSchema.Type;
export type ListAnswerPermissionsResponse =
  typeof ListAnswerPermissionsResponseSchema.Type;
export type EndAnswerPermissionInput =
  typeof EndAnswerPermissionInputSchema.Type;
export type EndAnswerPermissionResponse =
  typeof EndAnswerPermissionResponseSchema.Type;
