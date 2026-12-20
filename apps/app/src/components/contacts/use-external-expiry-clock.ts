"use client";

import * as React from "react";
import type { ContactRow, InvitationRow } from "../../lib/contacts-model";
import { findNextExternalExpiryMs } from "./share-channel-model";

const MAX_EXPIRY_TIMER_MS = 2_147_483_000;

export function useExternalExpiryClock(input: {
  readonly contacts: readonly ContactRow[];
  readonly invitations: readonly InvitationRow[];
  readonly conversationId?: string | undefined;
}): number {
  const [tickMs, setTickMs] = React.useState(() => Date.now());
  const nowMs = Math.max(tickMs, Date.now());
  const nextDeadlineMs = findNextExternalExpiryMs({
    contacts: input.contacts,
    invitations: input.invitations,
    conversationId: input.conversationId,
    nowMs,
  });

  React.useEffect(() => {
    if (nextDeadlineMs === null) return;
    const delay = Math.min(
      MAX_EXPIRY_TIMER_MS,
      Math.max(10, nextDeadlineMs - Date.now() + 10),
    );
    const timer = window.setTimeout(() => {
      setTickMs(Date.now());
    }, delay);
    return () => window.clearTimeout(timer);
  }, [nextDeadlineMs]);

  return nowMs;
}
