export interface OwnerChangePerson<Id extends string = string> {
  readonly participantId: Id;
  readonly displayName: string;
}

export interface AgentOwnerChange<Id extends string = string> {
  readonly agentName: string;
  readonly changedBy: OwnerChangePerson<Id>;
  readonly previousOwner: OwnerChangePerson<Id> | null;
  readonly nextOwner: OwnerChangePerson<Id> | null;
}

export interface OwnerChangeMessage<Id extends string = string> {
  readonly recipientParticipantId: Id;
  readonly text: string;
}

function plainName(name: string): string {
  return name
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\\`*_~[\]<>|@:/#]/g, "\\$&");
}

export function describeOwnerChange<Id extends string>(
  change: AgentOwnerChange<Id>,
): readonly OwnerChangeMessage<Id>[] {
  const { changedBy, previousOwner, nextOwner } = change;
  const agent = plainName(change.agentName);
  const sender = `Nech sends this message for ${plainName(changedBy.displayName)}, who`;
  const messages: OwnerChangeMessage<Id>[] = [];
  if (
    previousOwner !== null &&
    previousOwner.participantId !== changedBy.participantId
  ) {
    const ended = `All access of ${agent} ended, also the access that you made.`;
    const next = nextOwner === null ? null : plainName(nextOwner.displayName);
    messages.push({
      recipientParticipantId: previousOwner.participantId,
      text:
        next === null
          ? `${sender} changed the owner of your AI ${agent}. It has no owner now. ${ended} An owner or admin of the Workspace can set a new owner.`
          : `${sender} changed the owner of your AI ${agent}. The new owner is ${next}. ${ended} The new owner can read the Conversations of ${agent}, also the Messages from before this change.`,
    });
  }
  if (
    nextOwner !== null &&
    nextOwner.participantId !== changedBy.participantId
  ) {
    messages.push({
      recipientParticipantId: nextOwner.participantId,
      text: `${sender} made you the owner of the AI ${agent}. You can read the Conversations of ${agent}, also the Messages from before this change. All access from before ended. To use ${agent}, open Connections and connect it again.`,
    });
  }
  return messages;
}
