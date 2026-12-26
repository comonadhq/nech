"use client";

import { Badge, Button, ShellSidebar, useShortcutHint } from "@nech/ui";
import { ChevronsLeft, Search } from "lucide-react";
import { usePathname } from "next/navigation";
import type * as React from "react";
import { countForYou } from "../../lib/chats-model";
import {
  workspaceNavigation,
  type NavigationGroup,
} from "../../lib/navigation-model";
import type { OversightConversationSummary } from "../../lib/oversight-model";
import type { RealtimeConnectionStatus } from "../../lib/realtime-client";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { AccountMenu } from "./account-menu";
import { NavigationLinks } from "./navigation-links";
import { SidebarChats } from "./sidebar-chats";
import { WorkspaceMenu } from "./workspace-menu";

export interface WorkspaceSidebarContentProps {
  readonly view: WorkspaceShellView;
  readonly groups: readonly NavigationGroup[];
  readonly chats?: React.ReactNode;
  readonly realtimeStatus: RealtimeConnectionStatus;
  readonly signingOut: boolean;
  readonly onOpenQuickSwitch: () => void;
  readonly onSignOut: () => Promise<void>;
  readonly onNavigate?: (() => void) | undefined;
  readonly onMinimizeSidebar?: (() => void) | undefined;
  readonly headerAction?: React.ReactNode | undefined;
}

export function WorkspaceSidebarContent({
  view,
  groups,
  chats,
  realtimeStatus,
  signingOut,
  onOpenQuickSwitch,
  onSignOut,
  onNavigate,
  onMinimizeSidebar,
  headerAction,
}: WorkspaceSidebarContentProps): React.JSX.Element {
  const pathname = usePathname();
  const hint = useShortcutHint("mod+k");
  const mainGroups = groups.filter(({ id }) => id !== "settings");
  const settingsGroups = groups.filter(({ id }) => id === "settings");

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
            forYou={countForYou(view)}
            onNavigate={onNavigate}
          />
        </div>
        {chats}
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

export function WorkspaceSidebar({
  hasOwnedAgents,
  agentDms,
  ...props
}: Omit<WorkspaceSidebarContentProps, "groups" | "chats"> & {
  readonly hasOwnedAgents: boolean;
  readonly agentDms: readonly OversightConversationSummary[];
}): React.JSX.Element {
  const showAgentDms = hasOwnedAgents || agentDms.length > 0;
  return (
    <ShellSidebar>
      <WorkspaceSidebarContent
        {...props}
        groups={workspaceNavigation({
          view: props.view,
          hasOwnedAgents: showAgentDms,
        })}
        chats={
          <SidebarChats
            view={props.view}
            showAgentDms={showAgentDms}
            agentDms={agentDms}
          />
        }
      />
    </ShellSidebar>
  );
}
