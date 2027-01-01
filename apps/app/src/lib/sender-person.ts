import type { SenderKind } from "./agent-onboarding-model";

export interface SenderIdentity {
  readonly senderDisplayName: string;
  readonly senderKind?: SenderKind | undefined;
  readonly senderOwnerDisplayName?: string | null | undefined;
}

export type SenderPerson =
  | { readonly kind: "named"; readonly name: string }
  | { readonly kind: "not_recorded" }
  | { readonly kind: "none" };

export function resolveSenderPerson(sender: SenderIdentity): SenderPerson {
  if (sender.senderKind !== "agent" && sender.senderKind !== "service") {
    return { kind: "none" };
  }
  if (sender.senderOwnerDisplayName === undefined) return { kind: "none" };
  return sender.senderOwnerDisplayName === null
    ? { kind: "not_recorded" }
    : { kind: "named", name: sender.senderOwnerDisplayName };
}

export interface OwnedParty {
  readonly displayName: string;
  readonly kind: SenderKind;
  readonly ownerParticipantId: string | null;
  readonly ownerDisplayName: string | null | undefined;
}

export interface PartyName {
  readonly name: string;
  readonly person: string;
}

export function splitPartyName(
  viewerParticipantId: string,
  party: OwnedParty,
): PartyName {
  const isOwn = party.ownerParticipantId === viewerParticipantId;
  const whole = formatSenderName({
    senderDisplayName: party.displayName,
    senderKind: party.kind,
    senderOwnerDisplayName: isOwn ? undefined : party.ownerDisplayName,
  });
  return {
    name: party.displayName,
    person: whole.slice(party.displayName.length),
  };
}

export function namePartyFor(
  viewerParticipantId: string,
  party: OwnedParty,
): string {
  const { name, person } = splitPartyName(viewerParticipantId, party);
  return `${name}${person}`;
}

export function formatSenderName(sender: SenderIdentity): string {
  if (sender.senderKind === "external_contact") {
    return `${sender.senderDisplayName} (Guest)`;
  }
  const person = resolveSenderPerson(sender);
  switch (person.kind) {
    case "named":
      return `${sender.senderDisplayName}, ${person.name}`;
    case "not_recorded":
      return `${sender.senderDisplayName} (No person recorded)`;
    case "none":
      return sender.senderDisplayName;
    default: {
      const unhandled: never = person;
      return unhandled;
    }
  }
}
