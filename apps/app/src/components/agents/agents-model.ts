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
  readonly nextOwnerName: string | null;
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
  const person = (participantId: string | null): OwnerChangePerson | null =>
    participantId === null
      ? null
      : {
          participantId,
          displayName: personName(participantId, people),
        };
  const nextOwner = person(nextOwnerId);
  return {
    agentName: profile.displayName,
    nextOwnerName: nextOwner?.displayName ?? null,
    messages: describeOwnerChange({
      agentName: profile.displayName,
      changedBy: viewer,
      previousOwner: person(profile.ownerParticipantId),
      nextOwner,
    }).map(({ recipientParticipantId, text }) => ({
      recipientName: personName(recipientParticipantId, people),
      text: toPlainMessagePreview({
        blocks: [{ type: "text", text }],
        maxCodePoints: 4000,
      }),
    })),
  };
}

export function describeUnsentOwnerMessages(
  recipientIds: readonly string[],
  people: readonly OwnerChangePerson[],
): string {
  if (recipientIds.length === 0) return "";
  const names = recipientIds.map((id) => personName(id, people)).join(" and ");
  return `The owner changed, but Nech did not send the message to ${names}. Tell them yourself.`;
}

function personName(
  participantId: string,
  people: readonly OwnerChangePerson[],
): string {
  return (
    people.find((person) => person.participantId === participantId)
      ?.displayName ?? "a different person"
  );
}
