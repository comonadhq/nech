import type {
  HumanWorkspaceMembershipDto,
  WorkspaceShellChannelDto,
  WorkspaceShellDirectMessageDto,
} from "@nech/contracts";
import {
  sanitizeReturnUrl,
  UUID_PATTERN,
  WORKSPACE_SLUG_PATTERN,
} from "./return-url";

export const EXPECTED_WORKSPACE_ID_HEADER = "x-nech-expected-workspace-id";
export const ACTIVE_WORKSPACE_COOKIE_HTTPS = "__Host-nech_active_workspace";
export const ACTIVE_WORKSPACE_COOKIE_HTTP = "nech_active_workspace";
export const ACTIVE_WORKSPACE_COOKIE_VERSION = "v1";
export const MAX_ACTIVE_WORKSPACE_ENTRIES = 10;
export const MAX_ACTIVE_WORKSPACE_COOKIE_BYTES = 1024;
export const ACTIVE_WORKSPACE_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 180;

export interface ActiveWorkspaceEntry {
  readonly workspaceId: string;
  readonly conversationId: string | null;
}

export type WorkspaceEntryInput =
  | {
      readonly status: "authenticated";
      readonly memberships: readonly HumanWorkspaceMembershipDto[];
    }
  | { readonly status: "unauthenticated" }
  | { readonly status: "unavailable"; readonly message: string };

export type WorkspaceEntryDecision =
  | { readonly kind: "redirect"; readonly location: string }
  | { readonly kind: "unavailable"; readonly message: string };

export function activeWorkspaceCookieNameForProtocol(protocol: string): string {
  return protocol === "https:"
    ? ACTIVE_WORKSPACE_COOKIE_HTTPS
    : ACTIVE_WORKSPACE_COOKIE_HTTP;
}

export function activeWorkspaceCookieNameForOrigin(origin: string): string {
  try {
    return activeWorkspaceCookieNameForProtocol(new URL(origin).protocol);
  } catch {
    return ACTIVE_WORKSPACE_COOKIE_HTTP;
  }
}

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function normalizeUuid(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!UUID_PATTERN.test(trimmed)) return null;
  return trimmed.toLowerCase();
}

export function parseActiveWorkspaceCookie(
  raw: string | null | undefined,
): readonly ActiveWorkspaceEntry[] {
  if (typeof raw !== "string" || raw.length === 0) {
    return [];
  }
  if (utf8ByteLength(raw) > MAX_ACTIVE_WORKSPACE_COOKIE_BYTES) {
    return [];
  }
  const prefix = `${ACTIVE_WORKSPACE_COOKIE_VERSION}~`;
  if (!raw.startsWith(prefix)) {
    return [];
  }
  const rest = raw.slice(prefix.length);
  if (rest.length === 0) {
    return [];
  }
  const parts = rest.split("~");
  const seen = new Set<string>();
  const entries: ActiveWorkspaceEntry[] = [];
  for (const part of parts) {
    const dotIndex = part.indexOf(".");
    if (dotIndex <= 0 || dotIndex !== part.lastIndexOf(".")) {
      return [];
    }
    const wsId = normalizeUuid(part.slice(0, dotIndex));
    if (wsId === null) {
      return [];
    }
    const convRaw = part.slice(dotIndex + 1);
    let conversationId: string | null;
    if (convRaw === "-") {
      conversationId = null;
    } else {
      const normalizedConv = normalizeUuid(convRaw);
      if (normalizedConv === null) {
        return [];
      }
      conversationId = normalizedConv;
    }
    if (seen.has(wsId)) {
      continue;
    }
    seen.add(wsId);
    entries.push({ workspaceId: wsId, conversationId });
    if (entries.length >= MAX_ACTIVE_WORKSPACE_ENTRIES) {
      break;
    }
  }
  return entries;
}

export function recordActiveWorkspaceEntry(
  entries: readonly ActiveWorkspaceEntry[],
  next: {
    readonly workspaceId: string;
    readonly conversationId?: string | null | undefined;
    readonly preserveConversationWhenNull?: boolean | undefined;
  },
): readonly ActiveWorkspaceEntry[] {
  const wsId = normalizeUuid(next.workspaceId);
  if (wsId === null) {
    return entries.slice(0, MAX_ACTIVE_WORKSPACE_ENTRIES);
  }
  const existing = entries.find((item) => item.workspaceId === wsId);
  const explicitConvId =
    next.conversationId === undefined || next.conversationId === null
      ? null
      : normalizeUuid(next.conversationId);
  const resolvedConvId =
    explicitConvId !== null
      ? explicitConvId
      : next.preserveConversationWhenNull === true
        ? (existing?.conversationId ?? null)
        : null;
  const remaining = entries.filter((item) => item.workspaceId !== wsId);
  return [
    { workspaceId: wsId, conversationId: resolvedConvId },
    ...remaining,
  ].slice(0, MAX_ACTIVE_WORKSPACE_ENTRIES);
}

export function serializeActiveWorkspaceCookie(
  entries: readonly ActiveWorkspaceEntry[],
): string {
  const clean: ActiveWorkspaceEntry[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const wsId = normalizeUuid(entry.workspaceId);
    if (wsId === null || seen.has(wsId)) continue;
    seen.add(wsId);
    const convId =
      entry.conversationId === null
        ? null
        : normalizeUuid(entry.conversationId);
    clean.push({ workspaceId: wsId, conversationId: convId });
    if (clean.length >= MAX_ACTIVE_WORKSPACE_ENTRIES) break;
  }
  if (clean.length === 0) return "";
  for (let count = clean.length; count > 0; count -= 1) {
    const serialized = `${ACTIVE_WORKSPACE_COOKIE_VERSION}~${clean
      .slice(0, count)
      .map((item) => `${item.workspaceId}.${item.conversationId ?? "-"}`)
      .join("~")}`;
    if (utf8ByteLength(serialized) <= MAX_ACTIVE_WORKSPACE_COOKIE_BYTES) {
      return serialized;
    }
  }
  return "";
}

export function formatBrowserActiveWorkspaceCookie(
  entries: readonly ActiveWorkspaceEntry[],
  protocol: string,
): string {
  const name = activeWorkspaceCookieNameForProtocol(protocol);
  const value = serializeActiveWorkspaceCookie(entries);
  const secure = protocol === "https:" ? "; Secure" : "";
  if (value === "") {
    return `${name}=; Path=/; SameSite=Lax; Max-Age=0${secure}`;
  }
  return `${name}=${value}; Path=/; SameSite=Lax; Max-Age=${ACTIVE_WORKSPACE_COOKIE_MAX_AGE_SECONDS}${secure}`;
}

export function readCookieValueFromHeader(
  cookieHeader: string | null | undefined,
  cookieName: string,
): string | undefined {
  if (typeof cookieHeader !== "string" || cookieHeader.trim() === "") {
    return undefined;
  }
  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const eqIndex = pair.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = pair.slice(0, eqIndex).trim();
    if (key === cookieName) {
      return pair.slice(eqIndex + 1).trim();
    }
  }
  return undefined;
}

export function writeBrowserActiveWorkspaceCookie(input: {
  readonly workspaceId: string;
  readonly conversationId?: string | null | undefined;
  readonly preserveConversationWhenNull?: boolean | undefined;
}): void {
  if (
    typeof document === "undefined" ||
    typeof window === "undefined" ||
    typeof document.cookie !== "string" ||
    typeof window.location?.protocol !== "string"
  ) {
    return;
  }
  const protocol = window.location.protocol;
  const name = activeWorkspaceCookieNameForProtocol(protocol);
  const currentRaw = readCookieValueFromHeader(document.cookie, name);
  const currentEntries = parseActiveWorkspaceCookie(currentRaw);
  const updated = recordActiveWorkspaceEntry(currentEntries, input);
  document.cookie = formatBrowserActiveWorkspaceCookie(updated, protocol);
}

export function resolveWorkspaceEntry(
  input: WorkspaceEntryInput,
  cookieEntries: readonly ActiveWorkspaceEntry[],
): WorkspaceEntryDecision {
  switch (input.status) {
    case "unauthenticated":
      return { kind: "redirect", location: "/login" };
    case "unavailable":
      return { kind: "unavailable", message: input.message };
    case "authenticated": {
      if (input.memberships.length === 0) {
        return { kind: "redirect", location: "/onboarding" };
      }
      const byId = new Map<string, HumanWorkspaceMembershipDto>();
      for (const membership of input.memberships) {
        byId.set(membership.workspaceId.toLowerCase(), membership);
      }
      let chosen: HumanWorkspaceMembershipDto | undefined;
      for (const entry of cookieEntries) {
        const matched = byId.get(entry.workspaceId.toLowerCase());
        if (matched !== undefined) {
          chosen = matched;
          break;
        }
      }
      if (chosen === undefined) {
        chosen = input.memberships[0];
      }
      if (
        chosen === undefined ||
        !WORKSPACE_SLUG_PATTERN.test(chosen.workspaceSlug)
      ) {
        return { kind: "redirect", location: "/onboarding" };
      }
      const target = sanitizeReturnUrl(`/w/${chosen.workspaceSlug}`);
      if (target === "/") {
        return { kind: "redirect", location: "/onboarding" };
      }
      return { kind: "redirect", location: target };
    }
    default: {
      const unhandled: never = input;
      return unhandled;
    }
  }
}

export function resolveLastConversationPath(params: {
  readonly workspaceSlug: string;
  readonly workspaceId: string;
  readonly channels: readonly WorkspaceShellChannelDto[];
  readonly directMessages: readonly WorkspaceShellDirectMessageDto[];
  readonly cookieEntries: readonly ActiveWorkspaceEntry[];
}): string | null {
  const normalizedWorkspaceId = normalizeUuid(params.workspaceId);
  if (
    normalizedWorkspaceId === null ||
    !WORKSPACE_SLUG_PATTERN.test(params.workspaceSlug)
  ) {
    return null;
  }
  const matchedEntry = params.cookieEntries.find(
    (entry) => entry.workspaceId === normalizedWorkspaceId,
  );
  const savedConversationId = matchedEntry?.conversationId ?? null;
  if (savedConversationId === null) {
    return null;
  }
  const activeChannel = params.channels.find(
    (channel) =>
      channel.conversationId.toLowerCase() === savedConversationId &&
      channel.archivedAt === null,
  );
  if (activeChannel !== undefined) {
    const candidate = sanitizeReturnUrl(
      `/w/${params.workspaceSlug}/channels/${activeChannel.slug}`,
    );
    return candidate === "/" ? null : candidate;
  }
  const activeDm = params.directMessages.find(
    (dm) => dm.conversationId.toLowerCase() === savedConversationId,
  );
  if (activeDm !== undefined) {
    const candidate = sanitizeReturnUrl(
      `/w/${params.workspaceSlug}/dm/${activeDm.conversationId}`,
    );
    return candidate === "/" ? null : candidate;
  }
  return null;
}
