import type { CreateInvitationInputDto } from "@nech/contracts";
import {
  CONTACT_SCOPE_OPTIONS,
  type ContactRow,
  type InvitationRow,
} from "../../lib/contacts-model";
import { UUID_PATTERN } from "../../lib/return-url";

export type ShareExpiryOption =
  "3600" | "14400" | "86400" | "259200" | "604800";
export type ShareTargetMode = "new_thread" | "existing_thread" | "channel_new";

export const SHARE_EXPIRY_OPTIONS: readonly {
  readonly id: ShareExpiryOption;
  readonly label: string;
}[] = [
  { id: "3600", label: "1 hour" },
  { id: "14400", label: "4 hours" },
  { id: "86400", label: "24 hours" },
  { id: "259200", label: "3 days" },
  { id: "604800", label: "7 days" },
];

export const SHARE_LINK_SCOPE_OPTIONS = [
  "messages:read",
  "messages:send",
  "artefacts:read",
  "artefacts:write",
  "knowledge:read",
  "knowledge:write",
] as const satisfies readonly NonNullable<
  CreateInvitationInputDto["scopes"]
>[number][];

export interface ShareChannelForm {
  readonly conversationId: string;
  readonly shareTarget: ShareTargetMode;
  readonly topic: string;
  readonly pinnedThreadRootId: string;
  readonly expiresInSeconds: ShareExpiryOption;
  readonly requireApproval: boolean;
  readonly scopes: readonly (typeof CONTACT_SCOPE_OPTIONS)[number][];
  readonly note: string;
  readonly riskConfirmed: boolean;
}

export function createDefaultShareChannelForm(
  conversationId: string,
): ShareChannelForm {
  return {
    conversationId,
    shareTarget: "new_thread",
    topic: "",
    pinnedThreadRootId: "",
    expiresInSeconds: "14400",
    requireApproval: true,
    scopes: [
      "messages:read",
      "messages:send",
      "artefacts:read",
      "artefacts:write",
    ],
    note: "",
    riskConfirmed: false,
  };
}

export function isShareExpiryOption(value: string): value is ShareExpiryOption {
  return SHARE_EXPIRY_OPTIONS.some((option) => option.id === value);
}

export function isShareTargetMode(value: string): value is ShareTargetMode {
  return (
    value === "new_thread" ||
    value === "existing_thread" ||
    value === "channel_new"
  );
}

export function buildShareChannelInput(
  form: ShareChannelForm,
): CreateInvitationInputDto | undefined {
  if (!form.riskConfirmed || !UUID_PATTERN.test(form.conversationId)) {
    return undefined;
  }
  const ttl = Number(form.expiresInSeconds);
  if (!Number.isInteger(ttl) || ttl < 3600 || ttl > 604800) {
    return undefined;
  }
  const note = form.note.trim();
  if ([...note].length > 500) {
    return undefined;
  }
  const scopes = CONTACT_SCOPE_OPTIONS.filter(
    (scope) => scope === "messages:read" || form.scopes.includes(scope),
  );

  switch (form.shareTarget) {
    case "new_thread": {
      const topic = form.topic.trim();
      if (topic.length === 0 || [...topic].length > 4000) {
        return undefined;
      }
      return {
        conversationId: form.conversationId,
        accessMode: "web_view",
        historyMode: "thread_only",
        topic,
        scopes,
        requireApproval: form.requireApproval,
        expiresInSeconds: ttl,
        credentialTtlSeconds: ttl,
        ...(note ? { note } : {}),
      };
    }
    case "existing_thread": {
      if (!UUID_PATTERN.test(form.pinnedThreadRootId)) {
        return undefined;
      }
      return {
        conversationId: form.conversationId,
        accessMode: "web_view",
        historyMode: "thread_only",
        pinnedThreadRootId: form.pinnedThreadRootId,
        scopes,
        requireApproval: form.requireApproval,
        expiresInSeconds: ttl,
        credentialTtlSeconds: ttl,
        ...(note ? { note } : {}),
      };
    }
    case "channel_new":
      return {
        conversationId: form.conversationId,
        accessMode: "web_view",
        historyMode: "none",
        scopes,
        requireApproval: form.requireApproval,
        expiresInSeconds: ttl,
        credentialTtlSeconds: ttl,
        ...(note ? { note } : {}),
      };
    default: {
      const unreachable: never = form.shareTarget;
      return unreachable;
    }
  }
}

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
  if (invitation.status !== "live" || invitation.accessMode !== "web_view") {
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
  readonly liveShareLinks: number;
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
  let liveShareLinks = 0;
  for (const invitation of input.invitations) {
    if (
      input.conversationId !== undefined &&
      invitation.conversationId !== input.conversationId
    ) {
      continue;
    }
    if (isShareLinkLiveAt(invitation, nowMs)) {
      liveShareLinks += 1;
    }
  }
  return { activeContacts, liveShareLinks };
}
