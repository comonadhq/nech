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
import { describeShareScope, describeShareWindow } from "./share-model";

const STATUS_WORDS = {
  live: "Open",
  redeemed: "Used",
  revoked: "Stopped",
  expired: "Ended",
} satisfies Record<
  ListInvitationsResponseDto["invitations"][number]["status"],
  string
>;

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
                  <Badge>{STATUS_WORDS[item.status]}</Badge>
                  <Badge>
                    {item.accessMode === "web_view"
                      ? "Browser or AI"
                      : "AI only"}
                  </Badge>
                  <Badge>{describeShareWindow(item.historyMode)}</Badge>
                </div>
                <p className="text-sm text-ink-muted">
                  Created {formatUtcDateTime(item.createdAt)} UTC ·{" "}
                  {item.hardExpiresAt !== null
                    ? `Access ends on ${formatUtcDateTime(item.hardExpiresAt)} UTC`
                    : `Link ends on ${formatUtcDateTime(item.expiresAt)} UTC`}
                </p>
                <p className="text-sm">
                  {item.requireApproval
                    ? "A manager lets the guest in"
                    : "The guest is in at once"}
                </p>
                <div className="flex flex-wrap gap-1">
                  {item.scopes.map((scope) => (
                    <Badge key={scope}>{describeShareScope(scope)}</Badge>
                  ))}
                </div>
              </div>
              {item.status === "live" && managed.has(item.conversationId) ? (
                <ConfirmAction
                  label="Stop link"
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
