import type { ContactRow, InvitationRow } from "../../lib/contacts-model";

function isDeadlineElapsed(
  isoDeadline: string | null | undefined,
  nowMs: number,
): boolean {
  if (isoDeadline === null || isoDeadline === undefined) return false;
  const deadlineMs = Date.parse(isoDeadline);
  return !Number.isFinite(deadlineMs) || nowMs >= deadlineMs;
}

export function isExternalContactActiveAt(
  contact: ContactRow,
  nowMs: number = Date.now(),
): boolean {
  if (contact.status !== "active" && contact.status !== "pending_approval") {
    return false;
  }
  return !isDeadlineElapsed(contact.hardExpiresAt, nowMs);
}

export function isShareLinkLiveAt(
  invitation: InvitationRow,
  nowMs: number = Date.now(),
): boolean {
  if (invitation.status !== "live") {
    return false;
  }
  if (isDeadlineElapsed(invitation.expiresAt, nowMs)) {
    return false;
  }
  if (isDeadlineElapsed(invitation.hardExpiresAt, nowMs)) {
    return false;
  }
  return true;
}

export function findNextExternalExpiryMs(input: {
  readonly contacts: readonly ContactRow[];
  readonly invitations: readonly InvitationRow[];
  readonly conversationId?: string | undefined;
  readonly nowMs: number;
}): number | null {
  let earliest: number | null = null;
  const consider = (iso: string | null | undefined) => {
    if (iso === null || iso === undefined) return;
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms) || ms <= input.nowMs) return;
    if (earliest === null || ms < earliest) earliest = ms;
  };
  for (const contact of input.contacts) {
    if (
      input.conversationId !== undefined &&
      contact.conversationId !== input.conversationId
    ) {
      continue;
    }
    if (isExternalContactActiveAt(contact, input.nowMs)) {
      consider(contact.hardExpiresAt);
    }
  }
  for (const invitation of input.invitations) {
    if (
      input.conversationId !== undefined &&
      invitation.conversationId !== input.conversationId
    ) {
      continue;
    }
    if (isShareLinkLiveAt(invitation, input.nowMs)) {
      consider(invitation.expiresAt);
      consider(invitation.hardExpiresAt);
    }
  }
  return earliest;
}

export function countActiveExternalAccess(input: {
  readonly contacts: readonly ContactRow[];
  readonly invitations: readonly InvitationRow[];
  readonly conversationId?: string | undefined;
  readonly nowMs?: number | undefined;
}): {
  readonly activeContacts: number;
  readonly liveLinks: number;
} {
  const nowMs = input.nowMs ?? Date.now();
  let activeContacts = 0;
  for (const contact of input.contacts) {
    if (
      input.conversationId !== undefined &&
      contact.conversationId !== input.conversationId
    ) {
      continue;
    }
    if (isExternalContactActiveAt(contact, nowMs)) {
      activeContacts += 1;
    }
  }
  let liveLinks = 0;
  for (const invitation of input.invitations) {
    if (
      input.conversationId !== undefined &&
      invitation.conversationId !== input.conversationId
    ) {
      continue;
    }
    if (isShareLinkLiveAt(invitation, nowMs)) {
      liveLinks += 1;
    }
  }
  return { activeContacts, liveLinks };
}
