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

export interface OwnerChangeDescription<Id extends string = string> {
  readonly effect: string;
  readonly messages: readonly OwnerChangeMessage<Id>[];
}

const RICH_TEXT_SYNTAX =
  /[\\`*~[\]<>|@#]|:(?!\s|$)|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/u;

function oneLine(name: string): string {
  return name.replace(/\s+/g, " ").trim();
}

function plainName(name: string): string {
  const line = oneLine(name);
  return RICH_TEXT_SYNTAX.test(line)
    ? line.replace(/[\\`*_~[\]<>|@:/#]/g, "\\$&")
    : line;
}

function describeEffect({
  agentName,
  changedBy,
  nextOwner,
}: AgentOwnerChange): string {
  const agent = oneLine(agentName);
  const kinds =
    "sign-ins, tokens, signing secrets, webhook addresses and event subscriptions";
  if (nextOwner === null) {
    return `The change ends all access of ${agent}: ${kinds}. Nobody can connect it until it has an owner again.`;
  }
  const next =
    nextOwner.participantId === changedBy.participantId
      ? "you"
      : oneLine(nextOwner.displayName);
  return `The change ends each access of ${agent} that ${next} did not make: ${kinds}. If ${agent} stops, ${next} must connect it again.`;
}

export function describeOwnerChange<Id extends string>(
  change: AgentOwnerChange<Id>,
): OwnerChangeDescription<Id> {
  const { changedBy, previousOwner, nextOwner } = change;
  const agent = plainName(change.agentName);
  const sender = `Nech sends this message for ${plainName(changedBy.displayName)}, who`;
  const messages: OwnerChangeMessage<Id>[] = [];
  if (
    previousOwner !== null &&
    previousOwner.participantId !== changedBy.participantId
  ) {
    const changed = `${sender} changed the owner of your AI ${agent}.`;
    const ended = `The access of ${agent} that you made ended.`;
    messages.push({
      recipientParticipantId: previousOwner.participantId,
      text:
        nextOwner === null
          ? `${changed} It has no owner now. ${ended} An owner or admin of the Workspace can set a new owner.`
          : `${changed} The new owner is ${plainName(nextOwner.displayName)}. ${ended} The new owner can read the Conversations of ${agent}, also the Messages from before this change.`,
    });
  }
  if (
    nextOwner !== null &&
    nextOwner.participantId !== changedBy.participantId
  ) {
    messages.push({
      recipientParticipantId: nextOwner.participantId,
      text: `${sender} made you the owner of the AI ${agent}. You can read the Conversations of ${agent}, also the Messages from before this change. Each access of ${agent} that you did not make ended. If ${agent} stopped, open Connections and connect it again.`,
    });
  }
  return { effect: describeEffect(change), messages };
}
