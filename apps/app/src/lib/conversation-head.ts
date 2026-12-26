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

export function personOfOtherAi({
  directMessage,
  viewerParticipantId,
  messages,
}: {
  readonly directMessage: WorkspaceShellDirectMessageDto;
  readonly viewerParticipantId: string;
  readonly messages: readonly Pick<
    WebConversationMessage,
    "senderParticipantId" | "senderOwnerDisplayName"
  >[];
}): string | null {
  const [other, ...more] = directMessage.participants.filter(
    ({ participantId }) => participantId !== viewerParticipantId,
  );
  if (other === undefined || more.length > 0) return null;
  if (other.kind !== "agent" && other.kind !== "service") return null;
  return (
    messages.find(
      ({ senderParticipantId, senderOwnerDisplayName }) =>
        senderParticipantId === other.participantId &&
        typeof senderOwnerDisplayName === "string",
    )?.senderOwnerDisplayName ?? null
  );
}
