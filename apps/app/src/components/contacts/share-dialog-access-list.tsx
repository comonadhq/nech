"use client";

import { Badge, Button } from "@nech/ui";
import type * as React from "react";
import type { ContactRow, InvitationRow } from "../../lib/contacts-model";
import { formatUtcDateTime } from "../../lib/shared";
import { ConfirmAction } from "../workspace-chrome";
import { describeShareWindow } from "./share-model";

export interface ShareDialogAccessListProps {
  readonly links: readonly InvitationRow[] | undefined;
  readonly guests: readonly ContactRow[] | undefined;
  readonly busy: boolean;
  readonly onStopLink: (invitationId: string) => Promise<void>;
  readonly onStopGuest: (contactId: string) => Promise<void>;
  readonly onLetIn: (contactId: string) => Promise<void>;
}

function AccessSection<T extends { readonly id: string }>({
  title,
  empty,
  rows,
  children,
}: {
  readonly title: string;
  readonly empty: string;
  readonly rows: readonly T[] | undefined;
  readonly children: (row: T) => React.ReactNode;
}): React.JSX.Element | null {
  if (rows === undefined) return null;
  return (
    <section className="space-y-1">
      <h3 className="text-sm font-semibold">
        {title} ({rows.length})
      </h3>
      {rows.length === 0 ? (
        <p className="text-sm text-ink-muted">{empty}</p>
      ) : (
        <ul className="divide-y divide-edge">
          {rows.map((row) => (
            <li
              key={row.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
            >
              {children(row)}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function ShareDialogAccessList({
  links,
  guests,
  busy,
  onStopLink,
  onStopGuest,
  onLetIn,
}: ShareDialogAccessListProps): React.JSX.Element {
  return (
    <div className="space-y-4" data-testid="share-access-list">
      <AccessSection title="Open links" empty="No open links." rows={links}>
        {(link) => (
          <>
            <div className="min-w-0 space-y-1">
              <Badge>{describeShareWindow(link.historyMode)}</Badge>
              <p className="text-xs text-ink-muted">
                Ends on{" "}
                {formatUtcDateTime(link.hardExpiresAt ?? link.expiresAt)} UTC
              </p>
            </div>
            <ConfirmAction
              label="Stop link"
              target={`${describeShareWindow(link.historyMode)}, ends on ${formatUtcDateTime(link.hardExpiresAt ?? link.expiresAt)} UTC`}
              disabled={busy}
              onConfirm={() => void onStopLink(link.id)}
            />
          </>
        )}
      </AccessSection>
      <AccessSection title="Guests" empty="No guests." rows={guests}>
        {(guest) => (
          <>
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="min-w-0 break-words font-medium text-ink">
                  {guest.displayName} (@{guest.handle})
                </span>
                {guest.status === "pending_approval" ? (
                  <Badge tone="warning">Waits for you</Badge>
                ) : (
                  <Badge tone="success">Guest</Badge>
                )}
              </div>
              <p className="text-xs text-ink-muted">
                {guest.hardExpiresAt === null
                  ? "No end date"
                  : `Ends on ${formatUtcDateTime(guest.hardExpiresAt)} UTC`}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {guest.status === "pending_approval" ? (
                <Button
                  type="button"
                  variant="primary"
                  aria-label={`Let in ${guest.displayName}`}
                  disabled={busy}
                  onClick={() => void onLetIn(guest.id)}
                >
                  Let in
                </Button>
              ) : null}
              <ConfirmAction
                label="Stop access"
                target={guest.displayName}
                disabled={busy}
                onConfirm={() => void onStopGuest(guest.id)}
              />
            </div>
          </>
        )}
      </AccessSection>
    </div>
  );
}
