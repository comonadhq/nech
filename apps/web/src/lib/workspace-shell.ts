import type { WorkspaceShellInputDto } from "@nech/contracts";
import { listWorkspaces, loadShell } from "./api-client";
import { getAccessToken } from "./supabase-server";
import {
  composeShellMessage,
  type ComposeMessageResult,
  type WorkspaceShellView,
} from "./workspace-shell-model";

export {
  composeShellMessage,
  type ComposeMessageResult,
  type WorkspaceShellView,
};

export type WorkspaceShellLoadOutcome =
  | { readonly kind: "ok"; readonly view: WorkspaceShellView }
  | { readonly kind: "unauthenticated" }
  | { readonly kind: "not_found" }
  | { readonly kind: "unavailable"; readonly message: string };

export async function loadWorkspaceShell(
  workspaceSlug: string,
  query?: WorkspaceShellInputDto,
): Promise<WorkspaceShellLoadOutcome> {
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

  let loaded = await loadShell(
    session.accessToken,
    membership.workspaceId,
    query,
  );

  if (!loaded.ok && loaded.status === 404 && query?.channelSlug !== undefined) {
    const fallbackQuery =
      query.messageLimit !== undefined
        ? { messageLimit: query.messageLimit }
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
