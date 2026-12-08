import type {
  WorkspaceShellChannelDto,
  WorkspaceShellDirectMessageDto,
  WorkspaceShellParticipantDto,
} from "@nech/contracts";
import { listWorkspaces, loadShell } from "./api-client";
import { getAccessToken } from "./supabase-server";

export interface M4ConversationOption {
  readonly id: string;
  readonly label: string;
  readonly kind: "public_channel" | "private_channel" | "dm" | "group_dm";
  readonly archived: boolean;
}

export interface M4WorkspaceContext {
  readonly accessToken: string;
  readonly workspaceId: string;
  readonly workspaceSlug: string;
  readonly workspaceName: string;
  readonly viewerParticipantId: string;
  readonly viewerDisplayName: string;
  readonly viewerRole: "owner" | "admin" | "member";
  readonly canManageWorkspace: boolean;
  readonly conversations: readonly M4ConversationOption[];
  readonly participants: readonly WorkspaceShellParticipantDto[];
}

export type LoadM4WorkspaceOutcome =
  | { readonly kind: "ok"; readonly context: M4WorkspaceContext }
  | { readonly kind: "unauthenticated" }
  | { readonly kind: "not_found" }
  | { readonly kind: "unavailable"; readonly message: string };

function formatDmLabel(
  dm: WorkspaceShellDirectMessageDto,
  viewerParticipantId: string,
): string {
  const others = dm.participants.filter(
    (member) => member.participantId !== viewerParticipantId,
  );
  const names =
    others.length > 0
      ? others.map((member) => member.displayName)
      : dm.participants.map((member) => member.displayName);
  return `DM: ${names.join(", ")}`;
}

function buildConversationOptions(
  channels: readonly WorkspaceShellChannelDto[],
  directMessages: readonly WorkspaceShellDirectMessageDto[],
  viewerParticipantId: string,
): readonly M4ConversationOption[] {
  const options: M4ConversationOption[] = [];
  for (const ch of channels) {
    options.push({
      id: ch.conversationId,
      label: `#${ch.slug}${ch.archivedAt !== null ? " (archived)" : ""}`,
      kind: ch.kind,
      archived: ch.archivedAt !== null,
    });
  }
  for (const dm of directMessages) {
    options.push({
      id: dm.conversationId,
      label: formatDmLabel(dm, viewerParticipantId),
      kind: dm.kind,
      archived: false,
    });
  }
  return options;
}

export async function loadM4WorkspaceContext(
  workspaceSlug: string,
): Promise<LoadM4WorkspaceOutcome> {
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
    return { kind: "unavailable", message: discovered.message };
  }

  const membership = discovered.data.workspaces.find(
    (item) => item.workspaceSlug === workspaceSlug,
  );
  if (membership === undefined) {
    return { kind: "not_found" };
  }

  const shell = await loadShell(session.accessToken, membership.workspaceId, {
    messageLimit: 1,
  });
  if (!shell.ok) {
    if (shell.status === 401) {
      return { kind: "unauthenticated" };
    }
    if (shell.status === 403 || shell.status === 404) {
      return { kind: "not_found" };
    }
    return { kind: "unavailable", message: shell.message };
  }

  return {
    kind: "ok",
    context: {
      accessToken: session.accessToken,
      workspaceId: membership.workspaceId,
      workspaceSlug: membership.workspaceSlug,
      workspaceName: membership.workspaceName,
      viewerParticipantId: shell.data.viewer.participantId,
      viewerDisplayName: shell.data.viewer.displayName,
      viewerRole: membership.role,
      canManageWorkspace:
        membership.role === "owner" || membership.role === "admin",
      conversations: buildConversationOptions(
        shell.data.channels,
        shell.data.directMessages,
        shell.data.viewer.participantId,
      ),
      participants: shell.data.participants,
    },
  };
}
