import { describe, expect, test } from "bun:test";
import { ChatMemoryProvider } from "../src/components/chat-memory-provider";
import { DecisionStoresProvider } from "../src/components/home/decision-store";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MobileShellBar } from "../src/components/chrome/mobile-shell-bar";
import {
  DESKTOP_MEDIA_QUERY,
  INITIAL_MOBILE_NAV_STATE,
  parseDesktopSidebarMode,
  reduceMobileNavState,
  resolveMobileHeaderTitle,
  SIDEBAR_MODE_STORAGE_KEY,
  type MobileNavEvent,
  type MobileNavState,
} from "../src/components/chrome/mobile-shell-model";
import {
  DesktopSidebarRestoreBar,
  SidebarRail,
} from "../src/components/chrome/sidebar-rail";
import { WorkspaceChrome } from "../src/components/workspace-chrome";
import type { OversightConversationSummary } from "../src/lib/oversight-model";
import type { WorkspaceShellView } from "../src/lib/workspace-shell-model";

const APP_COMPONENTS_ROOT = resolve(import.meta.dir, "..", "src", "components");

const TEST_ROUTER: AppRouterInstance = {
  back: () => {},
  forward: () => {},
  refresh: () => {},
  push: () => {},
  replace: () => {},
  prefetch: () => {},
  bfcacheId: "test",
};

const WS_ID = "11111111-1111-4111-8111-111111111111";
const VIEWER_ID = "22222222-2222-4222-8222-222222222222";
const PEER_ID = "33333333-3333-4333-8333-333333333333";
const AGENT_ID = "44444444-4444-4444-8444-444444444444";
const GENERAL_CONV_ID = "55555555-5555-4555-8555-555555555555";
const DM_CONV_ID = "66666666-6666-4666-8666-666666666666";
const OVERSIGHT_CONV_ID = "77777777-7777-4777-8777-777777777777";

const SAMPLE_CHANNEL = {
  groupPath: null,
  conversationId: GENERAL_CONV_ID,
  slug: "general",
  name: "General",
  purpose: "Workspace updates",
  kind: "public_channel" as const,
  archivedAt: null,
  lastSequence: "12",
  lastReadSequence: "10",
  unreadCount: 2,
  unreadMentionCount: 1,
  viewerRole: "member" as const,
  instructionVersion: 1,
};

const SAMPLE_VIEW: WorkspaceShellView = {
  workspace: {
    id: WS_ID,
    slug: "acme",
    name: "Acme HQ",
  },
  viewer: {
    participantId: VIEWER_ID,
    displayName: "Alex Mercer",
    handle: "alex",
    kind: "human",
    role: "member",
    canCreateChannel: true,
    canCreateDm: true,
    canManageWorkspace: false,
    canSend: true,
    capabilities: [],
    description: null,
    knowledgeDomains: [],
    profileRevision: 1,
  },
  memberships: [
    {
      workspaceId: WS_ID,
      workspaceSlug: "acme",
      workspaceName: "Acme HQ",
      participantId: VIEWER_ID,
      role: "member",
    },
  ],
  channels: [SAMPLE_CHANNEL],
  discoverableChannels: [],
  directMessages: [
    {
      conversationId: DM_CONV_ID,
      kind: "dm",
      unreadCount: 1,
      unreadMentionCount: 0,
      lastSequence: "4",
      lastReadSequence: "3",
      participants: [
        {
          participantId: VIEWER_ID,
          displayName: "Alex Mercer",
          handle: "alex",
          kind: "human",
        },
        {
          participantId: PEER_ID,
          displayName: "Sam Taylor",
          handle: "sam",
          kind: "human",
        },
      ],
    },
  ],
  participants: [
    {
      participantId: VIEWER_ID,
      displayName: "Alex Mercer",
      handle: "alex",
      kind: "human",
      role: "member",
    },
    {
      participantId: PEER_ID,
      displayName: "Sam Taylor",
      handle: "sam",
      kind: "human",
      role: "member",
    },
  ],
  activeChannel: SAMPLE_CHANNEL,
  activeConversation: null,
  messages: [],
  nextBeforeSequence: null,
};

const SAMPLE_AGENT_DM: OversightConversationSummary = {
  conversationId: OVERSIGHT_CONV_ID,
  workspaceId: WS_ID,
  kind: "dm",
  slug: null,
  name: null,
  purpose: null,
  archivedAt: null,
  lastSequence: "3",
  lastMessageAt: "2026-12-19T12:00:00.000Z",
  createdAt: "2026-12-18T00:00:00.000Z",
  updatedAt: "2026-12-19T12:00:00.000Z",
  accessScope: "agent_owner",
  ownedAgentParticipantIds: [AGENT_ID],
  members: [
    {
      participantId: AGENT_ID,
      handle: "claude-ops",
      displayName: "Claude Ops",
      kind: "agent",
      workspaceRole: "member",
      conversationRole: "member",
      active: true,
      ownerParticipantId: VIEWER_ID,
    },
    {
      participantId: PEER_ID,
      handle: "sam",
      displayName: "Sam Taylor",
      kind: "human",
      workspaceRole: "member",
      conversationRole: "member",
      active: true,
      ownerParticipantId: null,
    },
  ],
  latestMessagePreview: null,
};

function renderWithAppContext(
  node: React.ReactElement,
  pathname = "/w/acme/channels/general",
): string {
  const client = new QueryClient();
  return renderToStaticMarkup(
    React.createElement(
      AppRouterContext.Provider,
      { value: TEST_ROUTER },
      React.createElement(
        PathnameContext.Provider,
        { value: pathname },
        React.createElement(
          QueryClientProvider,
          { client },
          React.createElement(
            ChatMemoryProvider,
            null,
            React.createElement(DecisionStoresProvider, null, node),
          ),
        ),
      ),
    ),
  );
}

const ALL_EVENTS: readonly MobileNavEvent[] = [
  { type: "viewport_changed", viewport: "mobile" },
  { type: "viewport_changed", viewport: "desktop" },
  { type: "quick_set", open: true },
  { type: "quick_set", open: false },
  { type: "quick_toggled" },
  { type: "desktop_sidebar_set", mode: "expanded" },
  { type: "desktop_sidebar_set", mode: "minimized" },
  { type: "desktop_sidebar_set", mode: "collapsed" },
  { type: "desktop_sidebar_toggle_collapse" },
  { type: "desktop_sidebar_toggle_minimize" },
];

function nextPrng(seed: number): number {
  return (Math.imul(seed, 1664525) + 1013904223) >>> 0;
}

describe("B01 mobile shell model and chrome", () => {
  test("[control:b01-mobile-nav-model] preserves the sidebar mode and quick switch across viewport changes", () => {
    expect(DESKTOP_MEDIA_QUERY).toBe("(min-width: 48rem)");
    expect(INITIAL_MOBILE_NAV_STATE).toEqual({
      viewport: "desktop",
      quickOpen: false,
      desktopSidebarMode: "expanded",
      lastOpenDesktopSidebarMode: "expanded",
    });

    const assertTransitionInvariants = (
      prev: MobileNavState,
      event: MobileNavEvent,
      next: MobileNavState,
    ) => {
      if (event.type === "viewport_changed")
        expect(next).toEqual({ ...prev, viewport: event.viewport });
      if (event.type === "quick_set") expect(next.quickOpen).toBe(event.open);
      if (event.type === "quick_toggled")
        expect(next.quickOpen).toBe(!prev.quickOpen);
      expect(["expanded", "minimized", "collapsed"]).toContain(
        next.desktopSidebarMode,
      );
      expect(["expanded", "minimized"]).toContain(
        next.lastOpenDesktopSidebarMode,
      );
    };

    const stateKey = (item: MobileNavState): string =>
      `${item.viewport}:${String(item.quickOpen)}:${item.desktopSidebarMode}:${item.lastOpenDesktopSidebarMode}`;
    const visited = new Map<string, MobileNavState>([
      [stateKey(INITIAL_MOBILE_NAV_STATE), INITIAL_MOBILE_NAV_STATE],
    ]);
    const queue: MobileNavState[] = [INITIAL_MOBILE_NAV_STATE];
    let transitionsChecked = 0;

    while (queue.length > 0) {
      const current = queue.shift();
      if (current === undefined) continue;
      for (const event of ALL_EVENTS) {
        const next = reduceMobileNavState(current, event);
        assertTransitionInvariants(current, event, next);
        transitionsChecked += 1;
        const key = stateKey(next);
        if (!visited.has(key)) {
          visited.set(key, next);
          queue.push(next);
        }
      }
    }
    expect(visited.size).toBe(16);
    expect(transitionsChecked).toBe(16 * ALL_EVENTS.length);

    let seed = 0x51a7b01;
    let state: MobileNavState = INITIAL_MOBILE_NAV_STATE;
    for (let step = 0; step < 250; step += 1) {
      seed = nextPrng(seed);
      const event = ALL_EVENTS[(seed >>> 16) % ALL_EVENTS.length];
      expect(event).toBeDefined();
      if (event === undefined) continue;
      const prev = state;
      state = reduceMobileNavState(prev, event);
      assertTransitionInvariants(prev, event, state);
    }

    expect(
      resolveMobileHeaderTitle("/w/acme/channels/general", SAMPLE_VIEW, [
        SAMPLE_AGENT_DM,
      ]),
    ).toBe("#general");
    expect(
      resolveMobileHeaderTitle("/w/acme/channels/%E0%A4%A", SAMPLE_VIEW, []),
    ).toBe("#%E0%A4%A");
    expect(
      resolveMobileHeaderTitle(`/w/acme/dm/${DM_CONV_ID}`, SAMPLE_VIEW, [
        SAMPLE_AGENT_DM,
      ]),
    ).toBe("Sam Taylor");
    expect(
      resolveMobileHeaderTitle(
        `/w/acme/communications/${OVERSIGHT_CONV_ID}`,
        SAMPLE_VIEW,
        [SAMPLE_AGENT_DM],
      ),
    ).toBe("Claude Ops (your AI) and Sam Taylor");
    expect(
      resolveMobileHeaderTitle("/w/acme/connections", SAMPLE_VIEW, []),
    ).toBe("Connections and keys");
    expect(resolveMobileHeaderTitle("/w/acme/agents", SAMPLE_VIEW, [])).toBe(
      "People and AI",
    );
    expect(
      resolveMobileHeaderTitle("/w/acme/communications", SAMPLE_VIEW, []),
    ).toBe("AI to AI");
    expect(resolveMobileHeaderTitle("/w/acme", SAMPLE_VIEW, [])).toBe(
      SAMPLE_VIEW.workspace.name,
    );
  });

  test("[control:b01-mobile-shell-ssr] renders one sidebar landmark, Back and quick switch", () => {
    const barHtml = renderWithAppContext(
      React.createElement(MobileShellBar, {
        workspaceName: "Acme HQ",
        workspaceSlug: "acme",
        title: "Memory",
        onOpenQuickSwitch: () => {},
      }),
    );
    expect(barHtml).toContain("md:hidden");
    expect(barHtml).toContain('aria-label="Back"');
    expect(barHtml).toContain('data-testid="mobile-quick-switch-trigger"');
    expect(barHtml).toContain("Memory");

    const chromeHtml = renderWithAppContext(
      React.createElement(WorkspaceChrome, {
        workspaceSlug: "acme",
        initial: {
          status: "ready",
          sidebar: SAMPLE_VIEW,
          viewerRole: "member",
          initialOversight: {
            hasOwnedAgents: true,
            conversations: [SAMPLE_AGENT_DM],
          },
        },
        children: React.createElement("main", null, "Channel body"),
      }),
    );
    expect(chromeHtml).toContain('aria-label="Back to Chats"');
    expect(chromeHtml).toContain('data-testid="sidebar-minimize-button"');
    expect(chromeHtml).toContain('data-testid="sidebar-section-channels"');
    expect(chromeHtml).toContain('data-testid="sidebar-section-dms"');
    expect(chromeHtml).toContain('data-testid="sidebar-section-agent-dms"');
    expect(chromeHtml).toContain('data-testid="sidebar-destinations"');
    expect(chromeHtml).toContain("hidden md:flex");
    expect(
      chromeHtml.match(/<nav[^>]*aria-label="Workspace navigation"/g),
    ).toHaveLength(1);
    expect(chromeHtml.match(/data-testid="realtime-status"/g)).toHaveLength(1);
    expect(chromeHtml.match(/data-testid="unread-badge"/g)).toHaveLength(2);
  });

  test("[control:b03-sidebar-collapse-model] desktop sidebar transitions cleanly across expanded, minimized icon rail, and collapsed modes with Cmd/Ctrl+B memory", () => {
    expect(SIDEBAR_MODE_STORAGE_KEY).toBe("nech.sidebar.mode");
    expect(parseDesktopSidebarMode("expanded")).toBe("expanded");
    expect(parseDesktopSidebarMode("minimized")).toBe("minimized");
    expect(parseDesktopSidebarMode("collapsed")).toBe("collapsed");
    expect(parseDesktopSidebarMode("invalid")).toBe("expanded");
    expect(parseDesktopSidebarMode(null)).toBe("expanded");
    expect(parseDesktopSidebarMode(undefined)).toBe("expanded");

    const minimized = reduceMobileNavState(INITIAL_MOBILE_NAV_STATE, {
      type: "desktop_sidebar_set",
      mode: "minimized",
    });
    expect(minimized.desktopSidebarMode).toBe("minimized");
    expect(minimized.lastOpenDesktopSidebarMode).toBe("minimized");

    const collapsedFromRail = reduceMobileNavState(minimized, {
      type: "desktop_sidebar_toggle_collapse",
    });
    expect(collapsedFromRail.desktopSidebarMode).toBe("collapsed");
    expect(collapsedFromRail.lastOpenDesktopSidebarMode).toBe("minimized");
    const restoredToRail = reduceMobileNavState(collapsedFromRail, {
      type: "desktop_sidebar_toggle_collapse",
    });
    expect(restoredToRail.desktopSidebarMode).toBe("minimized");

    const expandedFromRail = reduceMobileNavState(restoredToRail, {
      type: "desktop_sidebar_toggle_minimize",
    });
    expect(expandedFromRail.desktopSidebarMode).toBe("expanded");
    expect(expandedFromRail.lastOpenDesktopSidebarMode).toBe("expanded");

    const railHtml = renderWithAppContext(
      React.createElement(SidebarRail, {
        workspaceSlug: "acme",
        view: SAMPLE_VIEW,
        hasOwnedAgents: true,
        agentDms: [SAMPLE_AGENT_DM],
        realtimeStatus: "connected",
        signingOut: false,
        onOpenQuickSwitch: () => {},
        onExpandSidebar: () => {},
        onCollapseSidebar: () => {},
        onSignOut: async () => {},
      }),
    );
    expect(railHtml).toContain('data-testid="desktop-sidebar-rail"');
    expect(railHtml).toContain('data-sidebar-mode="minimized"');
    expect(railHtml).toContain('data-testid="sidebar-expand-button"');
    expect(railHtml).toContain(
      'data-testid="sidebar-collapse-from-rail-button"',
    );
    expect(
      railHtml.match(/<nav[^>]*aria-label="Workspace navigation"/g),
    ).toHaveLength(1);
    expect(railHtml).toContain('data-testid="realtime-status"');

    const restoreBarHtml = renderWithAppContext(
      React.createElement(DesktopSidebarRestoreBar, {
        workspaceName: "Acme HQ",
        realtimeStatus: "connected",
        onExpandSidebar: () => {},
        onMinimizeSidebar: () => {},
        onOpenQuickSwitch: () => {},
      }),
    );
    expect(restoreBarHtml).toContain(
      'data-testid="desktop-sidebar-restore-bar"',
    );
    expect(restoreBarHtml).toContain('data-testid="sidebar-restore-button"');
    expect(restoreBarHtml).toContain('data-testid="sidebar-rail-button"');
    expect(restoreBarHtml).toContain("Show sidebar");
    expect(restoreBarHtml).toContain("hidden md:flex");
  });

  test("[control:b01-module-size] keeps mobile shell modules and workspace-chrome at or below 400 lines", () => {
    const files = [
      join(APP_COMPONENTS_ROOT, "chrome", "mobile-shell-model.ts"),
      join(APP_COMPONENTS_ROOT, "chrome", "mobile-shell-bar.tsx"),
      join(APP_COMPONENTS_ROOT, "more", "more-client.tsx"),
      join(APP_COMPONENTS_ROOT, "chrome", "sidebar-chats.tsx"),
      join(APP_COMPONENTS_ROOT, "chrome", "workspace-sidebar.tsx"),
      join(APP_COMPONENTS_ROOT, "chats", "chats-client.tsx"),
      join(APP_COMPONENTS_ROOT, "chrome", "sidebar-rail.tsx"),
      join(APP_COMPONENTS_ROOT, "workspace-chrome.tsx"),
    ];
    for (const file of files) {
      const lines = readFileSync(file, "utf8").split("\n").length;
      expect(lines, `${file} has ${lines} lines`).toBeLessThanOrEqual(400);
    }
  });

  test("F3 regression: Cmd/Ctrl+B shortcut ignores mobile viewports and disables allowInInput", () => {
    const mobileState = reduceMobileNavState(INITIAL_MOBILE_NAV_STATE, {
      type: "viewport_changed",
      viewport: "mobile",
    });
    const afterMobileToggle = reduceMobileNavState(mobileState, {
      type: "desktop_sidebar_toggle_collapse",
    });
    expect(afterMobileToggle.desktopSidebarMode).toBe("expanded");

    const shellBarSource = readFileSync(
      join(APP_COMPONENTS_ROOT, "chrome", "mobile-shell-bar.tsx"),
      "utf8",
    );
    expect(shellBarSource).toContain("allowInInput: false");
    expect(shellBarSource).toContain('viewportRef.current === "desktop"');
  });

  test("F7 regression: SidebarRail includes unread counts in channel aria-label", () => {
    const railHtml = renderWithAppContext(
      React.createElement(SidebarRail, {
        workspaceSlug: "acme",
        view: SAMPLE_VIEW,
        hasOwnedAgents: false,
        agentDms: [],
        realtimeStatus: "connected",
        signingOut: false,
        onOpenQuickSwitch: () => {},
        onExpandSidebar: () => {},
        onCollapseSidebar: () => {},
        onSignOut: async () => {},
      }),
    );
    expect(railHtml).toContain('aria-label="#general, 2 unread"');
  });
});
