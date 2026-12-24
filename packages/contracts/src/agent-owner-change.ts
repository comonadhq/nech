import { scanInlineMentions } from "./mentions";
import { parseRichText, type RichTextPolicy } from "./rich-text";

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

const NO_LINKS: RichTextPolicy = {
  allowInternalWorkspaceLinks: true,
  workspaceOrigins: [],
  workspaceSlug: "",
  accessibleChannelSlugs: new Set(),
  mentions: [],
};
const CHANNEL_LINK = /#(?!\d+(?![\w\u017F\u212A-]))[\p{L}\p{N}]/u;

function oneLine(name: string): string {
  return name.replace(/\s+/g, " ").trim();
}

function staysPlain(text: string): boolean {
  const { blocks } = parseRichText({ text, policy: NO_LINKS });
  const [block] = blocks;
  if (blocks.length !== 1 || block?.kind !== "paragraph") return false;
  const [run] = block.children;
  return (
    block.children.length === 1 && run?.kind === "text" && run.text === text
  );
}

function composeText(
  names: readonly string[],
  compose: (write: (name: string) => string) => string,
): string {
  const text = compose(oneLine);
  return staysPlain(text) &&
    scanInlineMentions([{ type: "text", text }]).spans.length === 0 &&
    !names.some((name) => CHANNEL_LINK.test(oneLine(name)))
    ? text
    : compose((name) => oneLine(name).replace(/[\\`*_~[\]<>|@:/#]/g, "\\$&"));
}

function describeEffect({
  agentName,
  changedBy,
  nextOwner,
}: AgentOwnerChange): string {
  const agent = oneLine(agentName);
  const kinds = "sign-ins, tokens, signing secrets and webhook addresses";
  if (nextOwner === null) {
    return `The change ends all access of ${agent}: ${kinds}, and all its event subscriptions. Nobody can connect it until it has an owner again.`;
  }
  const next =
    nextOwner.participantId === changedBy.participantId
      ? "you"
      : oneLine(nextOwner.displayName);
  return `The change ends each access of ${agent} that ${next} did not make: ${kinds}. It also ends all event subscriptions of ${agent}. If ${agent} stops, ${next} must connect it again.`;
}

export function describeOwnerChange<Id extends string>(
  change: AgentOwnerChange<Id>,
): OwnerChangeDescription<Id> {
  const { agentName, changedBy, previousOwner, nextOwner } = change;
  const names = [
    agentName,
    changedBy.displayName,
    ...(nextOwner === null ? [] : [nextOwner.displayName]),
  ];
  const messages: OwnerChangeMessage<Id>[] = [];
  if (
    previousOwner !== null &&
    previousOwner.participantId !== changedBy.participantId
  ) {
    messages.push({
      recipientParticipantId: previousOwner.participantId,
      text: composeText(names, (write) => {
        const agent = write(agentName);
        const changed = `Nech sends this message for ${write(changedBy.displayName)}, who changed the owner of your AI ${agent}.`;
        const ended = `The access of ${agent} that you made ended.`;
        return nextOwner === null
          ? `${changed} It has no owner now. ${ended} An owner or admin of the Workspace can set a new owner.`
          : `${changed} The new owner is ${write(nextOwner.displayName)}. ${ended} The new owner can read the Conversations of ${agent}, also the Messages from before this change.`;
      }),
    });
  }
  if (
    nextOwner !== null &&
    nextOwner.participantId !== changedBy.participantId
  ) {
    messages.push({
      recipientParticipantId: nextOwner.participantId,
      text: composeText(names, (write) => {
        const agent = write(agentName);
        return `Nech sends this message for ${write(changedBy.displayName)}, who made you the owner of the AI ${agent}. You can read the Conversations of ${agent}, also the Messages from before this change. Each access of ${agent} that you did not make ended. If ${agent} stopped, open Connections and connect it again.`;
      }),
    });
  }
  return { effect: describeEffect(change), messages };
}
