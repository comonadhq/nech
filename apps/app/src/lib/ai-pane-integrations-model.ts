import {
  buildBotUpdatePrompt,
  type IntegrationConfig,
  type ParticipantProfileDto,
  type WorkspaceShellChannelDto,
} from "@nech/contracts";
import {
  integrationPreset,
  type IntegrationClient,
} from "./integration-builder-model";
import type { OversightConversationSummary as Chat } from "./oversight-model";

type Member = Chat["members"][number];
type NameOf = (member: Member) => string;

export const othersIn = ({ members }: Chat, aiId: string): readonly Member[] =>
  members.filter(({ participantId }) => participantId !== aiId);

export function pickTalks(
  chats: readonly Chat[],
  aiId: string,
): readonly Chat[] {
  return chats.filter(
    (chat) =>
      chat.accessScope === "agent_owner" &&
      (chat.kind === "dm" || chat.kind === "group_dm") &&
      othersIn(chat, aiId).some(({ kind }) => kind !== "human"),
  );
}

export function nameTalk(chat: Chat, aiId: string, nameOf: NameOf): string {
  const [first, second, ...more] = othersIn(chat, aiId).map(nameOf);
  if (first === undefined) return "Somebody who left";
  if (second === undefined) return first;
  return more.length === 0
    ? `${first} and ${second}`
    : `${first}, ${second} and ${more.length} more`;
}

export function builderHref(
  workspaceSlug: string,
  slug: string,
  participantId?: string,
) {
  return (
    `/w/${workspaceSlug}/channels/${slug}?view=instructions` +
    (participantId ? `&ai=${participantId}` : "")
  );
}

interface ChatLink {
  readonly id: string;
  readonly label: string;
  readonly href: string;
}
export interface AiChannel extends ChatLink {
  readonly badge: string | null;
  readonly setup: string | null;
}

export function isActiveMemberChannel(chat: Chat) {
  return (
    (chat.kind === "public_channel" || chat.kind === "private_channel") &&
    chat.accessScope === "member" &&
    !chat.archivedAt
  );
}

export function listReadChats(
  chats: readonly Chat[],
  aiId: string,
  workspaceSlug: string,
  nameOf: NameOf,
  channels: readonly WorkspaceShellChannelDto[],
) {
  const base = `/w/${workspaceSlug}`;
  const byId = new Map(
    channels.map((channel) => [channel.conversationId, channel]),
  );
  const projects: WorkspaceShellChannelDto[] = [];
  const rows: AiChannel[] = [];
  const direct: ChatLink[] = [];
  let hiddenCount = 0;
  for (const chat of chats) {
    const { kind, conversationId: id, accessScope } = chat;
    const member = accessScope === "member";
    const oversight = `${base}/communications/${id}`;
    if (kind === "dm" || kind === "group_dm") {
      direct.push({
        id,
        label: nameTalk(chat, aiId, nameOf),
        href: member ? `${base}/dm/${id}` : oversight,
      });
      continue;
    }
    if (kind === "private_channel" && !member) {
      hiddenCount++;
      continue;
    }
    const channel = member ? byId.get(id) : undefined;
    const slug = channel?.slug ?? chat.slug;
    if (!slug) continue;
    const active = isActiveMemberChannel(chat) && !channel?.archivedAt;
    if (active && channel) projects.push(channel);
    rows.push({
      id,
      label: "#" + slug,
      href: member ? `${base}/channels/${slug}` : oversight,
      badge: channel
        ? channel.instructionVersion > 0
          ? "v" + channel.instructionVersion
          : "Unset"
        : null,
      setup: active ? builderHref(workspaceSlug, slug, aiId) : null,
    });
  }
  return { channels: rows, projects, direct, hiddenCount };
}

export function profileClient({
  participantId,
  displayName,
  primaryProvider,
}: Pick<
  ParticipantProfileDto,
  "participantId" | "displayName" | "primaryProvider"
>): IntegrationClient {
  const provider = primaryProvider ?? "custom";
  return {
    id: participantId,
    name: displayName,
    label: displayName,
    nickname: displayName,
    provider,
    preset: integrationPreset(provider),
    membership: "member",
  };
}

export function botInstructions(
  appName: string,
  config: IntegrationConfig,
  channels: readonly WorkspaceShellChannelDto[],
) {
  if (!channels.length)
    return { prompt: null, promptError: "Choose at least one channel." };
  try {
    return {
      prompt: buildBotUpdatePrompt({
        appName,
        config,
        channelSlugs: channels.map((c) => c.slug),
      }),
      promptError: null,
    };
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return { prompt: null, promptError: error.message };
  }
}
