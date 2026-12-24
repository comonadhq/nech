import {
  canActAsParticipant,
  type AccessCaller,
  type ConnectionSummaryDto,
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
