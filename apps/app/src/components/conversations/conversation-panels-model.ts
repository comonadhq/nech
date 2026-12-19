import type { WorkspaceShellParticipantDto } from "@nech/contracts";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";

export interface ConversationPermissionsInput {
  readonly active: NonNullable<WorkspaceShellView["activeConversation"]>;
  readonly viewer: WorkspaceShellView["viewer"];
}

export interface ConversationPermissions {
  readonly conversationId: string;
  readonly isChannel: boolean;
  readonly isArchived: boolean;
  readonly isGroupDm: boolean;
  readonly isOneToOneDm: boolean;
  readonly canManageChannel: boolean;
  readonly canAddMember: boolean;
  readonly canLeave: boolean;
}

export function deriveConversationPermissions({
  active,
  viewer,
}: ConversationPermissionsInput): ConversationPermissions {
  const isChannel = active.kind === "channel";
  const isArchived = isChannel && active.channel.archivedAt !== null;
  const isGroupDm =
    active.kind === "direct_message" &&
    active.directMessage.kind === "group_dm";
  const isOneToOneDm =
    active.kind === "direct_message" && active.directMessage.kind === "dm";
  const conversationId = isChannel
    ? active.channel.conversationId
    : active.directMessage.conversationId;
  const canManageChannel =
    isChannel &&
    !isArchived &&
    (active.channel.viewerRole === "owner" ||
      (active.channel.kind === "public_channel" && viewer.canManageWorkspace));
  const canAddMember =
    !isArchived && (canManageChannel || (isGroupDm && viewer.canCreateDm));
  const canLeave = !isArchived && !isOneToOneDm;
  return {
    conversationId,
    isChannel,
    isArchived,
    isGroupDm,
    isOneToOneDm,
    canManageChannel,
    canAddMember,
    canLeave,
  };
}

export function filterAddableParticipants(
  active: NonNullable<WorkspaceShellView["activeConversation"]>,
  participants: readonly WorkspaceShellParticipantDto[],
  isGroupDm: boolean,
): readonly WorkspaceShellParticipantDto[] {
  const currentMemberIds = new Set(
    active.members.map((member) => member.participantId),
  );
  return participants.filter(
    (participant) =>
      !currentMemberIds.has(participant.participantId) &&
      (!isGroupDm || participant.kind !== "external_contact"),
  );
}

export function canToggleMemberRole(
  canManageChannel: boolean,
  memberKind: string,
): boolean {
  return canManageChannel && memberKind !== "external_contact";
}

export function canRemoveMember(
  canManageChannel: boolean,
  memberParticipantId: string,
  viewerParticipantId: string,
): boolean {
  return canManageChannel && memberParticipantId !== viewerParticipantId;
}

export function canPublishChannelInstructions(
  canPublish: boolean,
  isArchived: boolean,
  draftBody: string,
): boolean {
  return canPublish && !isArchived && draftBody.trim() !== "";
}
