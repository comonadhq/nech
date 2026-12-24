import {
  describeOwnerChange,
  toPlainMessagePreview,
  type OwnerChangePerson,
  type ParticipantProfileDto,
  type WorkspaceShellParticipantDto,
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

export interface OwnerChangePreview {
  readonly agentName: string;
  readonly effect: string;
  readonly earlierOwnerIsGone: boolean;
  readonly messages: readonly {
    readonly recipientName: string;
    readonly text: string;
  }[];
}

export function previewOwnerChange({
  viewer,
  profile,
  nextOwnerId,
  people,
}: {
  readonly viewer: OwnerChangePerson;
  readonly profile: ParticipantProfileDto;
  readonly nextOwnerId: string | null;
  readonly people: readonly OwnerChangePerson[];
}): OwnerChangePreview | null {
  if (profile.kind !== "agent" || nextOwnerId === profile.ownerParticipantId) {
    return null;
  }
  const person = (id: string | null) =>
    people.find(({ participantId }) => participantId === id) ?? null;
  const previousOwner = person(profile.ownerParticipantId);
  const { effect, messages } = describeOwnerChange({
    agentName: profile.displayName,
    changedBy: viewer,
    previousOwner,
    nextOwner: person(nextOwnerId),
  });
  return {
    agentName: profile.displayName,
    effect,
    earlierOwnerIsGone:
      profile.ownerParticipantId !== null && previousOwner === null,
    messages: messages.map(({ recipientParticipantId, text }) => ({
      recipientName: person(recipientParticipantId)?.displayName ?? "",
      text: toPlainMessagePreview({
        blocks: [{ type: "text", text }],
        maxCodePoints: 4000,
      }),
    })),
  };
}

export interface UnsentOwnerMessages {
  readonly agentName: string;
  readonly recipientIds: readonly string[];
}

export function describeUnsentOwnerMessages(
  { agentName, recipientIds }: UnsentOwnerMessages,
  people: readonly OwnerChangePerson[],
): string {
  if (recipientIds.length === 0) return "";
  const names = recipientIds
    .map(
      (id) =>
        people.find(({ participantId }) => participantId === id)?.displayName ??
        "the earlier owner, who left the Workspace",
    )
    .join(" and ");
  return `The owner of ${agentName} changed, but Nech did not send the message to ${names}. Tell them yourself.`;
}
