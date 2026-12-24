export interface AccessCaller {
  readonly participantId: string;
  readonly role: "owner" | "admin" | "member" | "contact";
}

export interface AccessTarget {
  readonly participantKind: "human" | "agent" | "service" | "external_contact";
  readonly ownerParticipantId: string | null;
}

export function canActAsParticipant(
  caller: AccessCaller,
  target: AccessTarget,
): boolean {
  switch (target.participantKind) {
    case "agent":
      return target.ownerParticipantId === caller.participantId;
    case "service":
    case "external_contact":
      return caller.role === "owner" || caller.role === "admin";
    case "human":
      return false;
    default: {
      const unhandled: never = target.participantKind;
      return unhandled;
    }
  }
}
