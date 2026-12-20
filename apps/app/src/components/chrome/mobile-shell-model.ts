import type { WorkspaceShellDirectMessageDto } from "@nech/contracts";
import {
  formatOversightConversationLabel,
  type OversightConversationSummary,
} from "../../lib/oversight-model";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";

export function formatDirectMessageLabel(
  dm: WorkspaceShellDirectMessageDto,
  viewerParticipantId: string,
): string {
  const others = dm.participants.filter(
    (member) => member.participantId !== viewerParticipantId,
  );
  if (others.length === 0) {
    return dm.participants.map((member) => member.displayName).join(", ");
  }
  return others.map((member) => member.displayName).join(", ");
}

export const DESKTOP_MEDIA_QUERY = "(min-width: 48rem)";

export type ViewportBand = "mobile" | "desktop";

export interface MobileNavState {
  readonly viewport: ViewportBand;
  readonly drawerOpen: boolean;
  readonly drawerMounted: boolean;
  readonly quickOpen: boolean;
}

export type MobileNavEvent =
  | { readonly type: "viewport_changed"; readonly viewport: ViewportBand }
  | { readonly type: "drawer_set"; readonly open: boolean }
  | { readonly type: "drawer_toggled" }
  | { readonly type: "drawer_exited" }
  | { readonly type: "quick_set"; readonly open: boolean }
  | { readonly type: "quick_toggled" }
  | { readonly type: "route_changed" }
  | { readonly type: "nav_link_tapped" }
  | { readonly type: "channel_join_succeeded" }
  | { readonly type: "channel_join_failed" };

export const INITIAL_MOBILE_NAV_STATE: MobileNavState = {
  viewport: "desktop",
  drawerOpen: false,
  drawerMounted: false,
  quickOpen: false,
};

export function reduceMobileNavState(
  state: MobileNavState,
  event: MobileNavEvent,
): MobileNavState {
  switch (event.type) {
    case "viewport_changed":
      if (event.viewport === "desktop") {
        return {
          viewport: "desktop",
          drawerOpen: false,
          drawerMounted: state.drawerMounted,
          quickOpen: state.quickOpen,
        };
      }
      return {
        viewport: "mobile",
        drawerOpen: state.drawerOpen,
        drawerMounted: state.drawerMounted,
        quickOpen: state.quickOpen,
      };
    case "drawer_set":
      if (!event.open) {
        return state.drawerOpen ? { ...state, drawerOpen: false } : state;
      }
      if (state.viewport === "desktop") {
        return state.drawerOpen ? { ...state, drawerOpen: false } : state;
      }
      return {
        viewport: "mobile",
        drawerOpen: true,
        drawerMounted: true,
        quickOpen: false,
      };
    case "drawer_toggled":
      if (state.drawerOpen) {
        return { ...state, drawerOpen: false };
      }
      if (state.viewport === "desktop") {
        return state;
      }
      return {
        viewport: "mobile",
        drawerOpen: true,
        drawerMounted: true,
        quickOpen: false,
      };
    case "drawer_exited":
      if (state.drawerOpen || !state.drawerMounted) {
        return state;
      }
      return {
        ...state,
        drawerMounted: false,
      };
    case "quick_set":
      if (!event.open) {
        return state.quickOpen ? { ...state, quickOpen: false } : state;
      }
      return {
        ...state,
        drawerOpen: false,
        quickOpen: true,
      };
    case "quick_toggled":
      if (state.quickOpen) {
        return { ...state, quickOpen: false };
      }
      return {
        ...state,
        drawerOpen: false,
        quickOpen: true,
      };
    case "route_changed":
    case "nav_link_tapped":
    case "channel_join_succeeded":
      return state.drawerOpen ? { ...state, drawerOpen: false } : state;
    case "channel_join_failed":
      return state;
    default: {
      const unhandled: never = event;
      return unhandled;
    }
  }
}

export function shouldMountDesktopSidebar(state: MobileNavState): boolean {
  return !state.drawerOpen && !state.drawerMounted;
}

const WORKSPACE_VIEW_LABELS: Readonly<Record<string, string>> = {
  approvals: "Approvals",
  governance: "Governance",
  adapters: "Adapters",
  communications: "Communications",
  agents: "Agents",
  knowledge: "Knowledge",
  memory: "Memory",
  requests: "Requests",
  artefacts: "Artefacts",
  handoffs: "Handoffs",
  billing: "Billing",
  connections: "Connections",
  contacts: "Contacts",
  activity: "Activity",
};

function decodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function resolveMobileHeaderTitle(
  pathname: string | null,
  view: WorkspaceShellView,
  agentDms: readonly OversightConversationSummary[],
): string {
  if (!pathname) return view.workspace.name;
  const prefix = `/w/${view.workspace.slug}/`;
  if (!pathname.startsWith(prefix)) return view.workspace.name;
  const segments = pathname.slice(prefix.length).split("/").filter(Boolean);
  const first = segments[0];
  const second = segments[1];
  if (first === undefined) return view.workspace.name;

  if (first === "channels" && second !== undefined) {
    const decoded = decodeSegment(second);
    const channel = view.channels.find((item) => item.slug === decoded);
    return `#${channel?.slug ?? decoded}`;
  }

  if (first === "dm" && second !== undefined) {
    const decoded = decodeSegment(second);
    const dm = view.directMessages.find(
      (item) => item.conversationId === decoded,
    );
    if (dm !== undefined) {
      return formatDirectMessageLabel(dm, view.viewer.participantId);
    }
    return "Direct message";
  }

  if (first === "communications" && second !== undefined) {
    const decoded = decodeSegment(second);
    const agentDm = agentDms.find((item) => item.conversationId === decoded);
    if (agentDm !== undefined) {
      return formatOversightConversationLabel(agentDm);
    }
    return "Communications";
  }

  return WORKSPACE_VIEW_LABELS[first] ?? view.workspace.name;
}
