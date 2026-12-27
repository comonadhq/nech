import type { ActiveMemberOption } from "../components/message-composer";

export interface Readers {
  readonly members: readonly ActiveMemberOption[];
  readonly viewerParticipantId: string;
  readonly channelLabel: string | null;
  readonly isPrivate: boolean;
}

function counted(count: number, one: string, more: string): readonly string[] {
  return count === 0 ? [] : [`${count} ${count === 1 ? one : more}`];
}

function groupWords({
  members,
  viewerParticipantId,
  isPrivate,
}: Readers): readonly string[] {
  const others = members.filter(
    ({ participantId }) => participantId !== viewerParticipantId,
  );
  const people = others.filter(({ kind }) => kind === "human").length;
  const guests = others.filter(
    ({ kind }) => kind === "external_contact",
  ).length;
  return [
    ...counted(people, "person", "people"),
    ...counted(
      others.length - people - guests,
      isPrivate ? "AI with its person" : "AI",
      isPrivate ? "AIs with their people" : "AIs",
    ),
    ...counted(guests, "guest", "guests"),
  ];
}

function whoWords(readers: Readers): string | null {
  const groups = groupWords(readers);
  const last = groups.at(-1);
  if (last === undefined) return null;
  const first = groups.slice(0, -1).join(", ");
  return first === "" ? last : `${first} and ${last}`;
}

function isOne(readers: Readers): boolean {
  const groups = groupWords(readers);
  return groups.length === 1 && groups[0]?.startsWith("1 ") === true;
}

const placeWords = ({ channelLabel }: Readers): string =>
  channelLabel === null ? "" : ` in ${channelLabel}`;

export function whoReads(readers: Readers): string {
  const who = whoWords(readers);
  const now =
    who === null
      ? "Nobody else is here yet."
      : `${who}${placeWords(readers)} can read it.`;
  return readers.isPrivate
    ? now
    : `${now} Everybody in the workspace can join.`;
}

export function whoGetsFiles(readers: Readers, fileCount: number): string {
  const place = placeWords(readers);
  const files = fileCount === 1 ? "1 file" : `${fileCount} files`;
  const who = whoWords(readers);
  return who === null
    ? `Nobody else is here yet. The message has ${files}`
    : `${who}${place} ${isOne(readers) ? "gets" : "get"} ${files}`;
}

export function whoSeesFiles(readers: Readers): string {
  const who = whoWords(readers);
  if (who === null) return "Nobody else is here yet";
  return `${who} ${isOne(readers) ? "sees" : "see"} them after you press Send`;
}
