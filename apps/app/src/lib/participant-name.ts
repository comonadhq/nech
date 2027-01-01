import { formatSenderName } from "./sender-person";
import type { WorkspaceShellView } from "./workspace-shell-model";

const VIEWER_NAME = "you";
const LEFT_NAME = "a person who left";

export function nameParticipant(
  participants: WorkspaceShellView["participants"],
  viewerParticipantId: string,
  participantId: string,
): string {
  if (participantId === viewerParticipantId) return VIEWER_NAME;
  const participant = participants.find(
    (candidate) => candidate.participantId === participantId,
  );
  return participant === undefined
    ? LEFT_NAME
    : formatSenderName({
        senderDisplayName: participant.displayName,
        senderKind: participant.kind,
      });
}

export function startSentence(name: string): string {
  return name === VIEWER_NAME || name === LEFT_NAME
    ? name.charAt(0).toUpperCase() + name.slice(1)
    : name;
}

export function nameWordsOf(name: string): string {
  return name === VIEWER_NAME ? "your words" : `the words of ${name}`;
}

export function nameWhoLeft(name: string): string {
  return name === LEFT_NAME ? "The requester" : startSentence(name);
}
