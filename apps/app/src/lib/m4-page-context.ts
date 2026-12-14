import type {
  WorkspaceShellChannelDto,
  WorkspaceShellDirectMessageDto,
  WorkspaceShellParticipantDto,
} from "@nech/contracts";
import { loadWorkspaceChrome } from "./workspace-shell";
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

export function buildConversationOptions(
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
  const result = await loadWorkspaceChrome(workspaceSlug);
  if (result.kind !== "ok") return result;
  const { accessToken, view, viewerRole } = result;
  return {
    kind: "ok",
    context: {
      accessToken: accessToken,
      workspaceId: view.workspace.id,
      workspaceSlug: workspaceSlug,
      workspaceName: view.workspace.name,
      viewerParticipantId: view.viewer.participantId,
      viewerDisplayName: view.viewer.displayName,
      viewerRole: viewerRole,
      canManageWorkspace: viewerRole === "owner" || viewerRole === "admin",
      conversations: buildConversationOptions(
        view.channels,
        view.directMessages,
        view.viewer.participantId,
      ),
      participants: view.participants,
    },
  };
}
