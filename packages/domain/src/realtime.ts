import { parseConversationId, type ConversationId } from "@nech/auth";
import { Effect, Schema } from "effect";
import {
  InvalidInput,
  IsoUtcTimestampSchema,
  UuidStringSchema,
  type ConversationUnavailable,
  type Forbidden,
  type OutputEncodingFailure,
  type StorageUnavailable,
  type Unauthenticated,
} from "./messaging";

const STREAM_TICKET_PATTERN = /^nech_rt_[A-Za-z0-9_-]{32,128}$/;

export const StreamTicketTokenSchema = Schema.String.check(
  Schema.isPattern(STREAM_TICKET_PATTERN, {
    toJsonSchema: () => ({ pattern: "^nech_rt_[A-Za-z0-9_-]{32,128}$" }),
  }),
);

export const IssueStreamTicketInputSchema = Schema.Struct({
  conversationId: Schema.optional(UuidStringSchema),
});

export type IssueStreamTicketInput = Schema.Schema.Type<
  typeof IssueStreamTicketInputSchema
>;

export const IssueStreamTicketResponseSchema = Schema.Struct({
  ticket: StreamTicketTokenSchema,
  expiresAt: IsoUtcTimestampSchema,
  streamExpiresAt: IsoUtcTimestampSchema,
  conversationId: Schema.NullOr(UuidStringSchema),
});

export type IssueStreamTicketResponse = Schema.Schema.Type<
  typeof IssueStreamTicketResponseSchema
>;

export interface IssueStreamTicketCommand {
  readonly conversationId: ConversationId | null;
}

export interface IssuedStreamTicketSnapshot {
  readonly ticket: string;
  readonly expiresAt: Date;
  readonly streamExpiresAt: Date;
  readonly conversationId: ConversationId | null;
}

export type IssueStreamTicketFailure =
  | InvalidInput
  | Unauthenticated
  | Forbidden
  | ConversationUnavailable
  | OutputEncodingFailure
  | StorageUnavailable;

export function parseIssueStreamTicketCommand(
  input: IssueStreamTicketInput,
): Effect.Effect<IssueStreamTicketCommand, InvalidInput> {
  if (input.conversationId === undefined) {
    return Effect.succeed({ conversationId: null });
  }
  const parsedConversation = parseConversationId(input.conversationId);
  if (!parsedConversation.ok) {
    return Effect.fail(
      new InvalidInput({
        reason: "invalid conversationId",
        issues: ["conversationId: invalid UUID"],
      }),
    );
  }
  return Effect.succeed({ conversationId: parsedConversation.value });
}

export function toIssueStreamTicketWireRecord(
  snapshot: IssuedStreamTicketSnapshot,
): IssueStreamTicketResponse {
  return {
    ticket: snapshot.ticket,
    expiresAt: snapshot.expiresAt.toISOString(),
    streamExpiresAt: snapshot.streamExpiresAt.toISOString(),
    conversationId: snapshot.conversationId,
  };
}
