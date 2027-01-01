import type { WorkspaceShellDirectMessageDto } from "@nech/contracts";
import {
  formatOversightConversationLabel,
  listOwnTalks,
  OVERSIGHT_SIDEBAR_DM_LIMIT,
  type OversightConversationSummary,
} from "./oversight-model";
import type { WorkspaceShellView } from "./workspace-shell-model";

export type ChatSign =
  "channel" | "private_channel" | "direct" | "group" | "talk";

export interface ChatRow {
  readonly unreadCount?: number;
  readonly groupPath?: string;
  readonly itemId: string;
  readonly sign: ChatSign;
  readonly name: string;
  readonly href: string;
  readonly isArchived: boolean;
  readonly forYou: number;
  readonly others: number;
}

export interface ChatNumbers {
  readonly mentions: number;
  readonly directMessages: number;
}

type ChatsView = Pick<
  WorkspaceShellView,
  "workspace" | "viewer" | "channels" | "directMessages" | "participants"
>;

function othersIn(
  { participants }: WorkspaceShellDirectMessageDto,
  viewerParticipantId: string,
): WorkspaceShellDirectMessageDto["participants"] {
  const others = participants.filter(
    ({ participantId }) => participantId !== viewerParticipantId,
  );
  return others.length === 0 ? participants : others;
}

export function formatDirectMessageLabel(
  dm: WorkspaceShellDirectMessageDto,
  viewerParticipantId: string,
): string {
  return othersIn(dm, viewerParticipantId)
    .map(({ displayName }) => displayName)
    .join(", ");
}

export function nameDirectMessages({
  directMessages,
  viewer: { participantId },
}: Pick<ChatsView, "directMessages" | "viewer">): ReadonlyMap<string, string> {
  const named = directMessages.map(
    (dm) => [dm, formatDirectMessageLabel(dm, participantId)] as const,
  );
  return new Map(
    named.map(([dm, label]) => {
      const isAlone = named.filter(([, other]) => other === label).length === 1;
      const handles = othersIn(dm, participantId)
        .map(({ handle }) => `@${handle}`)
        .join(", ");
      return [dm.conversationId, isAlone ? label : `${label} (${handles})`];
    }),
  );
}

export function listChannelRows({
  workspace,
  channels,
}: ChatsView): readonly ChatRow[] {
  return channels.map((channel) => ({
    itemId: channel.conversationId,
    sign: channel.kind === "private_channel" ? "private_channel" : "channel",
    name: channel.slug,
    ...(channel.groupPath
      ? { groupPath: channel.groupPath, unreadCount: channel.unreadCount }
      : {}),
    href: `/w/${workspace.slug}/channels/${encodeURIComponent(channel.slug)}`,
    isArchived: channel.archivedAt !== null,
    forYou: channel.unreadMentionCount,
    others: Math.max(0, channel.unreadCount - channel.unreadMentionCount),
  }));
}

export function listDirectRows(view: ChatsView): readonly ChatRow[] {
  const names = nameDirectMessages(view);
  return view.directMessages.map((dm) => ({
    itemId: dm.conversationId,
    sign: dm.kind === "group_dm" ? "group" : "direct",
    name:
      names.get(dm.conversationId) ??
      formatDirectMessageLabel(dm, view.viewer.participantId),
    href: `/w/${view.workspace.slug}/dm/${encodeURIComponent(dm.conversationId)}`,
    isArchived: false,
    forYou: dm.unreadCount,
    others: 0,
  }));
}

export function listTalkRows(
  { workspace, participants }: ChatsView,
  talks: readonly OversightConversationSummary[],
): readonly ChatRow[] {
  return talks.map((talk) => ({
    itemId: talk.conversationId,
    sign: "talk",
    name: formatOversightConversationLabel(talk, participants),
    href: `/w/${workspace.slug}/communications/${encodeURIComponent(talk.conversationId)}`,
    isArchived: false,
    forYou: 0,
    others: 0,
  }));
}

export function selectTalks(
  order: readonly string[],
  conversations: readonly OversightConversationSummary[],
): readonly OversightConversationSummary[] {
  const known = new Set(order);
  return listOwnTalks(conversations).filter(
    ({ conversationId }, place) =>
      place < OVERSIGHT_SIDEBAR_DM_LIMIT || known.has(conversationId),
  );
}

export function countForYou(view: ChatsView): ChatNumbers {
  const sum = (rows: readonly ChatRow[]) =>
    rows.reduce((total, { forYou }) => total + forYou, 0);
  return {
    mentions: sum(listChannelRows(view)),
    directMessages: sum(listDirectRows(view)),
  };
}

function say(count: number, one: string, many: string): readonly string[] {
  return count === 0 ? [] : [`${count} ${count === 1 ? one : many}`];
}

export function describeForYou({
  mentions,
  directMessages,
}: ChatNumbers): string {
  return [
    ...say(mentions, "mention", "mentions"),
    ...say(directMessages, "new direct message", "new direct messages"),
  ].join(" and ");
}

export function describeNews({ sign, forYou, others }: ChatRow): string {
  const isDirect = sign === "direct" || sign === "group";
  return [
    ...(isDirect ? [] : say(forYou, "mention", "mentions")),
    ...say(isDirect ? forYou : others, "new message", "new messages"),
  ].join(" and ");
}

export function keepOrder(
  order: readonly string[],
  rows: readonly ChatRow[],
): readonly ChatRow[] {
  const places = new Map(order.map((itemId, place) => [itemId, place]));
  const placeOf = ({ itemId }: ChatRow) => places.get(itemId) ?? order.length;
  return rows.toSorted((one, other) => placeOf(one) - placeOf(other));
}

export function growOrder(
  order: readonly string[],
  rows: readonly ChatRow[],
): readonly string[] {
  const known = new Set(order);
  const added = rows.filter(({ itemId }) => !known.has(itemId));
  return added.length === 0
    ? order
    : [...order, ...added.map(({ itemId }) => itemId)];
}
