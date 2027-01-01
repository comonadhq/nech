import {
  canActAsParticipant,
  type AccessCaller,
  type ConnectionSummaryDto,
  type CredentialSummaryDto,
  type WorkspaceShellParticipantDto,
} from "@nech/contracts";

export type ConnectionPerson = Pick<
  WorkspaceShellParticipantDto,
  "participantId" | "displayName"
>;

export type ConnectionAccess =
  | { readonly kind: "permitted" }
  | { readonly kind: "refused"; readonly explanation: string };

export function resolveConnectionAccess(
  viewer: AccessCaller,
  connection: ConnectionSummaryDto,
  people: readonly ConnectionPerson[],
): ConnectionAccess {
  if (canActAsParticipant(viewer, connection)) return { kind: "permitted" };
  if (connection.ownerParticipantId === null) {
    return {
      kind: "refused",
      explanation:
        "This AI has no owner, so nobody can give access to it. An owner or admin of the Workspace can set one under People and AI. You can still revoke its access.",
    };
  }
  const owner = people.find(
    (person) => person.participantId === connection.ownerParticipantId,
  )?.displayName;
  return {
    kind: "refused",
    explanation: `This AI belongs to ${owner ?? "a different person"}. Only ${owner ?? "its owner"} can make tokens for it, change its webhook or send its deliveries again. You can still revoke its access.`,
  };
}

export function hasOnlyEndedAccess(
  connections: readonly Pick<ConnectionSummaryDto, "status">[],
): boolean {
  return (
    connections.length > 0 &&
    connections.every(({ status }) => status === "revoked")
  );
}

export type RedriveAccess =
  | { readonly kind: "permitted" }
  | { readonly kind: "refused"; readonly explanation: string | null };

export function resolveRedriveAccess(
  viewer: AccessCaller,
  connection: ConnectionSummaryDto | undefined,
): RedriveAccess {
  if (connection === undefined) {
    return viewer.role === "member"
      ? { kind: "permitted" }
      : {
          kind: "refused",
          explanation: "Select Reload to see whose AI this is.",
        };
  }
  if (canActAsParticipant(viewer, connection)) return { kind: "permitted" };
  if (connection.status !== "active") {
    return { kind: "refused", explanation: null };
  }
  return {
    kind: "refused",
    explanation:
      connection.ownerParticipantId === null
        ? "Nobody can send it again until this AI has an owner."
        : "Only the owner of this AI can send it again.",
  };
}

const ENDED_ACCESS: Readonly<Record<string, string>> = {
  agent_owner_changed:
    "The access of this AI ended when its owner changed. The owner must connect it again.",
  made_by_different_person:
    "An access of this AI ended, because a different person made it. Only the owner of an AI can give it access. If the AI stopped, the owner must connect it again.",
};

export function describeEndedAccess(
  connection: ConnectionSummaryDto,
  credentials: readonly CredentialSummaryDto[],
  nowMs: number,
): string | null {
  if (connection.status !== "active") return null;
  const webhookEnded = ENDED_ACCESS[connection.revokeReason ?? ""];
  if (webhookEnded !== undefined) return webhookEnded;

  const ended = credentials
    .filter(
      ({ revokeReason }) => ENDED_ACCESS[revokeReason ?? ""] !== undefined,
    )
    .toSorted((a, b) => timeOf(b.revokedAt) - timeOf(a.revokedAt))[0];
  if (ended === undefined) return null;
  const worksAgain =
    (connection.destinationUrl !== null &&
      connection.activeOutboundSecretCount > 0) ||
    credentials.some(
      ({ createdAt, expiresAt, revokedAt }) =>
        timeOf(createdAt) > timeOf(ended.revokedAt) ||
        (revokedAt === null &&
          (expiresAt === null || timeOf(expiresAt) > nowMs)),
    );
  return worksAgain ? null : (ENDED_ACCESS[ended.revokeReason ?? ""] ?? null);
}

function timeOf(instant: string | null): number {
  return instant === null ? 0 : Date.parse(instant);
}
