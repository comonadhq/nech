import type { DbFailure } from "./billing";
import {
  computePkceS256Challenge,
  generateOAuthToken,
  hashBearerToken,
  isValidPkceVerifier,
  MCP_ACCESS_TOKEN_PREFIX,
  OAUTH_CODE_PREFIX,
  OAUTH_REFRESH_TOKEN_PREFIX,
  parseConnectionId,
  parseCredentialId,
  parseOAuthClientId,
  parseOAuthFamilyId,
  parseParticipantId,
  parseScopes,
  parseWorkspaceId,
  type ConnectionId,
  type CredentialId,
  type OAuthClientId,
  type OAuthFamilyId,
  type ParticipantId,
  type ParticipantPrincipal,
  type ParticipantScope,
  type Result,
  type WorkspaceId,
} from "@nech/auth";
import {
  validateCimdClientIdUri,
  validateClientMetadataUri,
  type ClientMetadataUriField,
} from "@nech/contracts";
import { sql } from "drizzle-orm";
import {
  getInternalRlsClient,
  isRecord,
  parseOptionalDate,
  withRlsTransaction,
  type RlsDb,
  type RlsTx,
  type StorageFailure,
} from "./rls";

export type OAuthGrantType = "authorization_code" | "refresh_token";
export type OAuthResponseType = "code";
export type OAuthAuthMethod = "none";
export type CimdMetadataCacheMode = "cacheable" | "revalidate" | "no_store";
export type CimdMetadataCacheFreshnessSource =
  "max_age" | "revalidate_directive" | "expires" | "default" | "no_store";

export type OAuthClientIdRef =
  | {
      readonly clientId: OAuthClientId;
      readonly clientIdUri?: undefined;
    }
  | {
      readonly clientId?: undefined;
      readonly clientIdUri: string;
    };

export interface OAuthClientRecord {
  readonly clientId: OAuthClientId;
  readonly clientName: string;
  readonly redirectUris: readonly string[];
  readonly grantTypes: readonly OAuthGrantType[];
  readonly responseTypes: readonly OAuthResponseType[];
  readonly tokenEndpointAuthMethod: OAuthAuthMethod;
  readonly scopes: readonly ParticipantScope[];
  readonly createdAt: Date;
  readonly revokedAt: Date | null;
  readonly logoUri: string | null;
  readonly clientUri: string | null;
  readonly policyUri: string | null;
  readonly tosUri: string | null;
}

export interface CimdOAuthClientRecord extends OAuthClientRecord {
  readonly clientIdUri: string;
  readonly metadataCacheMode: CimdMetadataCacheMode;
  readonly metadataCacheFreshnessSource: CimdMetadataCacheFreshnessSource;
  readonly metadataCacheMaxAgeSeconds: number | null;
  readonly metadataEtag: string | null;
  readonly metadataLastModified: string | null;
  readonly metadataCachedAt: Date;
  readonly metadataExpiresAt: Date;
  readonly metadataRowVersion: string;
}

export interface UpsertCimdOAuthClientInput {
  readonly clientIdUri: string;
  readonly clientName: string;
  readonly redirectUris: readonly string[];
  readonly grantTypes: readonly OAuthGrantType[];
  readonly responseTypes: readonly OAuthResponseType[];
  readonly scopes: readonly ParticipantScope[];
  readonly logoUri?: string | null | undefined;
  readonly clientUri?: string | null | undefined;
  readonly policyUri?: string | null | undefined;
  readonly tosUri?: string | null | undefined;
  readonly metadataCacheMode: CimdMetadataCacheMode;
  readonly metadataCacheFreshnessSource?:
    CimdMetadataCacheFreshnessSource | undefined;
  readonly metadataCacheMaxAgeSeconds?: number | null | undefined;
  readonly metadataEtag?: string | null | undefined;
  readonly metadataLastModified?: string | null | undefined;
  readonly metadataCachedAt: Date;
  readonly metadataExpiresAt: Date;
  readonly expectedRowVersion?: string | undefined;
}

export type UpsertCimdOAuthClientOutcome =
  | { readonly _tag: "Upserted"; readonly client: CimdOAuthClientRecord }
  | { readonly _tag: "Conflict"; readonly reason: string }
  | { readonly _tag: "Revoked"; readonly reason: string }
  | { readonly _tag: "InvalidClientMetadata"; readonly reason: string };

export interface TouchCimdOAuthClientCacheInput {
  readonly clientIdUri: string;
  readonly metadataCacheMode: CimdMetadataCacheMode;
  readonly metadataCacheFreshnessSource?:
    CimdMetadataCacheFreshnessSource | undefined;
  readonly metadataCacheMaxAgeSeconds?: number | null | undefined;
  readonly metadataEtag?: string | null | undefined;
  readonly metadataLastModified?: string | null | undefined;
  readonly metadataCachedAt: Date;
  readonly metadataExpiresAt: Date;
  readonly expectedRowVersion?: string | undefined;
}

export type TouchCimdOAuthClientCacheOutcome =
  | { readonly _tag: "Updated"; readonly client: CimdOAuthClientRecord }
  | { readonly _tag: "Conflict"; readonly reason: string }
  | { readonly _tag: "NotFound"; readonly reason: string }
  | { readonly _tag: "Revoked"; readonly reason: string }
  | { readonly _tag: "InvalidInput"; readonly reason: string };

export interface RegisterOAuthClientInput {
  readonly clientName: string;
  readonly redirectUris: readonly string[];
  readonly grantTypes: readonly OAuthGrantType[];
  readonly responseTypes: readonly OAuthResponseType[];
  readonly scopes: readonly ParticipantScope[];
  readonly logoUri?: string | null | undefined;
  readonly clientUri?: string | null | undefined;
  readonly policyUri?: string | null | undefined;
  readonly tosUri?: string | null | undefined;
}

export type RegisterOAuthClientOutcome =
  | { readonly _tag: "Registered"; readonly client: OAuthClientRecord }
  | { readonly _tag: "InvalidClientMetadata"; readonly reason: string };

export type CimdAnchorIssueInput =
  | {
      readonly kind: "verify";
      readonly expectedRowVersion: string;
    }
  | ({
      readonly kind: "upsert";
      readonly expectedRowVersion: string;
      readonly metadataCacheFreshnessSource: CimdMetadataCacheFreshnessSource;
    } & Omit<
      UpsertCimdOAuthClientInput,
      "clientIdUri" | "expectedRowVersion" | "metadataCacheFreshnessSource"
    >)
  | {
      readonly kind: "touch";
      readonly expectedRowVersion: string;
      readonly metadataCacheMode: CimdMetadataCacheMode;
      readonly metadataCacheFreshnessSource: CimdMetadataCacheFreshnessSource;
      readonly metadataCacheMaxAgeSeconds?: number | null | undefined;
      readonly metadataEtag?: string | null | undefined;
      readonly metadataLastModified?: string | null | undefined;
      readonly metadataCachedAt: Date;
      readonly metadataExpiresAt: Date;
    };

export type IssueOAuthCodeInput = OAuthClientIdRef & {
  readonly connectionId: ConnectionId;
  readonly redirectUri: string;
  readonly resource: string;
  readonly codeChallenge: string;
  readonly scopes: readonly ParticipantScope[];
  readonly cimdAnchor?: CimdAnchorIssueInput | undefined;
};

export interface IssuedOAuthCode {
  readonly code: string;
  readonly workspaceId: WorkspaceId;
  readonly connectionId: ConnectionId;
  readonly scopes: readonly ParticipantScope[];
  readonly expiresAt: Date;
}

export type IssueOAuthCodeFailure =
  | { readonly _tag: "Forbidden"; readonly reason: string }
  | { readonly _tag: "InvalidInput"; readonly reason: string }
  | { readonly _tag: "InvalidClient"; readonly reason: string }
  | { readonly _tag: "InvalidScope"; readonly reason: string }
  | { readonly _tag: "Conflict"; readonly reason: string }
  | { readonly _tag: "ConnectionUnavailable"; readonly reason: string };

export type ExchangeOAuthCodeInput = OAuthClientIdRef & {
  readonly code: string;
  readonly redirectUri: string;
  readonly resource: string;
  readonly codeVerifier: string;
};

export type RefreshOAuthTokenInput = OAuthClientIdRef & {
  readonly refreshToken: string;
  readonly resource: string;
  readonly requestedScopes?: readonly ParticipantScope[] | undefined;
};

export interface OAuthTokenFamily {
  readonly workspaceId: WorkspaceId;
  readonly connectionId: ConnectionId;
  readonly participantId: ParticipantId;
  readonly credentialId: CredentialId;
  readonly familyId: OAuthFamilyId;
  readonly scopes: readonly ParticipantScope[];
  readonly accessToken: string;
  readonly refreshToken?: string | undefined;
  readonly tokenType: "Bearer";
  readonly expiresIn: number;
}

export type OAuthTokenResult =
  | { readonly _tag: "Issued"; readonly token: OAuthTokenFamily }
  | { readonly _tag: "InvalidGrant"; readonly reason: string }
  | {
      readonly _tag: "CodeReplayed";
      readonly familyId: OAuthFamilyId | null;
      readonly reason: string;
    }
  | {
      readonly _tag: "RefreshReplayed";
      readonly familyId: OAuthFamilyId;
      readonly reason: string;
    }
  | { readonly _tag: "InvalidTarget"; readonly reason: string }
  | { readonly _tag: "InvalidScope"; readonly reason: string };

export type RevokeOAuthTokenInput = OAuthClientIdRef & {
  readonly token: string;
};

export type OAuthRevokeOutcome =
  | { readonly _tag: "Revoked"; readonly familyId: OAuthFamilyId }
  | { readonly _tag: "Noop" };

function storageError(reason: string): Result<never, StorageFailure> {
  return {
    ok: false,
    error: { _tag: "StorageUnavailable", reason },
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function parsePgTextArray(raw: unknown): readonly string[] | undefined {
  if (Array.isArray(raw)) {
    const out: string[] = [];
    for (const item of raw) {
      if (typeof item !== "string") return undefined;
      out.push(item);
    }
    return out;
  }
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (trimmed === "{}") return [];
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return undefined;
  const inner = trimmed.slice(1, -1);
  const out: string[] = [];
  let current = "";
  let inQuotes = false;
  let escaped = false;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\" && inQuotes) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (ch === "," && !inQuotes) {
      out.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  if (inQuotes || escaped) return undefined;
  out.push(current);
  return out;
}

function parseGrantTypes(
  raw: readonly string[],
): readonly OAuthGrantType[] | undefined {
  const out: OAuthGrantType[] = [];
  for (const item of raw) {
    if (item !== "authorization_code" && item !== "refresh_token") {
      return undefined;
    }
    out.push(item);
  }
  return out;
}

function parseResponseTypes(
  raw: readonly string[],
): readonly OAuthResponseType[] | undefined {
  const out: OAuthResponseType[] = [];
  for (const item of raw) {
    if (item !== "code") return undefined;
    out.push(item);
  }
  return out;
}

function parseOptionalMetadataUriColumn(
  raw: unknown,
  field: ClientMetadataUriField,
): Result<string | null, StorageFailure> {
  if (raw === null || raw === undefined) {
    return { ok: true, value: null };
  }
  if (typeof raw !== "string") {
    return storageError(`unexpected oauth client ${field} column type`);
  }
  const checked = validateClientMetadataUri(raw, field);
  if (!checked.ok) {
    return storageError(`corrupt oauth client ${field} metadata`);
  }
  return { ok: true, value: checked.uri };
}

function parseClientRow(
  row: Readonly<Record<string, unknown>>,
): Result<OAuthClientRecord, StorageFailure> {
  const rawRedirectUris = parsePgTextArray(row.redirect_uris);
  const rawGrantTypes = parsePgTextArray(row.grant_types);
  const rawResponseTypes = parsePgTextArray(row.response_types);
  const rawScopes = parsePgTextArray(row.scopes);
  if (
    typeof row.client_id !== "string" ||
    typeof row.client_name !== "string" ||
    rawRedirectUris === undefined ||
    rawGrantTypes === undefined ||
    rawResponseTypes === undefined ||
    row.token_endpoint_auth_method !== "none" ||
    rawScopes === undefined
  ) {
    return storageError("unexpected oauth client row column types");
  }
  const clientId = parseOAuthClientId(row.client_id);
  const grantTypes = parseGrantTypes(rawGrantTypes);
  const responseTypes = parseResponseTypes(rawResponseTypes);
  const scopes = parseScopes(rawScopes);
  const createdAt = parseOptionalDate(row.created_at);
  const revokedAt = parseOptionalDate(row.revoked_at ?? null);
  const logoUri = parseOptionalMetadataUriColumn(row.logo_uri, "logo_uri");
  const clientUri = parseOptionalMetadataUriColumn(
    row.client_uri,
    "client_uri",
  );
  const policyUri = parseOptionalMetadataUriColumn(
    row.policy_uri,
    "policy_uri",
  );
  const tosUri = parseOptionalMetadataUriColumn(row.tos_uri, "tos_uri");
  if (
    !clientId.ok ||
    grantTypes === undefined ||
    responseTypes === undefined ||
    !scopes.ok ||
    !createdAt.ok ||
    createdAt.value === null ||
    !revokedAt.ok ||
    !logoUri.ok ||
    !clientUri.ok ||
    !policyUri.ok ||
    !tosUri.ok
  ) {
    return storageError("corrupt oauth client row metadata");
  }
  return {
    ok: true,
    value: {
      clientId: clientId.value,
      clientName: row.client_name,
      redirectUris: Object.freeze([...rawRedirectUris]),
      grantTypes: Object.freeze([...grantTypes]),
      responseTypes: Object.freeze([...responseTypes]),
      tokenEndpointAuthMethod: "none",
      scopes: scopes.value,
      createdAt: createdAt.value,
      revokedAt: revokedAt.value,
      logoUri: logoUri.value,
      clientUri: clientUri.value,
      policyUri: policyUri.value,
      tosUri: tosUri.value,
    },
  };
}

export async function registerOAuthClient(
  rlsDb: RlsDb,
  input: RegisterOAuthClientInput,
): Promise<Result<RegisterOAuthClientOutcome, StorageFailure>> {
  const client = getInternalRlsClient(rlsDb);
  if (client === undefined) {
    return storageError("unrecognized database handle rejected at boundary");
  }
  try {
    const rows = await client.begin(async (tx) => {
      await tx`set local statement_timeout = '5s'`;
      await tx`set local lock_timeout = '2s'`;
      return tx`
        select
          outcome,
          client_id,
          client_name,
          redirect_uris,
          grant_types,
          response_types,
          token_endpoint_auth_method,
          scopes,
          created_at,
          logo_uri,
          client_uri,
          policy_uri,
          tos_uri
        from private.register_oauth_client(
          ${input.clientName}::text,
          ${[...input.redirectUris]}::text[],
          ${[...input.grantTypes]}::text[],
          ${[...input.responseTypes]}::text[],
          ${[...input.scopes]}::text[],
          ${input.logoUri ?? null}::text,
          ${input.clientUri ?? null}::text,
          ${input.policyUri ?? null}::text,
          ${input.tosUri ?? null}::text
        )`;
    });
    const row = rows[0];
    if (!isRecord(row) || typeof row.outcome !== "string") {
      return storageError("register_oauth_client returned empty result");
    }
    if (row.outcome === "invalid_input") {
      return {
        ok: true,
        value: {
          _tag: "InvalidClientMetadata",
          reason: "invalid OAuth client registration metadata",
        },
      };
    }
    if (row.outcome !== "ok") {
      return storageError(
        `unexpected register_oauth_client outcome "${row.outcome}"`,
      );
    }
    const parsed = parseClientRow(row);
    if (!parsed.ok) return parsed;
    return { ok: true, value: { _tag: "Registered", client: parsed.value } };
  } catch (error) {
    return storageError(errorMessage(error));
  }
}

export async function lookupOAuthClient(
  rlsDb: RlsDb,
  clientId: OAuthClientId,
): Promise<Result<OAuthClientRecord | undefined, StorageFailure>> {
  const client = getInternalRlsClient(rlsDb);
  if (client === undefined) {
    return storageError("unrecognized database handle rejected at boundary");
  }
  try {
    const rows = await client.begin(async (tx) => {
      await tx`set local statement_timeout = '5s'`;
      await tx`set local lock_timeout = '2s'`;
      return tx`
        select
          client_id,
          client_name,
          redirect_uris,
          grant_types,
          response_types,
          token_endpoint_auth_method,
          scopes,
          created_at,
          revoked_at,
          logo_uri,
          client_uri,
          policy_uri,
          tos_uri
        from private.lookup_oauth_client(${clientId}::uuid)`;
    });
    const row = rows[0];
    if (row === undefined) return { ok: true, value: undefined };
    if (!isRecord(row)) {
      return storageError("malformed lookup_oauth_client row");
    }
    const parsed = parseClientRow(row);
    if (!parsed.ok) return parsed;
    return { ok: true, value: parsed.value };
  } catch (error) {
    return storageError(errorMessage(error));
  }
}

function parseCimdCacheMode(raw: unknown): CimdMetadataCacheMode | undefined {
  if (raw === "cacheable" || raw === "revalidate" || raw === "no_store") {
    return raw;
  }
  return undefined;
}

function parseCimdCacheFreshnessSource(
  raw: unknown,
): CimdMetadataCacheFreshnessSource | undefined {
  if (
    raw === "max_age" ||
    raw === "revalidate_directive" ||
    raw === "expires" ||
    raw === "default" ||
    raw === "no_store"
  ) {
    return raw;
  }
  return undefined;
}

function isConsistentCimdFreshness(
  mode: CimdMetadataCacheMode,
  source: CimdMetadataCacheFreshnessSource,
  maxAge: number | null,
): boolean {
  switch (source) {
    case "no_store":
      return mode === "no_store" && maxAge === null;
    case "revalidate_directive":
      return mode === "revalidate" && maxAge === 0;
    case "max_age":
      return (
        (mode === "cacheable" || mode === "revalidate") &&
        maxAge !== null &&
        maxAge >= 1
      );
    case "expires":
    case "default":
      return (mode === "cacheable" || mode === "revalidate") && maxAge === null;
    default: {
      const unhandled: never = source;
      return unhandled;
    }
  }
}

function parseOptionalBoundedText(
  raw: unknown,
  maxLength: number,
  field: string,
): Result<string | null, StorageFailure> {
  if (raw === null || raw === undefined) {
    return { ok: true, value: null };
  }
  if (typeof raw !== "string") {
    return storageError(`unexpected oauth client ${field} column type`);
  }
  if (raw.length < 1 || raw.length > maxLength) {
    return storageError(`corrupt oauth client ${field} metadata`);
  }
  return { ok: true, value: raw };
}

function parseCimdClientRow(
  row: Readonly<Record<string, unknown>>,
): Result<CimdOAuthClientRecord, StorageFailure> {
  const base = parseClientRow(row);
  if (!base.ok) return base;
  if (typeof row.client_id_uri !== "string") {
    return storageError("unexpected oauth client client_id_uri column type");
  }
  const uriCheck = validateCimdClientIdUri(row.client_id_uri);
  const cacheMode = parseCimdCacheMode(row.metadata_cache_mode);
  const freshnessSource = parseCimdCacheFreshnessSource(
    row.metadata_cache_freshness_source,
  );
  const rawMaxAge = row.metadata_cache_max_age_seconds;
  let cacheMaxAgeSeconds: number | null | undefined;
  if (rawMaxAge === null || rawMaxAge === undefined) {
    cacheMaxAgeSeconds = null;
  } else if (
    typeof rawMaxAge === "number" &&
    Number.isInteger(rawMaxAge) &&
    rawMaxAge >= 0 &&
    rawMaxAge <= 2_147_483_647 &&
    cacheMode !== "no_store" &&
    (cacheMode !== "cacheable" || rawMaxAge >= 1)
  ) {
    cacheMaxAgeSeconds = rawMaxAge;
  } else {
    cacheMaxAgeSeconds = undefined;
  }
  const etag = parseOptionalBoundedText(
    row.metadata_etag,
    512,
    "metadata_etag",
  );
  const lastModified = parseOptionalBoundedText(
    row.metadata_last_modified,
    128,
    "metadata_last_modified",
  );
  const cachedAt = parseOptionalDate(row.metadata_cached_at);
  const expiresAt = parseOptionalDate(row.metadata_expires_at);
  const rowVersion =
    typeof row.metadata_row_version === "string" &&
    /^[0-9a-f]{64}$/.test(row.metadata_row_version)
      ? row.metadata_row_version
      : undefined;
  if (
    !uriCheck.ok ||
    cacheMode === undefined ||
    freshnessSource === undefined ||
    cacheMaxAgeSeconds === undefined ||
    !isConsistentCimdFreshness(
      cacheMode,
      freshnessSource,
      cacheMaxAgeSeconds,
    ) ||
    !etag.ok ||
    !lastModified.ok ||
    !cachedAt.ok ||
    cachedAt.value === null ||
    !expiresAt.ok ||
    expiresAt.value === null ||
    rowVersion === undefined
  ) {
    return storageError("corrupt cimd oauth client row metadata");
  }
  return {
    ok: true,
    value: {
      ...base.value,
      clientIdUri: uriCheck.uri,
      metadataCacheMode: cacheMode,
      metadataCacheFreshnessSource: freshnessSource,
      metadataCacheMaxAgeSeconds: cacheMaxAgeSeconds,
      metadataEtag: etag.value,
      metadataLastModified: lastModified.value,
      metadataCachedAt: cachedAt.value,
      metadataExpiresAt: expiresAt.value,
      metadataRowVersion: rowVersion,
    },
  };
}

function resolveClientRefParams(ref: OAuthClientIdRef): {
  readonly clientId: OAuthClientId | null;
  readonly clientIdUri: string | null;
} {
  return ref.clientIdUri !== undefined
    ? { clientId: null, clientIdUri: ref.clientIdUri }
    : { clientId: ref.clientId, clientIdUri: null };
}

export async function lookupOAuthClientByUri(
  rlsDb: RlsDb,
  clientIdUri: string,
): Promise<Result<CimdOAuthClientRecord | undefined, StorageFailure>> {
  const client = getInternalRlsClient(rlsDb);
  if (client === undefined) {
    return storageError("unrecognized database handle rejected at boundary");
  }
  try {
    const rows = await client.begin(async (tx) => {
      await tx`set local statement_timeout = '5s'`;
      await tx`set local lock_timeout = '2s'`;
      return tx`
        select
          client_id,
          client_id_uri,
          client_name,
          redirect_uris,
          grant_types,
          response_types,
          token_endpoint_auth_method,
          scopes,
          created_at,
          revoked_at,
          logo_uri,
          client_uri,
          policy_uri,
          tos_uri,
          metadata_cache_mode,
          metadata_cache_freshness_source,
          metadata_cache_max_age_seconds,
          metadata_etag,
          metadata_last_modified,
          metadata_cached_at,
          metadata_expires_at,
          metadata_row_version
        from private.lookup_oauth_client_by_uri(${clientIdUri}::text)`;
    });
    const row = rows[0];
    if (row === undefined) return { ok: true, value: undefined };
    if (!isRecord(row)) {
      return storageError("malformed lookup_oauth_client_by_uri row");
    }
    const parsed = parseCimdClientRow(row);
    if (!parsed.ok) return parsed;
    return { ok: true, value: parsed.value };
  } catch (error) {
    return storageError(errorMessage(error));
  }
}

export async function upsertCimdOAuthClient(
  rlsDb: RlsDb,
  input: UpsertCimdOAuthClientInput,
): Promise<Result<UpsertCimdOAuthClientOutcome, StorageFailure>> {
  const client = getInternalRlsClient(rlsDb);
  if (client === undefined) {
    return storageError("unrecognized database handle rejected at boundary");
  }
  try {
    const rows = await client.begin(async (tx) => {
      await tx`set local statement_timeout = '5s'`;
      await tx`set local lock_timeout = '2s'`;
      return tx`
        select
          outcome,
          client_id,
          client_id_uri,
          client_name,
          redirect_uris,
          grant_types,
          response_types,
          token_endpoint_auth_method,
          scopes,
          created_at,
          revoked_at,
          logo_uri,
          client_uri,
          policy_uri,
          tos_uri,
          metadata_cache_mode,
          metadata_cache_freshness_source,
          metadata_cache_max_age_seconds,
          metadata_etag,
          metadata_last_modified,
          metadata_cached_at,
          metadata_expires_at,
          metadata_row_version
        from private.upsert_cimd_oauth_client(
          ${input.clientIdUri}::text,
          ${input.clientName}::text,
          ${[...input.redirectUris]}::text[],
          ${[...input.grantTypes]}::text[],
          ${[...input.responseTypes]}::text[],
          ${[...input.scopes]}::text[],
          ${input.logoUri ?? null}::text,
          ${input.clientUri ?? null}::text,
          ${input.policyUri ?? null}::text,
          ${input.tosUri ?? null}::text,
          ${input.metadataCacheMode}::text,
          ${input.metadataEtag ?? null}::text,
          ${input.metadataLastModified ?? null}::text,
          ${input.metadataCachedAt.toISOString()}::timestamptz,
          ${input.metadataExpiresAt.toISOString()}::timestamptz,
          ${input.metadataCacheMaxAgeSeconds ?? null}::integer,
          ${input.expectedRowVersion ?? null}::text,
          ${input.metadataCacheFreshnessSource ?? null}::text
        )`;
    });
    const row = rows[0];
    if (!isRecord(row) || typeof row.outcome !== "string") {
      return storageError("upsert_cimd_oauth_client returned empty result");
    }
    if (row.outcome === "invalid_input") {
      return {
        ok: true,
        value: {
          _tag: "InvalidClientMetadata",
          reason: "invalid CIMD OAuth client metadata",
        },
      };
    }
    if (row.outcome === "conflict") {
      return {
        ok: true,
        value: {
          _tag: "Conflict",
          reason: "client metadata changed during authorization; retry request",
        },
      };
    }
    if (row.outcome === "revoked") {
      return {
        ok: true,
        value: {
          _tag: "Revoked",
          reason: "CIMD OAuth client has been revoked",
        },
      };
    }
    if (row.outcome !== "ok") {
      return storageError(
        `unexpected upsert_cimd_oauth_client outcome "${row.outcome}"`,
      );
    }
    const parsed = parseCimdClientRow(row);
    if (!parsed.ok) return parsed;
    return { ok: true, value: { _tag: "Upserted", client: parsed.value } };
  } catch (error) {
    return storageError(errorMessage(error));
  }
}

export async function touchCimdOAuthClientCache(
  rlsDb: RlsDb,
  input: TouchCimdOAuthClientCacheInput,
): Promise<Result<TouchCimdOAuthClientCacheOutcome, StorageFailure>> {
  const client = getInternalRlsClient(rlsDb);
  if (client === undefined) {
    return storageError("unrecognized database handle rejected at boundary");
  }
  try {
    const rows = await client.begin(async (tx) => {
      await tx`set local statement_timeout = '5s'`;
      await tx`set local lock_timeout = '2s'`;
      return tx`
        select
          outcome,
          client_id,
          client_id_uri,
          client_name,
          redirect_uris,
          grant_types,
          response_types,
          token_endpoint_auth_method,
          scopes,
          created_at,
          revoked_at,
          logo_uri,
          client_uri,
          policy_uri,
          tos_uri,
          metadata_cache_mode,
          metadata_cache_freshness_source,
          metadata_cache_max_age_seconds,
          metadata_etag,
          metadata_last_modified,
          metadata_cached_at,
          metadata_expires_at,
          metadata_row_version
        from private.touch_cimd_oauth_client_cache(
          ${input.clientIdUri}::text,
          ${input.metadataCacheMode}::text,
          ${input.metadataEtag ?? null}::text,
          ${input.metadataLastModified ?? null}::text,
          ${input.metadataCachedAt.toISOString()}::timestamptz,
          ${input.metadataExpiresAt.toISOString()}::timestamptz,
          ${input.metadataCacheMaxAgeSeconds ?? null}::integer,
          ${input.expectedRowVersion ?? null}::text,
          ${input.metadataCacheFreshnessSource ?? null}::text
        )`;
    });
    const row = rows[0];
    if (!isRecord(row) || typeof row.outcome !== "string") {
      return storageError(
        "touch_cimd_oauth_client_cache returned empty result",
      );
    }
    if (row.outcome === "invalid_input") {
      return {
        ok: true,
        value: {
          _tag: "InvalidInput",
          reason: "invalid CIMD cache metadata update",
        },
      };
    }
    if (row.outcome === "conflict") {
      return {
        ok: true,
        value: {
          _tag: "Conflict",
          reason: "client metadata changed during authorization; retry request",
        },
      };
    }
    if (row.outcome === "not_found") {
      return {
        ok: true,
        value: {
          _tag: "NotFound",
          reason: "CIMD OAuth client row does not exist",
        },
      };
    }
    if (row.outcome === "revoked") {
      return {
        ok: true,
        value: {
          _tag: "Revoked",
          reason: "CIMD OAuth client has been revoked",
        },
      };
    }
    if (row.outcome !== "ok") {
      return storageError(
        `unexpected touch_cimd_oauth_client_cache outcome "${row.outcome}"`,
      );
    }
    const parsed = parseCimdClientRow(row);
    if (!parsed.ok) return parsed;
    return { ok: true, value: { _tag: "Updated", client: parsed.value } };
  } catch (error) {
    return storageError(errorMessage(error));
  }
}

export type LockCimdOAuthClientFailure =
  | { readonly _tag: "Forbidden"; readonly reason: string }
  | { readonly _tag: "InvalidInput"; readonly reason: string };

export async function lockCimdOAuthClientInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: {
    readonly clientIdUri: string;
    readonly forUpdate: boolean;
  },
): Promise<Result<void, LockCimdOAuthClientFailure | StorageFailure>> {
  if (principal.kind !== "human") {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason:
          "active human principal required to authorize MCP OAuth clients",
      },
    };
  }
  const rows = await tx.execute(
    sql`select private.lock_cimd_oauth_client_in_tx(
      ${input.clientIdUri}::text,
      ${input.forUpdate}::boolean
    ) as outcome`,
  );
  const row = rows[0];
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return storageError("lock_cimd_oauth_client_in_tx returned empty result");
  }
  switch (row.outcome) {
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason:
            "active human principal required to authorize MCP OAuth clients",
        },
      };
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "invalid CIMD client_id URI",
        },
      };
    case "ok":
      return { ok: true, value: undefined };
    default:
      return storageError(
        `unexpected lock_cimd_oauth_client_in_tx outcome "${row.outcome}"`,
      );
  }
}

export async function issueOAuthAuthorizationCodeInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: IssueOAuthCodeInput,
): Promise<Result<IssuedOAuthCode, IssueOAuthCodeFailure | StorageFailure>> {
  if (principal.kind !== "human") {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason:
          "active human principal required to authorize MCP OAuth clients",
      },
    };
  }
  const generatedCode = generateOAuthToken(OAUTH_CODE_PREFIX);
  const clientRef = resolveClientRefParams(input);
  const serializeCimdAnchor = (anchor: CimdAnchorIssueInput): string => {
    switch (anchor.kind) {
      case "verify":
        return JSON.stringify({
          kind: "verify",
          expectedRowVersion: anchor.expectedRowVersion,
        });
      case "touch":
        return JSON.stringify({
          kind: "touch",
          expectedRowVersion: anchor.expectedRowVersion,
          metadataCacheMode: anchor.metadataCacheMode,
          metadataCacheFreshnessSource: anchor.metadataCacheFreshnessSource,
          metadataCacheMaxAgeSeconds: anchor.metadataCacheMaxAgeSeconds ?? null,
          metadataEtag: anchor.metadataEtag ?? null,
          metadataLastModified: anchor.metadataLastModified ?? null,
          metadataCachedAt: anchor.metadataCachedAt.toISOString(),
          metadataExpiresAt: anchor.metadataExpiresAt.toISOString(),
        });
      case "upsert":
        return JSON.stringify({
          kind: "upsert",
          expectedRowVersion: anchor.expectedRowVersion,
          clientName: anchor.clientName,
          redirectUris: [...anchor.redirectUris],
          grantTypes: [...anchor.grantTypes],
          responseTypes: [...anchor.responseTypes],
          scopes: [...anchor.scopes],
          logoUri: anchor.logoUri ?? null,
          clientUri: anchor.clientUri ?? null,
          policyUri: anchor.policyUri ?? null,
          tosUri: anchor.tosUri ?? null,
          metadataCacheMode: anchor.metadataCacheMode,
          metadataCacheFreshnessSource: anchor.metadataCacheFreshnessSource,
          metadataCacheMaxAgeSeconds: anchor.metadataCacheMaxAgeSeconds ?? null,
          metadataEtag: anchor.metadataEtag ?? null,
          metadataLastModified: anchor.metadataLastModified ?? null,
          metadataCachedAt: anchor.metadataCachedAt.toISOString(),
          metadataExpiresAt: anchor.metadataExpiresAt.toISOString(),
        });
      default: {
        const unhandled: never = anchor;
        return unhandled;
      }
    }
  };
  const cimdAnchorPayload =
    input.cimdAnchor === undefined
      ? null
      : serializeCimdAnchor(input.cimdAnchor);
  const rows = await tx.execute(
    sql`select
      outcome,
      workspace_id,
      connection_id,
      scopes,
      expires_at
    from private.issue_oauth_authorization_code_in_tx(
      ${generatedCode.tokenHash},
      ${clientRef.clientId}::uuid,
      ${input.connectionId}::uuid,
      ${input.redirectUri},
      ${input.resource},
      ${input.codeChallenge},
      array[${sql.join(
        input.scopes.map((scope) => sql`${scope}`),
        sql`, `,
      )}]::text[],
      ${clientRef.clientIdUri}::text,
      ${cimdAnchorPayload}::jsonb
    )`,
  );
  const row = rows[0];
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return storageError(
      "issue_oauth_authorization_code_in_tx returned empty result",
    );
  }
  switch (row.outcome) {
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason:
            "Only the owner of an AI can allow a client on it. If this AI has no owner, an owner or admin of the Workspace can set one. Only an owner or admin of the Workspace can allow a client on a service.",
        },
      };
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "invalid OAuth authorization code request",
        },
      };
    case "invalid_client":
      return {
        ok: false,
        error: {
          _tag: "InvalidClient",
          reason: "unknown or revoked OAuth client",
        },
      };
    case "invalid_scope":
      return {
        ok: false,
        error: {
          _tag: "InvalidScope",
          reason: "requested scopes are outside allowed client scopes",
        },
      };
    case "conflict":
      return {
        ok: false,
        error: {
          _tag: "Conflict",
          reason:
            "client metadata changed during authorization; retry approval",
        },
      };
    case "connection_unavailable":
      return {
        ok: false,
        error: {
          _tag: "ConnectionUnavailable",
          reason: "target MCP connection or participant is unavailable",
        },
      };
    case "ok": {
      const rawScopes = parsePgTextArray(row.scopes);
      if (
        typeof row.workspace_id !== "string" ||
        typeof row.connection_id !== "string" ||
        rawScopes === undefined
      ) {
        return storageError("corrupt issued OAuth code row");
      }
      const wsId = parseWorkspaceId(row.workspace_id);
      const connId = parseConnectionId(row.connection_id);
      const scopes = parseScopes(rawScopes);
      const expiresAt = parseOptionalDate(row.expires_at);
      if (
        !wsId.ok ||
        !connId.ok ||
        !scopes.ok ||
        !expiresAt.ok ||
        expiresAt.value === null
      ) {
        return storageError("corrupt issued OAuth code identifiers");
      }
      return {
        ok: true,
        value: {
          code: generatedCode.rawToken,
          workspaceId: wsId.value,
          connectionId: connId.value,
          scopes: scopes.value,
          expiresAt: expiresAt.value,
        },
      };
    }
    default:
      return storageError(
        `unexpected issue_oauth_authorization_code_in_tx outcome "${row.outcome}"`,
      );
  }
}

export async function issueCode(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: IssueOAuthCodeInput,
): Promise<Result<IssuedOAuthCode, IssueOAuthCodeFailure | DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    issueOAuthAuthorizationCodeInTx(tx, principal, input),
  );
}

function parseIssuedTokenRow(
  row: Readonly<Record<string, unknown>>,
  rawAccessToken: string,
  rawRefreshToken: string | undefined,
): Result<OAuthTokenFamily, StorageFailure> {
  const rawScopes = parsePgTextArray(row.scopes);
  if (
    typeof row.workspace_id !== "string" ||
    typeof row.connection_id !== "string" ||
    typeof row.participant_id !== "string" ||
    typeof row.credential_id !== "string" ||
    typeof row.family_id !== "string" ||
    rawScopes === undefined ||
    typeof row.expires_in !== "number" ||
    !Number.isSafeInteger(row.expires_in) ||
    row.expires_in <= 0
  ) {
    return storageError("unexpected OAuth token result column types");
  }
  const wsId = parseWorkspaceId(row.workspace_id);
  const connId = parseConnectionId(row.connection_id);
  const partId = parseParticipantId(row.participant_id);
  const credId = parseCredentialId(row.credential_id);
  const familyId = parseOAuthFamilyId(row.family_id);
  const scopes = parseScopes(rawScopes);
  if (
    !wsId.ok ||
    !connId.ok ||
    !partId.ok ||
    !credId.ok ||
    !familyId.ok ||
    !scopes.ok
  ) {
    return storageError("corrupt OAuth token identifiers");
  }
  return {
    ok: true,
    value: {
      workspaceId: wsId.value,
      connectionId: connId.value,
      participantId: partId.value,
      credentialId: credId.value,
      familyId: familyId.value,
      scopes: scopes.value,
      accessToken: rawAccessToken,
      ...(rawRefreshToken !== undefined
        ? { refreshToken: rawRefreshToken }
        : {}),
      tokenType: "Bearer",
      expiresIn: row.expires_in,
    },
  };
}

export async function exchangeCode(
  rlsDb: RlsDb,
  input: ExchangeOAuthCodeInput,
): Promise<Result<OAuthTokenResult, StorageFailure>> {
  const client = getInternalRlsClient(rlsDb);
  if (client === undefined) {
    return storageError("unrecognized database handle rejected at boundary");
  }
  const computedChallenge = isValidPkceVerifier(input.codeVerifier)
    ? computePkceS256Challenge(input.codeVerifier)
    : null;
  const codeHash = hashBearerToken(input.code);
  const generatedAccess = generateOAuthToken(MCP_ACCESS_TOKEN_PREFIX);
  const generatedRefresh = generateOAuthToken(OAUTH_REFRESH_TOKEN_PREFIX);
  const clientRef = resolveClientRefParams(input);
  try {
    const rows = await client.begin(async (tx) => {
      await tx`set local statement_timeout = '5s'`;
      await tx`set local lock_timeout = '2s'`;
      return tx`
        select
          outcome,
          workspace_id,
          connection_id,
          participant_id,
          credential_id,
          family_id,
          scopes,
          expires_in
        from private.exchange_oauth_code_in_tx(
          ${codeHash}::text,
          ${clientRef.clientId}::uuid,
          ${input.redirectUri}::text,
          ${input.resource}::text,
          ${computedChallenge}::text,
          ${generatedAccess.tokenHash}::text,
          ${generatedAccess.tokenHint}::text,
          ${generatedRefresh.tokenHash}::text,
          ${clientRef.clientIdUri}::text
        )`;
    });
    const row = rows[0];
    if (!isRecord(row) || typeof row.outcome !== "string") {
      return storageError("exchange_oauth_code_in_tx returned empty result");
    }
    switch (row.outcome) {
      case "ok": {
        const parsed = parseIssuedTokenRow(
          row,
          generatedAccess.rawToken,
          generatedRefresh.rawToken,
        );
        if (!parsed.ok) return parsed;
        return { ok: true, value: { _tag: "Issued", token: parsed.value } };
      }
      case "ok_no_refresh": {
        const parsed = parseIssuedTokenRow(
          row,
          generatedAccess.rawToken,
          undefined,
        );
        if (!parsed.ok) return parsed;
        return { ok: true, value: { _tag: "Issued", token: parsed.value } };
      }
      case "code_replayed": {
        let familyId: OAuthFamilyId | null = null;
        if (typeof row.family_id === "string") {
          const parsedFamily = parseOAuthFamilyId(row.family_id);
          if (!parsedFamily.ok) {
            return storageError("corrupt replayed family_id");
          }
          familyId = parsedFamily.value;
        }
        return {
          ok: true,
          value: {
            _tag: "CodeReplayed",
            familyId,
            reason: "authorization code was already used",
          },
        };
      }
      case "invalid_target":
        return {
          ok: true,
          value: {
            _tag: "InvalidTarget",
            reason: "resource does not match the authorized target",
          },
        };
      case "invalid_grant":
        return {
          ok: true,
          value: {
            _tag: "InvalidGrant",
            reason: "authorization code is invalid, expired, or mismatched",
          },
        };
      default:
        return storageError(
          `unexpected exchange_oauth_code_in_tx outcome "${row.outcome}"`,
        );
    }
  } catch (error) {
    return storageError(errorMessage(error));
  }
}

export async function refreshToken(
  rlsDb: RlsDb,
  input: RefreshOAuthTokenInput,
): Promise<Result<OAuthTokenResult, StorageFailure>> {
  const client = getInternalRlsClient(rlsDb);
  if (client === undefined) {
    return storageError("unrecognized database handle rejected at boundary");
  }
  const refreshHash = hashBearerToken(input.refreshToken);
  const generatedAccess = generateOAuthToken(MCP_ACCESS_TOKEN_PREFIX);
  const generatedRefresh = generateOAuthToken(OAUTH_REFRESH_TOKEN_PREFIX);
  const requestedScopesParam =
    input.requestedScopes === undefined ? null : [...input.requestedScopes];
  const clientRef = resolveClientRefParams(input);
  try {
    const rows = await client.begin(async (tx) => {
      await tx`set local statement_timeout = '5s'`;
      await tx`set local lock_timeout = '2s'`;
      return tx`
        select
          outcome,
          workspace_id,
          connection_id,
          participant_id,
          credential_id,
          family_id,
          scopes,
          expires_in
        from private.refresh_oauth_token_in_tx(
          ${refreshHash}::text,
          ${clientRef.clientId}::uuid,
          ${input.resource}::text,
          ${requestedScopesParam}::text[],
          ${generatedAccess.tokenHash}::text,
          ${generatedAccess.tokenHint}::text,
          ${generatedRefresh.tokenHash}::text,
          ${clientRef.clientIdUri}::text
        )`;
    });
    const row = rows[0];
    if (!isRecord(row) || typeof row.outcome !== "string") {
      return storageError("refresh_oauth_token_in_tx returned empty result");
    }
    switch (row.outcome) {
      case "ok": {
        const parsed = parseIssuedTokenRow(
          row,
          generatedAccess.rawToken,
          generatedRefresh.rawToken,
        );
        if (!parsed.ok) return parsed;
        return { ok: true, value: { _tag: "Issued", token: parsed.value } };
      }
      case "refresh_replayed": {
        if (typeof row.family_id !== "string") {
          return storageError("refresh_replayed missing family_id");
        }
        const parsedFamily = parseOAuthFamilyId(row.family_id);
        if (!parsedFamily.ok) {
          return storageError("corrupt refresh_replayed family_id");
        }
        return {
          ok: true,
          value: {
            _tag: "RefreshReplayed",
            familyId: parsedFamily.value,
            reason: "refresh token reuse detected; token family revoked",
          },
        };
      }
      case "invalid_target":
        return {
          ok: true,
          value: {
            _tag: "InvalidTarget",
            reason: "resource does not match the granted target",
          },
        };
      case "invalid_scope":
        return {
          ok: true,
          value: {
            _tag: "InvalidScope",
            reason: "requested scope exceeds granted OAuth scopes",
          },
        };
      case "invalid_grant":
        return {
          ok: true,
          value: {
            _tag: "InvalidGrant",
            reason: "refresh token is invalid, expired, or revoked",
          },
        };
      default:
        return storageError(
          `unexpected refresh_oauth_token_in_tx outcome "${row.outcome}"`,
        );
    }
  } catch (error) {
    return storageError(errorMessage(error));
  }
}

export async function revokeToken(
  rlsDb: RlsDb,
  input: RevokeOAuthTokenInput,
): Promise<Result<OAuthRevokeOutcome, StorageFailure>> {
  const client = getInternalRlsClient(rlsDb);
  if (client === undefined) {
    return storageError("unrecognized database handle rejected at boundary");
  }
  const tokenHash = hashBearerToken(input.token);
  const clientRef = resolveClientRefParams(input);
  try {
    const rows = await client.begin(async (tx) => {
      await tx`set local statement_timeout = '5s'`;
      await tx`set local lock_timeout = '2s'`;
      return tx`
        select
          outcome,
          family_id
        from private.revoke_oauth_token_in_tx(
          ${tokenHash}::text,
          ${clientRef.clientId}::uuid,
          ${clientRef.clientIdUri}::text
        )`;
    });
    const row = rows[0];
    if (!isRecord(row) || typeof row.outcome !== "string") {
      return storageError("revoke_oauth_token_in_tx returned empty result");
    }
    switch (row.outcome) {
      case "revoked": {
        if (typeof row.family_id !== "string") {
          return storageError("revoke_oauth_token_in_tx missing family_id");
        }
        const parsedFamily = parseOAuthFamilyId(row.family_id);
        if (!parsedFamily.ok) {
          return storageError("corrupt revoked family_id");
        }
        return {
          ok: true,
          value: { _tag: "Revoked", familyId: parsedFamily.value },
        };
      }
      case "noop":
        return { ok: true, value: { _tag: "Noop" } };
      default:
        return storageError(
          `unexpected revoke_oauth_token_in_tx outcome "${row.outcome}"`,
        );
    }
  } catch (error) {
    return storageError(errorMessage(error));
  }
}
