import type {
  DecidePendingAnswerInputDto,
  DecidePendingAnswerResponseDto,
  GetKnowledgeRequestResponseDto,
  ListAnswerPermissionsResponseDto,
  ListPendingAnswersResponseDto,
} from "@nech/contracts";
import { showHiddenCharacters } from "../../lib/approval-text";
import { describeRefusal } from "../../lib/item-actions";
import { formatUtcDateTime } from "../../lib/shared";
import { andMore } from "../../lib/what-goes-out";

export type PendingAnswer = ListPendingAnswersResponseDto["items"][number];
export type AnswerPermission =
  ListAnswerPermissionsResponseDto["items"][number];
type Party = Pick<
  PendingAnswer["readers"][number],
  "displayName" | "kind" | "ownerDisplayName"
>;
type Source = PendingAnswer["sources"][number];
type Decision = NonNullable<
  NonNullable<GetKnowledgeRequestResponseDto["response"]>["personDecision"]
>;

export const MAX_ANSWER_CHARACTERS = 12_000;
const ONE_DAY_MS = 86_400_000;

export function nameOf(party: Party): string {
  const name = showHiddenCharacters(party.displayName);
  if (party.kind === "external_contact") return `${name} (guest)`;
  return party.ownerDisplayName === null
    ? name
    : `${name}, ${showHiddenCharacters(party.ownerDisplayName)}`;
}

export const nameInSentence = (party: Party): string =>
  party.kind === "external_contact" || party.ownerDisplayName === null
    ? nameOf(party)
    : `${showHiddenCharacters(party.displayName)} (AI of ${showHiddenCharacters(party.ownerDisplayName)})`;

const listOf = (names: readonly string[]): string =>
  new Intl.ListFormat("en-GB", { type: "conjunction" }).format(names);

const channelOf = (name: string): string => `#${showHiddenCharacters(name)}`;

export const agentOf = ({ agent }: Pick<PendingAnswer, "agent">): string =>
  showHiddenCharacters(agent.displayName);

export function chatOf(chat: PendingAnswer["chat"]): string {
  if (chat.channelName !== null) return channelOf(chat.channelName);
  return chat.kind === "dm" ? "a direct chat" : "a group chat";
}

export const thisChat = (chat: PendingAnswer["chat"]): string => {
  if (chat.channelName !== null) return channelOf(chat.channelName);
  return chat.kind === "dm" ? "this direct chat" : "this group chat";
};

export function readersOf({
  readers,
  moreReaderCount = 0,
  chat,
}: Pick<
  PendingAnswer,
  "readers" | "moreReaderCount" | "chat"
>): readonly string[] {
  return [
    ...readers.map(nameOf),
    ...andMore(moreReaderCount),
    ...(chat.kind === "dm" ? [] : [`Everybody who joins ${thisChat(chat)}`]),
  ];
}

const guestsWho = (readers: PendingAnswer["readers"]): readonly string[] =>
  readers.filter(({ side }) => side === "outside").map(nameOf);

export function whyItWaits({
  asker,
  readers,
  agent,
}: Pick<PendingAnswer, "asker" | "readers" | "agent">): string | null {
  const guests = guestsWho(readers);
  if (asker.side === "outside") return null;
  if (guests.length === 0)
    return asker.side === "mine"
      ? `The same words wait or got your no in this chat, or a guest could read this before. So ${agentOf({ agent })} asks you first.`
      : null;
  const verb = guests.length === 1 ? "reads" : "read";
  return `${listOf(guests)} ${verb} this chat, so ${agentOf({ agent })} asks you first.`;
}

export function reachInChat(
  {
    asker,
    readers,
    moreReaderCount = 0,
    chat,
  }: Pick<PendingAnswer, "asker" | "readers" | "moreReaderCount" | "chat">,
  workspaceName: string,
): string | null {
  const colleagues =
    chat.kind === "dm"
      ? readers.filter(({ side }) => side === "member").map(nameOf)
      : [`everybody in ${workspaceName}`];
  const people = [
    ...guestsWho(readers),
    ...(asker.side === "member" ? colleagues : []),
    ...andMore(moreReaderCount),
  ];
  return people.length === 0 ? null : `${listOf(people)} in ${thisChat(chat)}`;
}

const startSentence = (text: string): string =>
  `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

export const reachInWorkspace = (workspaceName: string): string =>
  `everybody in ${workspaceName}, in each chat with no guest`;

export function permissionText(
  { audience, chat, guest, chatMembers, chatMemberCount }: AnswerPermission,
  workspaceName: string,
): string {
  if (audience === "guest" && guest !== null && chat !== null)
    return `${nameOf(guest)} in ${chatOf(chat)}`;
  if (chat === null) return startSentence(reachInWorkspace(workspaceName));
  if (chat.channelName !== null)
    return `Everybody in ${workspaceName} in ${chatOf(chat)}`;
  const others = chatMemberCount - chatMembers.length;
  const members = listOf([
    ...chatMembers.map(nameOf),
    ...(others > 0 ? [`${others} more`] : []),
  ]);
  return chat.kind === "dm"
    ? `${members} in a direct chat`
    : `Everybody in ${workspaceName} in the group chat with ${members}`;
}

export function endedText({
  agentName,
  ended,
  left,
  workspaceName,
}: {
  readonly agentName: string;
  readonly ended: AnswerPermission;
  readonly left: readonly AnswerPermission[];
  readonly workspaceName: string;
}): string {
  const chatIdOf = ({ chat }: AnswerPermission) => chat?.conversationId;
  const other = left.find(
    (item) =>
      item.id !== ended.id &&
      item.audience === ended.audience &&
      item.guest?.participantId === ended.guest?.participantId &&
      (item.chat === null ||
        ended.chat === null ||
        chatIdOf(item) === chatIdOf(ended)),
  );
  return [
    `You ended this: ${permissionText(ended, workspaceName)}.`,
    other === undefined
      ? `${agentName} asks you again before it answers there.`
      : `Another permission still counts: ${permissionText(other, workspaceName)}.`,
  ].join(" ");
}

export function sourceTitle(source: Source): string {
  switch (source.kind) {
    case "url":
      return showHiddenCharacters(source.url);
    case "message":
      return source.senderDisplayName === null || source.postedAt === null
        ? "A message that is no longer here"
        : `Message of ${showHiddenCharacters(source.senderDisplayName)}, ${formatUtcDateTime(source.postedAt)} UTC`;
    case "artefact_version":
      return source.filename === null
        ? "A file that is no longer here"
        : showHiddenCharacters(source.filename);
    default: {
      const unhandled: never = source;
      return unhandled;
    }
  }
}

export function hiddenSourcesOf({
  readers,
  sources,
}: Pick<PendingAnswer, "readers" | "sources">): string | null {
  const hidden = sources.filter(
    (source) => source.kind !== "url" && source.isHiddenFromReaders,
  );
  if (hidden.length === 0) return null;
  const [only, ...others] = readers;
  const who =
    only !== undefined && others.length === 0
      ? `${nameOf(only)} cannot open`
      : "Not every reader can open";
  return `${who}: ${hidden.map(sourceTitle).join(", ")}`;
}

export const countCharacters = (text: string): number =>
  Array.from(text.trim()).length;

type AnswerText = Pick<PendingAnswer, "answer" | "note" | "uncertainties">;

export const realTextOf = ({
  answer,
  note,
  uncertainties,
}: AnswerText): string =>
  [answer, ...(note === null ? [] : [note]), ...uncertainties].join("\n\n");

export const textThatGoesOut = (item: AnswerText): string =>
  showHiddenCharacters(realTextOf(item));

export const tryAgainText = (
  decision: DecidePendingAnswerInputDto["decision"],
): string =>
  decision === "send" ? "Send answer, try again" : "Do not send, try again";

export function limitsOf({
  outcome,
  asOfAt,
  waitsSince,
}: Pick<PendingAnswer, "outcome" | "asOfAt" | "waitsSince">): string | null {
  const isOld = Date.parse(waitsSince) - Date.parse(asOfAt) > ONE_DAY_MS;
  const parts = [
    ...(outcome === "partial" ? ["This is only a part of the answer."] : []),
    ...(isOld ? [`The facts are from ${formatUtcDateTime(asOfAt)} UTC.`] : []),
  ];
  return parts.length === 0 ? null : parts.join(" ");
}

export function resultText(
  { status, messageId }: DecidePendingAnswerResponseDto,
  asker: Party,
): string {
  switch (status) {
    case "sent":
      return `You sent the answer to ${nameOf(asker)}.`;
    case "changed":
      return `You sent your own text to ${nameOf(asker)}.`;
    case "refused":
      return messageId === null
        ? "You did not send the answer. Nobody got a message about it, and the question stays open."
        : `You did not send the answer. ${nameOf(asker)} can read that.`;
    default: {
      const unhandled: never = status;
      return unhandled;
    }
  }
}

export function blockerText({
  blockedBy,
  asker,
  agent,
}: Pick<PendingAnswer, "blockedBy" | "asker" | "agent">): string | null {
  switch (blockedBy) {
    case null:
      return null;
    case "chat_archived":
      return "This chat is archived, so no answer can go out.";
    case "agent_left":
      return `${agentOf({ agent })} is not in this chat any more, so its answer cannot go out.`;
    case "asker_left":
      return `${nameOf(asker)} is not in this chat any more and cannot read an answer.`;
    default: {
      const unhandled: never = blockedBy;
      return unhandled;
    }
  }
}

export function afterRefusalText(
  item: Pick<PendingAnswer, "blockedBy" | "asker" | "agent">,
  lastRefusal: string | null,
): string {
  const nobody =
    "After “Do not send”, nobody gets a message, and the question stays open.";
  const blocker = blockerText(item);
  if (blocker !== null) return `${blocker} ${nobody}`;
  return lastRefusal === "POLICY_BUDGET_EXCEEDED"
    ? nobody
    : `After “Do not send”, ${nameOf(item.asker)} reads that you keep the answer, and the question ends.`;
}

export function refusalText(
  code: string | null,
  status: number | null,
): string {
  switch (code) {
    case "CONFLICT":
      return "Something changed since you opened this. Read it again before you send.";
    case "INVALID_TRANSITION":
      return "This answer did not wait any more, so your press sent nothing.";
    case "QUOTA_EXCEEDED":
      return "This Workspace is read-only now, so Nech can neither send nor refuse this answer. The text stays private.";
    case "POLICY_BUDGET_EXCEEDED":
      return "This talk between AIs reached its limit of automatic messages, so the answer cannot go out. You can write to the asker yourself.";
    default:
      return describeRefusal(status);
  }
}

export function decisionText({ decision, displayName }: Decision): string {
  const person = displayName ?? "The person of this AI";
  switch (decision) {
    case "sent":
      return `Sent after the yes of ${displayName ?? "the person of this AI"}.`;
    case "changed":
      return `${person} changed this answer.`;
    case "refused":
      return `${person} did not send the answer.`;
    default: {
      const unhandled: never = decision;
      return unhandled;
    }
  }
}
