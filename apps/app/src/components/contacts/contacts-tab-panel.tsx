"use client";

import type { ListContactsResponseDto } from "@nech/contracts";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@nech/ui";
import type * as React from "react";
import {
  contactActionsFor,
  needsManagerOfEachChannel,
  type ContactAction,
  type ContactRow,
} from "../../lib/contacts-model";
import { formatUtcDateTime } from "../../lib/shared";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { ConfirmAction } from "../workspace-chrome";

const labels = {
  approve: "Approve",
  rotate: "Rotate credential",
  verifyDomain: "Verify domain",
  block: "Block",
  unblock: "Unblock",
  revoke: "Revoke",
} satisfies Record<ContactAction, string>;

export interface ContactsTabPanelProps {
  readonly workspaceName: string;
  readonly current: WorkspaceShellView;
  readonly contacts: ListContactsResponseDto | undefined;
  readonly busy: boolean;
  readonly channelName: (id: string | null) => string;
  readonly onAct: (contact: ContactRow, action: ContactAction) => Promise<void>;
}

export function ContactsTabPanel({
  workspaceName,
  current,
  contacts,
  busy,
  channelName,
  onAct,
}: ContactsTabPanelProps): React.JSX.Element {
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">Guests</CardTitle>
        <CardDescription>
          Manage access to channels in {workspaceName}.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {contacts?.contacts.length === 0 ? (
          <p className="text-sm text-ink-muted">
            No guests yet. Create a link from the Members tab of a channel.
          </p>
        ) : null}
        <ul className="divide-y divide-edge">
          {contacts?.contacts.map((contact) => (
            <li
              key={contact.id}
              className="flex flex-wrap items-center justify-between gap-4 py-4"
            >
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="break-words font-medium">
                    {contact.displayName}
                  </h3>
                  <Badge
                    tone={contact.status === "active" ? "success" : "neutral"}
                  >
                    {contact.status.replaceAll("_", " ")}
                  </Badge>
                  {contact.historyMode === "thread_only" ? (
                    <Badge tone="accent">One Thread</Badge>
                  ) : null}
                </div>
                <p className="text-sm text-ink-muted">
                  @{contact.handle} · {channelName(contact.conversationId)}
                  {contact.hardExpiresAt !== null
                    ? ` · Hard expiry ${formatUtcDateTime(contact.hardExpiresAt)} UTC`
                    : ""}
                </p>
                <p className="flex flex-wrap items-center gap-2 text-sm">
                  {contact.domain ?? "No domain"}
                  <Badge>Domain {contact.domainStatus}</Badge>
                </p>
                {needsManagerOfEachChannel(current, contact) ? (
                  <p className="text-sm text-ink-muted">
                    This guest is also in a Channel that you do not manage. A
                    person who manages each Channel of the guest can replace the
                    token.
                  </p>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2">
                {[...contactActionsFor(current, contact)].map((action) =>
                  action === "block" ||
                  action === "unblock" ||
                  action === "revoke" ? (
                    <ConfirmAction
                      key={action}
                      label={labels[action]}
                      disabled={busy}
                      onConfirm={() => void onAct(contact, action)}
                    />
                  ) : (
                    <Button
                      key={action}
                      variant={action === "approve" ? "primary" : "secondary"}
                      disabled={busy}
                      onClick={() => void onAct(contact, action)}
                    >
                      {labels[action]}
                    </Button>
                  ),
                )}
              </div>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
