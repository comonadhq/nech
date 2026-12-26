import type {
  WorkspaceShellChannelDto,
  WorkspaceShellDirectMessageDto,
} from "@nech/contracts";
import type { SenderKind } from "./agent-onboarding-model";
import type { WebConversationMessage } from "./workspace-shell-model";

export interface HeadMember {
  readonly participantId: string;
  readonly kind: SenderKind;
}

export interface CountedFact {
  readonly value: number;
  readonly label: string;
}

function counted(
  value: number,
  one: string,
  more: string,
): readonly CountedFact[] {
  return value === 0 ? [] : [{ value, label: value === 1 ? one : more }];
}

export interface MemberFacts {
  readonly inside: readonly CountedFact[];
  readonly guests: readonly CountedFact[];
}

export function memberFactsOf(members: readonly HeadMember[]): MemberFacts {
  const people = members.filter(({ kind }) => kind === "human").length;
  const guests = members.filter(
    ({ kind }) => kind === "external_contact",
  ).length;
  return {
    inside: [
      ...counted(people, "person", "people"),
      ...counted(members.length - people - guests, "AI", "AIs"),
    ],
    guests: counted(guests, "guest", "guests"),
  };
}

export type OpenChat =
  | { readonly kind: "channel"; readonly channel: WorkspaceShellChannelDto }
  | {
      readonly kind: "direct_message";
      readonly directMessage: WorkspaceShellDirectMessageDto;
    };

export function chatKindWords(chat: OpenChat): string {
  if (chat.kind === "direct_message") {
    return chat.directMessage.kind === "group_dm"
      ? "Group direct message"
      : "Direct message";
  }
  const kind =
    chat.channel.kind === "private_channel"
      ? "Private channel"
      : "Public channel";
  return chat.channel.archivedAt === null ? kind : `${kind}, archived`;
}

export function otherAiOf({
  directMessage,
  viewerParticipantId,
}: {
  readonly directMessage: WorkspaceShellDirectMessageDto;
  readonly viewerParticipantId: string;
}): string | null {
  const [other, ...more] = directMessage.participants.filter(
    ({ participantId }) => participantId !== viewerParticipantId,
  );
  if (other === undefined || more.length > 0) return null;
  return other.kind === "agent" || other.kind === "service"
    ? other.participantId
    : null;
}

export type PersonOfAi =
  | { readonly kind: "named"; readonly name: string }
  | { readonly kind: "not_recorded" }
  | { readonly kind: "not_known" };

interface DirectoryEntry {
  readonly participantId: string;
  readonly directory?: { readonly ownerDisplayName: string | null } | undefined;
}

export function personOfAi({
  aiId,
  messages,
  directory,
}: {
  readonly aiId: string;
  readonly messages: readonly Pick<
    WebConversationMessage,
    "senderParticipantId" | "senderOwnerDisplayName"
  >[];
  readonly directory: readonly DirectoryEntry[] | undefined;
}): PersonOfAi {
  const facts = directory?.find(
    ({ participantId }) => participantId === aiId,
  )?.directory;
  const name =
    messages.find(
      ({ senderParticipantId, senderOwnerDisplayName }) =>
        senderParticipantId === aiId &&
        typeof senderOwnerDisplayName === "string",
    )?.senderOwnerDisplayName ?? facts?.ownerDisplayName;
  if (typeof name === "string") return { kind: "named", name };
  return { kind: facts === undefined ? "not_known" : "not_recorded" };
}

export function personWords(person: PersonOfAi): {
  readonly bar: string;
  readonly menu: string;
} {
  switch (person.kind) {
    case "named":
      return {
        bar: `AI of ${person.name}`,
        menu: `Direct message with the AI of ${person.name}`,
      };
    case "not_recorded":
      return {
        bar: "No person recorded",
        menu: "Direct message with an AI. No person recorded",
      };
    case "not_known":
      return {
        bar: "AI with its person",
        menu: "Direct message with an AI and its person",
      };
    default: {
      const unhandled: never = person;
      return unhandled;
    }
  }
}
