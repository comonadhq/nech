export const DEFAULT_AUTH_RETURN_PATH = "/onboarding";

const WORKSPACE_PATH_PATTERN = /^\/w\/([a-z0-9][a-z0-9-]{1,62})$/;
const CHANNEL_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;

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
    hasUnsafeControlOrBackslash(trimmed)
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

  if (WORKSPACE_PATH_PATTERN.test(parsed.pathname)) {
    const channel = parsed.searchParams.get("channel");
    if (channel !== null && CHANNEL_SLUG_PATTERN.test(channel)) {
      return `${parsed.pathname}?channel=${encodeURIComponent(channel)}`;
    }
    return parsed.pathname;
  }

  return DEFAULT_AUTH_RETURN_PATH;
}
