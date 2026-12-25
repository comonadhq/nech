"use client";

import {
  Badge,
  Button,
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
  ShellSidebar,
  useShortcutHint,
} from "@nech/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronsLeft,
  Eye,
  Hash,
  Lock,
  MessageCircle,
  Search,
  Users,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import * as React from "react";
import { EXPECTED_WORKSPACE_ID_HEADER } from "../../lib/active-workspace";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import {
  formatConversationSide,
  listConversationSides,
  OVERSIGHT_SIDEBAR_DM_LIMIT,
  type OversightConversationSummary,
} from "../../lib/oversight-model";
import type { RealtimeConnectionStatus } from "../../lib/realtime-client";
import { readApiError, readJsonSafe } from "../../lib/shared";
import { workspaceNavigation } from "../../lib/navigation-model";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import {
  CreateChannelDialog,
  NewDirectMessageDialog,
} from "../workspace-dialogs";
import { formatDirectMessageLabel } from "./workspace-data-hooks";
import { AccountMenu } from "./account-menu";
import { NavigationLinks } from "./navigation-links";
import { WorkspaceMenu } from "./workspace-menu";

export interface WorkspaceSidebarContentProps {
  readonly workspaceSlug: string;
  readonly view: WorkspaceShellView;
  readonly hasOwnedAgents: boolean;
  readonly agentDms: readonly OversightConversationSummary[];
  readonly realtimeStatus: RealtimeConnectionStatus;
  readonly signingOut: boolean;
  readonly onOpenQuickSwitch: () => void;
  readonly onSignOut: () => Promise<void>;
  readonly onNavigate?: (() => void) | undefined;
  readonly onChannelJoinResult?:
    ((outcome: "succeeded" | "failed") => void) | undefined;
  readonly onMinimizeSidebar?: (() => void) | undefined;
  readonly headerAction?: React.ReactNode | undefined;
}

export function WorkspaceSidebarContent({
  workspaceSlug,
  view,
  hasOwnedAgents,
  agentDms,
  realtimeStatus,
  signingOut,
  onOpenQuickSwitch,
  onSignOut,
  onNavigate,
  onChannelJoinResult,
  onMinimizeSidebar,
  headerAction,
}: WorkspaceSidebarContentProps): React.JSX.Element {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const hint = useShortcutHint("mod+k");
  const base = "/w/" + workspaceSlug;
  const encodedSlug = encodeURIComponent(workspaceSlug);

  const [joinError, setJoinError] = React.useState<string | null>(null);
  const joinChannelMutation = useMutation({
    mutationFn: async (input: {
      readonly conversationId: string;
      readonly slug: string;
    }) => {
      setJoinError(null);
      let response: Response;
      try {
        response = await fetchWorkspaceApi(
          `/api/workspaces/${encodedSlug}/channels/join`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              accept: "application/json",
              [EXPECTED_WORKSPACE_ID_HEADER]: view.workspace.id,
            },
            body: JSON.stringify({ conversationId: input.conversationId }),
          },
        );
      } catch {
        throw new Error("Network error while joining channel.");
      }
      const payload = await readJsonSafe(response);
      if (!response.ok) {
        throw new Error(readApiError(payload, "Unable to join channel."));
      }
      return input.slug;
    },
    onSuccess: async (slug) => {
      setJoinError(null);
      await queryClient.invalidateQueries({
        queryKey: ["workspace-shell", view.workspace.id],
      });
      onChannelJoinResult?.("succeeded");
      router.push(`/w/${encodedSlug}/channels/${encodeURIComponent(slug)}`);
    },
    onError: (err) => {
      setJoinError(
        err instanceof Error
          ? err.message
          : "Network error while joining channel.",
      );
      onChannelJoinResult?.("failed");
    },
  });

  const browseableChannels = view.discoverableChannels.filter(
    (channel) => !channel.isMember,
  );
  const showAgentDms = hasOwnedAgents || agentDms.length > 0;
  const navigation = workspaceNavigation({
    view,
    hasOwnedAgents: showAgentDms,
  });
  const mainGroups = navigation.filter(({ id }) => id !== "settings");
  const settingsGroups = navigation.filter(({ id }) => id === "settings");
  const handleLinkClick = () => {
    onNavigate?.();
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="border-b border-sidebar-border px-3 py-2.5">
        <div className="flex items-center justify-between gap-1.5">
          <WorkspaceMenu view={view} variant="header" onNavigate={onNavigate} />
          <div className="flex shrink-0 items-center gap-1">
            {onMinimizeSidebar !== undefined ? (
              <Button
                type="button"
                variant="sidebar"
                size="icon"
                aria-label="Minimize sidebar"
                title="Minimize sidebar to icon rail"
                data-testid="sidebar-minimize-button"
                onClick={onMinimizeSidebar}
                className="h-7 w-7 shrink-0 justify-center text-sidebar-muted hover:text-sidebar-ink"
              >
                <ChevronsLeft className="h-4 w-4" aria-hidden="true" />
              </Button>
            ) : null}
            {headerAction ?? null}
          </div>
        </div>
      </div>

      <Button
        variant="sidebar"
        className="mx-3 mt-3 w-auto justify-start border border-sidebar-border bg-sidebar-surface"
        onClick={onOpenQuickSwitch}
      >
        <Search aria-hidden className="h-4 w-4" />
        Quick switch
        <kbd className="ml-auto text-xs text-sidebar-muted">{hint.text}</kbd>
      </Button>

      <nav
        aria-label="Workspace navigation"
        className="flex-1 space-y-5 overflow-y-auto px-3 py-4"
      >
        <div data-testid="sidebar-destinations">
          <NavigationLinks
            groups={mainGroups}
            pathname={pathname}
            onNavigate={onNavigate}
          />
        </div>
        <Collapsible defaultOpen>
          <div className="flex items-center justify-between gap-1 px-2 pb-1">
            <CollapsibleTrigger
              data-testid="sidebar-section-channels"
              className="w-auto justify-start gap-1.5 py-1 text-xs font-semibold uppercase tracking-wider text-sidebar-muted hover:text-sidebar-ink"
            >
              <ChevronDown
                className="h-3.5 w-3.5 shrink-0"
                aria-hidden="true"
              />
              <span>Channels</span>
            </CollapsibleTrigger>
            {view.viewer.canCreateChannel ? (
              <CreateChannelDialog
                view={view}
                onCreated={(createdSlug) => {
                  void queryClient.invalidateQueries({
                    queryKey: ["workspace-shell", view.workspace.id],
                  });
                  handleLinkClick();
                  router.push(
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
                {view.channels.map((channel) => {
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
                            onClick={handleLinkClick}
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
                const isJoining =
                  joinChannelMutation.isPending &&
                  joinChannelMutation.variables?.conversationId ===
                    channel.conversationId;
                return (
                  <li
                    key={channel.conversationId}
                    className="flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-xs text-sidebar-muted"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <Hash
                        className="h-3.5 w-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span className="truncate">{channel.slug}</span>
                    </span>
                    {channel.canJoin ? (
                      <Button
                        type="button"
                        variant="sidebar"
                        size="sm"
                        className="h-6 w-auto px-2 text-xs"
                        disabled={isJoining}
                        onClick={() =>
                          joinChannelMutation.mutate({
                            conversationId: channel.conversationId,
                            slug: channel.slug,
                          })
                        }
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
              <ChevronDown
                className="h-3.5 w-3.5 shrink-0"
                aria-hidden="true"
              />
              <span>Direct messages</span>
            </CollapsibleTrigger>
            {view.viewer.canCreateDm ? (
              <NewDirectMessageDialog
                view={view}
                onOpened={(conversationId) => {
                  void queryClient.invalidateQueries({
                    queryKey: ["workspace-shell", view.workspace.id],
                  });
                  handleLinkClick();
                  router.push(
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
                  const isActive =
                    pathname === base + "/dm/" + dm.conversationId;
                  const label = formatDirectMessageLabel(
                    dm,
                    view.viewer.participantId,
                  );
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
                            onClick={handleLinkClick}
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
                      pathname ===
                      base + "/communications/" + dm.conversationId;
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
                          render={
                            <Link href={href} onClick={handleLinkClick} />
                          }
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
                  {agentDms.length >= OVERSIGHT_SIDEBAR_DM_LIMIT ? (
                    <li>
                      <Button
                        variant="sidebar"
                        size="sm"
                        render={
                          <Link
                            href={`/w/${encodedSlug}/communications`}
                            onClick={handleLinkClick}
                          />
                        }
                        className="px-2.5"
                      >
                        See all conversations
                      </Button>
                    </li>
                  ) : null}
                </ul>
              )}
            </CollapsiblePanel>
          </Collapsible>
        ) : null}
      </nav>

      <div className="space-y-1 border-t border-sidebar-border p-3">
        <nav aria-label="Workspace settings">
          <NavigationLinks
            groups={settingsGroups}
            pathname={pathname}
            onNavigate={onNavigate}
          />
        </nav>
        <div className="flex items-center justify-between gap-2">
          <AccountMenu
            viewer={view.viewer}
            signingOut={signingOut}
            onSignOut={onSignOut}
            variant="sidebar"
          />
          <Badge
            tone="sidebar"
            data-testid="realtime-status"
            data-realtime-state={realtimeStatus}
          >
            {realtimeStatus === "connected"
              ? "Live"
              : realtimeStatus === "revoked"
                ? "Revoked"
                : realtimeStatus === "reconnecting"
                  ? "Reconnecting"
                  : realtimeStatus === "connecting"
                    ? "Connecting"
                    : "Offline"}
          </Badge>
        </div>
      </div>
    </div>
  );
}

export function WorkspaceSidebar(
  props: WorkspaceSidebarContentProps,
): React.JSX.Element {
  return (
    <ShellSidebar>
      <WorkspaceSidebarContent {...props} />
    </ShellSidebar>
  );
}
