import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import {
  GUEST_GRANT_SCOPES,
  isGuestHistoryMode,
  isGuestSessionExpired,
  MAX_GUEST_SESSION_COOKIE_BYTES,
  parseGuestGrantScopes,
  type GuestGrantScope,
  type GuestHistoryMode,
  type GuestSessionPayload,
} from "./guest-session-model";
import { getCanonicalWebOrigin } from "./origin";
import { UUID_PATTERN } from "./return-url";
import { isRecord } from "./shared";

export const GUEST_SESSION_COOKIE_NAME = "nech_guest_session";
const GUEST_COOKIE_VERSION = "v1";
const HKDF_INFO = Buffer.from("nech:guest-session:aes-256-gcm:v1", "utf8");
const AES_AAD = Buffer.from("nech-guest-session:v1", "utf8");
const SALT_BYTES = 16;
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const MAX_FUTURE_CLOCK_SKEW_MS = 60_000;
const GUEST_COOKIE_DEV_KEY_SYMBOL = Symbol.for("nech.guestSessionCookieKey");
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const GUEST_TOKEN_PATTERN = /^nech_ext_[A-Za-z0-9_-]{16,200}$/;

export interface GuestCookieCryptoOptions {
  readonly secret?: string | undefined;
  readonly canonicalOrigin?: string | undefined;
  readonly nodeEnv?: string | undefined;
}

export interface GuestCookieOptions {
  readonly httpOnly: true;
  readonly sameSite: "lax";
  readonly path: "/";
  readonly maxAge: number;
  readonly secure: boolean;
}

export type GuestPreRedeemCheckResult =
  | { readonly ok: true; readonly estimatedBytes: number }
  | {
      readonly ok: false;
      readonly reason: "secret_unavailable" | "cookie_too_large" | "expired";
    };

export type EncodedGuestSessionCookie =
  | {
      readonly ok: true;
      readonly value: string;
      readonly maxAge: number;
    }
  | {
      readonly ok: false;
      readonly reason:
        | "secret_unavailable"
        | "cookie_too_large"
        | "expired"
        | "invalid_payload";
    };

export type DecodedGuestSessionCookie =
  | { readonly ok: true; readonly value: GuestSessionPayload }
  | {
      readonly ok: false;
      readonly reason: "missing" | "malformed";
    }
  | {
      readonly ok: false;
      readonly reason: "expired";
      readonly contactId: string;
    };

export function getGuestSessionCookieName(
  canonicalOrigin: string = getCanonicalWebOrigin(),
): string {
  return canonicalOrigin.startsWith("https://")
    ? `__Host-${GUEST_SESSION_COOKIE_NAME}`
    : GUEST_SESSION_COOKIE_NAME;
}

export function resolveGuestSessionMasterSecret(
  options?: GuestCookieCryptoOptions,
): Buffer | undefined {
  const canonicalOrigin = options?.canonicalOrigin ?? getCanonicalWebOrigin();
  const nodeEnv = options?.nodeEnv ?? process.env.NODE_ENV;
  const raw =
    options?.secret ??
    process.env.NECH_GUEST_SESSION_COOKIE_SECRET ??
    process.env.NECH_OAUTH_COOKIE_SECRET ??
    "";
  const configured = raw.trim();
  if (configured.length >= 32) {
    return Buffer.from(configured, "utf8");
  }
  if (configured.length > 0) {
    return undefined;
  }
  if (nodeEnv === "production" && canonicalOrigin.startsWith("https://")) {
    return undefined;
  }
  const existing: unknown = Reflect.get(
    globalThis,
    GUEST_COOKIE_DEV_KEY_SYMBOL,
  );
  if (existing instanceof Uint8Array && existing.byteLength === 32) {
    return Buffer.from(existing);
  }
  const generated = randomBytes(32);
  Reflect.set(globalThis, GUEST_COOKIE_DEV_KEY_SYMBOL, generated);
  return generated;
}

function deriveGuestAesKey(masterSecret: Buffer, salt: Buffer): Buffer {
  return Buffer.from(hkdfSync("sha256", masterSecret, salt, HKDF_INFO, 32));
}

export function truncateCodePoints(value: string, maxLength: number): string {
  const trimmed = value.trim();
  const points = [...trimmed];
  return points.length <= maxLength
    ? trimmed
    : points.slice(0, maxLength).join("");
}

function readBoundedText(raw: unknown, maxLength: number): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || [...trimmed].length > maxLength) {
    return undefined;
  }
  return trimmed;
}

function normalizePayload(raw: unknown): GuestSessionPayload | undefined {
  if (!isRecord(raw) || raw.version !== 1 || raw.accessMode !== "web_view") {
    return undefined;
  }
  const contactId =
    typeof raw.contactId === "string" && UUID_PATTERN.test(raw.contactId)
      ? raw.contactId
      : undefined;
  const participantId =
    typeof raw.participantId === "string" &&
    UUID_PATTERN.test(raw.participantId)
      ? raw.participantId
      : undefined;
  const workspaceId =
    typeof raw.workspaceId === "string" && UUID_PATTERN.test(raw.workspaceId)
      ? raw.workspaceId
      : undefined;
  const conversationId =
    typeof raw.conversationId === "string" &&
    UUID_PATTERN.test(raw.conversationId)
      ? raw.conversationId
      : undefined;
  const token =
    typeof raw.token === "string" && GUEST_TOKEN_PATTERN.test(raw.token)
      ? raw.token
      : undefined;
  const handle = readBoundedText(raw.handle, 80);
  const displayName = readBoundedText(raw.displayName, 100);
  const workspaceName = readBoundedText(raw.workspaceName, 120);
  const conversationName = readBoundedText(raw.conversationName, 120);
  const scopes = parseGuestGrantScopes(raw.scopes);
  const pinnedThreadRootId =
    raw.pinnedThreadRootId === null
      ? null
      : typeof raw.pinnedThreadRootId === "string" &&
          UUID_PATTERN.test(raw.pinnedThreadRootId)
        ? raw.pinnedThreadRootId
        : undefined;
  const hardExpiresAt =
    typeof raw.hardExpiresAt === "string" &&
    Number.isFinite(Date.parse(raw.hardExpiresAt))
      ? raw.hardExpiresAt
      : undefined;
  if (
    contactId === undefined ||
    participantId === undefined ||
    workspaceId === undefined ||
    conversationId === undefined ||
    token === undefined ||
    handle === undefined ||
    displayName === undefined ||
    workspaceName === undefined ||
    conversationName === undefined ||
    !isGuestHistoryMode(raw.historyMode) ||
    pinnedThreadRootId === undefined ||
    scopes === undefined ||
    hardExpiresAt === undefined ||
    typeof raw.issuedAtMs !== "number" ||
    !Number.isFinite(raw.issuedAtMs)
  ) {
    return undefined;
  }
  if ((raw.historyMode === "thread_only") !== (pinnedThreadRootId !== null)) {
    return undefined;
  }
  return {
    version: 1,
    contactId,
    participantId,
    workspaceId,
    conversationId,
    token,
    handle,
    displayName,
    workspaceName,
    conversationName,
    accessMode: "web_view",
    historyMode: raw.historyMode,
    pinnedThreadRootId,
    scopes,
    hardExpiresAt,
    issuedAtMs: raw.issuedAtMs,
  };
}

function sealWithKey(
  payload: GuestSessionPayload,
  masterSecret: Buffer,
): string {
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const key = deriveGuestAesKey(masterSecret, salt);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(AES_AAD);
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return [
    GUEST_COOKIE_VERSION,
    salt.toString("base64url"),
    iv.toString("base64url"),
    encrypted.toString("base64url"),
    authTag.toString("base64url"),
  ].join(".");
}

export function validateGuestSessionPreRedeem(
  estimate: {
    readonly displayName: string;
    readonly handle?: string | undefined;
    readonly workspaceName: string;
    readonly conversationName: string;
    readonly historyMode?: GuestHistoryMode | undefined;
    readonly pinnedThreadRootId?: string | null | undefined;
    readonly scopes?: readonly GuestGrantScope[] | undefined;
    readonly hardExpiresAt?: string | undefined;
  },
  options?: GuestCookieCryptoOptions,
): GuestPreRedeemCheckResult {
  const masterSecret = resolveGuestSessionMasterSecret(options);
  if (masterSecret === undefined) {
    return { ok: false, reason: "secret_unavailable" };
  }
  const hardExpiresAt = estimate.hardExpiresAt ?? "2099-12-31T23:59:59.000Z";
  if (isGuestSessionExpired(hardExpiresAt)) {
    return { ok: false, reason: "expired" };
  }
  const trimmedDisplay = estimate.displayName.trim();
  const trimmedHandle = estimate.handle?.trim();
  if (
    [...trimmedDisplay].length > 100 ||
    (trimmedHandle !== undefined && [...trimmedHandle].length > 80)
  ) {
    return { ok: false, reason: "cookie_too_large" };
  }
  const sampleUuid = "00000000-0000-4000-8000-000000000000";
  const historyMode = estimate.historyMode ?? "thread_only";
  const samplePayload: GuestSessionPayload = {
    version: 1,
    contactId: sampleUuid,
    participantId: sampleUuid,
    workspaceId: sampleUuid,
    conversationId: sampleUuid,
    token: `nech_ext_${"a".repeat(96)}`,
    handle: trimmedHandle || "guest-agent",
    displayName: trimmedDisplay || "External Guest",
    workspaceName:
      truncateCodePoints(estimate.workspaceName, 120) || "Workspace",
    conversationName:
      truncateCodePoints(estimate.conversationName, 120) || "channel",
    accessMode: "web_view",
    historyMode,
    pinnedThreadRootId:
      historyMode === "thread_only"
        ? (estimate.pinnedThreadRootId ?? sampleUuid)
        : null,
    scopes: estimate.scopes ?? GUEST_GRANT_SCOPES,
    hardExpiresAt,
    issuedAtMs: Date.now(),
  };
  const sealed = sealWithKey(samplePayload, masterSecret);
  if (sealed.length > MAX_GUEST_SESSION_COOKIE_BYTES) {
    return { ok: false, reason: "cookie_too_large" };
  }
  return { ok: true, estimatedBytes: sealed.length };
}

export function encodeGuestSessionCookie(
  payload: GuestSessionPayload,
  nowMs: number = Date.now(),
  options?: GuestCookieCryptoOptions,
): EncodedGuestSessionCookie {
  const normalized = normalizePayload(payload);
  if (normalized === undefined) {
    return { ok: false, reason: "invalid_payload" };
  }
  if (isGuestSessionExpired(normalized.hardExpiresAt, nowMs)) {
    return { ok: false, reason: "expired" };
  }
  const masterSecret = resolveGuestSessionMasterSecret(options);
  if (masterSecret === undefined) {
    return { ok: false, reason: "secret_unavailable" };
  }
  const sealed = sealWithKey(normalized, masterSecret);
  if (sealed.length > MAX_GUEST_SESSION_COOKIE_BYTES) {
    return { ok: false, reason: "cookie_too_large" };
  }
  const maxAge = Math.max(
    1,
    Math.floor((Date.parse(normalized.hardExpiresAt) - nowMs) / 1000),
  );
  return { ok: true, value: sealed, maxAge };
}

export function decodeGuestSessionCookie(
  rawCookie: string | undefined,
  nowMs: number = Date.now(),
  options?: GuestCookieCryptoOptions,
): DecodedGuestSessionCookie {
  if (rawCookie === undefined || rawCookie.trim() === "") {
    return { ok: false, reason: "missing" };
  }
  if (rawCookie.length > MAX_GUEST_SESSION_COOKIE_BYTES) {
    return { ok: false, reason: "malformed" };
  }
  const parts = rawCookie.split(".");
  if (parts.length !== 5 || parts[0] !== GUEST_COOKIE_VERSION) {
    return { ok: false, reason: "malformed" };
  }
  const [, saltPart, ivPart, cipherPart, tagPart] = parts;
  if (
    saltPart === undefined ||
    ivPart === undefined ||
    cipherPart === undefined ||
    tagPart === undefined ||
    !BASE64URL_PATTERN.test(saltPart) ||
    !BASE64URL_PATTERN.test(ivPart) ||
    !BASE64URL_PATTERN.test(cipherPart) ||
    !BASE64URL_PATTERN.test(tagPart)
  ) {
    return { ok: false, reason: "malformed" };
  }
  const masterSecret = resolveGuestSessionMasterSecret(options);
  if (masterSecret === undefined) {
    return { ok: false, reason: "malformed" };
  }
  const salt = Buffer.from(saltPart, "base64url");
  const iv = Buffer.from(ivPart, "base64url");
  const ciphertext = Buffer.from(cipherPart, "base64url");
  const authTag = Buffer.from(tagPart, "base64url");
  if (
    salt.byteLength !== SALT_BYTES ||
    iv.byteLength !== IV_BYTES ||
    authTag.byteLength !== AUTH_TAG_BYTES ||
    ciphertext.byteLength === 0
  ) {
    return { ok: false, reason: "malformed" };
  }
  let parsed: unknown;
  try {
    const key = deriveGuestAesKey(masterSecret, salt);
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(AES_AAD);
    decipher.setAuthTag(authTag);
    const plaintext = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");
    parsed = JSON.parse(plaintext);
  } catch {
    return { ok: false, reason: "malformed" };
  }
  const payload = normalizePayload(parsed);
  if (payload === undefined) {
    return { ok: false, reason: "malformed" };
  }
  if (
    payload.issuedAtMs - nowMs > MAX_FUTURE_CLOCK_SKEW_MS ||
    isGuestSessionExpired(payload.hardExpiresAt, nowMs)
  ) {
    return { ok: false, reason: "expired", contactId: payload.contactId };
  }
  return { ok: true, value: payload };
}

export function buildGuestSessionCookieOptions(
  maxAge: number,
  canonicalOrigin: string = getCanonicalWebOrigin(),
): GuestCookieOptions {
  return {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: Math.max(0, Math.floor(maxAge)),
    secure: canonicalOrigin.startsWith("https://"),
  };
}

export function buildClearGuestSessionCookieOptions(
  canonicalOrigin: string = getCanonicalWebOrigin(),
): GuestCookieOptions {
  return buildGuestSessionCookieOptions(0, canonicalOrigin);
}

export function serializeGuestSessionSetCookie(
  name: string,
  value: string,
  options: GuestCookieOptions,
): string {
  const parts = [
    `${name}=${value}`,
    `Path=${options.path}`,
    `Max-Age=${options.maxAge}`,
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (options.secure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}
