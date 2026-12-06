import type { WorkspaceShellInputDto } from "@nech/contracts";
import { listWorkspaces, loadShell } from "./api-client";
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

export async function loadWorkspaceShell(
  workspaceSlug: string,
  query?: WorkspaceShellInputDto,
  options?: LoadWorkspaceShellOptions,
): Promise<WorkspaceShellLoadOutcome> {
  const allowFallback = options?.allowFallback ?? true;
  const session = await getAccessToken();
  if (!session.authenticated) {
    if (session.reason === "auth_unavailable") {
      return {
        kind: "unavailable",
        message: "Authentication service is temporarily unavailable.",
      };
    }
    return { kind: "unauthenticated" };
  }

  const discovered = await listWorkspaces(session.accessToken);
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

  let loaded = await loadShell(
    session.accessToken,
    membership.workspaceId,
    initialQuery,
  );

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
    loaded = await loadShell(
      session.accessToken,
      membership.workspaceId,
      fallbackQuery,
    );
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
      memberships: discovered.data.workspaces,
    },
  };
}
