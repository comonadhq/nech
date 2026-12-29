import { cache } from "react";
import type { WorkspaceShellInputDto } from "@nech/contracts";
import { newSlug } from "./active-workspace";
import {
  listOversightConversations,
  listWorkspaceAgents,
  listWorkspaces,
  loadShell,
} from "./api-client";
import type { OversightConversationSummary } from "./oversight-model";
import { CHANNEL_SLUG_PATTERN } from "./return-url";
import {
  parseExpectedWorkspaceHeader,
  readExpectedWorkspaceHeader,
} from "./route-helpers";
import type { ServerTiming } from "./server-timing";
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
  | { readonly kind: "not_found"; readonly movedTo?: string }
  | { readonly kind: "unavailable"; readonly message: string };

export interface LoadWorkspaceShellOptions {
  readonly expectedWorkspaceId?: string | null;
  readonly allowFallback?: boolean | undefined;
  readonly timing?: ServerTiming | undefined;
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
export const listWorkspacesOnce = cache((accessToken: string) =>
  listWorkspaces(accessToken),
);

export async function workspaceIdsForPage(
  accessToken: string,
): Promise<readonly string[] | null> {
  const result = await listWorkspacesOnce(accessToken);
  return result.ok
    ? result.data.workspaces.map(({ workspaceId }) => workspaceId)
    : null;
}

const workspaceForPage = cache(
  async (
    slug: string,
    authenticate: typeof getAccessToken,
    discover: typeof listWorkspaces,
  ) => {
    const expected = parseExpectedWorkspaceHeader(
      await readExpectedWorkspaceHeader(),
    );
    if (!expected.ok) return { kind: "not_found" } as const;
    return lookupWorkspace(slug, authenticate, discover, {
      kind: "page",
      id: expected.workspaceId,
    });
  },
);
export const loadWorkspaceChrome = cache((workspaceSlug: string) =>
  lookupWorkspaceChrome(workspaceSlug, getAccessToken, listWorkspacesOnce),
);
interface WorkspaceAccess {
  readonly accessToken: string;
  readonly workspaceId: string;
  readonly memberships: WorkspaceShellView["memberships"];
}

type WorkspaceLookupOutcome =
  | Exclude<WorkspaceShellLoadOutcome, { kind: "ok" }>
  | (WorkspaceAccess & {
      readonly kind: "ok";
      readonly viewerRole: "owner" | "admin" | "member";
    });

async function lookupWorkspace(
  workspaceSlug: string,
  authenticate: typeof getAccessToken,
  discover: typeof listWorkspaces,
  expected: { readonly kind: "page" | "api"; readonly id: string | null },
): Promise<WorkspaceLookupOutcome> {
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

  if (expected.kind === "api") {
    const movedTo = newSlug(
      discovered.data.workspaces,
      expected.id,
      workspaceSlug,
    );
    if (movedTo) return { kind: "not_found", movedTo };
  }
  const pageId = expected.kind === "page" ? expected.id : null;
  const membership = discovered.data.workspaces.find((item) =>
    pageId ? item.workspaceId === pageId : item.workspaceSlug === workspaceSlug,
  );
  if (membership === undefined) {
    return { kind: "not_found" };
  }
  return {
    kind: "ok",
    accessToken: session.accessToken,
    workspaceId: membership.workspaceId,
    viewerRole: membership.role,
    memberships: discovered.data.workspaces,
  };
}

async function readAgentLists(accessToken: string, workspaceId: string) {
  const [agents, oversight] = await Promise.all([
    listWorkspaceAgents(accessToken, workspaceId, { limit: 50 }),
    listOversightConversations(accessToken, workspaceId, {
      includeMemberConversations: false,
      limit: 50,
    }),
  ]);
  return agents.ok && oversight.ok
    ? {
        agents: agents.data.agents,
        conversations: oversight.data.conversations,
      }
    : undefined;
}

export async function lookupWorkspaceChrome(
  workspaceSlug: string,
  authenticate: typeof getAccessToken,
  discover: typeof listWorkspaces,
  load: typeof loadShell = loadShell,
): Promise<WorkspaceChromeOutcome> {
  const found = await workspaceForPage(workspaceSlug, authenticate, discover);
  if (found.kind !== "ok") return found;
  const { accessToken, workspaceId, viewerRole, memberships } = found;

  const frame = load(accessToken, workspaceId, { messageLimit: 1 });
  const lists =
    load === loadShell ? readAgentLists(accessToken, workspaceId) : undefined;
  const loaded = await frame;
  if (!loaded.ok) {
    if (loaded.status === 401) return { kind: "unauthenticated" };
    if (loaded.status === 403 || loaded.status === 404)
      return { kind: "not_found" };
    return { kind: "unavailable", message: loaded.message };
  }
  const oversight = await lists;
  const initialOversight =
    oversight === undefined
      ? undefined
      : {
          hasOwnedAgents:
            oversight.conversations.length > 0 ||
            oversight.agents.some(
              (agent) =>
                agent.active &&
                agent.ownerParticipantId === loaded.data.viewer.participantId,
            ),
          conversations: oversight.conversations,
        };
  return {
    kind: "ok",
    accessToken,
    viewerRole,
    view: { ...loaded.data, memberships },
    ...(initialOversight !== undefined ? { initialOversight } : {}),
  };
}
export async function loadWorkspaceShell(
  workspaceSlug: string,
  query?: WorkspaceShellInputDto,
  options?: LoadWorkspaceShellOptions,
): Promise<WorkspaceShellLoadOutcome> {
  const layoutFrame = loadWorkspaceChrome(workspaceSlug);
  const found = await workspaceForPage(
    workspaceSlug,
    getAccessToken,
    listWorkspacesOnce,
  );
  if (found.kind !== "ok") return found;
  const pageFrame = readShellOfWorkspace(found, query, options);
  const chrome = await layoutFrame;
  if (chrome.kind !== "ok") return chrome;
  const page = await pageFrame;
  if (page.kind !== "ok" || page.view.workspace.slug === workspaceSlug)
    return page;
  return {
    kind: "ok",
    view: {
      ...page.view,
      workspace: { ...page.view.workspace, slug: workspaceSlug },
    },
  };
}

export async function refreshWorkspaceShell(
  workspaceSlug: string,
  query?: WorkspaceShellInputDto,
  options?: LoadWorkspaceShellOptions,
): Promise<WorkspaceShellLoadOutcome> {
  const timing = options?.timing;
  const expected = {
    kind: "api",
    id: options?.expectedWorkspaceId ?? null,
  } as const;
  const found = await (timing === undefined
    ? lookupWorkspace(
        workspaceSlug,
        getAccessToken,
        listWorkspacesOnce,
        expected,
      )
    : lookupWorkspace(
        workspaceSlug,
        () => timing.time("session", () => getAccessToken()),
        (accessToken) =>
          timing.time("workspaces", (onAnswer) =>
            listWorkspaces(accessToken, { onAnswer }),
          ),
        expected,
      ));
  if (found.kind !== "ok") return found;
  return readShellOfWorkspace(found, query, options);
}

async function readShellOfWorkspace(
  { accessToken, workspaceId, memberships }: WorkspaceAccess,
  query?: WorkspaceShellInputDto,
  options?: LoadWorkspaceShellOptions,
): Promise<WorkspaceShellLoadOutcome> {
  const allowFallback = options?.allowFallback ?? true;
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

  const read = (shellQuery?: WorkspaceShellInputDto) =>
    options?.timing === undefined
      ? loadShell(accessToken, workspaceId, shellQuery)
      : options.timing.time("shell", (onAnswer) =>
          loadShell(accessToken, workspaceId, shellQuery, { onAnswer }),
        );

  let loaded = await read(initialQuery);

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
    loaded = await read(fallbackQuery);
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
      memberships,
    },
  };
}
