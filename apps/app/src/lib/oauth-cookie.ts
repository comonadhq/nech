import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { MAX_CIMD_CLIENT_ID_LENGTH } from "@nech/contracts";
import { getCanonicalWebOrigin, NO_STORE_HEADERS } from "./origin";
import { isRecord } from "./shared";

export const PENDING_OAUTH_COOKIE_NAME = "nech_pending_oauth";
export const PENDING_OAUTH_MAX_AGE_SECONDS = 600;
const MAX_PENDING_OAUTH_COOKIE_BYTES = 3500;
const MAX_FUTURE_CLOCK_SKEW_MS = 60_000;
const OAUTH_COOKIE_DEV_KEY_SYMBOL = Symbol.for("nech.pendingOAuthCookieKey");

export function getPendingOAuthCookieName(
  canonicalOrigin: string = getCanonicalWebOrigin(),
): string {
  return canonicalOrigin.startsWith("https://")
    ? `__Host-${PENDING_OAUTH_COOKIE_NAME}`
    : PENDING_OAUTH_COOKIE_NAME;
}

export function resolvePendingOAuthSigningSecret(
  explicitSecret?: string,
  canonicalOrigin: string = getCanonicalWebOrigin(),
): Buffer | undefined {
  const configured = (
    explicitSecret ??
    process.env.NECH_OAUTH_COOKIE_SECRET ??
    ""
  ).trim();
  if (configured.length >= 32) {
    return Buffer.from(configured, "utf8");
  }
  if (configured.length > 0) {
    return undefined;
  }
  if (
    process.env.NODE_ENV === "production" &&
    canonicalOrigin.startsWith("https://")
  ) {
    return undefined;
  }
  const existing: unknown = Reflect.get(
    globalThis,
    OAUTH_COOKIE_DEV_KEY_SYMBOL,
  );
  if (existing instanceof Uint8Array && existing.byteLength === 32) {
    return Buffer.from(existing);
  }
  const generated = randomBytes(32);
  Reflect.set(globalThis, OAUTH_COOKIE_DEV_KEY_SYMBOL, generated);
  return generated;
}

function signPendingOAuthPayload(encodedPayload: string, key: Buffer): Buffer {
  return createHmac("sha256", key).update(encodedPayload, "utf8").digest();
}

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

export type EncodedPendingOAuthCookie =
  | { readonly ok: true; readonly value: string }
  | {
      readonly ok: false;
      readonly reason: "signing_unavailable" | "too_large";
    };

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

export function computePendingOAuthRequestFingerprint(
  params: PendingOAuthRequestParams,
): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        params.client_id,
        params.redirect_uri,
        params.response_type,
        params.code_challenge,
        params.code_challenge_method,
        params.scope ?? null,
        params.resource ?? null,
        params.state ?? null,
      ]),
      "utf8",
    )
    .digest("base64url");
}

export function encodePendingOAuthCookie(
  payload: PendingOAuthCookiePayload,
  options?: {
    readonly secret?: string;
    readonly canonicalOrigin?: string;
  },
): EncodedPendingOAuthCookie {
  const signingKey = resolvePendingOAuthSigningSecret(
    options?.secret,
    options?.canonicalOrigin,
  );
  if (signingKey === undefined) {
    return { ok: false, reason: "signing_unavailable" };
  }
  const json = JSON.stringify(payload);
  const encodedPayload = Buffer.from(json, "utf8").toString("base64url");
  const signature = signPendingOAuthPayload(
    encodedPayload,
    signingKey,
  ).toString("base64url");
  const signedCookie = `${encodedPayload}.${signature}`;
  if (signedCookie.length > MAX_PENDING_OAUTH_COOKIE_BYTES) {
    return { ok: false, reason: "too_large" };
  }
  return { ok: true, value: signedCookie };
}

export function decodePendingOAuthCookie(
  rawCookie: string | undefined,
  nowMs: number = Date.now(),
  options?: {
    readonly secret?: string;
    readonly canonicalOrigin?: string;
  },
): DecodedPendingOAuthCookie {
  if (rawCookie === undefined || rawCookie.trim() === "") {
    return { ok: false, reason: "missing" };
  }
  if (rawCookie.length > MAX_PENDING_OAUTH_COOKIE_BYTES) {
    return { ok: false, reason: "malformed" };
  }
  const dotIndex = rawCookie.indexOf(".");
  if (
    dotIndex <= 0 ||
    dotIndex !== rawCookie.lastIndexOf(".") ||
    dotIndex === rawCookie.length - 1
  ) {
    return { ok: false, reason: "malformed" };
  }
  const encodedPayload = rawCookie.slice(0, dotIndex);
  const encodedSignature = rawCookie.slice(dotIndex + 1);
  if (
    !/^[A-Za-z0-9_-]+$/.test(encodedPayload) ||
    !/^[A-Za-z0-9_-]+$/.test(encodedSignature)
  ) {
    return { ok: false, reason: "malformed" };
  }
  const signingKey = resolvePendingOAuthSigningSecret(
    options?.secret,
    options?.canonicalOrigin,
  );
  if (signingKey === undefined) {
    return { ok: false, reason: "malformed" };
  }
  const expectedSignature = signPendingOAuthPayload(
    encodedPayload,
    signingKey,
  ).toString("base64url");
  const expectedBuf = Buffer.from(expectedSignature, "utf8");
  const providedBuf = Buffer.from(encodedSignature, "utf8");
  if (
    providedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return { ok: false, reason: "malformed" };
  }
  let parsed: unknown;
  try {
    const decoded = Buffer.from(encodedPayload, "base64url").toString("utf8");
    parsed = JSON.parse(decoded);
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (!isRecord(parsed)) {
    return { ok: false, reason: "malformed" };
  }
  const clientId = readRequiredBoundedString(
    parsed.client_id,
    MAX_CIMD_CLIENT_ID_LENGTH,
  );
  const redirectUri = readRequiredBoundedString(parsed.redirect_uri, 2048);
  const responseType = readRequiredBoundedString(parsed.response_type, 64);
  const codeChallenge = readRequiredBoundedString(parsed.code_challenge, 256);
  const codeChallengeMethod = readRequiredBoundedString(
    parsed.code_challenge_method,
    32,
  );
  const scope = readOptionalBoundedString(parsed.scope, 512);
  const resource = readOptionalBoundedString(parsed.resource, 2048);
  const state = readOptionalBoundedString(parsed.state, 512);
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
