"use client";

import { cn, CompactButton } from "@nech/ui";
import { ClipboardCheck, Globe, Link2, Lock } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import {
  chatKindWords,
  memberFactsOf,
  otherAiOf,
  personWords,
  type CountedFact,
  type HeadMember,
  type OpenChat,
} from "../../lib/conversation-head";
import { buildSettingsRulesHref } from "../../lib/rules-for-ai-model";
import { findWorkHrefOfChat } from "../../lib/old-work-addresses";
import type {
  WebConversationMessage,
  WebSearchMessageHit,
} from "../../lib/workspace-shell-model";
import { FramePageBar } from "../chrome/frame-page-bar";
import { OpenShareDialog } from "../contacts/share-dialog";
import { shareThreadRootsOf } from "../contacts/share-model";
import { SearchDialog } from "../search-dialog";
import { ChannelSettingsDialog } from "../workspace-dialogs";
import { useSync } from "../channel-sync/sync-context";
import { SyncDialog } from "../channel-sync/sync-dialog";
import { ConversationMenu } from "./conversation-menu";
import { usePersonOfAi } from "./use-person-of-ai";

interface ConversationHeaderProps {
  readonly workspaceSlug: string;
  readonly activeLabel: string;
  readonly activeConvId: string | null;
  readonly chat: OpenChat | null;
  readonly members: readonly HeadMember[];
  readonly viewerParticipantId: string;
  readonly messages: readonly WebConversationMessage[];
  readonly canManageActiveChannel: boolean;
  readonly isMobile: boolean;
  readonly onSelectSearchHit: (hit: WebSearchMessageHit) => void;
  readonly onChannelUpdated: (nextSlug: string) => void;
  readonly onChannelArchived: () => void;
  readonly onRefresh: () => void;
}

const FACT_CLASS = "text-[0.8125rem]/[1.125rem]";

function PrivateMark(): React.JSX.Element {
  return (
    <>
      <span className="sr-only">Private channel </span>
      <Lock
        aria-hidden="true"
        className="mr-1 inline h-[0.9em] w-[0.9em] align-[-0.08em]"
      />
    </>
  );
}

function inWords(facts: readonly CountedFact[]): string {
  return facts.map(({ value, label }) => `${value} ${label}`).join(", ");
}

export function ConversationHeader({
  workspaceSlug,
  activeLabel,
  activeConvId,
  chat,
  members,
  viewerParticipantId,
  messages,
  canManageActiveChannel,
  isMobile,
  onSelectSearchHit,
  onChannelUpdated,
  onChannelArchived,
  onRefresh,
}: ConversationHeaderProps): React.JSX.Element {
  const sync = useSync();
  const [openDialog, setOpenDialog] = React.useState<
    "share" | "settings" | "sync" | null
  >(null);
  const shareRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLButtonElement>(null);
  const channel = chat?.kind === "channel" ? chat.channel : null;
  const directMessage =
    chat?.kind === "direct_message" ? chat.directMessage : null;
  const isPrivate = channel?.kind === "private_channel";
  const isArchived = channel !== null && channel.archivedAt !== null;
  const canShare = canManageActiveChannel && channel !== null && !isArchived;
  const { inside, guests } = memberFactsOf(members);
  const person = usePersonOfAi({
    workspaceSlug,
    aiId:
      directMessage === null
        ? null
        : otherAiOf({ directMessage, viewerParticipantId }),
    messages,
  });
  const counts = directMessage?.kind === "dm" ? [] : inside;
  const share = (): void => setOpenDialog("share");
  const canSet = canManageActiveChannel && channel !== null;
  const workHref =
    activeConvId === null
      ? null
      : findWorkHrefOfChat(workspaceSlug, activeConvId);
  if (
    (openDialog === "share" && !canShare) ||
    (openDialog === "settings" && !canSet)
  ) {
    setOpenDialog(null);
  }

  return (
    <div className="shrink-0 bg-surface">
      <FramePageBar
        title={isPrivate ? channel.slug : activeLabel}
        titleMark={isPrivate ? <PrivateMark /> : null}
        isTitleFirst
        wayOut="chats"
        keptFact={
          person === null ? (
            guests.map(({ value, label }) => (
              <span
                key={label}
                className={cn(
                  "flex items-center gap-1 whitespace-nowrap text-outside",
                  FACT_CLASS,
                )}
              >
                <Globe aria-hidden="true" className="h-3.5 w-3.5" />
                {value} {label}
              </span>
            ))
          ) : (
            <span className={cn("block truncate text-ink-muted", FACT_CLASS)}>
              {personWords(person).bar}
            </span>
          )
        }
        facts={
          <>
            {isArchived ? <span className={FACT_CLASS}>Archived</span> : null}
            {counts.map(({ value, label }) => (
              <span key={label} className={FACT_CLASS}>
                <b className="font-semibold tabular-nums text-ink">{value}</b>{" "}
                {label}
              </span>
            ))}
          </>
        }
        actions={
          <>
            {workHref === null ? null : (
              <CompactButton
                variant="ghost"
                className="max-md:hidden"
                render={<Link href={workHref} />}
              >
                <ClipboardCheck aria-hidden="true" className="h-4 w-4" />
                Work
              </CompactButton>
            )}
            {canShare ? (
              <CompactButton
                ref={shareRef}
                variant="ghost"
                aria-haspopup="dialog"
                data-testid="share-trigger"
                className="max-md:hidden"
                onClick={share}
              >
                <Link2 aria-hidden="true" className="h-4 w-4" />
                Share
              </CompactButton>
            ) : null}
            <SearchDialog
              workspaceSlug={workspaceSlug}
              activeConversationId={activeConvId}
              activeConversationLabel={activeLabel}
              onSelectHit={onSelectSearchHit}
            />
            {chat === null ? null : (
              <ConversationMenu
                triggerRef={menuRef}
                name={activeLabel}
                kind={
                  person === null
                    ? chatKindWords(chat)
                    : personWords(person).menu
                }
                members={inWords([...inside, ...guests])}
                purpose={channel?.purpose ?? ""}
                workHref={isMobile ? workHref : null}
                policyHref={
                  channel === null
                    ? null
                    : buildSettingsRulesHref(workspaceSlug, {
                        scope: "channel",
                        conversationId: channel.conversationId,
                      })
                }
                onShare={canShare && isMobile ? share : null}
                onSync={sync ? () => setOpenDialog("sync") : null}
                onSettings={canSet ? () => setOpenDialog("settings") : null}
                onRefresh={onRefresh}
              />
            )}
          </>
        }
      />
      {canShare ? (
        <OpenShareDialog
          key={channel.conversationId}
          open={openDialog === "share"}
          onOpenChange={(open) => setOpenDialog(open ? "share" : null)}
          findFocus={() => (isMobile ? menuRef.current : shareRef.current)}
          workspaceSlug={workspaceSlug}
          channels={[
            { conversationId: channel.conversationId, name: channel.name },
          ]}
          threadRoots={shareThreadRootsOf(messages, channel.conversationId)}
          onChanged={onRefresh}
        />
      ) : null}
      {sync && openDialog === "sync" ? (
        <SyncDialog
          sync={sync}
          close={() => setOpenDialog(null)}
          findFocus={() => menuRef.current}
        />
      ) : null}
      {canSet ? (
        <ChannelSettingsDialog
          workspaceSlug={workspaceSlug}
          channel={channel}
          open={openDialog === "settings"}
          onOpenChange={(open) => setOpenDialog(open ? "settings" : null)}
          findFocus={() => menuRef.current}
          onUpdated={onChannelUpdated}
          onArchived={onChannelArchived}
        />
      ) : null}
    </div>
  );
}
