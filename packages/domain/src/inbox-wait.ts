import { parseConversationId, parseMessageId } from "@nech/auth";
import { Effect, Schema } from "effect";
import {
  InboxPollInputSchema,
  InboxPollResponseSchema,
  parseInboxPollQuery,
  type InboxPollQuery,
} from "./delivery";
import { InvalidInput, UuidStringSchema } from "./messaging";

export const InboxWaitInputSchema = Schema.Struct({
  ...InboxPollInputSchema.fields,
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(50),
    ),
  ),
  conversationId: Schema.optionalKey(UuidStringSchema),
  threadRootMessageId: Schema.optionalKey(UuidStringSchema),
  timeoutSeconds: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(0),
      Schema.isLessThanOrEqualTo(55),
    ),
  ),
});
export type InboxWaitInput = Schema.Schema.Type<typeof InboxWaitInputSchema>;
export const InboxWaitResultSchema = Schema.Struct({
  ...InboxPollResponseSchema.fields,
  changed: Schema.Boolean,
  timedOut: Schema.Boolean,
});
export type InboxWaitResult = Schema.Schema.Type<typeof InboxWaitResultSchema>;

export function parseInboxWaitQuery(
  input: InboxWaitInput,
): Effect.Effect<InboxPollQuery, InvalidInput> {
  const conversation =
    input.conversationId === undefined
      ? undefined
      : parseConversationId(input.conversationId);
  const root =
    input.threadRootMessageId === undefined
      ? undefined
      : parseMessageId(input.threadRootMessageId);
  if (
    conversation?.ok === false ||
    root?.ok === false ||
    (root && !conversation)
  ) {
    const reason = "Use a valid conversationId with threadRootMessageId";
    return Effect.fail(new InvalidInput({ reason, issues: [reason] }));
  }
  return parseInboxPollQuery(input).pipe(
    Effect.map((query) => ({
      ...query,
      wait: {
        startAtLatest: input.afterCursor === undefined,
        conversationId: conversation?.value,
        threadRootMessageId: root?.value,
      },
    })),
  );
}

type Viewer = { readonly workspaceId: string; readonly participantId: string };
type Message = {
  readonly id: string;
  readonly conversationId: string;
  readonly threadRootMessageId: string | null;
  readonly senderParticipantId: string;
};

function matchesTarget(
  filter: InboxWaitInput,
  conversation: string,
  id: string,
  root: string | null | undefined,
) {
  return (
    (filter.conversationId === undefined ||
      filter.conversationId.toLowerCase() === conversation) &&
    (filter.threadRootMessageId === undefined ||
      filter.threadRootMessageId.toLowerCase() === id ||
      filter.threadRootMessageId.toLowerCase() === root)
  );
}

export function matchesInboxWait(
  viewer: Viewer,
  filter: InboxWaitInput,
  message: Message,
) {
  return (
    message.senderParticipantId !== viewer.participantId &&
    matchesTarget(
      filter,
      message.conversationId,
      message.id,
      message.threadRootMessageId,
    )
  );
}

export function inboxWaitPage<
  T extends { readonly inboxCursor: string; readonly message: Message },
>(
  viewer: Viewer,
  filter: InboxWaitInput,
  afterCursor: string,
  items: readonly T[],
  hasMore: boolean,
) {
  const matches = items.filter((item) =>
    matchesInboxWait(viewer, filter, item.message),
  );
  const changed = matches.length > 0;
  return {
    changed,
    timedOut: !changed,
    items: matches,
    hasMore: changed && hasMore,
    nextCursor: matches.at(-1)?.inboxCursor ?? afterCursor,
  };
}

type Notice = {
  readonly t: string;
  readonly w?: string;
  readonly p?: string;
  readonly c?: string;
  readonly m?: string;
  readonly r?: string;
};
export function inboxWaitSignal(
  viewer: Viewer,
  filter: InboxWaitInput,
  event: Notice,
  authChanged: boolean,
) {
  if (authChanged) return "verify";
  if (event.w !== viewer.workspaceId) return "ignore";
  if (event.t === "membership.changed" && event.p === viewer.participantId)
    return "verify";
  return event.t === "message.created" &&
    event.c !== undefined &&
    event.m !== undefined &&
    matchesTarget(filter, event.c, event.m, event.r)
    ? "read"
    : "ignore";
}
