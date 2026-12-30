"use client";

import {
  Badge,
  Button,
  cn,
  ShellSidebar,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useShortcutHint,
} from "@nech/ui";
import {
  Hash,
  Lock,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import * as React from "react";
import type { OversightConversationSummary } from "../../lib/oversight-model";
import type { RealtimeConnectionStatus } from "../../lib/realtime-client";
import { workspaceNavigation } from "../../lib/navigation-model";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { AccountMenu } from "./account-menu";
import {
  RAIL_ICON_BUTTON_CLASS,
  RailNavigationLinks,
} from "./navigation-links";
import { WorkspaceMenu } from "./workspace-menu";

export interface SidebarRailProps {
  readonly workspaceSlug: string;
  readonly view: WorkspaceShellView;
  readonly hasOwnedAgents: boolean;
  readonly agentDms: readonly OversightConversationSummary[];
  readonly realtimeStatus: RealtimeConnectionStatus;
  readonly signingOut: boolean;
  readonly onOpenQuickSwitch: () => void;
  readonly onExpandSidebar: () => void;
  readonly onCollapseSidebar: () => void;
  readonly onSignOut: () => Promise<void>;
}

export function SidebarRail({
  workspaceSlug,
  view,
  hasOwnedAgents,
  agentDms,
  realtimeStatus,
  signingOut,
  onOpenQuickSwitch,
  onExpandSidebar,
  onCollapseSidebar,
  onSignOut,
}: SidebarRailProps): React.JSX.Element {
  const pathname = usePathname();
  const quickHint = useShortcutHint("mod+k");
  const base = "/w/" + workspaceSlug;
  const encodedSlug = encodeURIComponent(workspaceSlug);
  const showAgentDms = hasOwnedAgents || agentDms.length > 0;
  const navigation = workspaceNavigation({
    view,
    hasOwnedAgents: showAgentDms,
  });
  const railChannels = view.channels.slice(0, 6);

  return (
    <ShellSidebar mode="minimized" data-testid="desktop-sidebar-rail">
      <div className="flex flex-col items-center gap-1.5 border-b border-sidebar-border px-2 py-3">
        <WorkspaceMenu view={view} variant="rail" />
        <div className="flex flex-col items-center gap-1">
          <Tooltip>
            <TooltipTrigger
              type="button"
              aria-label="Expand sidebar"
              data-testid="sidebar-expand-button"
              onClick={onExpandSidebar}
              className={RAIL_ICON_BUTTON_CLASS}
            >
              <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent side="right">Expand sidebar</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              type="button"
              aria-label="Collapse sidebar"
              data-testid="sidebar-collapse-from-rail-button"
              onClick={onCollapseSidebar}
              className={RAIL_ICON_BUTTON_CLASS}
            >
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent side="right">Collapse sidebar</TooltipContent>
          </Tooltip>
        </div>
      </div>

      <div className="flex justify-center px-2 pt-2.5">
        <Tooltip>
          <TooltipTrigger
            type="button"
            aria-label="Quick switch"
            data-testid="rail-quick-switch-button"
            onClick={onOpenQuickSwitch}
            className={cn(
              RAIL_ICON_BUTTON_CLASS,
              "border border-sidebar-border bg-sidebar-surface",
            )}
          >
            <Search className="h-4 w-4" aria-hidden="true" />
          </TooltipTrigger>
          <TooltipContent side="right">
            Quick switch ({quickHint.text})
          </TooltipContent>
        </Tooltip>
      </div>

      <nav
        aria-label="Workspace navigation"
        className="flex flex-1 flex-col items-center gap-1 overflow-y-auto px-2 py-3"
      >
        {railChannels.map((channel) => {
          const href = `/w/${encodedSlug}/channels/${encodeURIComponent(channel.slug)}`;
          const isActive = pathname === base + "/channels/" + channel.slug;
          const channelLabel =
            channel.unreadCount > 0
              ? `#${channel.slug}, ${channel.unreadCount} unread`
              : `#${channel.slug}`;
          return (
            <Tooltip key={channel.conversationId}>
              <TooltipTrigger
                aria-label={channelLabel}
                data-active={isActive ? "true" : "false"}
                aria-current={isActive ? "page" : undefined}
                render={<Link href={href} className={RAIL_ICON_BUTTON_CLASS} />}
              >
                {channel.kind === "private_channel" ? (
                  <Lock className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Hash className="h-4 w-4" aria-hidden="true" />
                )}
                {channel.unreadCount > 0 ? (
                  <span
                    aria-hidden="true"
                    data-testid="unread-badge"
                    data-conversation-id={channel.conversationId}
                    className="absolute top-1 right-1 h-2 w-2 rounded-full bg-accent"
                  />
                ) : null}
              </TooltipTrigger>
              <TooltipContent side="right">{channelLabel}</TooltipContent>
            </Tooltip>
          );
        })}

        {railChannels.length > 0 ? (
          <div className="my-1.5 h-px w-8 bg-sidebar-border" />
        ) : null}

        <RailNavigationLinks groups={navigation} pathname={pathname} />
      </nav>

      <div className="flex flex-col items-center gap-2 border-t border-sidebar-border px-2 py-3">
        <Badge
          tone="sidebar"
          data-testid="realtime-status"
          data-realtime-state={realtimeStatus}
          className="px-1.5 text-[10px]"
        >
          {realtimeStatus === "connected"
            ? "Live"
            : realtimeStatus === "revoked"
              ? "Rev"
              : "Off"}
        </Badge>
        <AccountMenu
          viewer={view.viewer}
          signingOut={signingOut}
          onSignOut={onSignOut}
          variant="rail"
        />
      </div>
    </ShellSidebar>
  );
}

export interface DesktopSidebarRestoreBarProps {
  readonly workspaceName: string;
  readonly realtimeStatus: RealtimeConnectionStatus;
  readonly onExpandSidebar: () => void;
  readonly onMinimizeSidebar: () => void;
  readonly onOpenQuickSwitch: () => void;
}

export function DesktopSidebarRestoreBar({
  workspaceName,
  realtimeStatus,
  onExpandSidebar,
  onMinimizeSidebar,
  onOpenQuickSwitch,
}: DesktopSidebarRestoreBarProps): React.JSX.Element {
  const toggleHint = useShortcutHint("mod+b");
  return (
    <div
      data-testid="desktop-sidebar-restore-bar"
      className="hidden md:flex h-(--frame-bar) sticky top-(--nech-safe-top) z-20 items-center justify-between gap-2 border-b border-edge bg-surface px-4 text-xs text-ink"
    >
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          data-testid="sidebar-restore-button"
          onClick={onExpandSidebar}
        >
          <PanelLeftOpen className="h-3.5 w-3.5" aria-hidden="true" />
          Show sidebar
          <kbd className="ml-1 text-[11px] text-ink-muted">
            {toggleHint.text}
          </kbd>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-testid="sidebar-rail-button"
          onClick={onMinimizeSidebar}
        >
          Icon rail
        </Button>
        <span className="truncate font-medium text-ink-secondary">
          {workspaceName}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onOpenQuickSwitch}
        >
          <Search className="h-3.5 w-3.5" aria-hidden="true" />
          Quick switch
        </Button>
        <Badge
          tone="neutral"
          data-testid="realtime-status"
          data-realtime-state={realtimeStatus}
        >
          {realtimeStatus === "connected"
            ? "Live"
            : realtimeStatus === "revoked"
              ? "Revoked"
              : "Offline"}
        </Badge>
      </div>
    </div>
  );
}
