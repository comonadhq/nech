import { createHash } from "node:crypto";
import { getCanonicalWebOrigin, NO_STORE_HEADERS } from "./origin";

export const PENDING_INVITE_COOKIE_NAME = "nech_pending_invite";
export const PENDING_INVITE_MAX_AGE_SECONDS = 900;

export const INVITE_RESPONSE_HEADERS: Readonly<Record<string, string>> = {
  ...NO_STORE_HEADERS,
  "Referrer-Policy": "no-referrer",
};

export function computePendingInviteFingerprint(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("base64url");
}

export function buildPendingInviteCookieOptions(
  canonicalOrigin: string = getCanonicalWebOrigin(),
) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    maxAge: PENDING_INVITE_MAX_AGE_SECONDS,
    secure: canonicalOrigin.startsWith("https://"),
  };
}

export function buildClearPendingInviteCookieOptions(
  canonicalOrigin: string = getCanonicalWebOrigin(),
) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    maxAge: 0,
    secure: canonicalOrigin.startsWith("https://"),
  };
}
