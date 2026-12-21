import {
  PARTICIPANT_SCOPES,
  parseOAuthClientId,
  type OAuthClientId,
  type ParticipantScope,
} from "@nech/auth";
import {
  CLIENT_METADATA_URI_FIELDS,
  validateCimdClientIdUri,
  validateClientMetadataUri,
  type ClientMetadataUriField,
} from "@nech/contracts";
import {
  OAUTH_MAX_REDIRECT_URIS,
  parseOAuthScopeString,
  validateOAuthRedirectUri,
} from "./oauth";

export const CIMD_DEFAULT_CACHE_TTL_SECONDS = 300;
export const CIMD_MAX_CACHE_TTL_SECONDS = 86_400;
export const CIMD_MAX_REUSABLE_MAX_AGE_SECONDS = 2_147_483_647;
export const CIMD_MAX_RESPONSE_BYTES = 16_384;
export const CIMD_FETCH_TIMEOUT_MS = 5_000;
export const CIMD_DNS_TIMEOUT_MS = 2_000;
export const CIMD_RATE_LIMIT_MAX_REQUESTS = 20;
export const CIMD_RATE_LIMIT_WINDOW_MS = 60_000;
export const CIMD_MAX_ETAG_LENGTH = 512;
export const CIMD_MAX_LAST_MODIFIED_LENGTH = 128;

export type CimdCacheMode = "cacheable" | "revalidate" | "no_store";

export type CimdCacheFreshnessSource =
  "max_age" | "revalidate_directive" | "expires" | "default" | "no_store";

export interface CimdClientState {
  readonly clientIdKind: "dcr" | "cimd";
  readonly cacheMode: CimdCacheMode | null;
  readonly revoked: boolean;
  readonly hasValidators: boolean;
}

export type OAuthClientIdentifier =
  | { readonly kind: "dcr"; readonly clientId: OAuthClientId }
  | {
      readonly kind: "cimd";
      readonly clientIdUri: string;
      readonly hostname: string;
    };

export type OAuthClientIdentifierResult =
  | { readonly ok: true; readonly value: OAuthClientIdentifier }
  | { readonly ok: false; readonly reason: string };

export interface CimdDocumentValidationInput {
  readonly document: unknown;
  readonly expectedClientIdUri: string;
}

export interface ValidatedCimdMetadata {
  readonly clientIdUri: string;
  readonly hostname: string;
  readonly clientName: string;
  readonly redirectUris: readonly string[];
  readonly grantTypes: readonly ("authorization_code" | "refresh_token")[];
  readonly responseTypes: readonly ["code"];
  readonly tokenEndpointAuthMethod: "none";
  readonly scopes: readonly ParticipantScope[];
  readonly logoUri: string | null;
  readonly clientUri: string | null;
  readonly policyUri: string | null;
  readonly tosUri: string | null;
}

export type CimdDocumentValidationResult =
  | { readonly ok: true; readonly value: ValidatedCimdMetadata }
  | { readonly ok: false; readonly reason: string };

export type CimdPreviousCachePolicy =
  | {
      readonly kind: "max_age";
      readonly maxAgeSeconds: number;
      readonly etag: string | null;
      readonly lastModified: string | null;
    }
  | {
      readonly kind: "expires";
      readonly expiresAt: Date;
      readonly etag: string | null;
      readonly lastModified: string | null;
    }
  | {
      readonly kind: "default";
      readonly etag: string | null;
      readonly lastModified: string | null;
    }
  | {
      readonly kind: "revalidate";
      readonly etag: string | null;
      readonly lastModified: string | null;
    }
  | {
      readonly kind: "no_store";
    };

export interface CimdCacheHeaderInput {
  readonly headers: Readonly<Record<string, string>>;
  readonly nowMs: number;
  readonly requestTimeMs?: number | undefined;
  readonly previousPolicy?: CimdPreviousCachePolicy | undefined;
}

export interface CimdCacheExpiry {
  readonly mode: CimdCacheMode;
  readonly freshnessSource: CimdCacheFreshnessSource;
  readonly ttlSeconds: number;
  readonly reusableMaxAgeSeconds: number | null;
  readonly cachedAt: Date;
  readonly expiresAt: Date;
  readonly etag: string | null;
  readonly lastModified: string | null;
}

export interface CimdStoredCacheSnapshot {
  readonly revokedAt: Date | null;
  readonly metadataCacheMode: CimdCacheMode | null;
  readonly metadataEtag: string | null;
  readonly metadataLastModified: string | null;
  readonly metadataExpiresAt: Date | null;
}

export type CimdLookupAction =
  | { readonly kind: "revoked" }
  | { readonly kind: "fresh" }
  | {
      readonly kind: "fetch";
      readonly allowNotModified: boolean;
      readonly ifNoneMatch: string | null;
      readonly ifModifiedSince: string | null;
    };

const NON_NEGATIVE_INT_PATTERN = /^\d+$/;

function isPlainRecord(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      return true;
    }
  }
  return false;
}

function sanitizeHeaderValidator(
  raw: string | undefined,
  maxLength: number,
): string | null {
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > maxLength ||
    hasControlChars(trimmed)
  ) {
    return null;
  }
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code < 0x20 || code >= 0x7f) {
      return null;
    }
  }
  return trimmed;
}

export function formatOAuthClientIdentifier(
  identifier: OAuthClientIdentifier,
): string {
  switch (identifier.kind) {
    case "dcr":
      return identifier.clientId;
    case "cimd":
      return identifier.clientIdUri;
    default: {
      const unhandled: never = identifier;
      return unhandled;
    }
  }
}

export function parseOAuthClientIdentifier(
  raw: string,
): OAuthClientIdentifierResult {
  if (raw.length === 0) {
    return { ok: false, reason: "client_id is required" };
  }
  if (
    raw.startsWith("https://") ||
    raw.startsWith("http://") ||
    raw.includes("://")
  ) {
    const checked = validateCimdClientIdUri(raw);
    if (!checked.ok) {
      return { ok: false, reason: checked.reason };
    }
    return {
      ok: true,
      value: {
        kind: "cimd",
        clientIdUri: checked.uri,
        hostname: checked.hostname,
      },
    };
  }
  const parsed = parseOAuthClientId(raw);
  if (!parsed.ok) {
    return { ok: false, reason: "malformed client_id" };
  }
  return {
    ok: true,
    value: {
      kind: "dcr",
      clientId: parsed.value,
    },
  };
}

export function validateCimdMetadataDocument(
  input: CimdDocumentValidationInput,
): CimdDocumentValidationResult {
  const reject = (reason: string): CimdDocumentValidationResult => ({
    ok: false,
    reason,
  });

  const uriCheck = validateCimdClientIdUri(input.expectedClientIdUri);
  if (!uriCheck.ok) {
    return reject(uriCheck.reason);
  }
  if (!isPlainRecord(input.document)) {
    return reject("CIMD document must be a JSON object");
  }
  const doc = input.document;

  if (
    typeof doc.client_id !== "string" ||
    doc.client_id !== input.expectedClientIdUri
  ) {
    return reject("CIMD document client_id must exactly match the fetched URL");
  }

  if ("client_secret" in doc && doc.client_secret !== undefined) {
    return reject("CIMD document must not include client_secret");
  }

  if (doc.token_endpoint_auth_method !== undefined) {
    if (doc.token_endpoint_auth_method !== "none") {
      return reject(
        'CIMD document token_endpoint_auth_method must be "none" or omitted',
      );
    }
  }

  if (typeof doc.client_name !== "string") {
    return reject("CIMD document client_name must be a string");
  }
  const clientName = doc.client_name.trim();
  if (
    clientName.length < 1 ||
    clientName.length > 120 ||
    hasControlChars(clientName)
  ) {
    return reject(
      "CIMD document client_name must be 1 to 120 non-control characters",
    );
  }

  if (!Array.isArray(doc.redirect_uris) || doc.redirect_uris.length === 0) {
    return reject(
      "CIMD document redirect_uris must be a non-empty array of strings",
    );
  }
  if (doc.redirect_uris.length > OAUTH_MAX_REDIRECT_URIS) {
    return reject(
      `CIMD document redirect_uris exceeds limit of ${OAUTH_MAX_REDIRECT_URIS}`,
    );
  }
  const uniqueRedirects: string[] = [];
  for (const rawRedirect of doc.redirect_uris) {
    if (typeof rawRedirect !== "string") {
      return reject("CIMD document redirect_uris entries must be strings");
    }
    const checked = validateOAuthRedirectUri(rawRedirect);
    if (!checked.ok) {
      return reject(checked.error.reason);
    }
    if (uniqueRedirects.includes(checked.value.redirectUri)) {
      return reject("CIMD document redirect_uris contains duplicate entry");
    }
    uniqueRedirects.push(checked.value.redirectUri);
  }

  let grantTypes: ("authorization_code" | "refresh_token")[] = [
    "authorization_code",
    "refresh_token",
  ];
  if (doc.grant_types !== undefined) {
    if (!Array.isArray(doc.grant_types) || doc.grant_types.length === 0) {
      return reject(
        "CIMD document grant_types must be a non-empty array when provided",
      );
    }
    const parsedGrants: ("authorization_code" | "refresh_token")[] = [];
    for (const rawGrant of doc.grant_types) {
      if (rawGrant !== "authorization_code" && rawGrant !== "refresh_token") {
        return reject("CIMD document contains unsupported grant_type");
      }
      if (parsedGrants.includes(rawGrant)) {
        return reject("CIMD document grant_types contains duplicate entry");
      }
      parsedGrants.push(rawGrant);
    }
    if (!parsedGrants.includes("authorization_code")) {
      return reject(
        'CIMD document grant_types must include "authorization_code"',
      );
    }
    grantTypes = parsedGrants;
  }

  if (doc.response_types !== undefined) {
    if (
      !Array.isArray(doc.response_types) ||
      doc.response_types.length !== 1 ||
      doc.response_types[0] !== "code"
    ) {
      return reject('CIMD document response_types must be ["code"]');
    }
  }

  let scopes: readonly ParticipantScope[] = [...PARTICIPANT_SCOPES];
  if (doc.scope !== undefined) {
    if (typeof doc.scope !== "string") {
      return reject("CIMD document scope must be a string when provided");
    }
    const parsedScopes = parseOAuthScopeString(doc.scope, PARTICIPANT_SCOPES);
    if (!parsedScopes.ok) {
      return reject(parsedScopes.error.reason);
    }
    scopes = parsedScopes.value;
  }

  const optionalUris: Record<ClientMetadataUriField, string | null> = {
    logo_uri: null,
    client_uri: null,
    policy_uri: null,
    tos_uri: null,
  };
  for (const field of CLIENT_METADATA_URI_FIELDS) {
    if (!(field in doc)) continue;
    const rawValue = doc[field];
    if (rawValue === undefined) continue;
    if (typeof rawValue !== "string") {
      return reject(`CIMD document ${field} must be a string when present`);
    }
    const checked = validateClientMetadataUri(rawValue, field);
    if (!checked.ok) {
      return reject(checked.reason);
    }
    optionalUris[field] = checked.uri;
  }

  return {
    ok: true,
    value: {
      clientIdUri: uriCheck.uri,
      hostname: uriCheck.hostname,
      clientName,
      redirectUris: Object.freeze(uniqueRedirects),
      grantTypes: Object.freeze(grantTypes),
      responseTypes: ["code"],
      tokenEndpointAuthMethod: "none",
      scopes,
      logoUri: optionalUris.logo_uri,
      clientUri: optionalUris.client_uri,
      policyUri: optionalUris.policy_uri,
      tosUri: optionalUris.tos_uri,
    },
  };
}

interface ParsedCacheControl {
  readonly noStore: boolean;
  readonly noCache: boolean;
  readonly hasSMaxAge: boolean;
  readonly sMaxAge: number | null;
  readonly hasMaxAge: boolean;
  readonly maxAge: number | null;
}

function parseNonNegativeSeconds(raw: string | null): number | null {
  if (raw === null || !NON_NEGATIVE_INT_PATTERN.test(raw)) {
    return null;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    return Number.MAX_SAFE_INTEGER;
  }
  return parsed;
}

function parseCacheControlDirectives(
  rawHeader: string | undefined,
): ParsedCacheControl {
  let noStore = false;
  let noCache = false;
  let hasSMaxAge = false;
  let sMaxAge: number | null = null;
  let hasMaxAge = false;
  let maxAge: number | null = null;

  if (rawHeader === undefined || rawHeader.trim() === "") {
    return { noStore, noCache, hasSMaxAge, sMaxAge, hasMaxAge, maxAge };
  }

  let index = 0;
  const len = rawHeader.length;
  while (index < len) {
    while (
      index < len &&
      (rawHeader[index] === "," ||
        rawHeader[index] === " " ||
        rawHeader[index] === "\t")
    ) {
      index += 1;
    }
    if (index >= len) break;

    const nameStart = index;
    while (
      index < len &&
      rawHeader[index] !== "=" &&
      rawHeader[index] !== "," &&
      rawHeader[index] !== " " &&
      rawHeader[index] !== "\t"
    ) {
      index += 1;
    }
    const name = rawHeader.slice(nameStart, index).toLowerCase();

    while (
      index < len &&
      (rawHeader[index] === " " || rawHeader[index] === "\t")
    ) {
      index += 1;
    }

    let value: string | null = null;
    if (index < len && rawHeader[index] === "=") {
      index += 1;
      while (
        index < len &&
        (rawHeader[index] === " " || rawHeader[index] === "\t")
      ) {
        index += 1;
      }
      if (index < len && rawHeader[index] === '"') {
        index += 1;
        let unquoted = "";
        while (index < len && rawHeader[index] !== '"') {
          if (rawHeader[index] === "\\" && index + 1 < len) {
            index += 1;
          }
          unquoted += rawHeader[index] ?? "";
          index += 1;
        }
        if (index < len && rawHeader[index] === '"') {
          index += 1;
        }
        value = unquoted;
      } else {
        const valStart = index;
        while (index < len && rawHeader[index] !== ",") {
          index += 1;
        }
        value = rawHeader.slice(valStart, index).trim();
      }
    }

    while (index < len && rawHeader[index] !== ",") {
      index += 1;
    }

    if (name === "no-store") {
      noStore = true;
    } else if (name === "no-cache") {
      noCache = true;
    } else if (name === "s-maxage") {
      hasSMaxAge = true;
      sMaxAge = parseNonNegativeSeconds(value);
    } else if (name === "max-age") {
      hasMaxAge = true;
      maxAge = parseNonNegativeSeconds(value);
    }
  }

  return { noStore, noCache, hasSMaxAge, sMaxAge, hasMaxAge, maxAge };
}

function readHeaderCaseInsensitive(
  headers: Readonly<Record<string, string>>,
  target: string,
): string | undefined {
  const direct = headers[target];
  if (direct !== undefined) return direct;
  const lowerTarget = target.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lowerTarget) {
      return value;
    }
  }
  return undefined;
}

const HTTP_DATE_MONTHS: Readonly<Record<string, number>> = {
  Jan: 0,
  Feb: 1,
  Mar: 2,
  Apr: 3,
  May: 4,
  Jun: 5,
  Jul: 6,
  Aug: 7,
  Sep: 8,
  Oct: 9,
  Nov: 10,
  Dec: 11,
};

const HTTP_DATE_WEEKDAYS: Readonly<Record<string, number>> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sunday: 0,
  Monday: 1,
  Tuesday: 2,
  Wednesday: 3,
  Thursday: 4,
  Friday: 5,
  Saturday: 6,
};

const IMF_FIXDATE_PATTERN =
  /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), (\d{2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{4}) (\d{2}):(\d{2}):(\d{2}) GMT$/;
const RFC850_DATE_PATTERN =
  /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), (\d{2})-(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-(\d{2}) (\d{2}):(\d{2}):(\d{2}) GMT$/;
const ASCTIME_DATE_PATTERN =
  /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) ( \d|\d{2}) (\d{2}):(\d{2}):(\d{2}) (\d{4})$/;

function buildValidatedUtcMs(
  weekdayName: string | undefined,
  year: number,
  monthName: string | undefined,
  day: number,
  hour: number,
  minute: number,
  second: number,
): number | null {
  if (weekdayName === undefined || monthName === undefined) return null;
  const expectedWeekday = HTTP_DATE_WEEKDAYS[weekdayName];
  const monthIndex = HTTP_DATE_MONTHS[monthName];
  const isValidSecond =
    (second >= 0 && second <= 59) ||
    (hour === 23 && minute === 59 && second === 60);
  if (
    expectedWeekday === undefined ||
    monthIndex === undefined ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    !isValidSecond
  ) {
    return null;
  }
  const clampedSecond = Math.min(second, 59);
  const ms = Date.UTC(year, monthIndex, day, hour, minute, clampedSecond);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== monthIndex ||
    check.getUTCDate() !== day ||
    check.getUTCDay() !== expectedWeekday
  ) {
    return null;
  }
  return ms;
}

function isTimestampAfterUtcCutoff(
  year: number,
  monthIndex: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  referenceNowMs: number,
): boolean {
  const ref = new Date(referenceNowMs);
  const cutoffYear = ref.getUTCFullYear() + 50;
  const cutoffMonth = ref.getUTCMonth();
  const maxDayInCutoffMonth = new Date(
    Date.UTC(cutoffYear, cutoffMonth + 1, 0),
  ).getUTCDate();
  const cutoffDay = Math.min(ref.getUTCDate(), maxDayInCutoffMonth);
  const cutoffTuple = [
    cutoffYear,
    cutoffMonth,
    cutoffDay,
    ref.getUTCHours(),
    ref.getUTCMinutes(),
    ref.getUTCSeconds(),
    ref.getUTCMilliseconds(),
  ] as const;
  const candidateTuple = [
    year,
    monthIndex,
    day,
    hour,
    minute,
    second,
    0,
  ] as const;
  for (let i = 0; i < cutoffTuple.length; i += 1) {
    const cand = candidateTuple[i] ?? 0;
    const cut = cutoffTuple[i] ?? 0;
    if (cand !== cut) {
      return cand > cut;
    }
  }
  return false;
}

function parseHttpDateMs(raw: string, referenceNowMs: number): number | null {
  const trimmed = raw.trim();
  const imf = IMF_FIXDATE_PATTERN.exec(trimmed);
  if (imf !== null) {
    return buildValidatedUtcMs(
      imf[1],
      Number(imf[4]),
      imf[3],
      Number(imf[2]),
      Number(imf[5]),
      Number(imf[6]),
      Number(imf[7]),
    );
  }
  const rfc850 = RFC850_DATE_PATTERN.exec(trimmed);
  if (rfc850 !== null) {
    const monthIndex =
      rfc850[3] !== undefined ? HTTP_DATE_MONTHS[rfc850[3]] : undefined;
    if (monthIndex === undefined) {
      return null;
    }
    const day = Number(rfc850[2]);
    const hour = Number(rfc850[5]);
    const minute = Number(rfc850[6]);
    const second = Number(rfc850[7]);
    const maxFutureYear = new Date(referenceNowMs).getUTCFullYear() + 50;
    let year = Math.floor(maxFutureYear / 100) * 100 + Number(rfc850[4]);
    if (year > maxFutureYear) {
      year -= 100;
    }
    if (
      isTimestampAfterUtcCutoff(
        year,
        monthIndex,
        day,
        hour,
        minute,
        second,
        referenceNowMs,
      )
    ) {
      year -= 100;
    }
    return buildValidatedUtcMs(
      rfc850[1],
      year,
      rfc850[3],
      day,
      hour,
      minute,
      second,
    );
  }
  const asctime = ASCTIME_DATE_PATTERN.exec(trimmed);
  if (asctime !== null) {
    return buildValidatedUtcMs(
      asctime[1],
      Number(asctime[7]),
      asctime[2],
      Number((asctime[3] ?? "").trim()),
      Number(asctime[4]),
      Number(asctime[5]),
      Number(asctime[6]),
    );
  }
  return null;
}

function computeExpiresRemainingSeconds(
  rawExpires: string,
  dateValueMs: number,
  nowMs: number,
  initialAgeSeconds: number,
): number {
  const parsedExpiresMs = parseHttpDateMs(rawExpires, nowMs);
  if (parsedExpiresMs === null) {
    return 0;
  }
  const freshnessLifetimeSeconds = Math.max(
    0,
    Math.floor((parsedExpiresMs - dateValueMs) / 1000),
  );
  return Math.max(0, freshnessLifetimeSeconds - initialAgeSeconds);
}

export function computeCimdCacheExpiry(
  input: CimdCacheHeaderInput,
): CimdCacheExpiry {
  const cachedAt = new Date(input.nowMs);
  const rawCacheControl = readHeaderCaseInsensitive(
    input.headers,
    "cache-control",
  );
  const hasCacheControlHeader =
    rawCacheControl !== undefined && rawCacheControl.trim() !== "";
  const cc = parseCacheControlDirectives(rawCacheControl);

  if (cc.noStore) {
    return {
      mode: "no_store",
      freshnessSource: "no_store",
      ttlSeconds: 0,
      reusableMaxAgeSeconds: null,
      cachedAt,
      expiresAt: cachedAt,
      etag: null,
      lastModified: null,
    };
  }

  const parsedEtag = sanitizeHeaderValidator(
    readHeaderCaseInsensitive(input.headers, "etag"),
    CIMD_MAX_ETAG_LENGTH,
  );
  const parsedLastModified = sanitizeHeaderValidator(
    readHeaderCaseInsensitive(input.headers, "last-modified"),
    CIMD_MAX_LAST_MODIFIED_LENGTH,
  );
  const previousEtag =
    input.previousPolicy !== undefined &&
    input.previousPolicy.kind !== "no_store"
      ? input.previousPolicy.etag
      : null;
  const previousLastModified =
    input.previousPolicy !== undefined &&
    input.previousPolicy.kind !== "no_store"
      ? input.previousPolicy.lastModified
      : null;
  const etag = parsedEtag ?? previousEtag;
  const lastModified = parsedLastModified ?? previousLastModified;

  if (cc.noCache) {
    return {
      mode: "revalidate",
      freshnessSource: "revalidate_directive",
      ttlSeconds: 0,
      reusableMaxAgeSeconds: 0,
      cachedAt,
      expiresAt: cachedAt,
      etag,
      lastModified,
    };
  }

  const rawAge = readHeaderCaseInsensitive(input.headers, "age")?.trim();
  const ageSeconds =
    rawAge !== undefined ? (parseNonNegativeSeconds(rawAge) ?? 0) : 0;
  const rawDate = readHeaderCaseInsensitive(input.headers, "date");
  const parsedDateMs =
    rawDate !== undefined ? parseHttpDateMs(rawDate, input.nowMs) : null;
  const dateValueMs = parsedDateMs ?? input.nowMs;
  const responseDelaySeconds =
    input.requestTimeMs !== undefined
      ? Math.ceil(Math.max(0, input.nowMs - input.requestTimeMs) / 1000)
      : 0;
  const apparentAgeSeconds = Math.max(
    0,
    Math.ceil((input.nowMs - dateValueMs) / 1000),
  );
  const initialAgeSeconds = Math.max(
    apparentAgeSeconds,
    ageSeconds + responseDelaySeconds,
  );

  let remainingSeconds: number;
  let reusableMaxAgeSeconds: number | null;
  let freshnessSource: CimdCacheFreshnessSource;
  if (cc.hasSMaxAge) {
    const rawLifetimeSeconds = cc.sMaxAge ?? 0;
    remainingSeconds = Math.max(0, rawLifetimeSeconds - initialAgeSeconds);
    if (rawLifetimeSeconds === 0) {
      freshnessSource = "revalidate_directive";
      reusableMaxAgeSeconds = 0;
    } else {
      freshnessSource = "max_age";
      reusableMaxAgeSeconds = Math.min(
        rawLifetimeSeconds,
        CIMD_MAX_REUSABLE_MAX_AGE_SECONDS,
      );
    }
  } else if (cc.hasMaxAge) {
    const rawLifetimeSeconds = cc.maxAge ?? 0;
    remainingSeconds = Math.max(0, rawLifetimeSeconds - initialAgeSeconds);
    if (rawLifetimeSeconds === 0) {
      freshnessSource = "revalidate_directive";
      reusableMaxAgeSeconds = 0;
    } else {
      freshnessSource = "max_age";
      reusableMaxAgeSeconds = Math.min(
        rawLifetimeSeconds,
        CIMD_MAX_REUSABLE_MAX_AGE_SECONDS,
      );
    }
  } else if (!hasCacheControlHeader && input.previousPolicy !== undefined) {
    switch (input.previousPolicy.kind) {
      case "no_store":
        return {
          mode: "no_store",
          freshnessSource: "no_store",
          ttlSeconds: 0,
          reusableMaxAgeSeconds: null,
          cachedAt,
          expiresAt: cachedAt,
          etag: null,
          lastModified: null,
        };
      case "revalidate":
        return {
          mode: "revalidate",
          freshnessSource: "revalidate_directive",
          ttlSeconds: 0,
          reusableMaxAgeSeconds: 0,
          cachedAt,
          expiresAt: cachedAt,
          etag,
          lastModified,
        };
      case "max_age": {
        const rawLifetimeSeconds = Math.max(
          0,
          input.previousPolicy.maxAgeSeconds,
        );
        remainingSeconds = Math.max(0, rawLifetimeSeconds - initialAgeSeconds);
        if (rawLifetimeSeconds === 0) {
          freshnessSource = "revalidate_directive";
          reusableMaxAgeSeconds = 0;
        } else {
          freshnessSource = "max_age";
          reusableMaxAgeSeconds = Math.min(
            rawLifetimeSeconds,
            CIMD_MAX_REUSABLE_MAX_AGE_SECONDS,
          );
        }
        break;
      }
      case "expires": {
        const rawExpires = readHeaderCaseInsensitive(input.headers, "expires");
        if (rawExpires !== undefined) {
          remainingSeconds = computeExpiresRemainingSeconds(
            rawExpires,
            dateValueMs,
            input.nowMs,
            initialAgeSeconds,
          );
        } else {
          remainingSeconds = Math.max(
            0,
            Math.floor(
              (input.previousPolicy.expiresAt.getTime() - input.nowMs) / 1000,
            ),
          );
        }
        freshnessSource = "expires";
        reusableMaxAgeSeconds = null;
        break;
      }
      case "default": {
        const rawExpires = readHeaderCaseInsensitive(input.headers, "expires");
        if (rawExpires !== undefined) {
          remainingSeconds = computeExpiresRemainingSeconds(
            rawExpires,
            dateValueMs,
            input.nowMs,
            initialAgeSeconds,
          );
          freshnessSource = "expires";
        } else {
          remainingSeconds = Math.max(
            0,
            CIMD_DEFAULT_CACHE_TTL_SECONDS - initialAgeSeconds,
          );
          freshnessSource = "default";
        }
        reusableMaxAgeSeconds = null;
        break;
      }
      default: {
        const unhandled: never = input.previousPolicy;
        return unhandled;
      }
    }
  } else {
    const rawExpires = readHeaderCaseInsensitive(input.headers, "expires");
    if (rawExpires !== undefined) {
      remainingSeconds = computeExpiresRemainingSeconds(
        rawExpires,
        dateValueMs,
        input.nowMs,
        initialAgeSeconds,
      );
      freshnessSource = "expires";
      reusableMaxAgeSeconds = null;
    } else if (
      input.previousPolicy !== undefined &&
      input.previousPolicy.kind === "expires"
    ) {
      remainingSeconds = Math.max(
        0,
        Math.floor(
          (input.previousPolicy.expiresAt.getTime() - input.nowMs) / 1000,
        ),
      );
      freshnessSource = "expires";
      reusableMaxAgeSeconds = null;
    } else {
      remainingSeconds = Math.max(
        0,
        CIMD_DEFAULT_CACHE_TTL_SECONDS - initialAgeSeconds,
      );
      freshnessSource = "default";
      reusableMaxAgeSeconds = null;
    }
  }

  const ttlSeconds = Math.min(remainingSeconds, CIMD_MAX_CACHE_TTL_SECONDS);
  const mode: CimdCacheMode = ttlSeconds === 0 ? "revalidate" : "cacheable";
  const expiresAt = new Date(input.nowMs + ttlSeconds * 1000);

  return {
    mode,
    freshnessSource,
    ttlSeconds,
    reusableMaxAgeSeconds,
    cachedAt,
    expiresAt,
    etag,
    lastModified,
  };
}

export function decideCimdLookupAction(
  cached: CimdStoredCacheSnapshot | undefined,
  nowMs: number,
): CimdLookupAction {
  if (cached === undefined) {
    return {
      kind: "fetch",
      allowNotModified: false,
      ifNoneMatch: null,
      ifModifiedSince: null,
    };
  }
  if (cached.revokedAt !== null) {
    return { kind: "revoked" };
  }
  if (
    cached.metadataCacheMode === "cacheable" &&
    cached.metadataExpiresAt !== null &&
    cached.metadataExpiresAt.getTime() > nowMs
  ) {
    return { kind: "fresh" };
  }
  if (cached.metadataCacheMode === "no_store") {
    return {
      kind: "fetch",
      allowNotModified: false,
      ifNoneMatch: null,
      ifModifiedSince: null,
    };
  }
  const hasValidator =
    cached.metadataEtag !== null || cached.metadataLastModified !== null;
  return {
    kind: "fetch",
    allowNotModified: hasValidator,
    ifNoneMatch: cached.metadataEtag,
    ifModifiedSince: cached.metadataLastModified,
  };
}
