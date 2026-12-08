export const DEFAULT_AUTH_RETURN_PATH = "/onboarding";

export const WORKSPACE_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}$/;
export const CHANNEL_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;
export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const WORKSPACE_PATH_PATTERN = /^\/w\/([a-z0-9][a-z0-9-]{1,62})$/;
const WORKSPACE_CONNECTIONS_PATH_PATTERN =
  /^\/w\/([a-z0-9][a-z0-9-]{1,62})\/connections$/;
const WORKSPACE_REQUESTS_PATH_PATTERN =
  /^\/w\/([a-z0-9][a-z0-9-]{1,62})\/requests$/;
const WORKSPACE_ARTEFACTS_PATH_PATTERN =
  /^\/w\/([a-z0-9][a-z0-9-]{1,62})\/artefacts$/;
const WORKSPACE_HANDOFFS_PATH_PATTERN =
  /^\/w\/([a-z0-9][a-z0-9-]{1,62})\/handoffs$/;
const WORKSPACE_CHANNEL_PATH_PATTERN =
  /^\/w\/([a-z0-9][a-z0-9-]{1,62})\/channels\/([a-z0-9][a-z0-9-]{0,62})$/;
const WORKSPACE_DM_PATH_PATTERN =
  /^\/w\/([a-z0-9][a-z0-9-]{1,62})\/dm\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const ENCODED_TRAVERSAL_PATTERN = /%(?:2f|5c|2e)/i;

function hasUnsafeControlOrBackslash(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f || code === 0x5c) {
      return true;
    }
  }
  return false;
}

export function sanitizeReturnUrl(raw: string | null | undefined): string {
  if (raw === null || raw === undefined) {
    return DEFAULT_AUTH_RETURN_PATH;
  }
  const trimmed = raw.trim();
  if (
    trimmed === "" ||
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    hasUnsafeControlOrBackslash(trimmed) ||
    ENCODED_TRAVERSAL_PATTERN.test(trimmed) ||
    trimmed.includes("..")
  ) {
    return DEFAULT_AUTH_RETURN_PATH;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed, "http://nech.local");
  } catch {
    return DEFAULT_AUTH_RETURN_PATH;
  }

  if (parsed.origin !== "http://nech.local") {
    return DEFAULT_AUTH_RETURN_PATH;
  }

  if (parsed.pathname === "/onboarding") {
    return "/onboarding";
  }

  if (parsed.pathname === "/invite/continue") {
    return "/invite/continue";
  }

  if (parsed.pathname === "/oauth/continue") {
    return "/oauth/continue";
  }

  if (WORKSPACE_CONNECTIONS_PATH_PATTERN.test(parsed.pathname)) {
    return parsed.pathname;
  }

  if (WORKSPACE_REQUESTS_PATH_PATTERN.test(parsed.pathname)) {
    const requestId = parsed.searchParams.get("requestId");
    if (requestId !== null && UUID_PATTERN.test(requestId)) {
      return `${parsed.pathname}?requestId=${encodeURIComponent(requestId.toLowerCase())}`;
    }
    return parsed.pathname;
  }

  if (WORKSPACE_ARTEFACTS_PATH_PATTERN.test(parsed.pathname)) {
    const artefactId = parsed.searchParams.get("artefactId");
    if (artefactId !== null && UUID_PATTERN.test(artefactId)) {
      return `${parsed.pathname}?artefactId=${encodeURIComponent(artefactId.toLowerCase())}`;
    }
    return parsed.pathname;
  }

  if (WORKSPACE_HANDOFFS_PATH_PATTERN.test(parsed.pathname)) {
    const handoffId = parsed.searchParams.get("handoffId");
    if (handoffId !== null && UUID_PATTERN.test(handoffId)) {
      return `${parsed.pathname}?handoffId=${encodeURIComponent(handoffId.toLowerCase())}`;
    }
    return parsed.pathname;
  }

  if (WORKSPACE_CHANNEL_PATH_PATTERN.test(parsed.pathname)) {
    return parsed.pathname;
  }

  const dmMatch = WORKSPACE_DM_PATH_PATTERN.exec(parsed.pathname);
  if (
    dmMatch !== null &&
    dmMatch[1] !== undefined &&
    dmMatch[2] !== undefined
  ) {
    return `/w/${dmMatch[1]}/dm/${dmMatch[2].toLowerCase()}`;
  }

  if (WORKSPACE_PATH_PATTERN.test(parsed.pathname)) {
    const channel = parsed.searchParams.get("channel");
    if (channel !== null && CHANNEL_SLUG_PATTERN.test(channel)) {
      return `${parsed.pathname}?channel=${encodeURIComponent(channel)}`;
    }
    return parsed.pathname;
  }

  return DEFAULT_AUTH_RETURN_PATH;
}
