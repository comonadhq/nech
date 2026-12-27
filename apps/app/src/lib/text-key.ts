import {
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { resolveAppCookieSecret } from "./oauth-cookie";
import { getCanonicalWebOrigin } from "./origin";
import { isRecord } from "./shared";

const COOKIE_LABEL = "nech:typed-text:cookie:v1";
const KEY_LABEL = "nech:typed-text:key:v1";
const SEED_LABEL = "nech:typed-text:seed:v1";
const VERSION = "v1";
const DAY_MS = 86_400_000;
const SAME_SESSION_MS = 30 * DAY_MS;
const NEW_SESSION_MS = 3 * DAY_MS;
const MAX_COOKIE_LENGTH = 600;

export interface TextKeyCookie {
  readonly seed: string;
  readonly bornMs: number;
  readonly seenMs: number;
  readonly personId: string;
  readonly sessionId: string;
}

export interface TextKeyRequest {
  readonly cookie: string | undefined;
  readonly signedOut: string | undefined;
  readonly personId: string;
  readonly sessionId: string;
  readonly nowMs: number;
  readonly secret?: Buffer | undefined;
}

export interface TextKey {
  readonly key: string;
  readonly cookie: string;
  readonly isNew: boolean;
}

const nameOf = (name: string, origin: string): string =>
  origin.startsWith("https://") ? `__Host-${name}` : name;

export const textKeyCookieName = (
  origin: string = getCanonicalWebOrigin(),
): string => nameOf("nech_text_key", origin);

export const textSignOutCookieName = (
  origin: string = getCanonicalWebOrigin(),
): string => nameOf("nech_text_out", origin);

export const textCookieOptions = (
  maxAgeMs: number = SAME_SESSION_MS,
  origin: string = getCanonicalWebOrigin(),
) => ({
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
  maxAge: maxAgeMs / 1000,
  secure: origin.startsWith("https://"),
});

const derive = (secret: Buffer, salt: Buffer, label: string): Buffer =>
  Buffer.from(hkdfSync("sha256", secret, salt, label, 32));

const sign = (secret: Buffer, payload: string): string =>
  createHmac("sha256", derive(secret, Buffer.alloc(0), COOKIE_LABEL))
    .update(payload, "utf8")
    .digest("base64url");

const isSame = (one: string, other: string): boolean => {
  const [left, right] = [Buffer.from(one), Buffer.from(other)];
  return left.length === right.length && timingSafeEqual(left, right);
};

function write(secret: Buffer, cookie: TextKeyCookie): string {
  const payload = `${VERSION}.${Buffer.from(JSON.stringify(cookie), "utf8").toString("base64url")}`;
  return `${payload}.${sign(secret, payload)}`;
}

function parse(json: string): TextKeyCookie | null {
  try {
    const value: unknown = JSON.parse(json);
    if (!isRecord(value)) return null;
    const { seed, bornMs, seenMs, personId, sessionId } = value;
    return typeof seed === "string" &&
      typeof bornMs === "number" &&
      typeof seenMs === "number" &&
      typeof personId === "string" &&
      typeof sessionId === "string"
      ? { seed, bornMs, seenMs, personId, sessionId }
      : null;
  } catch {
    return null;
  }
}

function open(secret: Buffer, raw: string | undefined): TextKeyCookie | null {
  if (raw === undefined || raw.length > MAX_COOKIE_LENGTH) return null;
  const [version, body, signature, ...rest] = raw.split(".");
  if (
    version !== VERSION ||
    body === undefined ||
    signature === undefined ||
    rest.length > 0 ||
    !isSame(signature, sign(secret, `${version}.${body}`))
  )
    return null;
  return parse(Buffer.from(body, "base64url").toString("utf8"));
}

const signOutMs = (raw: string | undefined): number =>
  raw !== undefined && /^\d{1,15}$/u.test(raw) ? Number(raw) : 0;

function findCounting(
  secret: Buffer,
  { cookie, signedOut, personId, sessionId, nowMs }: TextKeyRequest,
): TextKeyCookie | null {
  const known = open(secret, cookie);
  if (known === null || known.personId !== personId) return null;
  if (known.bornMs <= signOutMs(signedOut)) return null;
  const limitMs =
    known.sessionId === sessionId ? SAME_SESSION_MS : NEW_SESSION_MS;
  return nowMs - known.seenMs <= limitMs ? known : null;
}

export const deriveTextKey = (
  secret: Buffer,
  { seed, personId }: Pick<TextKeyCookie, "seed" | "personId">,
): string =>
  derive(
    secret,
    Buffer.from(seed, "base64url"),
    `${KEY_LABEL}:${personId}`,
  ).toString("base64url");

function makeSeed(
  secret: Buffer,
  { signedOut, personId, sessionId, nowMs }: TextKeyRequest,
): string {
  if (sessionId === "") return randomBytes(32).toString("base64url");
  const day = Math.floor(nowMs / DAY_MS);
  return createHmac("sha256", derive(secret, Buffer.alloc(0), SEED_LABEL))
    .update(
      JSON.stringify([personId, sessionId, signOutMs(signedOut), day]),
      "utf8",
    )
    .digest("base64url");
}

export function readTextKey(request: TextKeyRequest): string | null {
  const secret = request.secret ?? resolveAppCookieSecret();
  if (secret === undefined) return null;
  const known = findCounting(secret, request);
  return known === null ? null : deriveTextKey(secret, known);
}

export function renewTextKey(request: TextKeyRequest): TextKey | null {
  const secret = request.secret ?? resolveAppCookieSecret();
  if (secret === undefined) return null;
  const { signedOut, personId, sessionId, nowMs } = request;
  const known = findCounting(secret, request);
  const next: TextKeyCookie = {
    seed: known?.seed ?? makeSeed(secret, request),
    bornMs: known?.bornMs ?? Math.max(nowMs, signOutMs(signedOut) + 1),
    seenMs: nowMs,
    personId,
    sessionId,
  };
  return {
    key: deriveTextKey(secret, next),
    cookie: write(secret, next),
    isNew: known === null,
  };
}

export function readSessionId(accessToken: string): string {
  const [, body = ""] = accessToken.split(".");
  try {
    const claims: unknown = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8"),
    );
    return isRecord(claims) && typeof claims.session_id === "string"
      ? claims.session_id
      : "";
  } catch {
    return "";
  }
}

export const hasTextSecret = (): boolean =>
  resolveAppCookieSecret() !== undefined;
