"use client";

import { Badge } from "@nech/ui";
import type * as React from "react";
import type { ContactRow, InvitationRow } from "../../lib/contacts-model";
import { formatUtcDateTime } from "../../lib/shared";
import { ConfirmAction } from "../workspace-chrome";

export interface ShareChannelActiveListProps {
  readonly liveShareLinks: readonly InvitationRow[];
  readonly activeChannelContacts: readonly ContactRow[];
  readonly busy: boolean;
  readonly onRevokeLink: (invitationId: string) => Promise<void>;
  readonly onRevokeContact: (contactId: string) => Promise<void>;
}

export function ShareChannelActiveList({
  liveShareLinks,
  activeChannelContacts,
  busy,
  onRevokeLink,
  onRevokeContact,
}: ShareChannelActiveListProps): React.JSX.Element {
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">
          Live Share Links ({liveShareLinks.length})
        </h3>
        {liveShareLinks.length === 0 ? (
          <p className="text-xs text-ink-muted">
            No unredeemed Share Links on this channel.
          </p>
        ) : (
          <ul className="divide-y divide-edge">
            {liveShareLinks.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone="warning">WebMCP</Badge>
                    {item.historyMode === "thread_only" ? (
                      <Badge tone="accent">Pinned thread</Badge>
                    ) : null}
                  </div>
                  <p className="text-ink-muted">
                    Expires{" "}
                    {formatUtcDateTime(item.hardExpiresAt ?? item.expiresAt)}{" "}
                    UTC
                  </p>
                </div>
                <ConfirmAction
                  label="Revoke link"
                  disabled={busy}
                  onConfirm={() => void onRevokeLink(item.id)}
                />
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">
          Active external guests ({activeChannelContacts.length})
        </h3>
        {activeChannelContacts.length === 0 ? (
          <p className="text-xs text-ink-muted">
            No active external guests in this channel.
          </p>
        ) : (
          <ul className="divide-y divide-edge">
            {activeChannelContacts.map((contact) => (
              <li
                key={contact.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-ink">
                      {contact.displayName} (@{contact.handle})
                    </span>
                    <Badge
                      tone={contact.status === "active" ? "success" : "warning"}
                    >
                      {contact.status.replaceAll("_", " ")}
                    </Badge>
                  </div>
                  {contact.hardExpiresAt !== null ? (
                    <p className="text-ink-muted">
                      Hard expiry {formatUtcDateTime(contact.hardExpiresAt)} UTC
                    </p>
                  ) : null}
                </div>
                <ConfirmAction
                  label="Revoke access"
                  disabled={busy}
                  onConfirm={() => void onRevokeContact(contact.id)}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
