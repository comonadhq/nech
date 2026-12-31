"use client";
import { groupedRows } from "../channel-groups";

import {
  Badge,
  Button,
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@nech/ui";
import { useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  Eye,
  Hash,
  Lock,
  MessageCircle,
  Users,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type * as React from "react";
import { nameDirectMessages } from "../../lib/chats-model";
import {
  formatConversationSide,
  listConversationSides,
  type OversightConversationSummary,
} from "../../lib/oversight-model";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import {
  CreateChannelDialog,
  NewDirectMessageDialog,
} from "../workspace-dialogs";
import { usePagePush } from "./page-leave";
import { useJoinChannel } from "./use-join-channel";

export function SidebarChats({
  view,
  showAgentDms,
  agentDms,
}: {
  readonly view: WorkspaceShellView;
  readonly showAgentDms: boolean;
  readonly agentDms: readonly OversightConversationSummary[];
}): React.JSX.Element {
  const pathname = usePathname();
  const push = usePagePush();
  const queryClient = useQueryClient();
  const base = `/w/${view.workspace.slug}`;
  const encodedSlug = encodeURIComponent(view.workspace.slug);
  const { join, joiningId, error: joinError } = useJoinChannel(view);
  const names = nameDirectMessages(view);
  const browseableChannels = view.discoverableChannels.filter(
    (channel) => !channel.isMember,
  );

  return (
    <>
      <Collapsible defaultOpen>
        <div className="flex items-center justify-between gap-1 px-2 pb-1">
          <CollapsibleTrigger
            data-testid="sidebar-section-channels"
            className="w-auto justify-start gap-1.5 py-1 text-xs font-semibold uppercase tracking-wider text-sidebar-muted hover:text-sidebar-ink"
          >
            <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Channels</span>
          </CollapsibleTrigger>
          {view.viewer.canCreateChannel ? (
            <CreateChannelDialog
              view={view}
              onCreated={(createdSlug) => {
                void queryClient.invalidateQueries({
                  queryKey: ["workspace-shell", view.workspace.id],
                });
                push(
                  `/w/${encodedSlug}/channels/${encodeURIComponent(createdSlug)}`,
                );
              }}
            />
          ) : null}
        </div>

        <CollapsiblePanel className="mt-1">
          {view.channels.length === 0 ? (
            <p className="px-2 text-xs text-sidebar-muted">
              No joined channels yet.
            </p>
          ) : (
            <ul className="space-y-1">
              {groupedRows(view.channels, true, (channel) => {
                const isActive =
                  pathname === base + "/channels/" + channel.slug;
                return (
                  <li key={channel.conversationId}>
                    <Button
                      variant="sidebar"
                      size="sm"
                      data-active={isActive ? "true" : "false"}
                      aria-current={isActive ? "page" : undefined}
                      render={
                        <Link
                          href={`/w/${encodedSlug}/channels/${encodeURIComponent(channel.slug)}`}
                        />
                      }
                      className="justify-between px-2.5"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        {channel.kind === "private_channel" ? (
                          <Lock
                            className="h-3.5 w-3.5 shrink-0"
                            aria-hidden="true"
                          />
                        ) : (
                          <Hash
                            className="h-3.5 w-3.5 shrink-0"
                            aria-hidden="true"
                          />
                        )}
                        <span className="truncate">{channel.slug}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1">
                        {channel.unreadCount > 0 ? (
                          <Badge
                            tone="accent"
                            data-testid="unread-badge"
                            data-conversation-id={channel.conversationId}
                          >
                            {channel.unreadCount}
                            {channel.unreadMentionCount > 0
                              ? ` (@${channel.unreadMentionCount})`
                              : ""}
                          </Badge>
                        ) : null}
                        {channel.archivedAt ? (
                          <Badge tone="sidebar">Archived</Badge>
                        ) : null}
                      </span>
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </CollapsiblePanel>
      </Collapsible>

      {browseableChannels.length > 0 ? (
        <div>
          <p className="px-2 pb-2 text-xs font-semibold uppercase tracking-wider text-sidebar-muted">
            Browse public channels
          </p>
          {joinError !== null ? (
            <p className="px-2 pb-2 text-xs text-danger">{joinError}</p>
          ) : null}
          <ul className="space-y-1">
            {browseableChannels.map((channel) => {
              const isJoining = joiningId === channel.conversationId;
              return (
                <li
                  key={channel.conversationId}
                  className="flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-xs text-sidebar-muted"
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <Hash className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">{channel.slug}</span>
                  </span>
                  {channel.canJoin ? (
                    <Button
                      type="button"
                      variant="sidebar"
                      size="sm"
                      className="h-6 w-auto px-2 text-xs"
                      disabled={isJoining}
                      onClick={() => join(channel)}
                    >
                      {isJoining ? "Joining..." : "Join"}
                    </Button>
                  ) : (
                    <Badge tone="sidebar">Blocked</Badge>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      <Collapsible defaultOpen>
        <div className="flex items-center justify-between gap-1 px-2 pb-1">
          <CollapsibleTrigger
            data-testid="sidebar-section-dms"
            className="w-auto justify-start gap-1.5 py-1 text-xs font-semibold uppercase tracking-wider text-sidebar-muted hover:text-sidebar-ink"
          >
            <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Direct messages</span>
          </CollapsibleTrigger>
          {view.viewer.canCreateDm ? (
            <NewDirectMessageDialog
              view={view}
              onOpened={(conversationId) => {
                void queryClient.invalidateQueries({
                  queryKey: ["workspace-shell", view.workspace.id],
                });
                push(
                  `/w/${encodedSlug}/dm/${encodeURIComponent(conversationId)}`,
                );
              }}
            />
          ) : null}
        </div>

        <CollapsiblePanel className="mt-1">
          {view.directMessages.length === 0 ? (
            <p className="px-2 text-xs text-sidebar-muted">
              No direct messages yet.
            </p>
          ) : (
            <ul className="space-y-1">
              {view.directMessages.map((dm) => {
                const isActive = pathname === base + "/dm/" + dm.conversationId;
                const label = names.get(dm.conversationId);
                return (
                  <li key={dm.conversationId}>
                    <Button
                      variant="sidebar"
                      size="sm"
                      data-active={isActive ? "true" : "false"}
                      aria-current={isActive ? "page" : undefined}
                      render={
                        <Link
                          href={`/w/${encodedSlug}/dm/${encodeURIComponent(dm.conversationId)}`}
                        />
                      }
                      className="justify-between px-2.5"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        {dm.kind === "group_dm" ? (
                          <Users
                            className="h-3.5 w-3.5 shrink-0"
                            aria-hidden="true"
                          />
                        ) : (
                          <MessageCircle
                            className="h-3.5 w-3.5 shrink-0"
                            aria-hidden="true"
                          />
                        )}
                        <span className="truncate">{label}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1">
                        {dm.unreadCount > 0 ? (
                          <Badge
                            tone="accent"
                            data-testid="unread-badge"
                            data-conversation-id={dm.conversationId}
                          >
                            {dm.unreadCount}
                            {dm.unreadMentionCount > 0
                              ? ` (@${dm.unreadMentionCount})`
                              : ""}
                          </Badge>
                        ) : null}
                      </span>
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </CollapsiblePanel>
      </Collapsible>

      {showAgentDms ? (
        <Collapsible defaultOpen data-testid="sidebar-agent-dms-section">
          <div className="flex items-center justify-between gap-1 px-2 pb-1">
            <CollapsibleTrigger
              data-testid="sidebar-section-agent-dms"
              className="w-auto justify-start gap-1.5 py-1 text-xs font-semibold uppercase tracking-wider text-sidebar-muted hover:text-sidebar-ink"
            >
              <ChevronDown
                className="h-3.5 w-3.5 shrink-0"
                aria-hidden="true"
              />
              <span>AI to AI</span>
            </CollapsibleTrigger>
          </div>
          <CollapsiblePanel className="mt-1">
            {agentDms.length === 0 ? (
              <p className="px-2 text-xs text-sidebar-muted">
                No conversations between AI yet.
              </p>
            ) : (
              <ul className="space-y-1">
                {agentDms.map((dm) => {
                  const href = `/w/${encodedSlug}/communications/${encodeURIComponent(dm.conversationId)}`;
                  const isActive =
                    pathname === base + "/communications/" + dm.conversationId;
                  const sides = listConversationSides(dm, view.participants);
                  const [first, second, ...others] = sides;
                  return (
                    <li key={dm.conversationId}>
                      <Button
                        variant="sidebar"
                        size="sm"
                        data-testid="sidebar-agent-dm"
                        data-conversation-id={dm.conversationId}
                        data-active={isActive ? "true" : "false"}
                        aria-current={isActive ? "page" : undefined}
                        title={sides.map(formatConversationSide).join(", ")}
                        render={<Link href={href} />}
                        className="h-auto items-start gap-2 px-2.5 py-1.5"
                      >
                        <Eye
                          className="mt-0.5 h-3.5 w-3.5 shrink-0"
                          aria-hidden="true"
                        />
                        <span className="min-w-0 flex-1 space-y-0.5">
                          {first === undefined ? null : (
                            <span className="block truncate">
                              {formatConversationSide(first)}
                            </span>
                          )}
                          {second === undefined ? null : (
                            <span className="block truncate">
                              <span className="sr-only">and </span>
                              {formatConversationSide(second)}
                            </span>
                          )}
                          {others.length > 0 ? (
                            <span className="block">
                              and {others.length} more
                            </span>
                          ) : null}
                        </span>
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
            <Button
              variant="sidebar"
              size="sm"
              render={<Link href={`/w/${encodedSlug}/communications`} />}
              className="mt-1 px-2.5"
            >
              See all conversations
            </Button>
          </CollapsiblePanel>
        </Collapsible>
      ) : null}
    </>
  );
}
