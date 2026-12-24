import type {
  ParticipantProfileDto,
  WorkspaceShellParticipantDto,
} from "@nech/contracts";
import * as model from "../../lib/m5-client-model";

export type AgentDirectoryTab = "people" | "sources";

export const AGENT_DIRECTORY_KINDS = ["agent", "service", "human"] as const;

export function isSourcesQueryEnabled(input: {
  readonly tab: AgentDirectoryTab;
  readonly kinds: readonly string[];
  readonly domains: readonly string[];
}): boolean {
  return (
    input.tab === "sources" &&
    input.kinds.length > 0 &&
    input.domains.length > 0
  );
}

export function canAdminEditProfile(
  canManageWorkspace: boolean,
  kind: ParticipantProfileDto["kind"] | undefined,
): boolean {
  return canManageWorkspace && (kind === "agent" || kind === "service");
}

export function canMessageOrAskProfile(
  profile: ParticipantProfileDto | undefined,
  viewerParticipantId: string,
): boolean {
  return (
    profile !== undefined &&
    profile.active &&
    profile.kind !== "external_contact" &&
    profile.participantId !== viewerParticipantId
  );
}

export type AgentProfilePatchPayload =
  | NonNullable<ReturnType<typeof model.buildProfilePatch>>
  | NonNullable<ReturnType<typeof model.buildAdminProfilePatch>>;

export function resolveProfileSavePatch(input: {
  readonly self: boolean;
  readonly observed: ParticipantProfileDto;
  readonly edited: ParticipantProfileDto;
}): AgentProfilePatchPayload | undefined {
  return input.self
    ? model.buildProfilePatch(input.observed, input.edited)
    : model.buildAdminProfilePatch(input.observed, input.edited);
}

export function formatAgentOwnerLabel(
  ownerId: string | null,
  participants: readonly WorkspaceShellParticipantDto[],
): string {
  if (ownerId === null) return "Unassigned";
  const owner = participants.find(
    (participant) => participant.participantId === ownerId,
  );
  return owner ? `${owner.displayName} (@${owner.handle})` : ownerId;
}
