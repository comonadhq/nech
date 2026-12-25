import type {
  GetKnowledgeRequestResponseDto,
  ListAnswerPermissionsResponseDto,
  ListPendingAnswersResponseDto,
} from "@nech/contracts";

export type PendingAnswer = ListPendingAnswersResponseDto["items"][number];
export type AnswerPermission =
  ListAnswerPermissionsResponseDto["items"][number];
type Reader = PendingAnswer["readers"][number];
type Source = PendingAnswer["sources"][number];

export function nameOf(
  party: Pick<Reader, "displayName" | "kind" | "ownerDisplayName">,
): string {
  if (party.kind === "external_contact") return `${party.displayName} (guest)`;
  return party.ownerDisplayName === null
    ? party.displayName
    : `${party.displayName}, ${party.ownerDisplayName}`;
}

export function chatOf(chat: PendingAnswer["chat"]): string {
  if (chat.channelName !== null) return `#${chat.channelName}`;
  return chat.kind === "dm" ? "a direct chat" : "a group chat";
}

const listOf = (names: readonly string[]): string =>
  new Intl.ListFormat("en-GB", { type: "conjunction" }).format(names);

export function readersOf({
  readers,
  chat,
}: Pick<PendingAnswer, "readers" | "chat">): string {
  const names = readers.map(nameOf);
  return listOf(
    chat.channelName === null
      ? names
      : [...names, `everybody who joins ${chatOf(chat)}`],
  );
}

export function reachInChat(
  { asker, readers, chat }: Pick<PendingAnswer, "asker" | "readers" | "chat">,
  workspaceName: string,
): string {
  const guests = readers.filter(({ side }) => side === "outside").map(nameOf);
  const members =
    asker.side === "member" ? [`everybody in ${workspaceName}`] : [];
  return `${listOf([...guests, ...members])} in ${chatOf(chat)}`;
}

export function sourceTitle(source: Source): string {
  switch (source.kind) {
    case "url":
      return source.url;
    case "message":
      return source.senderDisplayName === null
        ? "A message that is no longer here"
        : `Message of ${source.senderDisplayName}`;
    case "artefact_version":
      return source.filename ?? "A file that is no longer here";
    default: {
      const unhandled: never = source;
      return unhandled;
    }
  }
}

export const isHidden = (source: Source): boolean =>
  source.kind !== "url" && source.isHiddenFromReaders;

export function textThatGoesOut({
  answer,
  note,
  uncertainties,
}: Pick<PendingAnswer, "answer" | "note" | "uncertainties">): string {
  return [answer, ...(note === null ? [] : [note]), ...uncertainties].join(
    "\n\n",
  );
}

export function permissionText(
  { audience, chat, guest }: AnswerPermission,
  workspaceName: string,
): string {
  if (audience === "guest" && guest !== null && chat !== null)
    return `${nameOf(guest)} in ${chatOf(chat)}`;
  return chat === null
    ? `Everybody in ${workspaceName}, in each chat with no guest`
    : `Everybody in ${workspaceName} in ${chatOf(chat)}`;
}

export function decisionText({
  decision,
  displayName,
}: NonNullable<
  NonNullable<GetKnowledgeRequestResponseDto["response"]>["personDecision"]
>): string {
  const person = displayName ?? "the person of this AI";
  switch (decision) {
    case "sent":
      return `Sent after the yes of ${person}.`;
    case "changed":
      return `${person} changed this answer.`.replace(/^t/, "T");
    case "refused":
      return `${person} did not send the answer.`.replace(/^t/, "T");
    default: {
      const unhandled: never = decision;
      return unhandled;
    }
  }
}
