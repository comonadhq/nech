import type * as React from "react";
import { splitPartyName, type OwnedParty } from "../../lib/sender-person";

export function PartyName({
  party,
  viewerParticipantId,
}: {
  readonly party: OwnedParty;
  readonly viewerParticipantId: string;
}): React.JSX.Element {
  const { name, person } = splitPartyName(viewerParticipantId, party);
  return (
    <span className="flex min-w-0">
      <span className="min-w-8 truncate">{name}</span>
      {person === "" ? null : (
        <span className="max-w-3/4 shrink-0 truncate whitespace-pre">
          {person}
        </span>
      )}
    </span>
  );
}
