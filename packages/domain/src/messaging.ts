import {
  parseConversationId,
  parseIdempotencyKey,
  type ConnectionId,
  type ConversationId,
  type IdempotencyKey,
  type MessageId,
  type OutboxId,
  type ParticipantId,
  type WorkspaceId,
} from "@nech/auth";
import { Data, Effect, Schema } from "effect";

export const UuidStringSchema = Schema.String.check(Schema.isUUID());

export const SequenceStringSchema = Schema.String.check(
  Schema.isPattern(/^[1-9][0-9]*$/, {
    toJsonSchema: () => ({ pattern: "^[1-9][0-9]*$" }),
  }),
);

export const IsoUtcTimestampSchema = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/, {
    toJsonSchema: () => ({ format: "date-time" }),
  }),
);

export const TextBlockSchema = Schema.Struct({
  type: Schema.Literal("text"),
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(16000)),
});

export const SendMessageInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  idempotencyKey: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(256),
    Schema.isPattern(/^\s*\S[\s\S]*$/, {
      toJsonSchema: () => ({ pattern: "^\\s*\\S[\\s\\S]*$" }),
    }),
  ),
  blocks: Schema.Array(TextBlockSchema).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(64),
  ),
});

export const SendMessageResponseSchema = Schema.Struct({
  id: UuidStringSchema,
  conversationId: UuidStringSchema,
  sequence: SequenceStringSchema,
  postedAt: IsoUtcTimestampSchema,
  inboxCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  replayed: Schema.Boolean,
});

export type TextBlock = Schema.Schema.Type<typeof TextBlockSchema>;
export type SendMessageInput = Schema.Schema.Type<
  typeof SendMessageInputSchema
>;
export type SendMessageResponse = Schema.Schema.Type<
  typeof SendMessageResponseSchema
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

export class IdempotencyConflict extends Data.TaggedError(
  "IdempotencyConflict",
)<{
  readonly reason: string;
}> {}

export class Conflict extends Data.TaggedError("Conflict")<{
  readonly reason: string;
}> {}

export class InviteUnavailable extends Data.TaggedError("InviteUnavailable")<{
  readonly reason: string;
}> {}

export class RateLimited extends Data.TaggedError("RateLimited")<{
  readonly reason: string;
}> {}

export class StorageUnavailable extends Data.TaggedError("StorageUnavailable")<{
  readonly reason: string;
}> {}

export type AppendFailure =
  Forbidden | ConversationUnavailable | IdempotencyConflict;

export type SendFailure = Unauthenticated | AppendFailure | StorageUnavailable;

export type PostMessageFailure =
  InvalidInput | SendFailure | OutputEncodingFailure;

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

export interface SendMessage {
  readonly _tag: "SendMessage";
  readonly conversationId: ConversationId;
  readonly idempotencyKey: IdempotencyKey;
  readonly blocks: readonly [TextBlock, ...TextBlock[]];
  readonly webhookEvent?: WebhookEventClaim | undefined;
}

export interface PostedMessage {
  readonly id: MessageId;
  readonly conversationId: ConversationId;
  readonly sequence: bigint;
  readonly postedAt: Date;
  readonly outboxId: OutboxId | undefined;
  readonly inboxCount: number;
  readonly replayed: boolean;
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
  }
  const [firstBlock, ...restBlocks] = input.blocks;
  if (firstBlock === undefined) {
    issues.push("blocks must contain at least one text block");
  }
  if (
    !parsedConversation.ok ||
    !parsedKey.ok ||
    firstBlock === undefined ||
    issues.length > 0
  ) {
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
    blocks: [firstBlock, ...restBlocks],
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

export function toSendMessageWireRecord(
  posted: PostedMessage,
): SendMessageResponse {
  return {
    id: posted.id,
    conversationId: posted.conversationId,
    sequence: posted.sequence.toString(),
    postedAt: posted.postedAt.toISOString(),
    inboxCount: posted.inboxCount,
    replayed: posted.replayed,
  };
}
