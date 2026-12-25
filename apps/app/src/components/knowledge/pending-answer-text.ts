import type {
  DecidePendingAnswerResponseDto,
  GetKnowledgeRequestResponseDto,
  ListAnswerPermissionsResponseDto,
  ListPendingAnswersResponseDto,
} from "@nech/contracts";
import { showHiddenCharacters } from "../../lib/approval-text";
import { describeRefusal } from "../../lib/item-actions";
import { formatUtcDateTime } from "../../lib/shared";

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
  if (party.kind === "external_contact") return `${party.displayName} (guest)`;
  return party.ownerDisplayName === null
    ? party.displayName
    : `${party.displayName}, ${party.ownerDisplayName}`;
}

const listOf = (names: readonly string[]): string =>
  new Intl.ListFormat("en-GB", { type: "conjunction" }).format(names);

export function chatOf(chat: PendingAnswer["chat"]): string {
  if (chat.channelName !== null) return `#${chat.channelName}`;
  return chat.kind === "dm" ? "a direct chat" : "a group chat";
}

const thisChat = (chat: PendingAnswer["chat"]): string => {
  if (chat.channelName !== null) return `#${chat.channelName}`;
  return chat.kind === "dm" ? "this direct chat" : "this group chat";
};

export function readersOf({
  readers,
  chat,
}: Pick<PendingAnswer, "readers" | "chat">): readonly string[] {
  return [
    ...readers.map(nameOf),
    ...(chat.channelName === null
      ? []
      : [`Everybody who joins ${chatOf(chat)}`]),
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
  if (asker.side === "outside" || guests.length === 0) return null;
  const verb = guests.length === 1 ? "reads" : "read";
  return `${listOf(guests)} ${verb} this chat, so ${agent.displayName} asks you first.`;
}

export function reachInChat(
  { asker, readers, chat }: Pick<PendingAnswer, "asker" | "readers" | "chat">,
  workspaceName: string,
): string | null {
  const colleagues =
    chat.channelName === null
      ? readers.filter(({ side }) => side === "member").map(nameOf)
      : [`everybody in ${workspaceName}`];
  const people = [
    ...guestsWho(readers),
    ...(asker.side === "member" ? colleagues : []),
  ];
  return people.length === 0 ? null : `${listOf(people)} in ${thisChat(chat)}`;
}

const startSentence = (text: string): string =>
  `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

export const reachInWorkspace = (workspaceName: string): string =>
  `everybody in ${workspaceName}, in each chat with no guest`;

export function permissionText(
  { audience, chat, guest, chatMembers }: AnswerPermission,
  workspaceName: string,
): string {
  if (audience === "guest" && guest !== null && chat !== null)
    return `${nameOf(guest)} in ${chatOf(chat)}`;
  if (chat === null) return startSentence(reachInWorkspace(workspaceName));
  return chat.channelName === null
    ? `${listOf(chatMembers.map(nameOf))} in ${chatOf(chat)}`
    : `Everybody in ${workspaceName} in ${chatOf(chat)}`;
}

export function sourceTitle(source: Source): string {
  switch (source.kind) {
    case "url":
      return showHiddenCharacters(source.url);
    case "message":
      return source.senderDisplayName === null || source.postedAt === null
        ? "A message that is no longer here"
        : `Message of ${source.senderDisplayName}, ${formatUtcDateTime(source.postedAt)} UTC`;
    case "artefact_version":
      return source.filename ?? "A file that is no longer here";
    default: {
      const unhandled: never = source;
      return unhandled;
    }
  }
}

export function hiddenSourcesOf({
  asker,
  readers,
  sources,
}: Pick<PendingAnswer, "asker" | "readers" | "sources">): string | null {
  const hidden = sources.filter(
    (source) => source.kind !== "url" && source.isHiddenFromReaders,
  );
  if (hidden.length === 0) return null;
  const who =
    asker.side === "mine" ? listOf(guestsWho(readers)) : nameOf(asker);
  return `${who} cannot open: ${hidden.map(sourceTitle).join(", ")}`;
}

export const countCharacters = (text: string): number =>
  Array.from(text.trim()).length;

export function textThatGoesOut({
  answer,
  note,
  uncertainties,
}: Pick<PendingAnswer, "answer" | "note" | "uncertainties">): string {
  return showHiddenCharacters(
    [answer, ...(note === null ? [] : [note]), ...uncertainties].join("\n\n"),
  );
}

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
        ? `You did not send the answer. Nech could not tell ${nameOf(asker)}, because this chat takes no message of the AI now.`
        : `You did not send the answer. ${nameOf(asker)} can read that.`;
    default: {
      const unhandled: never = status;
      return unhandled;
    }
  }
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
    case "POLICY_BUDGET_EXCEEDED":
      return "This talk between AIs reached its limit of automatic messages, so the answer cannot go out. You can write to the asker yourself, or not send it.";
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
