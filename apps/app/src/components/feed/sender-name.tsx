import type * as React from "react";
import {
  resolveSenderPerson,
  type SenderIdentity,
} from "../../lib/sender-person";

export function SenderName({
  sender,
}: {
  readonly sender: SenderIdentity;
}): React.JSX.Element {
  const person = resolveSenderPerson(sender);
  return (
    <span className="min-w-0 text-sm font-semibold text-ink [overflow-wrap:anywhere]">
      <span>{sender.senderDisplayName}</span>
      {person.kind === "named" ? (
        <span data-testid="sender-person">, {person.name}</span>
      ) : person.kind === "not_recorded" ? (
        <span
          data-testid="sender-person"
          className="text-xs font-normal text-ink-muted"
        >
          {" "}
          No person recorded
        </span>
      ) : null}
    </span>
  );
}
