import { cache } from "react";
import type { WorkspaceShellInputDto } from "@nech/contracts";
import {
  listOversightConversations,
  listWorkspaceAgents,
  listWorkspaces,
  loadShell,
} from "./api-client";
import type { OversightConversationSummary } from "./oversight-model";
import { CHANNEL_SLUG_PATTERN } from "./return-url";
import { getAccessToken } from "./supabase-server";
import {
  activeConversationIdOf,
  composeShellMessage,
  type ComposeMessageResult,
  type WorkspaceShellView,
} from "./workspace-shell-model";

export {
  activeConversationIdOf,
  composeShellMessage,
  type ComposeMessageResult,
  type WorkspaceShellView,
};

export type WorkspaceShellLoadOutcome =
  | { readonly kind: "ok"; readonly view: WorkspaceShellView }
  | { readonly kind: "unauthenticated" }
  | { readonly kind: "not_found" }
  | { readonly kind: "unavailable"; readonly message: string };

export interface LoadWorkspaceShellOptions {
  readonly allowFallback?: boolean | undefined;
}

export type WorkspaceChromeOutcome =
  | Exclude<WorkspaceShellLoadOutcome, { kind: "ok" }>
  | {
      readonly kind: "ok";
      readonly accessToken: string;
      readonly view: WorkspaceShellView;
      readonly viewerRole: "owner" | "admin" | "member";
      readonly initialOversight?: {
        readonly hasOwnedAgents: boolean;
        readonly conversations: readonly OversightConversationSummary[];
      };
    };
export const loadWorkspaceChrome = cache((workspaceSlug: string) =>
  lookupWorkspaceChrome(workspaceSlug, getAccessToken, listWorkspaces),
);
export async function lookupWorkspaceChrome(
  workspaceSlug: string,
  authenticate: typeof getAccessToken,
  discover: typeof listWorkspaces,
  load: typeof loadShell = loadShell,
): Promise<WorkspaceChromeOutcome> {
  const session = await authenticate();
  if (!session.authenticated) {
    if (session.reason === "auth_unavailable") {
      return {
        kind: "unavailable",
        message: "Authentication service is temporarily unavailable.",
      };
    }
    return { kind: "unauthenticated" };
  }

  const discovered = await discover(session.accessToken);
  if (!discovered.ok) {
    if (discovered.status === 401) {
      return { kind: "unauthenticated" };
    }
    return {
      kind: "unavailable",
      message: discovered.message,
    };
  }

  const membership = discovered.data.workspaces.find(
    (item) => item.workspaceSlug === workspaceSlug,
  );
  if (membership === undefined) {
    return { kind: "not_found" };
  }

  const loaded = await load(session.accessToken, membership.workspaceId, {
    messageLimit: 1,
  });
  if (!loaded.ok) {
    if (loaded.status === 401) return { kind: "unauthenticated" };
    if (loaded.status === 403 || loaded.status === 404)
      return { kind: "not_found" };
    return { kind: "unavailable", message: loaded.message };
  }
  let initialOversight:
    | {
        readonly hasOwnedAgents: boolean;
        readonly conversations: readonly OversightConversationSummary[];
      }
    | undefined;
  if (load === loadShell) {
    const [agentsRes, convsRes] = await Promise.all([
      listWorkspaceAgents(session.accessToken, membership.workspaceId, {
        limit: 100,
      }).catch(() => undefined),
      listOversightConversations(session.accessToken, membership.workspaceId, {
        includeMemberConversations: false,
        limit: 50,
      }).catch(() => undefined),
    ]);
    const hasOwnedAgents =
      agentsRes !== undefined && agentsRes.ok
        ? agentsRes.data.agents.some(
            (agent) =>
              agent.active &&
              agent.ownerParticipantId === loaded.data.viewer.participantId,
          )
        : false;
    const conversations =
      convsRes !== undefined && convsRes.ok ? convsRes.data.conversations : [];
    initialOversight = {
      hasOwnedAgents: hasOwnedAgents || conversations.length > 0,
      conversations,
    };
  }
  return {
    kind: "ok",
    accessToken: session.accessToken,
    viewerRole: membership.role,
    view: { ...loaded.data, memberships: discovered.data.workspaces },
    ...(initialOversight !== undefined ? { initialOversight } : {}),
  };
}
export async function loadWorkspaceShell(
  workspaceSlug: string,
  query?: WorkspaceShellInputDto,
  options?: LoadWorkspaceShellOptions,
): Promise<WorkspaceShellLoadOutcome> {
  const allowFallback = options?.allowFallback ?? true;
  const chrome = await loadWorkspaceChrome(workspaceSlug);
  if (chrome.kind !== "ok") return chrome;
  const { accessToken, view } = chrome;
  const rawChannelSlug = query?.channelSlug;
  const isMalformedChannelSlug =
    rawChannelSlug !== undefined && !CHANNEL_SLUG_PATTERN.test(rawChannelSlug);

  if (isMalformedChannelSlug && !allowFallback) {
    return { kind: "not_found" };
  }

  const initialQuery: WorkspaceShellInputDto | undefined =
    isMalformedChannelSlug
      ? query?.messageLimit !== undefined
        ? { messageLimit: query.messageLimit }
        : undefined
      : query;

  let loaded = await loadShell(accessToken, view.workspace.id, initialQuery);

  if (
    !loaded.ok &&
    allowFallback &&
    (loaded.status === 404 || loaded.status === 400) &&
    initialQuery?.channelSlug !== undefined
  ) {
    const fallbackQuery =
      initialQuery.messageLimit !== undefined
        ? { messageLimit: initialQuery.messageLimit }
        : undefined;
    loaded = await loadShell(accessToken, view.workspace.id, fallbackQuery);
  }

  if (!loaded.ok) {
    if (loaded.status === 401) {
      return { kind: "unauthenticated" };
    }
    if (loaded.status === 403 || loaded.status === 404) {
      return { kind: "not_found" };
    }
    if (loaded.status === 400 && !allowFallback) {
      return { kind: "not_found" };
    }
    return {
      kind: "unavailable",
      message: loaded.message,
    };
  }

  return {
    kind: "ok",
    view: {
      ...loaded.data,
      memberships: view.memberships,
    },
  };
}
