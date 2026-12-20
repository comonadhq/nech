"use client";

import type { ListInvitationsResponseDto } from "@nech/contracts";
import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@nech/ui";
import type * as React from "react";
import { formatUtcDateTime } from "../../lib/shared";
import { ConfirmAction } from "../workspace-chrome";

export interface InvitationsTabPanelProps {
  readonly invitations: ListInvitationsResponseDto | undefined;
  readonly managed: ReadonlySet<string>;
  readonly busy: boolean;
  readonly channelName: (id: string | null) => string;
  readonly onRevoke: (invitationId: string) => Promise<void>;
}

export function InvitationsTabPanel({
  invitations,
  managed,
  busy,
  channelName,
  onRevoke,
}: InvitationsTabPanelProps): React.JSX.Element {
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">Channel invitations</CardTitle>
        <CardDescription>
          Create a link from the Members tab of a channel.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {invitations?.invitations.length === 0 ? (
          <p>No invitations yet.</p>
        ) : null}
        <ul className="divide-y divide-edge">
          {invitations?.invitations.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-3 py-4"
            >
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  {channelName(item.conversationId)}
                  <Badge>{item.status}</Badge>
                  {item.accessMode === "web_view" ? (
                    <Badge tone="warning">Guest Web View + WebMCP</Badge>
                  ) : null}
                  {item.historyMode === "thread_only" ? (
                    <Badge tone="accent">Pinned thread</Badge>
                  ) : null}
                </div>
                <p className="text-sm text-ink-muted">
                  Created {formatUtcDateTime(item.createdAt)} UTC ·{" "}
                  {item.hardExpiresAt !== null
                    ? `Hard expiry ${formatUtcDateTime(item.hardExpiresAt)} UTC`
                    : `Expires ${formatUtcDateTime(item.expiresAt)} UTC`}
                </p>
                <p className="text-sm">
                  History window · {item.historyMode} ·{" "}
                  {item.requireApproval
                    ? "Approval required"
                    : "Automatic approval"}
                </p>
                <div className="flex flex-wrap gap-1">
                  {item.scopes.map((scope) => (
                    <Badge key={scope}>{scope}</Badge>
                  ))}
                </div>
              </div>
              {item.status === "live" && managed.has(item.conversationId) ? (
                <ConfirmAction
                  label="Revoke invitation"
                  disabled={busy}
                  onConfirm={() => void onRevoke(item.id)}
                />
              ) : null}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
