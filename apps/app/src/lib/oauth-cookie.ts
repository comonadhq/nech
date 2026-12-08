import { getCanonicalWebOrigin, NO_STORE_HEADERS } from "./origin";
import { isRecord } from "./shared";

export const PENDING_OAUTH_COOKIE_NAME = "nech_pending_oauth";
export const PENDING_OAUTH_MAX_AGE_SECONDS = 600;
const MAX_PENDING_OAUTH_COOKIE_BYTES = 3500;
const MAX_FUTURE_CLOCK_SKEW_MS = 60_000;

export const OAUTH_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  ...NO_STORE_HEADERS,
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
};

export interface PendingOAuthRequestParams {
  readonly client_id: string;
  readonly redirect_uri: string;
  readonly response_type: string;
  readonly code_challenge: string;
  readonly code_challenge_method: string;
  readonly scope?: string | undefined;
  readonly resource?: string | undefined;
  readonly state?: string | undefined;
}

export interface PendingOAuthCookiePayload extends PendingOAuthRequestParams {
  readonly issuedAtMs: number;
}

export type DecodedPendingOAuthCookie =
  | { readonly ok: true; readonly value: PendingOAuthCookiePayload }
  | {
      readonly ok: false;
      readonly reason: "missing" | "malformed" | "expired";
    };

function readOptionalBoundedString(
  raw: unknown,
  maxLength: number,
):
  | { readonly ok: true; readonly value: string | undefined }
  | { readonly ok: false } {
  if (raw === undefined) {
    return { ok: true, value: undefined };
  }
  if (typeof raw !== "string" || raw.length > maxLength) {
    return { ok: false };
  }
  return { ok: true, value: raw };
}

function readRequiredBoundedString(
  raw: unknown,
  maxLength: number,
): string | undefined {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > maxLength) {
    return undefined;
  }
  return raw;
}

export function encodePendingOAuthCookie(
  payload: PendingOAuthCookiePayload,
): string | undefined {
  const json = JSON.stringify(payload);
  const encoded = Buffer.from(json, "utf8").toString("base64url");
  if (encoded.length > MAX_PENDING_OAUTH_COOKIE_BYTES) {
    return undefined;
  }
  return encoded;
}

export function decodePendingOAuthCookie(
  rawCookie: string | undefined,
  nowMs: number = Date.now(),
): DecodedPendingOAuthCookie {
  if (rawCookie === undefined || rawCookie.trim() === "") {
    return { ok: false, reason: "missing" };
  }
  if (
    rawCookie.length > MAX_PENDING_OAUTH_COOKIE_BYTES ||
    !/^[A-Za-z0-9_-]+$/.test(rawCookie)
  ) {
    return { ok: false, reason: "malformed" };
  }
  let parsed: unknown;
  try {
    const decoded = Buffer.from(rawCookie, "base64url").toString("utf8");
    parsed = JSON.parse(decoded);
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (!isRecord(parsed)) {
    return { ok: false, reason: "malformed" };
  }
  const clientId = readRequiredBoundedString(parsed.client_id, 128);
  const redirectUri = readRequiredBoundedString(parsed.redirect_uri, 2048);
  const responseType = readRequiredBoundedString(parsed.response_type, 64);
  const codeChallenge = readRequiredBoundedString(parsed.code_challenge, 256);
  const codeChallengeMethod = readRequiredBoundedString(
    parsed.code_challenge_method,
    32,
  );
  const scope = readOptionalBoundedString(parsed.scope, 512);
  const resource = readOptionalBoundedString(parsed.resource, 2048);
  const state = readOptionalBoundedString(parsed.state, 1024);
  if (
    clientId === undefined ||
    redirectUri === undefined ||
    responseType === undefined ||
    codeChallenge === undefined ||
    codeChallengeMethod === undefined ||
    !scope.ok ||
    !resource.ok ||
    !state.ok ||
    typeof parsed.issuedAtMs !== "number" ||
    !Number.isFinite(parsed.issuedAtMs)
  ) {
    return { ok: false, reason: "malformed" };
  }

  const ageMs = nowMs - parsed.issuedAtMs;
  if (
    ageMs < -MAX_FUTURE_CLOCK_SKEW_MS ||
    ageMs > PENDING_OAUTH_MAX_AGE_SECONDS * 1000
  ) {
    return { ok: false, reason: "expired" };
  }

  return {
    ok: true,
    value: {
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: responseType,
      code_challenge: codeChallenge,
      code_challenge_method: codeChallengeMethod,
      ...(scope.value !== undefined ? { scope: scope.value } : {}),
      ...(resource.value !== undefined ? { resource: resource.value } : {}),
      ...(state.value !== undefined ? { state: state.value } : {}),
      issuedAtMs: parsed.issuedAtMs,
    },
  };
}

export function buildPendingOAuthCookieOptions(
  canonicalOrigin: string = getCanonicalWebOrigin(),
) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    maxAge: PENDING_OAUTH_MAX_AGE_SECONDS,
    secure: canonicalOrigin.startsWith("https://"),
  };
}

export function buildClearPendingOAuthCookieOptions(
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
