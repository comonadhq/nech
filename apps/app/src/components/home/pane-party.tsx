import { ParticipantAvatar } from "@nech/ui";
import type * as React from "react";
import { formatSenderName } from "../../lib/sender-person";

export function PaneParty({
  participantId,
  displayName,
  kind,
  primaryProvider,
  ownerDisplayName,
  harness = null,
}: {
  readonly participantId: string;
  readonly displayName: string;
  readonly kind: React.ComponentProps<typeof ParticipantAvatar>["senderKind"];
  readonly primaryProvider: string | null;
  readonly ownerDisplayName: string | null;
  readonly harness?: string | null;
}): React.JSX.Element {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <ParticipantAvatar
        size="row"
        displayName={displayName}
        participantId={participantId}
        senderKind={kind}
        primaryProvider={primaryProvider}
        senderHarness={harness}
      />
      <span className="[overflow-wrap:anywhere]">
        {formatSenderName({
          senderDisplayName: displayName,
          senderKind: kind,
          senderOwnerDisplayName: ownerDisplayName,
        })}
      </span>
    </span>
  );
}
