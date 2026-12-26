import type { ParticipantProfileDto } from "@nech/contracts";
import type { WorkspaceShellView } from "./workspace-shell-model";

export type QuestionReaders =
  | { readonly kind: "person"; readonly name: string }
  | { readonly kind: "not_read"; readonly name: string }
  | {
      readonly kind: "ai";
      readonly name: string;
      readonly personId: string | null;
      readonly personName: string | undefined;
      readonly isOwn: boolean;
    };

export type AskedParty = Pick<ParticipantProfileDto, "displayName" | "kind"> & {
  readonly ownerParticipantId: string | null | undefined;
};

export const hasPersonBehind = ({ kind }: Pick<AskedParty, "kind">): boolean =>
  kind === "agent" || kind === "service";

export function findReaders(
  { participants, viewer }: Pick<WorkspaceShellView, "participants" | "viewer">,
  { displayName: name, kind, ownerParticipantId: personId }: AskedParty,
): QuestionReaders {
  if (!hasPersonBehind({ kind })) return { kind: "person", name };
  if (personId === undefined) return { kind: "not_read", name };
  return {
    kind: "ai",
    name,
    personId,
    personName: participants.find(
      ({ participantId }) => participantId === personId,
    )?.displayName,
    isOwn: kind === "agent" && personId === viewer.participantId,
  };
}

export const areNamed = (
  named: QuestionReaders,
  { ownerParticipantId }: Pick<ParticipantProfileDto, "ownerParticipantId">,
): boolean => named.kind === "ai" && named.personId === ownerParticipantId;

const NOT_READ = "Nech does not know yet who can read this.";

export function describeReaders(
  readers: QuestionReaders,
  place: "direct_chat" | "shared_chat",
): string {
  const { kind, name } = readers;
  if (kind === "not_read") return NOT_READ;
  const isDirect = place === "direct_chat";
  if (kind === "person" || (readers.isOwn && isDirect))
    return isDirect
      ? `This goes into your chat with ${name}.`
      : "Everybody in this chat can read this.";
  const { isOwn, personName } = readers;
  const names = [
    name,
    ...(isOwn || personName === undefined ? [] : [personName]),
    ...(isDirect ? [] : ["everybody in this chat"]),
  ];
  return `${new Intl.ListFormat("en-GB").format(names)} can read this.`;
}

function describeNewPerson(
  named: QuestionReaders,
  now: QuestionReaders,
): string {
  if (named.kind !== "ai" || now.kind !== "ai")
    return "Look who can read this first.";
  const { name, personId, personName } = now;
  if (now.isOwn) return `${name} is your AI now.`;
  if (personName !== undefined)
    return `${name} belongs to ${personName} now, who can read this too.`;
  if (named.isOwn) return `${name} is not your AI any more.`;
  return personId === null
    ? `${name} has no person now.`
    : `${name} has a different person now.`;
}

export const describeNotSent = (thing: string, isAgain: boolean): string =>
  `Nech did not send ${isAgain ? "it again" : thing}. Check your connection and try again.`;

export const describeNewReaders = (
  named: QuestionReaders,
  now: QuestionReaders,
  isAgain: boolean,
): string =>
  [
    describeNewPerson(named, now),
    isAgain ? "Nech did not send it again." : "Nech did not send it.",
  ].join(" ");

export function findAskBlock({
  name,
  isActive,
  mayWrite,
  hasAccess,
}: {
  readonly name: string;
  readonly isActive: boolean;
  readonly mayWrite: boolean;
  readonly hasAccess: boolean;
}): string | null {
  if (!isActive)
    return `${name} is not in this Workspace any more, so Nech cannot send a question.`;
  if (!mayWrite) return "You cannot send a question here now.";
  return hasAccess
    ? null
    : "It has no access now, so it cannot read a question.";
}
