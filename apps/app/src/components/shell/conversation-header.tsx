"use client";

import type {
  WorkspaceShellChannelDto,
  WorkspaceShellDirectMessageDto,
} from "@nech/contracts";
import { Badge, Button, ShellHeader } from "@nech/ui";
import { ClipboardCheck, RotateCcw } from "lucide-react";
import Link from "next/link";
import type * as React from "react";
import { findWorkHrefOfChat } from "../../lib/old-work-addresses";
import type { WebSearchMessageHit } from "../../lib/workspace-shell-model";
import { ShareDialog } from "../contacts/share-dialog";
import type { ShareThreadRoot } from "../contacts/share-model";
import { SearchDialog } from "../search-dialog";
import { ChannelSettingsDialog } from "../workspace-dialogs";

interface ConversationHeaderProps {
  readonly workspaceSlug: string;
  readonly activeLabel: string;
  readonly activeConvId: string | null;
  readonly activeChannel: WorkspaceShellChannelDto | null;
  readonly activeDm: WorkspaceShellDirectMessageDto | null;
  readonly activeIsArchived: boolean;
  readonly activeExternalCount?: number | undefined;
  readonly shareThreadRoots?: readonly ShareThreadRoot[] | undefined;
  readonly canManageActiveChannel: boolean;
  readonly hasActiveConversation: boolean;
  readonly onSelectSearchHit: (hit: WebSearchMessageHit) => void;
  readonly onChannelUpdated: (nextSlug: string) => void;
  readonly onChannelArchived: () => void;
  readonly onRefresh: () => void;
  readonly onNewThread: () => void;
}

export function ConversationHeader({
  workspaceSlug,
  activeLabel,
  activeConvId,
  activeChannel,
  activeDm,
  activeIsArchived,
  activeExternalCount = 0,
  shareThreadRoots = [],
  canManageActiveChannel,
  hasActiveConversation,
  onSelectSearchHit,
  onChannelUpdated,
  onChannelArchived,
  onRefresh,
  onNewThread,
}: ConversationHeaderProps): React.JSX.Element {
  return (
    <ShellHeader className="flex-wrap">
      <div className="min-w-[min(12rem,100%)] flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h1 className="truncate text-lg font-semibold text-ink">
            {activeLabel}
          </h1>
          {activeChannel !== null ? (
            <>
              <Badge
                tone={
                  activeChannel.kind === "private_channel"
                    ? "warning"
                    : "neutral"
                }
              >
                {activeChannel.kind === "private_channel"
                  ? "Private"
                  : "Public"}
              </Badge>
              {activeIsArchived ? <Badge tone="warning">Archived</Badge> : null}
            </>
          ) : activeDm !== null ? (
            <Badge tone="neutral">
              {activeDm.kind === "group_dm" ? "Group DM" : "Direct message"}
            </Badge>
          ) : null}
        </div>
        {activeChannel !== null && activeChannel.purpose !== "" ? (
          <p className="truncate text-xs text-ink-muted">
            {activeChannel.purpose}
          </p>
        ) : null}
      </div>

      <div className="flex max-w-full flex-wrap items-center gap-2">
        {activeConvId === null ? null : (
          <Button
            variant="secondary"
            size="sm"
            render={
              <Link href={findWorkHrefOfChat(workspaceSlug, activeConvId)} />
            }
          >
            <ClipboardCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="max-md:sr-only">Work</span>
          </Button>
        )}
        {activeChannel !== null ? (
          <Button
            variant="secondary"
            size="sm"
            render={
              <Link
                href={
                  "/w/" +
                  workspaceSlug +
                  "/governance?scope=channel&conversationId=" +
                  activeChannel.conversationId
                }
              />
            }
          >
            Policy
          </Button>
        ) : null}
        <SearchDialog
          workspaceSlug={workspaceSlug}
          activeConversationId={activeConvId}
          activeConversationLabel={activeLabel}
          onSelectHit={onSelectSearchHit}
        />
        {canManageActiveChannel &&
        activeChannel !== null &&
        !activeIsArchived ? (
          <ShareDialog
            key={activeChannel.conversationId}
            workspaceSlug={workspaceSlug}
            channels={[
              {
                conversationId: activeChannel.conversationId,
                name: activeChannel.name,
              },
            ]}
            threadRoots={shareThreadRoots}
            activeExternalCount={activeExternalCount}
            triggerLabel="Share"
            onChanged={onRefresh}
          />
        ) : null}
        {canManageActiveChannel && activeChannel !== null ? (
          <ChannelSettingsDialog
            workspaceSlug={workspaceSlug}
            channel={activeChannel}
            onUpdated={onChannelUpdated}
            onArchived={onChannelArchived}
          />
        ) : null}
        <Button
          aria-label="Refresh"
          variant="ghost"
          size="sm"
          onClick={onRefresh}
        >
          <RotateCcw className="size-4" aria-hidden />
        </Button>
        {hasActiveConversation ? (
          <Button size="sm" disabled={activeIsArchived} onClick={onNewThread}>
            + New thread
          </Button>
        ) : null}
      </div>
    </ShellHeader>
  );
}
