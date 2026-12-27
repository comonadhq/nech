import type {
  CreateInvitationInputDto,
  GetConnectLimitsResponseDto,
  ListContactsResponseDto,
  ListInvitationsResponseDto,
} from "@nech/contracts";
import {
  parseContactResult,
  parseContacts,
  parseCreatedInvitation,
  parseInvitations,
  parseLimits,
  parseRevokedInvitation,
  parseRotation,
  parseVerification,
} from "../../lib/contacts-model";
import { readApiError, readJsonSafe } from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";

export type ContactWriteOutcome<T> =
  | { readonly ok: true; readonly data: T }
  | {
      readonly ok: false;
      readonly error: string;
      readonly isUnknown?: true;
      readonly isConflict?: true;
    };

async function readChecked<T>(
  url: string,
  parse: (value: unknown) => T | null | undefined,
  fallback: string,
  signal?: AbortSignal,
): Promise<T> {
  let response: Response;
  try {
    response = await fetchWorkspaceApi(url, {
      cache: "no-store",
      headers: { accept: "application/json" },
      signal: signal ?? null,
    });
  } catch {
    throw new Error("Network error. Try again.");
  }
  if (response.status === 401) {
    window.location.assign("/login");
    throw new Error("Session expired.");
  }
  const raw = await readJsonSafe(response);
  if (!response.ok) {
    throw new Error(readApiError(raw, fallback));
  }
  const parsed = parse(raw);
  if (parsed === null || parsed === undefined) {
    throw new Error(fallback);
  }
  return parsed;
}

async function writeChecked<T>(
  url: string,
  method: "POST" | "PATCH" | "DELETE",
  body: Readonly<Record<string, unknown>> | undefined,
  parse: (value: unknown) => T | null | undefined,
  fallback: string,
): Promise<ContactWriteOutcome<T>> {
  let response: Response;
  try {
    response = await fetchWorkspaceApi(url, {
      method,
      cache: "no-store",
      headers: {
        accept: "application/json",
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    return { ok: false, error: "Network error. Try again.", isUnknown: true };
  }
  if (response.status === 401) {
    window.location.assign("/login");
    return { ok: false, error: "Session expired." };
  }
  const raw = await readJsonSafe(response);
  if (!response.ok) {
    return {
      ok: false,
      error: readApiError(raw, fallback),
      ...(response.status >= 500 ? { isUnknown: true } : {}),
      ...(response.status === 409 ? { isConflict: true } : {}),
    };
  }
  const parsed = parse(raw);
  if (parsed === null || parsed === undefined) {
    return { ok: false, error: fallback, isUnknown: true };
  }
  return { ok: true, data: parsed };
}

export function fetchWorkspaceContacts(
  workspaceSlug: string,
  signal?: AbortSignal,
): Promise<ListContactsResponseDto> {
  return readChecked(
    `/api/workspaces/${encodeURIComponent(workspaceSlug)}/contacts`,
    parseContacts,
    "Unable to load contacts.",
    signal,
  );
}

export function fetchWorkspaceInvitations(
  workspaceSlug: string,
  signal?: AbortSignal,
  conversationId?: string,
): Promise<ListInvitationsResponseDto> {
  const query =
    conversationId === undefined
      ? ""
      : `?${new URLSearchParams({ conversationId })}`;
  return readChecked(
    `/api/workspaces/${encodeURIComponent(workspaceSlug)}/invitations${query}`,
    parseInvitations,
    "Unable to load invitations.",
    signal,
  );
}

export function fetchConnectLimits(
  workspaceSlug: string,
  signal?: AbortSignal,
): Promise<GetConnectLimitsResponseDto> {
  return readChecked(
    `/api/workspaces/${encodeURIComponent(workspaceSlug)}/connect-limits`,
    parseLimits,
    "Unable to load connect limits.",
    signal,
  );
}

export function submitContactTransition(
  workspaceSlug: string,
  action: "approve" | "block" | "unblock",
  contactId: string,
) {
  return writeChecked(
    `/api/workspaces/${encodeURIComponent(workspaceSlug)}/contacts/${action}`,
    "POST",
    { contactId },
    parseContactResult,
    "Unable to update contact.",
  );
}

export function deleteWorkspaceContact(
  workspaceSlug: string,
  contactId: string,
  reason?: string,
) {
  const query = new URLSearchParams({
    contactId,
    ...(reason === undefined ? {} : { reason }),
  });
  return writeChecked(
    `/api/workspaces/${encodeURIComponent(workspaceSlug)}/contacts?${query}`,
    "DELETE",
    undefined,
    parseContactResult,
    "Unable to revoke contact.",
  );
}

export function verifyWorkspaceContactDomain(
  workspaceSlug: string,
  contactId: string,
) {
  return writeChecked(
    `/api/workspaces/${encodeURIComponent(workspaceSlug)}/contacts/verify-domain`,
    "POST",
    { contactId },
    parseVerification,
    "Unable to verify contact domain.",
  );
}

export function rotateWorkspaceContactCredential(
  workspaceSlug: string,
  contactId: string,
) {
  return writeChecked(
    `/api/workspaces/${encodeURIComponent(workspaceSlug)}/contacts/rotate-credential`,
    "POST",
    { contactId },
    parseRotation,
    "Unable to rotate contact credential.",
  );
}

export function createWorkspaceInvitation(
  workspaceSlug: string,
  input: CreateInvitationInputDto,
) {
  return writeChecked(
    `/api/workspaces/${encodeURIComponent(workspaceSlug)}/invitations`,
    "POST",
    { ...input },
    parseCreatedInvitation,
    "Nech cannot create the link.",
  );
}

export function deleteWorkspaceInvitation(
  workspaceSlug: string,
  invitationId: string,
) {
  const query = new URLSearchParams({ invitationId });
  return writeChecked(
    `/api/workspaces/${encodeURIComponent(workspaceSlug)}/invitations?${query}`,
    "DELETE",
    undefined,
    parseRevokedInvitation,
    "Unable to revoke invitation.",
  );
}

export function updateConnectLimits(
  workspaceSlug: string,
  body: {
    readonly maxContacts?: number;
    readonly maxPendingInvitations?: number;
  },
) {
  return writeChecked(
    `/api/workspaces/${encodeURIComponent(workspaceSlug)}/connect-limits`,
    "PATCH",
    body,
    parseLimits,
    "Unable to save connect limits.",
  );
}
