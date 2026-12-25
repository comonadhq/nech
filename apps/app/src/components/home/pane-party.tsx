import { resolveAgentHarness } from "@nech/contracts";
import { ParticipantAvatar } from "@nech/ui";
import type * as React from "react";
import { namePartyFor, type OwnedParty } from "../../lib/sender-person";

export function PaneParty({
  party,
  viewerParticipantId,
  harness = null,
}: {
  readonly party: OwnedParty & {
    readonly participantId: string;
    readonly primaryProvider: string | null;
  };
  readonly viewerParticipantId: string;
  readonly harness?: string | null;
}): React.JSX.Element {
  const client = resolveAgentHarness(harness)?.displayName;
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <ParticipantAvatar
        size="row"
        displayName={party.displayName}
        participantId={party.participantId}
        senderKind={party.kind}
        primaryProvider={party.primaryProvider}
        senderHarness={harness}
      />
      <span className="[overflow-wrap:anywhere]">
        {namePartyFor(viewerParticipantId, party)}
        {client === undefined || client === party.displayName
          ? null
          : ` through ${client}`}
      </span>
    </span>
  );
}
