import {
  PARTICIPANT_SCOPES,
  parseConnectionId,
  parseParticipantId,
  parseScopes,
  type ConnectionId,
  type ParticipantId,
  type ParticipantScope,
  type Result,
} from "@nech/auth";
import { Effect, Schema } from "effect";
import { parseOAuthClientIdentifier, type OAuthClientIdentifier } from "./cimd";
import {
  ConnectionParticipantKindSchema,
  ParticipantScopeSchema,
  ProviderSlugSchema,
  type ConnectionParticipantKind,
} from "./connections";
import {
  classifyIpAddress,
  MAX_HOSTNAME_LENGTH,
  RESERVED_DESTINATION_SUFFIXES,
} from "./egress";
import {
  InvalidInput,
  IsoUtcTimestampSchema,
  UuidStringSchema,
} from "./messaging";
import { NonBlankNameSchema } from "./workspaces";

export const OAUTH_ACCESS_TOKEN_TTL_SECONDS = 3600;
export const OAUTH_AUTH_CODE_TTL_SECONDS = 60;
export const OAUTH_REFRESH_TOKEN_TTL_SECONDS = 30 * 86_400;
export const OAUTH_MAX_REDIRECT_URIS = 10;
export const OAUTH_MAX_URI_LENGTH = 2048;
export const CURSOR_OAUTH_REDIRECT_URI =
  "cursor://anysphere.cursor-mcp/oauth/callback";

export const OAUTH_ERROR_CODES = [
  "invalid_request",
  "invalid_client",
  "invalid_grant",
  "unauthorized_client",
  "unsupported_grant_type",
  "invalid_scope",
  "invalid_target",
  "invalid_redirect_uri",
  "invalid_client_metadata",
  "access_denied",
  "server_error",
] as const;
export type OAuthErrorCode = (typeof OAUTH_ERROR_CODES)[number];

export interface ValidatedOAuthRedirectUri {
  readonly redirectUri: string;
  readonly kind:
    "loopback_ip" | "loopback_localhost" | "https" | "native_allowlisted";
  readonly protocol: "http:" | "https:" | "cursor:";
  readonly hostname: string;
  readonly port: string;
  readonly pathname: string;
  readonly search: string;
}

export interface OAuthRedirectMatchInput {
  readonly registeredUris: readonly string[];
  readonly candidateUri: string;
  readonly mode: "authorize" | "token";
}

export type OAuthRedirectValidationResult = Result<
  ValidatedOAuthRedirectUri,
  { readonly code: "invalid_redirect_uri"; readonly reason: string }
>;

export interface OAuthTargetValidationError {
  readonly code: "invalid_target";
  readonly reason: string;
}

export interface OAuthScopeValidationError {
  readonly code: "invalid_scope";
  readonly reason: string;
}

const DNS_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const ALL_DIGITS_PATTERN = /^\d+$/;
const PKCE_S256_CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const PKCE_VERIFIER_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/;
const PORT_DIGITS_PATTERN = /^\d{1,5}$/;

function hasControlOrWhitespace(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return true;
  }
  return /\s/.test(value);
}

function isReservedSuffix(hostname: string): boolean {
  for (const suffix of RESERVED_DESTINATION_SUFFIXES) {
    if (hostname === suffix || hostname.endsWith(`.${suffix}`)) {
      return true;
    }
  }
  return false;
}

function extractRawAuthorityHost(
  raw: string,
  schemeLen: number,
): string | null {
  const afterScheme = raw.slice(schemeLen);
  if (afterScheme.length === 0 || afterScheme.startsWith("/")) return null;
  let end = afterScheme.length;
  for (let i = 0; i < afterScheme.length; i += 1) {
    const ch = afterScheme[i];
    if (ch === "/" || ch === "?" || ch === "#") {
      end = i;
      break;
    }
  }
  const authority = afterScheme.slice(0, end);
  if (authority.includes("@") || authority.includes("*")) return null;
  if (authority.startsWith("[")) {
    const closeBracket = authority.indexOf("]");
    if (closeBracket === -1) return null;
    const afterBracket = authority.slice(closeBracket + 1);
    if (afterBracket !== "") {
      if (!afterBracket.startsWith(":")) return null;
      const portStr = afterBracket.slice(1);
      if (!PORT_DIGITS_PATTERN.test(portStr)) return null;
      const portNum = Number(portStr);
      if (portNum < 1 || portNum > 65535) return null;
    }
    return authority.slice(0, closeBracket + 1).toLowerCase();
  }
  const colonIdx = authority.indexOf(":");
  if (colonIdx !== -1) {
    if (authority.indexOf(":", colonIdx + 1) !== -1) return null;
    const portStr = authority.slice(colonIdx + 1);
    if (!PORT_DIGITS_PATTERN.test(portStr)) return null;
    const portNum = Number(portStr);
    if (portNum < 1 || portNum > 65535) return null;
    return authority.slice(0, colonIdx).toLowerCase();
  }
  return authority.toLowerCase();
}

function rejectRedirect(reason: string): OAuthRedirectValidationResult {
  return { ok: false, error: { code: "invalid_redirect_uri", reason } };
}

export function validateOAuthRedirectUri(
  raw: string,
): OAuthRedirectValidationResult {
  if (raw.length === 0 || raw.length > OAUTH_MAX_URI_LENGTH) {
    return rejectRedirect("redirect_uri length out of range");
  }
  if (hasControlOrWhitespace(raw)) {
    return rejectRedirect(
      "redirect_uri must not contain whitespace or control characters",
    );
  }
  if (raw.includes("\\")) {
    return rejectRedirect("redirect_uri must not contain backslashes");
  }
  if (raw.includes("#")) {
    return rejectRedirect("redirect_uri must not contain fragments");
  }
  if (raw.includes("*")) {
    return rejectRedirect("redirect_uri must not contain wildcards");
  }

  if (raw === CURSOR_OAUTH_REDIRECT_URI) {
    return {
      ok: true,
      value: {
        redirectUri: CURSOR_OAUTH_REDIRECT_URI,
        kind: "native_allowlisted",
        protocol: "cursor:",
        hostname: "anysphere.cursor-mcp",
        port: "",
        pathname: "/oauth/callback",
        search: "",
      },
    };
  }

  const isHttpsPrefix = raw.startsWith("https://");
  const isHttpPrefix = raw.startsWith("http://");
  if (!isHttpsPrefix && !isHttpPrefix) {
    return rejectRedirect(
      "redirect_uri must use lowercase https://, RFC 8252 http:// loopback, or the exact allowlisted Cursor callback",
    );
  }

  const rawHost = extractRawAuthorityHost(raw, isHttpsPrefix ? 8 : 7);
  if (rawHost === null || rawHost.length === 0) {
    return rejectRedirect("redirect_uri authority is invalid");
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return rejectRedirect("redirect_uri is malformed");
  }

  if (parsed.username !== "" || parsed.password !== "") {
    return rejectRedirect("redirect_uri must not contain userinfo");
  }
  if (parsed.hash !== "") {
    return rejectRedirect("redirect_uri must not contain fragments");
  }

  if (parsed.protocol === "http:") {
    if (rawHost === "127.0.0.1" || rawHost === "[::1]") {
      if (parsed.hostname.toLowerCase() !== rawHost) {
        return rejectRedirect("redirect_uri loopback host mismatch");
      }
      return {
        ok: true,
        value: {
          redirectUri: raw,
          kind: "loopback_ip",
          protocol: "http:",
          hostname: rawHost,
          port: parsed.port,
          pathname: parsed.pathname,
          search: parsed.search,
        },
      };
    }
    if (
      rawHost === "localhost" &&
      parsed.hostname.toLowerCase() === "localhost"
    ) {
      return {
        ok: true,
        value: {
          redirectUri: raw,
          kind: "loopback_localhost",
          protocol: "http:",
          hostname: "localhost",
          port: parsed.port,
          pathname: parsed.pathname,
          search: parsed.search,
        },
      };
    }
    return rejectRedirect(
      "http:// redirect_uri is only permitted for 127.0.0.1, [::1], or localhost",
    );
  }

  if (parsed.protocol !== "https:") {
    return rejectRedirect("redirect_uri protocol is not supported");
  }

  const host = parsed.hostname.toLowerCase();
  if (rawHost !== host) {
    return rejectRedirect(
      "https:// redirect_uri must not use obfuscated or non-canonical hosts",
    );
  }
  if (
    host.length === 0 ||
    host.length > MAX_HOSTNAME_LENGTH ||
    host.startsWith(".") ||
    host.endsWith(".") ||
    host.includes("..") ||
    host.startsWith("[") ||
    host.includes(":")
  ) {
    return rejectRedirect("https:// redirect_uri hostname is invalid");
  }

  const ipCheck = classifyIpAddress(host);
  if (ipCheck.family !== null) {
    return rejectRedirect("https:// redirect_uri must not use an IP literal");
  }

  const labels = host.split(".");
  if (labels.length < 2) {
    return rejectRedirect(
      "https:// redirect_uri must use a multi-label public hostname",
    );
  }
  for (const label of labels) {
    if (!DNS_LABEL_PATTERN.test(label)) {
      return rejectRedirect("https:// redirect_uri hostname label is invalid");
    }
  }
  const tld = labels[labels.length - 1];
  if (tld === undefined || ALL_DIGITS_PATTERN.test(tld)) {
    return rejectRedirect("https:// redirect_uri must not use a numeric TLD");
  }
  if (isReservedSuffix(host)) {
    return rejectRedirect(
      "https:// redirect_uri must not use a reserved or private suffix",
    );
  }

  return {
    ok: true,
    value: {
      redirectUri: raw,
      kind: "https",
      protocol: "https:",
      hostname: host,
      port: parsed.port,
      pathname: parsed.pathname,
      search: parsed.search,
    },
  };
}

export function matchesRegisteredRedirectUri(
  input: OAuthRedirectMatchInput,
): boolean {
  const { registeredUris, candidateUri, mode } = input;
  if (registeredUris.includes(candidateUri)) {
    return true;
  }
  if (mode !== "authorize") {
    return false;
  }
  const candidate = validateOAuthRedirectUri(candidateUri);
  if (
    !candidate.ok ||
    (candidate.value.kind !== "loopback_ip" &&
      candidate.value.kind !== "loopback_localhost")
  ) {
    return false;
  }
  for (const regRaw of registeredUris) {
    const reg = validateOAuthRedirectUri(regRaw);
    if (
      reg.ok &&
      reg.value.kind === candidate.value.kind &&
      reg.value.protocol === candidate.value.protocol &&
      reg.value.hostname === candidate.value.hostname &&
      reg.value.pathname === candidate.value.pathname &&
      reg.value.search === candidate.value.search
    ) {
      return true;
    }
  }
  return false;
}

export function canonicalizeOAuthResource(
  raw: string | undefined,
  expectedCanonicalResource: string,
): Result<string, OAuthTargetValidationError> {
  if (raw === undefined) {
    return { ok: true, value: expectedCanonicalResource };
  }
  if (raw.length === 0 || raw.length > OAUTH_MAX_URI_LENGTH) {
    return {
      ok: false,
      error: {
        code: "invalid_target",
        reason: "resource parameter length out of range",
      },
    };
  }
  if (hasControlOrWhitespace(raw) || raw.includes("\\")) {
    return {
      ok: false,
      error: {
        code: "invalid_target",
        reason: "resource parameter contains forbidden characters",
      },
    };
  }
  if (raw.includes("#") || raw.includes("?")) {
    return {
      ok: false,
      error: {
        code: "invalid_target",
        reason: "resource parameter must not contain query or fragment",
      },
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return {
      ok: false,
      error: {
        code: "invalid_target",
        reason: "resource parameter is not a valid URL",
      },
    };
  }

  if (
    (parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.search !== "" ||
    parsed.hash !== ""
  ) {
    return {
      ok: false,
      error: {
        code: "invalid_target",
        reason: "resource parameter must be a canonical HTTP(S) URI",
      },
    };
  }

  const normalizedPath =
    parsed.pathname.length > 1 && parsed.pathname.endsWith("/")
      ? parsed.pathname.slice(0, -1)
      : parsed.pathname;
  const canonical = `${parsed.origin}${normalizedPath}`;
  if (canonical !== expectedCanonicalResource) {
    return {
      ok: false,
      error: {
        code: "invalid_target",
        reason: "resource parameter does not match this MCP server",
      },
    };
  }

  return { ok: true, value: canonical };
}

export function parseOAuthScopeString(
  raw: string | undefined,
  allowedScopes: readonly ParticipantScope[] = PARTICIPANT_SCOPES,
  defaultScopes?: readonly ParticipantScope[],
): Result<readonly ParticipantScope[], OAuthScopeValidationError> {
  if (raw === undefined) {
    if (defaultScopes !== undefined) {
      return { ok: true, value: Object.freeze([...defaultScopes]) };
    }
    return {
      ok: false,
      error: { code: "invalid_scope", reason: "scope parameter is required" },
    };
  }
  if (raw.length === 0 || raw.length > 512) {
    return {
      ok: false,
      error: {
        code: "invalid_scope",
        reason: "scope parameter must not be empty or exceed 512 characters",
      },
    };
  }
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      return {
        ok: false,
        error: {
          code: "invalid_scope",
          reason: "scope parameter contains control characters",
        },
      };
    }
  }

  const tokens = raw.split(" ").filter((token) => token.length > 0);
  if (tokens.length === 0) {
    return {
      ok: false,
      error: {
        code: "invalid_scope",
        reason: "scope parameter must not be blank",
      },
    };
  }
  const checked = parseScopes(tokens);
  if (!checked.ok) {
    return {
      ok: false,
      error: { code: "invalid_scope", reason: checked.error },
    };
  }
  for (const scope of checked.value) {
    if (!allowedScopes.includes(scope)) {
      return {
        ok: false,
        error: {
          code: "invalid_scope",
          reason: `scope "${scope}" is not permitted`,
        },
      };
    }
  }
  return { ok: true, value: checked.value };
}

export function parseCanonicalPublicOrigin(
  raw: string,
  label: string,
  requireHttps: boolean,
): Result<string, string> {
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed !== raw) {
    return { ok: false, error: `${label} must not be empty or padded` };
  }
  if (trimmed.endsWith("/")) {
    return { ok: false, error: `${label} must not have a trailing slash` };
  }
  if (hasControlOrWhitespace(trimmed) || trimmed.includes("\\")) {
    return { ok: false, error: `${label} contains forbidden characters` };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: `${label} is not a valid URL` };
  }
  if (requireHttps && parsed.protocol !== "https:") {
    return { ok: false, error: `${label} must use https:// in production` };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: `${label} must use http:// or https://` };
  }
  if (
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.pathname !== "/" ||
    parsed.search !== "" ||
    parsed.hash !== ""
  ) {
    return {
      ok: false,
      error: `${label} must be a bare origin without path, query, fragment, or userinfo`,
    };
  }
  return { ok: true, value: parsed.origin };
}

export function isValidOAuthPkceChallenge(challenge: string): boolean {
  return PKCE_S256_CHALLENGE_PATTERN.test(challenge);
}

export function isValidOAuthPkceVerifier(verifier: string): boolean {
  return PKCE_VERIFIER_PATTERN.test(verifier);
}

export const ApproveOAuthTargetExistingSchema = Schema.Struct({
  mode: Schema.Literal("existing"),
  connectionId: UuidStringSchema,
});

export const ApproveOAuthTargetCreateSchema = Schema.Struct({
  mode: Schema.Literal("create"),
  displayName: NonBlankNameSchema,
  participantKind: ConnectionParticipantKindSchema,
  provider: Schema.optionalKey(ProviderSlugSchema),
});

export const ApproveOAuthTargetCreateExistingParticipantSchema = Schema.Struct({
  mode: Schema.Literal("existing-participant"),
  participantId: UuidStringSchema,
  provider: Schema.optionalKey(ProviderSlugSchema),
});

export const ApproveOAuthTargetSchema = Schema.Union([
  ApproveOAuthTargetExistingSchema,
  ApproveOAuthTargetCreateSchema,
  ApproveOAuthTargetCreateExistingParticipantSchema,
]);

export const ApproveOAuthInputSchema = Schema.Struct({
  clientId: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(OAUTH_MAX_URI_LENGTH),
  ),
  redirectUri: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(OAUTH_MAX_URI_LENGTH),
  ),
  resource: Schema.optionalKey(
    Schema.String.check(
      Schema.isMinLength(1),
      Schema.isMaxLength(OAUTH_MAX_URI_LENGTH),
    ),
  ),
  codeChallenge: Schema.String.check(
    Schema.isPattern(PKCE_S256_CHALLENGE_PATTERN),
  ),
  codeChallengeMethod: Schema.Literal("S256"),
  scopes: Schema.NonEmptyArray(ParticipantScopeSchema).check(
    Schema.isMaxLength(PARTICIPANT_SCOPES.length),
  ),
  state: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(512))),
  target: ApproveOAuthTargetSchema,
});

export const ApproveOAuthResponseSchema = Schema.Struct({
  code: Schema.String.check(Schema.isMinLength(16), Schema.isMaxLength(128)),
  redirectTo: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(4096),
  ),
  connectionId: UuidStringSchema,
  scopes: Schema.Array(ParticipantScopeSchema).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(PARTICIPANT_SCOPES.length),
  ),
  expiresAt: IsoUtcTimestampSchema,
});

export type ApproveOAuthInput = Schema.Schema.Type<
  typeof ApproveOAuthInputSchema
>;
export type ApproveOAuthResponse = Schema.Schema.Type<
  typeof ApproveOAuthResponseSchema
>;

export type ApproveOAuthCommandTarget =
  | { readonly mode: "existing"; readonly connectionId: ConnectionId }
  | {
      readonly mode: "create";
      readonly displayName: string;
      readonly participantKind: ConnectionParticipantKind;
      readonly provider: string;
    }
  | {
      readonly mode: "existing-participant";
      readonly participantId: ParticipantId;
      readonly provider: string;
    };

export interface ApproveOAuthCommand {
  readonly clientIdentifier: OAuthClientIdentifier;
  readonly redirectUri: string;
  readonly resource: string | undefined;
  readonly codeChallenge: string;
  readonly scopes: readonly ParticipantScope[];
  readonly state: string | undefined;
  readonly target: ApproveOAuthCommandTarget;
}

export function parseApproveOAuthCommand(
  value: ApproveOAuthInput,
): Effect.Effect<ApproveOAuthCommand, InvalidInput> {
  return Effect.suspend(() => {
    const clientIdentifier = parseOAuthClientIdentifier(value.clientId);
    if (!clientIdentifier.ok) {
      return Effect.fail(
        new InvalidInput({
          reason: clientIdentifier.reason,
          issues: [clientIdentifier.reason],
        }),
      );
    }
    const redirectCheck = validateOAuthRedirectUri(value.redirectUri);
    if (!redirectCheck.ok) {
      return Effect.fail(
        new InvalidInput({
          reason: redirectCheck.error.reason,
          issues: [redirectCheck.error.reason],
        }),
      );
    }
    const scopes = parseScopes(value.scopes);
    if (
      !scopes.ok ||
      scopes.value.length === 0 ||
      scopes.value.length !== value.scopes.length
    ) {
      return Effect.fail(
        new InvalidInput({
          reason: `scopes must contain 1 to ${PARTICIPANT_SCOPES.length} unique participant scopes`,
          issues: ["invalid or duplicate OAuth scopes"],
        }),
      );
    }

    let target: ApproveOAuthCommandTarget;
    switch (value.target.mode) {
      case "existing": {
        const connId = parseConnectionId(value.target.connectionId);
        if (!connId.ok) {
          return Effect.fail(
            new InvalidInput({ reason: connId.error, issues: [connId.error] }),
          );
        }
        target = { mode: "existing", connectionId: connId.value };
        break;
      }
      case "create": {
        const displayName = value.target.displayName.trim();
        const provider = (value.target.provider ?? "custom")
          .trim()
          .toLowerCase();
        if (displayName === "" || provider === "") {
          return Effect.fail(
            new InvalidInput({
              reason: "displayName and provider must not be blank",
              issues: ["displayName and provider must not be blank"],
            }),
          );
        }
        target = {
          mode: "create",
          displayName,
          participantKind: value.target.participantKind,
          provider,
        };
        break;
      }
      case "existing-participant": {
        const partId = parseParticipantId(value.target.participantId);
        if (!partId.ok) {
          return Effect.fail(
            new InvalidInput({ reason: partId.error, issues: [partId.error] }),
          );
        }
        const provider = (value.target.provider ?? "custom")
          .trim()
          .toLowerCase();
        if (provider === "") {
          return Effect.fail(
            new InvalidInput({
              reason: "provider must not be blank",
              issues: ["provider must not be blank"],
            }),
          );
        }
        target = {
          mode: "existing-participant",
          participantId: partId.value,
          provider,
        };
        break;
      }
      default: {
        const unhandled: never = value.target;
        return unhandled;
      }
    }

    return Effect.succeed({
      clientIdentifier: clientIdentifier.value,
      redirectUri: value.redirectUri,
      resource: value.resource,
      codeChallenge: value.codeChallenge,
      scopes: scopes.value,
      state: value.state,
      target,
    });
  });
}
