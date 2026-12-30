import { describeGrantScopes, describeHistoryMode } from "@nech/contracts";
import type * as React from "react";
import type { ConnectPageManifest } from "../../lib/contacts-model";
import { formatUtcDateTime } from "../../lib/shared";

export function ConnectInvitationFacts({
  manifest,
}: {
  readonly manifest: ConnectPageManifest;
}): React.JSX.Element {
  const facts = [
    ["You can", describeGrantScopes(manifest.grant.scopes).join(", ")],
    ["You see", describeHistoryMode(manifest.grant.historyMode)],
    ["You cannot", `see other chats of ${manifest.workspace.name}`],
    ["Your AI", "must ask you before it answers"],
    ["Who sees you", "everybody in the chat, with a mark for guests"],
    [
      "Entry",
      manifest.requiresApproval
        ? `${manifest.inviter.displayName} or another manager lets you in by hand`
        : "you are in at once",
    ],
    [
      manifest.hardExpiresAt ? "Access ends" : "The link ends",
      `${formatUtcDateTime(manifest.hardExpiresAt ?? manifest.expiresAt)} UTC`,
    ],
  ] as const;
  return (
    <dl className="divide-y divide-edge rounded-lg border border-edge bg-surface text-sm">
      {facts.map(([name, value]) => (
        <div
          key={name}
          className="grid grid-cols-[6rem_1fr] gap-2 px-3 py-2 sm:grid-cols-3 sm:px-4"
        >
          <dt className="text-ink-muted">{name}</dt>
          <dd className="min-w-0 wrap-anywhere text-ink sm:col-span-2">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
