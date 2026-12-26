"use client";

import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  cn,
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
  ShellFrame,
  useShortcut,
} from "@nech/ui";
import { Menu, Search, X } from "lucide-react";
import { usePathname } from "next/navigation";
import * as React from "react";
import type { OversightConversationSummary } from "../../lib/oversight-model";
import type { RealtimeConnectionStatus } from "../../lib/realtime-client";
import { workspaceNavigation } from "../../lib/navigation-model";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { QuickSwitcher } from "../quick-switcher";
import { FrameNavigationProvider } from "./frame-page-bar";
import {
  DESKTOP_MEDIA_QUERY,
  INITIAL_MOBILE_NAV_STATE,
  parseDesktopSidebarMode,
  reduceMobileNavState,
  resolveDesktopSidebarRenderMode,
  resolveMobileHeaderTitle,
  SIDEBAR_MODE_STORAGE_KEY,
} from "./mobile-shell-model";
import { DesktopSidebarRestoreBar, SidebarRail } from "./sidebar-rail";
import { usePageNameFocus } from "./use-page-name-focus";
import { WorkspacePageTabs } from "./workspace-page-tabs";
import { WorkspaceSidebar, WorkspaceSidebarContent } from "./workspace-sidebar";

export interface MobileShellBarProps {
  readonly workspaceName: string;
  readonly title: string;
  readonly drawerOpen: boolean;
  readonly onOpenDrawer: () => void;
  readonly onOpenQuickSwitch: () => void;
}

export function MobileShellBar({
  workspaceName,
  title,
  drawerOpen,
  onOpenDrawer,
  onOpenQuickSwitch,
}: MobileShellBarProps): React.JSX.Element {
  return (
    <header
      data-testid="mobile-shell-bar"
      className="sticky top-0 z-30 flex h-12 items-center justify-between gap-2 border-b border-sidebar-border bg-sidebar px-3 text-sidebar-ink group-has-[[data-slot=frame-page-bar]]/frame:hidden md:hidden"
    >
      <Button
        type="button"
        variant="sidebar"
        size="icon"
        aria-label="Open navigation"
        aria-expanded={drawerOpen}
        data-testid="mobile-nav-trigger"
        onClick={onOpenDrawer}
        className="w-9 shrink-0 justify-center text-sidebar-ink"
      >
        <Menu className="h-5 w-5" aria-hidden="true" />
      </Button>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-sidebar-ink">
          {title}
        </p>
        {title !== workspaceName ? (
          <p className="truncate text-[11px] text-sidebar-muted">
            {workspaceName}
          </p>
        ) : null}
      </div>
      <Button
        type="button"
        variant="sidebar"
        size="icon"
        aria-label="Quick switch"
        data-testid="mobile-quick-switch-trigger"
        onClick={onOpenQuickSwitch}
        className="w-9 shrink-0 justify-center text-sidebar-ink"
      >
        <Search className="h-4 w-4" aria-hidden="true" />
      </Button>
    </header>
  );
}

export interface MobileNavDrawerProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly workspaceSlug: string;
  readonly view: WorkspaceShellView;
  readonly hasOwnedAgents: boolean;
  readonly agentDms: readonly OversightConversationSummary[];
  readonly realtimeStatus: RealtimeConnectionStatus;
  readonly signingOut: boolean;
  readonly onOpenQuickSwitch: () => void;
  readonly onNavigate: () => void;
  readonly onChannelJoinResult: (outcome: "succeeded" | "failed") => void;
  readonly onDrawerExited: () => void;
  readonly onSignOut: () => Promise<void>;
}

export function MobileNavDrawer({
  open,
  onOpenChange,
  workspaceSlug,
  view,
  hasOwnedAgents,
  agentDms,
  realtimeStatus,
  signingOut,
  onOpenQuickSwitch,
  onNavigate,
  onChannelJoinResult,
  onDrawerExited,
  onSignOut,
}: MobileNavDrawerProps): React.JSX.Element {
  const drawerLayerRef = React.useRef<HTMLDivElement | null>(null);
  useShortcut("mod+k", onOpenQuickSwitch, {
    layer: drawerLayerRef,
    when: () => open,
  });

  return (
    <Drawer
      open={open}
      side="left"
      modal
      onOpenChange={onOpenChange}
      onOpenChangeComplete={(nextOpen) => {
        if (!nextOpen) onDrawerExited();
      }}
    >
      <DrawerBackdrop />
      <DrawerContent
        side="left"
        data-testid="mobile-nav-drawer"
        className="w-[min(20rem,88vw)] max-w-none border-sidebar-border bg-sidebar p-0 text-sidebar-ink"
      >
        <div ref={drawerLayerRef} className="flex min-h-0 flex-1 flex-col">
          <DrawerTitle className="sr-only">Workspace navigation</DrawerTitle>
          <DrawerDescription className="sr-only">
            Browse channels, direct messages, and workspace views.
          </DrawerDescription>
          <WorkspaceSidebarContent
            workspaceSlug={workspaceSlug}
            view={view}
            hasOwnedAgents={hasOwnedAgents}
            agentDms={agentDms}
            realtimeStatus={realtimeStatus}
            signingOut={signingOut}
            onOpenQuickSwitch={onOpenQuickSwitch}
            onNavigate={onNavigate}
            onChannelJoinResult={onChannelJoinResult}
            onSignOut={onSignOut}
            headerAction={
              <DrawerClose
                aria-label="Close navigation"
                data-testid="mobile-nav-close"
                className="h-8 w-8 border-sidebar-border bg-sidebar-surface px-0 text-sidebar-ink hover:bg-sidebar-hover"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </DrawerClose>
            }
          />
        </div>
      </DrawerContent>
    </Drawer>
  );
}

export interface WorkspaceChromeShellProps {
  readonly workspaceSlug: string;
  readonly view: WorkspaceShellView;
  readonly hasOwnedAgents: boolean;
  readonly agentDms: readonly OversightConversationSummary[];
  readonly realtimeStatus: RealtimeConnectionStatus;
  readonly signingOut: boolean;
  readonly onSignOut: () => Promise<void>;
  readonly children: React.ReactNode;
}

export function WorkspaceChromeShell({
  workspaceSlug,
  view,
  hasOwnedAgents,
  agentDms,
  realtimeStatus,
  signingOut,
  onSignOut,
  children,
}: WorkspaceChromeShellProps): React.JSX.Element {
  const pathname = usePathname();
  const [navState, dispatchNav] = React.useReducer(
    reduceMobileNavState,
    INITIAL_MOBILE_NAV_STATE,
  );
  const viewportRef = React.useRef(navState.viewport);
  viewportRef.current = navState.viewport;
  const [sidebarHydrated, setSidebarHydrated] = React.useState(false);
  useShortcut("mod+k", () => dispatchNav({ type: "quick_toggled" }));
  useShortcut(
    "mod+b",
    () => dispatchNav({ type: "desktop_sidebar_toggle_collapse" }),
    {
      allowInInput: false,
      when: () => viewportRef.current === "desktop",
    },
  );

  React.useEffect(() => {
    try {
      const stored = window.localStorage.getItem(SIDEBAR_MODE_STORAGE_KEY);
      const parsed = parseDesktopSidebarMode(stored);
      if (parsed !== "expanded") {
        dispatchNav({ type: "desktop_sidebar_set", mode: parsed });
      }
    } catch {
      setSidebarHydrated(true);
      return;
    }
    setSidebarHydrated(true);
  }, []);

  React.useEffect(() => {
    if (!sidebarHydrated) return;
    try {
      window.localStorage.setItem(
        SIDEBAR_MODE_STORAGE_KEY,
        navState.desktopSidebarMode,
      );
    } catch {
      return;
    }
  }, [sidebarHydrated, navState.desktopSidebarMode]);

  React.useEffect(() => {
    const media = window.matchMedia(DESKTOP_MEDIA_QUERY);
    const syncViewport = () => {
      dispatchNav({
        type: "viewport_changed",
        viewport: media.matches ? "desktop" : "mobile",
      });
    };
    syncViewport();
    media.addEventListener("change", syncViewport);
    return () => media.removeEventListener("change", syncViewport);
  }, []);

  React.useEffect(() => {
    dispatchNav({ type: "route_changed" });
  }, [pathname]);

  const frameRef = usePageNameFocus(pathname, navState);

  const showAgentDms = hasOwnedAgents || agentDms.length > 0;
  const mobileTitle = resolveMobileHeaderTitle(pathname, view, agentDms);
  const desktopRenderMode = resolveDesktopSidebarRenderMode(navState);
  const frameSidebarMode =
    desktopRenderMode === "unmounted" ? "collapsed" : desktopRenderMode;
  const frameNavigation = React.useMemo(
    () => ({
      isOpen: navState.drawerOpen,
      open: () => dispatchNav({ type: "drawer_set", open: true }),
      openQuickSwitch: () => dispatchNav({ type: "quick_set", open: true }),
    }),
    [navState.drawerOpen],
  );

  return (
    <ShellFrame sidebarMode={frameSidebarMode}>
      {desktopRenderMode === "expanded" ? (
        <WorkspaceSidebar
          workspaceSlug={workspaceSlug}
          view={view}
          hasOwnedAgents={hasOwnedAgents}
          agentDms={agentDms}
          realtimeStatus={realtimeStatus}
          signingOut={signingOut}
          onOpenQuickSwitch={frameNavigation.openQuickSwitch}
          onMinimizeSidebar={() =>
            dispatchNav({ type: "desktop_sidebar_set", mode: "minimized" })
          }
          onSignOut={onSignOut}
        />
      ) : null}
      {desktopRenderMode === "minimized" ? (
        <SidebarRail
          workspaceSlug={workspaceSlug}
          view={view}
          hasOwnedAgents={hasOwnedAgents}
          agentDms={agentDms}
          realtimeStatus={realtimeStatus}
          signingOut={signingOut}
          onOpenQuickSwitch={frameNavigation.openQuickSwitch}
          onExpandSidebar={() =>
            dispatchNav({ type: "desktop_sidebar_set", mode: "expanded" })
          }
          onCollapseSidebar={() =>
            dispatchNav({ type: "desktop_sidebar_set", mode: "collapsed" })
          }
          onSignOut={onSignOut}
        />
      ) : null}
      <MobileNavDrawer
        open={navState.drawerOpen}
        onOpenChange={(open) => dispatchNav({ type: "drawer_set", open })}
        workspaceSlug={workspaceSlug}
        view={view}
        hasOwnedAgents={hasOwnedAgents}
        agentDms={agentDms}
        realtimeStatus={realtimeStatus}
        signingOut={signingOut}
        onOpenQuickSwitch={frameNavigation.openQuickSwitch}
        onNavigate={() => dispatchNav({ type: "nav_link_tapped" })}
        onChannelJoinResult={(outcome) =>
          dispatchNav({
            type:
              outcome === "succeeded"
                ? "channel_join_succeeded"
                : "channel_join_failed",
          })
        }
        onDrawerExited={() => dispatchNav({ type: "drawer_exited" })}
        onSignOut={onSignOut}
      />
      <QuickSwitcher
        open={navState.quickOpen}
        onOpenChange={(open) => dispatchNav({ type: "quick_set", open })}
        view={view}
        hasOwnedAgents={showAgentDms}
        agentDms={agentDms}
      />
      <div
        ref={frameRef}
        className={cn(
          "group/frame min-w-0 max-md:[--shell-top:3rem] max-md:has-[[data-slot=frame-page-bar]]:[--shell-top:0rem]",
          desktopRenderMode === "collapsed"
            ? "md:[--shell-top:3rem]"
            : "md:[--shell-top:0rem]",
        )}
      >
        {desktopRenderMode === "collapsed" ? (
          <DesktopSidebarRestoreBar
            workspaceName={view.workspace.name}
            realtimeStatus={realtimeStatus}
            onExpandSidebar={() =>
              dispatchNav({ type: "desktop_sidebar_set", mode: "expanded" })
            }
            onMinimizeSidebar={() =>
              dispatchNav({ type: "desktop_sidebar_set", mode: "minimized" })
            }
            onOpenQuickSwitch={frameNavigation.openQuickSwitch}
          />
        ) : null}
        <MobileShellBar
          workspaceName={view.workspace.name}
          title={mobileTitle}
          drawerOpen={navState.drawerOpen}
          onOpenDrawer={frameNavigation.open}
          onOpenQuickSwitch={frameNavigation.openQuickSwitch}
        />
        {realtimeStatus === "revoked" ? (
          <div
            className="px-4 pt-4 sm:px-6"
            data-testid="realtime-revoked-alert"
          >
            <Alert tone="danger">
              <AlertTitle>Realtime access revoked</AlertTitle>
              <AlertDescription>
                Your workspace session no longer has live stream access. Sign in
                again or contact a workspace owner.
              </AlertDescription>
            </Alert>
          </div>
        ) : null}
        <WorkspacePageTabs
          groups={workspaceNavigation({ view, hasOwnedAgents: showAgentDms })}
          pathname={pathname}
        />
        <FrameNavigationProvider value={frameNavigation}>
          {children}
        </FrameNavigationProvider>
      </div>
    </ShellFrame>
  );
}
