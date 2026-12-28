"use client";

import type {
  ConnectionSummaryDto,
  ParticipantProfileDto,
  ListWorkChatsResponseDto,
} from "@nech/contracts";
import { Badge, CompactButton, PaneSection, ParticipantAvatar } from "@nech/ui";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import type * as React from "react";
import {
  listReadChats,
  nameTalk,
  othersIn,
  pickTalks,
  type AiChannel,
} from "../../lib/ai-pane-integrations-model";
import type { OversightConversationSummary } from "../../lib/oversight-model";
import { parseListWorkChatsResponse } from "../../lib/work-doors";
import { formatWorkParty, type NamedParty } from "../../lib/work-row";
import { formatShortTime } from "../../lib/work-words";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { formatConversationName } from "../list-page/conversation-name";
import { readWorkspace } from "../list-page/read-workspace";
import { useOptionalWorkspaceId } from "../providers";
import { useKnownParties } from "../work/use-parties";
import { readAiChats } from "./read-ai-chats";
import { AiUpdateInstructionsDialog } from "./ai-update-instructions-dialog";
import {
  Chips,
  PaneRow,
  PartFailed,
  SeeAll,
  type PaneChip,
} from "./profile-parts";

const NEWEST_TALKS = 3;
const MAX_PER_GROUP = 8;

type Chat = OversightConversationSummary;
type Member = Chat["members"][number];

const countChats = (count: number, hasMore = false): string =>
  `${count}${hasMore ? " or more" : ""} ${count === 1 && !hasMore ? "chat" : "chats"}`;

function useAiChats(workspaceSlug: string, participantId: string) {
  const scope = useOptionalWorkspaceId() ?? workspaceSlug;
  return useQuery({
    queryKey: ["oversight", scope, "of-one-ai", participantId],
    retry: false,
    queryFn: ({ signal }) => readAiChats(workspaceSlug, participantId, signal),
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

function ProjectChannels({
  channels,
  isStopped,
}: {
  channels: readonly AiChannel[];
  isStopped: boolean;
}) {
  return (
    <ul className="divide-y divide-edge">
      {channels.map(({ id, label, href, badge, setup }) => (
        <li
          key={id}
          className="flex min-h-9 min-w-0 items-center gap-2 hover:bg-row-hover touch:min-h-12"
        >
          <CompactButton
            size="form"
            variant="ghost"
            className="min-w-0 flex-1 shrink justify-start"
            render={<Link href={href} prefetch={false} />}
          >
            <span className="truncate">{label}</span>
          </CompactButton>
          {badge ? (
            <Badge tone={badge === "Unset" ? "neutral" : "accent"}>
              {badge}
            </Badge>
          ) : null}
          {!isStopped && setup ? (
            <CompactButton
              size="form"
              variant="ghost"
              aria-label={"Set up " + label}
              render={<Link href={setup} prefetch={false} />}
            >
              Set up
            </CompactButton>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

export function OwnAiChats({
  view,
  profile,
  connections,
  isStopped,
  nowMs,
}: {
  readonly view: WorkspaceShellView;
  readonly profile: ParticipantProfileDto;
  readonly connections: readonly ConnectionSummaryDto[];
  readonly isStopped: boolean;
  readonly nowMs: number;
}): React.JSX.Element | null {
  const { participantId } = profile;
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
  const { channels, direct, projects, hiddenCount } = listReadChats(
    chats,
    participantId,
    slug,
    nameOf,
    view.channels,
  );
  const more =
    hasMore || channels.length > MAX_PER_GROUP || direct.length > MAX_PER_GROUP;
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
          !more ? null : (
            <SeeAll
              href={`${allHref}&includeMine=true`}
              label="See all"
              what="its chats"
            />
          )
        }
      >
        {chats.length === 0 ? (
          <p className="text-ink-secondary">
            {isStopped ? "It was in no chat." : "It is in no chat yet."}
          </p>
        ) : (
          <div className="space-y-2">
            {channels.length ? (
              <ProjectChannels
                channels={channels.slice(0, MAX_PER_GROUP)}
                isStopped={isStopped}
              />
            ) : null}
            <Chips chips={direct.slice(0, MAX_PER_GROUP)} />
          </div>
        )}
        {hiddenCount === 0 ? null : (
          <p className="mt-2 text-ink-secondary">
            {hiddenCount === 1
              ? "One of them is a private channel that you are not in."
              : `${hiddenCount} of them are private channels that you are not in.`}
          </p>
        )}
        {!isStopped &&
        profile.active &&
        !isError &&
        (projects.length > 0 ||
          (hasMore &&
            data.nextCursor &&
            view.channels.some((c) => !c.archivedAt))) &&
        connections.some(
          (c) => c.status === "active" && c.participantId === participantId,
        ) ? (
          <AiUpdateInstructionsDialog
            view={view}
            profile={profile}
            channels={projects}
            cursor={hasMore ? data.nextCursor : null}
            connections={connections}
          />
        ) : null}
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
