import Link from "next/link";
import type * as React from "react";
import {
  agentOf,
  chatOf,
  nameInSentence,
  thisChat,
  type PendingAnswer,
} from "./pending-answer-text";

type AlsoWroteText = NonNullable<PendingAnswer["alsoWrote"]>;

function hrefOf(
  { messageId, threadRootMessageId, chat }: AlsoWroteText,
  workspaceSlug: string,
  isMember: boolean,
): string {
  const memberPlace =
    chat.channelSlug === null
      ? `dm/${chat.conversationId}`
      : `channels/${chat.channelSlug}`;
  const place = isMember
    ? memberPlace
    : `communications/${chat.conversationId}`;
  return `/w/${workspaceSlug}/${place}?thread=${threadRootMessageId ?? messageId}&message=${messageId}`;
}

export function AlsoWrote({
  what,
  item: { chat: ownChat, asker, alsoWrote },
  workspaceSlug,
  isChatOfPerson,
}: {
  readonly what: "question" | "message";
  readonly item: Pick<PendingAnswer, "chat" | "asker" | "alsoWrote">;
  readonly workspaceSlug: string;
  readonly isChatOfPerson: (chat: PendingAnswer["chat"]) => boolean;
}): React.JSX.Element | null {
  if (alsoWrote === undefined || alsoWrote === null) return null;
  const { chat } = alsoWrote;
  const place =
    chat.conversationId === ownChat.conversationId
      ? thisChat(chat)
      : chatOf(chat);
  return (
    <p className="text-sm text-ink-muted">
      {agentOf(alsoWrote)} also{" "}
      <Link
        className="underline"
        href={hrefOf(alsoWrote, workspaceSlug, isChatOfPerson(chat))}
      >
        wrote in {place}
      </Link>{" "}
      after{" "}
      {what === "question"
        ? "this question"
        : `the message of ${nameInSentence(asker)}`}
      .
    </p>
  );
}
