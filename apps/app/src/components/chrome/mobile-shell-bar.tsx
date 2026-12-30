"use client";

import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  cn,
  ShellFrame,
  useShortcut,
} from "@nech/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import * as React from "react";
import { MOVED_HEADER } from "../../lib/active-workspace";
import { countForYou, type ChatNumbers } from "../../lib/chats-model";
import type { OversightConversationSummary } from "../../lib/oversight-model";
import type { RealtimeConnectionStatus } from "../../lib/realtime-client";
import { WORKSPACE_SLUG_PATTERN } from "../../lib/return-url";
import {
  fetchWorkspaceApi,
  prepareWorkspaceMove,
} from "../../lib/workspace-fetch";
import {
  phoneNavigation,
  workspaceNavigation,
} from "../../lib/navigation-model";
import { isChatPath } from "../../lib/step-of-chats";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { QuickSwitcher } from "../quick-switcher";
import { BackToChats } from "./back-to-chats";
import { FrameNavigationProvider } from "./frame-page-bar";
import { MenuSign } from "./menu-sign";
import { MobileNavDrawer } from "./mobile-nav-drawer";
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
import { PageLeaveProvider, useLeavePage } from "./page-leave";
import { PhoneTabs } from "./phone-tabs";
import { useChatSteps, type ChatSteps } from "./use-chat-steps";
import { usePageNameFocus } from "./use-page-name-focus";
import { WorkspacePageTabs } from "./workspace-page-tabs";
import { WorkspaceSidebar } from "./workspace-sidebar";

export interface MobileShellBarProps {
  readonly workspaceName: string;
  readonly title: string;
  readonly drawerOpen: boolean;
  readonly backToChats?: ChatSteps | undefined;
  readonly forYou: ChatNumbers;
  readonly onOpenDrawer: () => void;
  readonly onOpenQuickSwitch: () => void;
}

export function MobileShellBar({
  workspaceName,
  title,
  drawerOpen,
  backToChats,
  forYou,
  onOpenDrawer,
  onOpenQuickSwitch,
}: MobileShellBarProps): React.JSX.Element {
  return (
    <header
      data-testid="mobile-shell-bar"
      className="sticky top-(--nech-safe-top) z-30 flex h-(--frame-bar) items-center justify-between gap-2 border-b border-sidebar-border bg-sidebar px-3 text-sidebar-ink group-has-[[data-slot=frame-page-bar]]/frame:hidden md:hidden"
    >
      {backToChats === undefined ? (
        <Button
          type="button"
          variant="sidebar"
          size="icon"
          aria-expanded={drawerOpen}
          data-testid="mobile-nav-trigger"
          onClick={onOpenDrawer}
          className="w-9 shrink-0 justify-center text-sidebar-ink"
        >
          <MenuSign forYou={forYou} />
        </Button>
      ) : (
        <BackToChats steps={backToChats} />
      )}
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

export interface WorkspaceChromeShellProps {
  readonly moved: boolean;
  readonly onAddressChecked: (state: "connecting" | "revoked") => void;
  readonly workspaceSlug: string;
  readonly view: WorkspaceShellView;
  readonly hasOwnedAgents: boolean;
  readonly agentDms: readonly OversightConversationSummary[];
  readonly realtimeStatus: RealtimeConnectionStatus;
  readonly signingOut: boolean;
  readonly onSignOut: () => Promise<void>;
  readonly children: React.ReactNode;
}

export function WorkspaceChromeShell(props: WorkspaceChromeShellProps) {
  return (
    <PageLeaveProvider>
      <WorkspaceFrame {...props} />
    </PageLeaveProvider>
  );
}

function WorkspaceFrame({
  moved,
  onAddressChecked,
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
  const router = useRouter();
  const client = useQueryClient();
  const leave = useLeavePage();
  const [problem, setProblem] = React.useState(false);
  async function openAddress() {
    const here = window.location.href;
    const url = `/api/workspaces/${workspaceSlug}/shell`;
    const reply = await fetchWorkspaceApi(url).catch(() => null);
    if (here !== window.location.href) return;
    const queryKey = ["workspace-shell", view.workspace.id];
    if (reply?.status === 200 && !reply.redirected) {
      setProblem(false);
      onAddressChecked("connecting");
      return client.invalidateQueries({ queryKey });
    }
    const slug = reply?.headers.get(MOVED_HEADER);
    if (!slug && reply && [403, 404, 409].includes(reply.status))
      return onAddressChecked("revoked");
    if (!slug || !WORKSPACE_SLUG_PATTERN.test(slug)) return setProblem(true);
    const next = prepareWorkspaceMove(here, view.workspace.id, slug);
    if (!next) return setProblem(true);
    client.removeQueries({ queryKey });
    router.replace(next);
  }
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
  const chatSteps = useChatSteps(pathname, workspaceSlug);
  const forYou = React.useMemo(() => countForYou(view), [view]);

  const showAgentDms = hasOwnedAgents || agentDms.length > 0;
  const navigationInput = { view, hasOwnedAgents: showAgentDms };
  const phoneGroups = phoneNavigation(navigationInput);
  const mobileTitle = resolveMobileHeaderTitle(pathname, view, agentDms);
  const desktopRenderMode = resolveDesktopSidebarRenderMode(navState);
  const frameSidebarMode =
    desktopRenderMode === "unmounted" ? "collapsed" : desktopRenderMode;
  const frameNavigation = React.useMemo(
    () => ({
      isOpen: navState.drawerOpen,
      open: () => dispatchNav({ type: "drawer_set", open: true }),
      openQuickSwitch: () => dispatchNav({ type: "quick_set", open: true }),
      chatSteps,
      forYou,
    }),
    [chatSteps, forYou, navState.drawerOpen],
  );

  return (
    <ShellFrame sidebarMode={frameSidebarMode}>
      {desktopRenderMode === "expanded" ? (
        <WorkspaceSidebar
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
        view={view}
        groups={phoneGroups}
        realtimeStatus={realtimeStatus}
        signingOut={signingOut}
        onOpenQuickSwitch={frameNavigation.openQuickSwitch}
        onNavigate={() => dispatchNav({ type: "nav_link_tapped" })}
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
          "group/frame min-w-0 [--shell-top:calc(var(--frame-bar)+var(--nech-safe-top))] max-md:[--frame-bar:3rem] max-md:has-[[data-slot=frame-page-bar]]:[--frame-bar:0rem]",
          moved && "flex h-(--nech-safe-height) flex-col",
          desktopRenderMode === "collapsed"
            ? "md:[--frame-bar:3rem]"
            : "md:[--frame-bar:0rem]",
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
          forYou={forYou}
          backToChats={
            pathname !== null && isChatPath(pathname, workspaceSlug)
              ? chatSteps
              : undefined
          }
          onOpenDrawer={frameNavigation.open}
          onOpenQuickSwitch={frameNavigation.openQuickSwitch}
        />
        {moved ? (
          <Alert
            tone="warning"
            className="flex shrink-0 flex-wrap items-center gap-2 rounded-none"
          >
            {problem
              ? "Nech could not open this workspace. Try again."
              : "This workspace has a new address."}
            <Button onClick={() => leave(openAddress)}>
              Open the new address
            </Button>
          </Alert>
        ) : realtimeStatus === "revoked" ? (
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
          groups={workspaceNavigation(navigationInput)}
          pathname={pathname}
        />
        <FrameNavigationProvider value={frameNavigation}>
          {children}
        </FrameNavigationProvider>
        <PhoneTabs
          view={view}
          forYou={forYou}
          groups={phoneGroups}
          isMenuOpen={navState.drawerOpen}
          onOpenMenu={frameNavigation.open}
        />
      </div>
    </ShellFrame>
  );
}
