"use client";

import type { ListWorkChatsResponseDto } from "@nech/contracts";
import { PaneSection, ParticipantAvatar } from "@nech/ui";
import { useQuery } from "@tanstack/react-query";
import type * as React from "react";
import {
  parseOversightListConversationsResponse,
  type OversightConversationSummary,
} from "../../lib/oversight-model";
import { parseListWorkChatsResponse } from "../../lib/work-doors";
import { formatWorkParty, type NamedParty } from "../../lib/work-row";
import { formatShortTime } from "../../lib/work-words";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { formatConversationName } from "../list-page/conversation-name";
import { readWorkspace } from "../list-page/read-workspace";
import { useOptionalWorkspaceId } from "../providers";
import { useKnownParties } from "../work/use-parties";
import {
  Chips,
  PaneRow,
  PartFailed,
  SeeAll,
  type PaneChip,
} from "./profile-parts";

const NEWEST_TALKS = 3;
const MAX_CHIPS = 8;
const CHATS_IN_ONE_READ = 50;

type Chat = OversightConversationSummary;
type Member = Chat["members"][number];
type NameOf = (member: Member) => string;

const countChats = (count: number, hasMore = false): string =>
  `${count}${hasMore ? " or more" : ""} ${count === 1 && !hasMore ? "chat" : "chats"}`;

const othersIn = ({ members }: Chat, aiId: string): readonly Member[] =>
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

export function listReadChats(
  chats: readonly Chat[],
  aiId: string,
  workspaceSlug: string,
  nameOf: NameOf,
): { readonly chips: readonly PaneChip[]; readonly hiddenCount: number } {
  const base = `/w/${workspaceSlug}`;
  const chips = chats.flatMap((chat): readonly PaneChip[] => {
    const { conversationId: id, kind, accessScope, slug } = chat;
    const isMember = accessScope === "member";
    if (kind === "private_channel" && !isMember) return [];
    const [label, href] =
      slug === null
        ? [nameTalk(chat, aiId, nameOf), `${base}/dm/${id}`]
        : [`#${slug}`, `${base}/channels/${slug}`];
    return [
      { id, label, href: isMember ? href : `${base}/communications/${id}` },
    ];
  });
  return { chips, hiddenCount: chats.length - chips.length };
}

function useAiChats(workspaceSlug: string, participantId: string) {
  const scope = useOptionalWorkspaceId() ?? workspaceSlug;
  return useQuery({
    queryKey: ["oversight", scope, "of-one-ai", participantId],
    retry: false,
    queryFn: ({ signal }) =>
      readWorkspace({
        workspaceSlug,
        path: `oversight/conversations?agentParticipantId=${participantId}&includeMemberConversations=true&limit=${CHATS_IN_ONE_READ}`,
        parse: parseOversightListConversationsResponse,
        failure: "Unable to read the chats of this AI.",
        signal,
      }),
  });
}

function TalkSign({
  party: { displayName, participantId, kind, primaryProvider },
}: {
  readonly party: NamedParty;
}): React.JSX.Element {
  return (
    <ParticipantAvatar
      size="row"
      displayName={displayName}
      participantId={participantId}
      senderKind={kind}
      primaryProvider={primaryProvider}
    />
  );
}

export function OwnAiChats({
  view,
  participantId,
  isStopped,
  nowMs,
}: {
  readonly view: WorkspaceShellView;
  readonly participantId: string;
  readonly isStopped: boolean;
  readonly nowMs: number;
}): React.JSX.Element | null {
  const slug = view.workspace.slug;
  const viewerId = view.viewer.participantId;
  const { data, isError, refetch } = useAiChats(slug, participantId);
  const parties = useKnownParties(view);
  const partyOf = (member: Member): NamedParty =>
    parties.get(member.participantId) ?? {
      ...member,
      primaryProvider: null,
      ownerDisplayName: undefined,
    };
  const nameOf = (member: Member) => formatWorkParty(partyOf(member), viewerId);
  const title = isStopped ? "It was in" : "Reads";
  if (data === undefined)
    return isError ? (
      <PaneSection title={title}>
        <PartFailed
          text="Nech could not read its chats."
          onRetry={() => void refetch()}
        />
      </PaneSection>
    ) : null;
  const { conversations: chats, hasMore } = data;
  const allHref = `/w/${slug}/communications?agent=${participantId}`;
  const talks = pickTalks(chats, participantId);
  const { chips, hiddenCount } = listReadChats(
    chats,
    participantId,
    slug,
    nameOf,
  );
  const more = Math.max(0, chips.length - MAX_CHIPS);
  return (
    <>
      {talks.length === 0 ? null : (
        <PaneSection
          title="Talks with other AIs"
          end={<SeeAll href={allHref} what="talks with other AIs" />}
        >
          <ul>
            {talks.slice(0, NEWEST_TALKS).map((chat) => (
              <PaneRow
                key={chat.conversationId}
                lead={othersIn(chat, participantId)
                  .slice(0, 1)
                  .map((member) => (
                    <TalkSign
                      key={member.participantId}
                      party={partyOf(member)}
                    />
                  ))}
                title={nameTalk(chat, participantId, nameOf)}
                end={
                  chat.lastMessageAt === null || nowMs === 0
                    ? null
                    : formatShortTime(
                        Math.max(0, nowMs - Date.parse(chat.lastMessageAt)),
                      )
                }
                href={`/w/${slug}/communications/${chat.conversationId}`}
              />
            ))}
          </ul>
        </PaneSection>
      )}
      <PaneSection
        title={title}
        fact={
          chats.length === 0 ? undefined : countChats(chats.length, hasMore)
        }
        end={
          more === 0 ? null : (
            <SeeAll href={`${allHref}&includeMine=true`} what="its chats" />
          )
        }
      >
        {chats.length === 0 ? (
          <p className="text-ink-secondary">
            {isStopped ? "It was in no chat." : "It is in no chat yet."}
          </p>
        ) : (
          <Chips chips={chips.slice(0, MAX_CHIPS)} />
        )}
        {hiddenCount === 0 ? null : (
          <p className="mt-2 text-ink-secondary">
            {hiddenCount === 1
              ? "One of them is a private channel that you are not in."
              : `${hiddenCount} of them are private channels that you are not in.`}
          </p>
        )}
      </PaneSection>
    </>
  );
}

type SharedChat = ListWorkChatsResponseDto["conversations"][number];

export function listSharedChats(
  chats: readonly SharedChat[],
  view: WorkspaceShellView,
): readonly PaneChip[] {
  const base = `/w/${view.workspace.slug}`;
  return chats
    .filter(({ archived }) => !archived)
    .map((chat) => ({
      id: chat.conversationId,
      label:
        chat.kind === "dm" ? "Direct chat" : formatConversationName(chat, view),
      href:
        chat.channelSlug === null
          ? `${base}/dm/${chat.conversationId}`
          : `${base}/channels/${chat.channelSlug}`,
    }));
}

export function SharedChats({
  view,
  participantId,
}: {
  readonly view: WorkspaceShellView;
  readonly participantId: string;
}): React.JSX.Element | null {
  const workspaceSlug = view.workspace.slug;
  const scope = useOptionalWorkspaceId() ?? workspaceSlug;
  const { data, isError, refetch } = useQuery({
    queryKey: ["work-chats", scope, participantId],
    retry: false,
    queryFn: ({ signal }) =>
      readWorkspace({
        workspaceSlug,
        path: `work/chats?with=${participantId}`,
        parse: parseListWorkChatsResponse,
        failure: "Unable to read the chats.",
        signal,
      }),
  });
  if (data === undefined)
    return isError ? (
      <PaneSection title="Chats with you">
        <PartFailed
          text="Nech could not read the chats."
          onRetry={() => void refetch()}
        />
      </PaneSection>
    ) : null;
  const chips = listSharedChats(data.conversations, view);
  return chips.length === 0 ? null : (
    <PaneSection title={`In ${countChats(chips.length)} with you`}>
      <Chips chips={chips} />
    </PaneSection>
  );
}
