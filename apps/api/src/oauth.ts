import {
  routeLimit,
  resolveClientIp,
  resolveTrustedClientIp,
} from "./ip-limit";
import type { SharedRateLimitPort } from "@nech/runtime";
import type { OAuthTokenExchangeOutcome } from "@nech/application";
import { PARTICIPANT_SCOPES } from "@nech/auth";
import {
  buildOAuthAuthorizationServerMetadata,
  buildOAuthProtectedResourceMetadata,
  CLIENT_METADATA_URI_FIELDS,
  type ClientMetadataUriField,
} from "@nech/contracts";
import {
  CIMD_RATE_LIMIT_MAX_REQUESTS,
  CIMD_RATE_LIMIT_WINDOW_MS,
  parseCanonicalPublicOrigin,
  parseOAuthClientIdentifier,
} from "@nech/domain";
import {
  isRecord,
  redactSecrets,
  type NechProcessRuntime,
} from "@nech/runtime";
import type { Hono } from "hono";

export const DEFAULT_WEB_ORIGIN = "http://localhost:3700";
export const MAX_OAUTH_BODY_BYTES = 16_384;

export interface OAuthRegisterRateLimitConfig {
  readonly maxRequests: number;
  readonly windowMs: number;
  readonly maxEntries?: number | undefined;
}

const DEFAULT_OAUTH_REGISTER_RATE_LIMIT = {
  maxRequests: 20,
  windowMs: 60_000,
  maxEntries: 4096,
} as const;

export const DEFAULT_OAUTH_CIMD_FETCH_RATE_LIMIT = {
  maxRequests: CIMD_RATE_LIMIT_MAX_REQUESTS,
  windowMs: CIMD_RATE_LIMIT_WINDOW_MS,
  maxEntries: 4096,
} as const;

export interface ApiOriginConfig {
  readonly publicApiOrigin: string;
  readonly webOrigin: string;
  readonly canonicalMcpResource: string;
  readonly trustProxy: boolean;
  readonly internalClientIpSecret?: string | undefined;
}

export function resolvePublicConnectOrigin(
  env: Readonly<Record<string, string | undefined>>,
  config: ApiOriginConfig,
): string {
  return env.NECH_WEB_ORIGIN?.trim()
    ? config.webOrigin
    : config.publicApiOrigin;
}

export function parseApiOriginConfig(
  env: Readonly<Record<string, string | undefined>>,
  port: number,
): ApiOriginConfig {
  const isProduction = env.NODE_ENV === "production";
  const rawPublicApi = env.NECH_PUBLIC_API_URL;
  let publicApiOrigin: string;
  if (rawPublicApi === undefined || rawPublicApi.trim() === "") {
    if (isProduction) {
      throw new Error("NECH_PUBLIC_API_URL is required in production");
    }
    publicApiOrigin = `http://127.0.0.1:${port}`;
  } else {
    const parsed = parseCanonicalPublicOrigin(
      rawPublicApi,
      "NECH_PUBLIC_API_URL",
      isProduction,
    );
    if (!parsed.ok) {
      throw new Error(parsed.error);
    }
    publicApiOrigin = parsed.value;
  }

  const rawWebOrigin = env.NECH_WEB_ORIGIN;
  let webOrigin: string;
  if (rawWebOrigin === undefined || rawWebOrigin.trim() === "") {
    if (isProduction) {
      throw new Error("NECH_WEB_ORIGIN is required in production");
    }
    webOrigin = DEFAULT_WEB_ORIGIN;
  } else {
    const parsed = parseCanonicalPublicOrigin(
      rawWebOrigin,
      "NECH_WEB_ORIGIN",
      isProduction,
    );
    if (!parsed.ok) {
      throw new Error(parsed.error);
    }
    webOrigin = parsed.value;
  }

  const rawTrustProxy = env.NECH_TRUST_PROXY?.trim();
  if (
    rawTrustProxy !== undefined &&
    rawTrustProxy !== "" &&
    rawTrustProxy !== "0" &&
    rawTrustProxy !== "1"
  ) {
    throw new Error('NECH_TRUST_PROXY must be "0" or "1" when set');
  }

  const rawClientIpSecret = env.NECH_INTERNAL_CLIENT_IP_SECRET?.trim();
  if (
    rawClientIpSecret !== undefined &&
    rawClientIpSecret !== "" &&
    rawClientIpSecret.length < 32
  ) {
    throw new Error(
      "NECH_INTERNAL_CLIENT_IP_SECRET must be at least 32 characters when set",
    );
  }

  return {
    publicApiOrigin,
    webOrigin,
    canonicalMcpResource: `${publicApiOrigin}/mcp`,
    trustProxy: rawTrustProxy === "1",
    ...(rawClientIpSecret !== undefined && rawClientIpSecret !== ""
      ? { internalClientIpSecret: rawClientIpSecret }
      : {}),
  };
}

export function applyPublicOAuthCorsHeaders(
  headers: Headers,
  allowMethods: string,
): void {
  headers.set("access-control-allow-origin", "*");
  headers.set("access-control-allow-methods", allowMethods);
  headers.set(
    "access-control-allow-headers",
    "Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id, x-nech-workspace-id",
  );
  headers.set(
    "access-control-expose-headers",
    "WWW-Authenticate, Mcp-Session-Id",
  );
  headers.set("access-control-max-age", "600");
}

export function handlePublicOAuthCorsPreflight(allowMethods: string): Response {
  const headers = new Headers({ "cache-control": "no-store" });
  applyPublicOAuthCorsHeaders(headers, allowMethods);
  return new Response(null, { status: 204, headers });
}

type BoundedBodyReadResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: string };

async function readBoundedTextBody(
  request: Request,
  maxBytes: number,
): Promise<BoundedBodyReadResult> {
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return {
        ok: false,
        reason: "request body exceeds maximum allowed size",
      };
    }
  }
  const stream = request.body;
  if (stream === null) {
    return { ok: true, text: "" };
  }
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      const chunk = next.value;
      total += chunk.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return {
          ok: false,
          reason: "request body exceeds maximum allowed size",
        };
      }
      chunks.push(chunk);
    }
  } catch {
    return { ok: false, reason: "unable to read request body" };
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(combined) };
}

function isFormUrlEncodedContentType(rawHeader: string | null): boolean {
  if (rawHeader === null) return false;
  const mediaType = rawHeader.split(";")[0]?.trim().toLowerCase();
  return mediaType === "application/x-www-form-urlencoded";
}

function parseUniqueFormBody(
  bodyText: string,
):
  | { readonly ok: true; readonly fields: ReadonlyMap<string, string> }
  | { readonly ok: false; readonly reason: string } {
  const fields = new Map<string, string>();
  if (bodyText.trim() === "") {
    return { ok: true, fields };
  }
  const params = new URLSearchParams(bodyText);
  for (const [key, value] of params.entries()) {
    if (fields.has(key)) {
      return {
        ok: false,
        reason: `duplicate form parameter "${key}" is not allowed`,
      };
    }
    fields.set(key, value);
  }
  return { ok: true, fields };
}

function isStringArray(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) && value.every((entry) => typeof entry === "string")
  );
}

export interface OAuthTokenHttpResponse {
  readonly status: 200 | 400;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Readonly<Record<string, unknown>>;
}

export function formatOAuthTokenResult(
  outcome: OAuthTokenExchangeOutcome,
): OAuthTokenHttpResponse {
  const headers = {
    "cache-control": "no-store",
    pragma: "no-cache",
  } as const;
  switch (outcome._tag) {
    case "Issued":
      return {
        status: 200,
        headers,
        body: {
          access_token: outcome.token.accessToken,
          token_type: outcome.token.tokenType,
          expires_in: outcome.token.expiresIn,
          ...(outcome.token.refreshToken !== undefined
            ? { refresh_token: outcome.token.refreshToken }
            : {}),
          scope: outcome.token.scopes.join(" "),
        },
      };
    case "InvalidGrant":
    case "CodeReplayed":
    case "RefreshReplayed":
      return {
        status: 400,
        headers,
        body: {
          error: "invalid_grant",
          error_description: redactSecrets(outcome.reason),
        },
      };
    case "InvalidTarget":
      return {
        status: 400,
        headers,
        body: {
          error: "invalid_target",
          error_description: redactSecrets(outcome.reason),
        },
      };
    case "InvalidScope":
      return {
        status: 400,
        headers,
        body: {
          error: "invalid_scope",
          error_description: redactSecrets(outcome.reason),
        },
      };
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

function oauthJsonResponse(
  status: number,
  body: unknown,
  options: {
    readonly corsMethods?: string | undefined;
    readonly cacheControl?: string | undefined;
    readonly pragma?: string | undefined;
    readonly retryAfter?: string | undefined;
    readonly referrerPolicy?: string | undefined;
  } = {},
): Response {
  const headers = new Headers({
    "content-type": "application/json; charset=utf-8",
    "cache-control": options.cacheControl ?? "no-store",
  });
  if (options.pragma !== undefined) {
    headers.set("pragma", options.pragma);
  }
  if (options.retryAfter !== undefined) {
    headers.set("retry-after", options.retryAfter);
  }
  if (options.referrerPolicy !== undefined) {
    headers.set("referrer-policy", options.referrerPolicy);
  }
  if (options.corsMethods !== undefined) {
    applyPublicOAuthCorsHeaders(headers, options.corsMethods);
  }
  return new Response(JSON.stringify(body), { status, headers });
}

export interface OAuthRouteDeps {
  readonly runtime: NechProcessRuntime;
  readonly publicApiOrigin: string;
  readonly webOrigin: string;
  readonly canonicalMcpResource: string;
  readonly trustProxy: boolean;
  readonly internalClientIpSecret?: string | undefined;
  readonly now?: (() => Date) | undefined;
  readonly sharedLimiter?: SharedRateLimitPort | undefined;
  readonly registerRateLimit?: OAuthRegisterRateLimitConfig | undefined;
  readonly cimdFetchRateLimit?: OAuthRegisterRateLimitConfig | undefined;
  readonly cimdFetchLimiter?: ReturnType<typeof routeLimit> | undefined;
}

export function mountOAuthRoutes(app: Hono, deps: OAuthRouteDeps): void {
  const registerLimiter = routeLimit(
    deps.sharedLimiter,
    "oauth-register",
    deps.registerRateLimit ?? DEFAULT_OAUTH_REGISTER_RATE_LIMIT,
  );
  const cimdFetchLimiter =
    deps.cimdFetchLimiter ??
    routeLimit(
      deps.sharedLimiter,
      "oauth-cimd-fetch",
      deps.cimdFetchRateLimit ?? DEFAULT_OAUTH_CIMD_FETCH_RATE_LIMIT,
    );
  const protectedResourceDoc = buildOAuthProtectedResourceMetadata({
    resource: deps.canonicalMcpResource,
    authorizationServers: [deps.publicApiOrigin],
    scopesSupported: [...PARTICIPANT_SCOPES],
  });
  const authorizationServerDoc = buildOAuthAuthorizationServerMetadata({
    issuer: deps.publicApiOrigin,
    authorizationEndpoint: `${deps.webOrigin}/oauth/authorize`,
    tokenEndpoint: `${deps.publicApiOrigin}/oauth/token`,
    registrationEndpoint: `${deps.publicApiOrigin}/oauth/register`,
    revocationEndpoint: `${deps.publicApiOrigin}/oauth/revoke`,
    scopesSupported: [...PARTICIPANT_SCOPES],
  });

  for (const path of [
    "/.well-known/oauth-protected-resource",
    "/.well-known/oauth-protected-resource/mcp",
  ]) {
    app.options(path, () => handlePublicOAuthCorsPreflight("GET, OPTIONS"));
    app.get(path, () =>
      oauthJsonResponse(200, protectedResourceDoc, {
        corsMethods: "GET, OPTIONS",
        cacheControl: "public, max-age=300",
      }),
    );
  }

  for (const path of [
    "/.well-known/oauth-authorization-server",
    "/.well-known/openid-configuration",
  ]) {
    app.options(path, () => handlePublicOAuthCorsPreflight("GET, OPTIONS"));
    app.get(path, () =>
      oauthJsonResponse(200, authorizationServerDoc, {
        corsMethods: "GET, OPTIONS",
        cacheControl: "public, max-age=300",
      }),
    );
  }

  app.options("/oauth/register", () =>
    handlePublicOAuthCorsPreflight("POST, OPTIONS"),
  );
  app.post("/oauth/register", async (c) => {
    const nowMs = (deps.now ?? (() => new Date()))().getTime();
    const clientIp = resolveTrustedClientIp(c, {
      trustProxy: deps.trustProxy,
      internalClientIpSecret: deps.internalClientIpSecret,
      nowMs,
    });
    const rateCheck = await registerLimiter(clientIp, nowMs);
    if (rateCheck) {
      return oauthJsonResponse(
        429,
        {
          error: "invalid_client_metadata",
          error_description: "too many client registration requests",
        },
        {
          corsMethods: "POST, OPTIONS",
          retryAfter: String(rateCheck),
        },
      );
    }

    const bodyRead = await readBoundedTextBody(c.req.raw, MAX_OAUTH_BODY_BYTES);
    if (!bodyRead.ok) {
      return oauthJsonResponse(
        400,
        {
          error: "invalid_client_metadata",
          error_description: bodyRead.reason,
        },
        { corsMethods: "POST, OPTIONS" },
      );
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(bodyRead.text);
    } catch {
      return oauthJsonResponse(
        400,
        {
          error: "invalid_client_metadata",
          error_description: "malformed JSON request body",
        },
        { corsMethods: "POST, OPTIONS" },
      );
    }
    if (!isRecord(rawJson)) {
      return oauthJsonResponse(
        400,
        {
          error: "invalid_client_metadata",
          error_description: "client registration body must be a JSON object",
        },
        { corsMethods: "POST, OPTIONS" },
      );
    }
    if ("client_secret" in rawJson) {
      return oauthJsonResponse(
        400,
        {
          error: "invalid_client_metadata",
          error_description:
            "confidential clients with client_secret are not supported",
        },
        { corsMethods: "POST, OPTIONS" },
      );
    }
    if (typeof rawJson.client_name !== "string") {
      return oauthJsonResponse(
        400,
        {
          error: "invalid_client_metadata",
          error_description: "client_name must be a string",
        },
        { corsMethods: "POST, OPTIONS" },
      );
    }
    if (!isStringArray(rawJson.redirect_uris)) {
      return oauthJsonResponse(
        400,
        {
          error: "invalid_redirect_uri",
          error_description: "redirect_uris must be an array of URI strings",
        },
        { corsMethods: "POST, OPTIONS" },
      );
    }
    if (
      rawJson.grant_types !== undefined &&
      !isStringArray(rawJson.grant_types)
    ) {
      return oauthJsonResponse(
        400,
        {
          error: "invalid_client_metadata",
          error_description: "grant_types must be an array of strings",
        },
        { corsMethods: "POST, OPTIONS" },
      );
    }
    if (
      rawJson.response_types !== undefined &&
      !isStringArray(rawJson.response_types)
    ) {
      return oauthJsonResponse(
        400,
        {
          error: "invalid_client_metadata",
          error_description: "response_types must be an array of strings",
        },
        { corsMethods: "POST, OPTIONS" },
      );
    }
    if (
      rawJson.token_endpoint_auth_method !== undefined &&
      typeof rawJson.token_endpoint_auth_method !== "string"
    ) {
      return oauthJsonResponse(
        400,
        {
          error: "invalid_client_metadata",
          error_description: "token_endpoint_auth_method must be a string",
        },
        { corsMethods: "POST, OPTIONS" },
      );
    }
    if (rawJson.scope !== undefined && typeof rawJson.scope !== "string") {
      return oauthJsonResponse(
        400,
        {
          error: "invalid_client_metadata",
          error_description: "scope must be a space-delimited string",
        },
        { corsMethods: "POST, OPTIONS" },
      );
    }

    const readOptionalMetadataField = (
      field: ClientMetadataUriField,
    ):
      | { readonly ok: true; readonly value: string | undefined }
      | { readonly ok: false; readonly response: Response } => {
      if (!(field in rawJson) || rawJson[field] === undefined) {
        return { ok: true, value: undefined };
      }
      if (typeof rawJson[field] !== "string") {
        return {
          ok: false,
          response: oauthJsonResponse(
            400,
            {
              error: "invalid_client_metadata",
              error_description: `${field} must be a string`,
            },
            { corsMethods: "POST, OPTIONS" },
          ),
        };
      }
      return { ok: true, value: rawJson[field] };
    };

    const parsedMeta: Partial<Record<ClientMetadataUriField, string>> = {};
    for (const field of CLIENT_METADATA_URI_FIELDS) {
      const checked = readOptionalMetadataField(field);
      if (!checked.ok) {
        return checked.response;
      }
      if (checked.value !== undefined) {
        parsedMeta[field] = checked.value;
      }
    }

    const registered = await deps.runtime.runOAuthRegisterClient(
      {
        clientName: rawJson.client_name,
        redirectUris: rawJson.redirect_uris,
        grantTypes: rawJson.grant_types,
        responseTypes: rawJson.response_types,
        tokenEndpointAuthMethod: rawJson.token_endpoint_auth_method,
        scope: rawJson.scope,
        logoUri: parsedMeta.logo_uri,
        clientUri: parsedMeta.client_uri,
        policyUri: parsedMeta.policy_uri,
        tosUri: parsedMeta.tos_uri,
      },
      { signal: c.req.raw.signal },
    );
    if (!registered.ok) {
      return oauthJsonResponse(
        503,
        {
          error: "temporarily_unavailable",
          error_description: "storage temporarily unavailable",
        },
        { corsMethods: "POST, OPTIONS" },
      );
    }
    if (registered.value._tag === "Error") {
      return oauthJsonResponse(
        400,
        {
          error: registered.value.error,
          error_description: redactSecrets(registered.value.description),
        },
        { corsMethods: "POST, OPTIONS" },
      );
    }
    const client = registered.value.client;
    return oauthJsonResponse(
      201,
      {
        client_id: client.clientId,
        client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
        client_name: client.clientName,
        redirect_uris: client.redirectUris,
        grant_types: client.grantTypes,
        response_types: client.responseTypes,
        token_endpoint_auth_method: client.tokenEndpointAuthMethod,
        scope: client.scopes.join(" "),
        ...(client.logoUri !== null ? { logo_uri: client.logoUri } : {}),
        ...(client.clientUri !== null ? { client_uri: client.clientUri } : {}),
        ...(client.policyUri !== null ? { policy_uri: client.policyUri } : {}),
        ...(client.tosUri !== null ? { tos_uri: client.tosUri } : {}),
      },
      { corsMethods: "POST, OPTIONS" },
    );
  });

  app.post("/oauth/authorize/validate", async (c) => {
    const bodyRead = await readBoundedTextBody(c.req.raw, MAX_OAUTH_BODY_BYTES);
    if (!bodyRead.ok) {
      return oauthJsonResponse(
        400,
        {
          valid: false,
          redirectAllowed: false,
          error: "invalid_request",
          errorDescription: bodyRead.reason,
        },
        { referrerPolicy: "no-referrer" },
      );
    }
    let rawJson: unknown;
    try {
      rawJson = JSON.parse(bodyRead.text);
    } catch {
      return oauthJsonResponse(
        400,
        {
          valid: false,
          redirectAllowed: false,
          error: "invalid_request",
          errorDescription: "malformed JSON request body",
        },
        { referrerPolicy: "no-referrer" },
      );
    }
    if (!isRecord(rawJson)) {
      return oauthJsonResponse(
        400,
        {
          valid: false,
          redirectAllowed: false,
          error: "invalid_request",
          errorDescription: "validation payload must be a JSON object",
        },
        { referrerPolicy: "no-referrer" },
      );
    }

    const rawClientId =
      typeof rawJson.client_id === "string" ? rawJson.client_id : undefined;
    const parsedClient =
      rawClientId !== undefined
        ? parseOAuthClientIdentifier(rawClientId)
        : undefined;
    const readOptionalString = (key: string): string | undefined => {
      const value = rawJson[key];
      return typeof value === "string" ? value : undefined;
    };
    const nowMs = (deps.now ?? (() => new Date()))().getTime();
    const clientIp = resolveTrustedClientIp(c, {
      trustProxy: deps.trustProxy,
      internalClientIpSecret: deps.internalClientIpSecret,
      nowMs,
    });

    const validated = await deps.runtime.runOAuthValidateAuthorize(
      {
        clientIdentifier: parsedClient?.ok ? parsedClient.value : null,
        redirectUri: readOptionalString("redirect_uri"),
        responseType: readOptionalString("response_type"),
        codeChallenge: readOptionalString("code_challenge"),
        codeChallengeMethod: readOptionalString("code_challenge_method"),
        scope: readOptionalString("scope"),
        resource: readOptionalString("resource"),
        state: readOptionalString("state"),
        canonicalResource: deps.canonicalMcpResource,
        checkUncachedCimdFetchRateLimit: () =>
          cimdFetchLimiter(clientIp, nowMs),
      },
      { signal: c.req.raw.signal },
    );
    if (!validated.ok) {
      return oauthJsonResponse(
        503,
        {
          error: "temporarily_unavailable",
          error_description: "storage temporarily unavailable",
        },
        { referrerPolicy: "no-referrer" },
      );
    }
    if (
      !validated.value.valid &&
      !validated.value.redirectAllowed &&
      validated.value.retryAfterSeconds !== undefined
    ) {
      return oauthJsonResponse(
        429,
        {
          valid: false,
          redirectAllowed: false,
          error: validated.value.error,
          errorDescription: validated.value.errorDescription,
        },
        {
          referrerPolicy: "no-referrer",
          retryAfter: String(validated.value.retryAfterSeconds),
        },
      );
    }
    return oauthJsonResponse(200, validated.value, {
      referrerPolicy: "no-referrer",
    });
  });

  app.options("/oauth/token", () =>
    handlePublicOAuthCorsPreflight("POST, OPTIONS"),
  );
  const tokenLimit = routeLimit(deps.sharedLimiter, "oauth-token", {
    maxRequests: 60,
    windowMs: 60000,
  });
  app.post("/oauth/token", async (c) => {
    const tokenCors = {
      corsMethods: "POST, OPTIONS",
      cacheControl: "no-store",
      pragma: "no-cache",
    } as const;

    const retry = await tokenLimit(
      resolveClientIp(c, deps.trustProxy),
      deps.now?.().getTime() ?? Date.now(),
    );
    if (retry)
      return oauthJsonResponse(
        429,
        { error: "invalid_request", error_description: "too many requests" },
        { ...tokenCors, retryAfter: String(retry) },
      );

    if (new URL(c.req.url).searchParams.size > 0) {
      return oauthJsonResponse(
        400,
        {
          error: "invalid_request",
          error_description:
            "token parameters must be sent in the form body, not query string",
        },
        tokenCors,
      );
    }
    if (!isFormUrlEncodedContentType(c.req.raw.headers.get("content-type"))) {
      return oauthJsonResponse(
        400,
        {
          error: "invalid_request",
          error_description:
            "Content-Type must be application/x-www-form-urlencoded",
        },
        tokenCors,
      );
    }
    if (c.req.raw.headers.get("authorization") !== null) {
      return oauthJsonResponse(
        400,
        {
          error: "invalid_client",
          error_description:
            "public PKCE clients must not send Authorization headers to /oauth/token",
        },
        tokenCors,
      );
    }

    const bodyRead = await readBoundedTextBody(c.req.raw, MAX_OAUTH_BODY_BYTES);
    if (!bodyRead.ok) {
      return oauthJsonResponse(
        400,
        {
          error: "invalid_request",
          error_description: bodyRead.reason,
        },
        tokenCors,
      );
    }
    const parsedForm = parseUniqueFormBody(bodyRead.text);
    if (!parsedForm.ok) {
      return oauthJsonResponse(
        400,
        {
          error: "invalid_request",
          error_description: parsedForm.reason,
        },
        tokenCors,
      );
    }
    const fields = parsedForm.fields;
    if (fields.has("client_secret")) {
      return oauthJsonResponse(
        400,
        {
          error: "invalid_client",
          error_description: "public PKCE clients must not send client_secret",
        },
        tokenCors,
      );
    }

    const rawClientId = fields.get("client_id");
    if (rawClientId === undefined || rawClientId.trim() === "") {
      return oauthJsonResponse(
        400,
        {
          error: "invalid_client",
          error_description: "client_id is required",
        },
        tokenCors,
      );
    }
    const parsedClient = parseOAuthClientIdentifier(rawClientId);
    if (!parsedClient.ok) {
      return oauthJsonResponse(
        400,
        {
          error: "invalid_client",
          error_description: "malformed client_id",
        },
        tokenCors,
      );
    }

    const grantType = fields.get("grant_type");
    if (grantType === undefined || grantType.trim() === "") {
      return oauthJsonResponse(
        400,
        {
          error: "invalid_request",
          error_description: "grant_type is required",
        },
        tokenCors,
      );
    }

    if (grantType === "authorization_code") {
      const code = fields.get("code");
      const redirectUri = fields.get("redirect_uri");
      const codeVerifier = fields.get("code_verifier");
      if (
        code === undefined ||
        code.trim() === "" ||
        redirectUri === undefined ||
        redirectUri.trim() === "" ||
        codeVerifier === undefined ||
        codeVerifier.trim() === ""
      ) {
        return oauthJsonResponse(
          400,
          {
            error: "invalid_request",
            error_description:
              "code, redirect_uri, and code_verifier are required",
          },
          tokenCors,
        );
      }
      const exchanged = await deps.runtime.runOAuthExchangeCode(
        {
          code,
          clientIdentifier: parsedClient.value,
          redirectUri,
          resource: fields.get("resource"),
          canonicalResource: deps.canonicalMcpResource,
          codeVerifier,
        },
        { signal: c.req.raw.signal },
      );
      if (!exchanged.ok) {
        return oauthJsonResponse(
          503,
          {
            error: "temporarily_unavailable",
            error_description: "storage temporarily unavailable",
          },
          tokenCors,
        );
      }
      const formatted = formatOAuthTokenResult(exchanged.value);
      return oauthJsonResponse(formatted.status, formatted.body, {
        corsMethods: "POST, OPTIONS",
        cacheControl: formatted.headers["cache-control"],
        pragma: formatted.headers.pragma,
      });
    }

    if (grantType === "refresh_token") {
      const refreshToken = fields.get("refresh_token");
      if (refreshToken === undefined || refreshToken.trim() === "") {
        return oauthJsonResponse(
          400,
          {
            error: "invalid_request",
            error_description: "refresh_token is required",
          },
          tokenCors,
        );
      }
      const refreshed = await deps.runtime.runOAuthRefreshToken(
        {
          refreshToken,
          clientIdentifier: parsedClient.value,
          resource: fields.get("resource"),
          canonicalResource: deps.canonicalMcpResource,
          scope: fields.get("scope"),
        },
        { signal: c.req.raw.signal },
      );
      if (!refreshed.ok) {
        return oauthJsonResponse(
          503,
          {
            error: "temporarily_unavailable",
            error_description: "storage temporarily unavailable",
          },
          tokenCors,
        );
      }
      const formatted = formatOAuthTokenResult(refreshed.value);
      return oauthJsonResponse(formatted.status, formatted.body, {
        corsMethods: "POST, OPTIONS",
        cacheControl: formatted.headers["cache-control"],
        pragma: formatted.headers.pragma,
      });
    }

    return oauthJsonResponse(
      400,
      {
        error: "unsupported_grant_type",
        error_description: "grant_type is not supported",
      },
      tokenCors,
    );
  });

  app.options("/oauth/revoke", () =>
    handlePublicOAuthCorsPreflight("POST, OPTIONS"),
  );
  const revokeLimit = routeLimit(deps.sharedLimiter, "oauth-revoke", {
    maxRequests: 60,
    windowMs: 60000,
  });
  app.post("/oauth/revoke", async (c) => {
    const revokeCors = {
      corsMethods: "POST, OPTIONS",
      cacheControl: "no-store",
      pragma: "no-cache",
    } as const;

    const retry = await revokeLimit(
      resolveClientIp(c, deps.trustProxy),
      deps.now?.().getTime() ?? Date.now(),
    );
    if (retry)
      return oauthJsonResponse(
        429,
        { error: "invalid_request", error_description: "too many requests" },
        { ...revokeCors, retryAfter: String(retry) },
      );

    if (new URL(c.req.url).searchParams.size > 0) {
      return oauthJsonResponse(
        400,
        {
          error: "invalid_request",
          error_description:
            "revocation parameters must be sent in the form body, not query string",
        },
        revokeCors,
      );
    }
    if (!isFormUrlEncodedContentType(c.req.raw.headers.get("content-type"))) {
      return oauthJsonResponse(
        400,
        {
          error: "invalid_request",
          error_description:
            "Content-Type must be application/x-www-form-urlencoded",
        },
        revokeCors,
      );
    }
    if (c.req.raw.headers.get("authorization") !== null) {
      return oauthJsonResponse(
        400,
        {
          error: "invalid_client",
          error_description:
            "public PKCE clients must not send Authorization headers to /oauth/revoke",
        },
        revokeCors,
      );
    }

    const bodyRead = await readBoundedTextBody(c.req.raw, MAX_OAUTH_BODY_BYTES);
    if (!bodyRead.ok) {
      return oauthJsonResponse(
        400,
        {
          error: "invalid_request",
          error_description: bodyRead.reason,
        },
        revokeCors,
      );
    }
    const parsedForm = parseUniqueFormBody(bodyRead.text);
    if (!parsedForm.ok) {
      return oauthJsonResponse(
        400,
        {
          error: "invalid_request",
          error_description: parsedForm.reason,
        },
        revokeCors,
      );
    }
    const fields = parsedForm.fields;
    if (fields.has("client_secret")) {
      return oauthJsonResponse(
        400,
        {
          error: "invalid_client",
          error_description: "public PKCE clients must not send client_secret",
        },
        revokeCors,
      );
    }

    const rawClientId = fields.get("client_id");
    if (rawClientId === undefined || rawClientId.trim() === "") {
      return oauthJsonResponse(
        400,
        {
          error: "invalid_client",
          error_description: "client_id is required",
        },
        revokeCors,
      );
    }
    const parsedClient = parseOAuthClientIdentifier(rawClientId);
    if (!parsedClient.ok) {
      return oauthJsonResponse(
        400,
        {
          error: "invalid_client",
          error_description: "malformed client_id",
        },
        revokeCors,
      );
    }

    const token = fields.get("token");
    if (token === undefined || token.trim() === "") {
      return oauthJsonResponse(
        400,
        {
          error: "invalid_request",
          error_description: "token is required",
        },
        revokeCors,
      );
    }

    const revoked = await deps.runtime.runOAuthRevokeToken(
      {
        token,
        clientIdentifier: parsedClient.value,
      },
      { signal: c.req.raw.signal },
    );
    if (!revoked.ok) {
      return oauthJsonResponse(
        503,
        {
          error: "temporarily_unavailable",
          error_description: "storage temporarily unavailable",
        },
        revokeCors,
      );
    }
    if (revoked.value._tag === "InvalidClient") {
      return oauthJsonResponse(
        400,
        {
          error: "invalid_client",
          error_description: redactSecrets(revoked.value.reason),
        },
        revokeCors,
      );
    }
    const okHeaders = new Headers({
      "cache-control": "no-store",
      pragma: "no-cache",
    });
    applyPublicOAuthCorsHeaders(okHeaders, "POST, OPTIONS");
    return new Response(null, { status: 200, headers: okHeaders });
  });
}
