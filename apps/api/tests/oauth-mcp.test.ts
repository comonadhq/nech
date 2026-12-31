import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  ImplementationSchema,
  LATEST_PROTOCOL_VERSION,
  SUPPORTED_PROTOCOL_VERSIONS,
} from "@modelcontextprotocol/sdk/types.js";
import {
  createSecretCipher,
  hashBearerToken,
  parseSecretKeyRing,
  PARTICIPANT_SCOPES,
} from "@nech/auth";
import {
  buildMcpServerInfo,
  MAX_INLINE_ICON_BYTES,
  MAX_SERVER_INFO_JSON_CHARS,
  NECH_ICON_PNG_URL,
  NECH_MCP_DOCS_URL,
  NECH_RESOURCE_NAME,
} from "@nech/contracts";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  type RlsDb,
} from "@nech/db";
import type { CimdFetchRequest, CimdFetchResult } from "@nech/application";
import {
  createProcessRuntime,
  createRlsProcessLayer,
  isRecord,
  makeCimdMetadataFake,
  type NechProcessRuntime,
} from "@nech/runtime";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import postgres from "postgres";
import {
  createApiApp,
  createBunApiFetchHandler,
  createJoseJwtVerifier,
  formatOAuthTokenResult,
  parseApiOriginConfig,
} from "../src";
import { stackSetting } from "../../../tooling/stack-settings";

const ADMIN_URL = stackSetting("NECH_TEST_ADMIN_DB_URL");
const RUNTIME_URL = stackSetting("NECH_TEST_RUNTIME_DB_URL");
const TEST_ISSUER = "http://127.0.0.1:55321/auth/v1";
const TEST_AUDIENCE = "authenticated";
const PUBLIC_API_ORIGIN = "https://api.nech.example";
const WEB_ORIGIN = "https://app.nech.example";
const CANONICAL_RESOURCE = `${PUBLIC_API_ORIGIN}/mcp`;

function makePkcePair(): {
  readonly verifier: string;
  readonly challenge: string;
} {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256")
    .update(verifier, "utf8")
    .digest("base64url");
  return { verifier, challenge };
}

async function readJsonObj(res: Response): Promise<Record<string, unknown>> {
  const parsed: unknown = await res.json();
  if (!isRecord(parsed)) {
    throw new Error(`expected JSON object, got ${typeof parsed}`);
  }
  return parsed;
}

function formRequest(
  path: string,
  params: Readonly<Record<string, string>>,
  extraHeaders: Readonly<Record<string, string>> = {},
): Request {
  const body = new URLSearchParams(params).toString();
  return new Request(`${PUBLIC_API_ORIGIN}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      ...extraHeaders,
    },
    body,
  });
}

describe("apps/api B10 MCP OAuth 2.1 PKCE, discovery, audience isolation, and signing-secret metadata", () => {
  const admin = postgres(ADMIN_URL, { max: 4, prepare: false });
  const wsAId = randomUUID();
  const wsBId = randomUUID();
  const ownerAUserId = randomUUID();
  const memberAUserId = randomUUID();
  const ownerBUserId = randomUUID();
  const partOwnerAId = randomUUID();
  const partMemberAId = randomUUID();
  const partAgentAId = randomUUID();
  const partOwnerBId = randomUUID();
  const partAgentBId = randomUUID();
  const connMcpAId = randomUUID();
  const connWebhookAId = randomUUID();
  const connMcpBId = randomUUID();
  const credPatAId = randomUUID();
  const convAId = randomUUID();
  const convBId = randomUUID();

  const patTokenA = `nech_pat_${randomBytes(32).toString("base64url")}`;
  const keyBase64 = randomBytes(32).toString("base64");

  let runtimeDb: RlsDb;
  let processRuntime: NechProcessRuntime;
  let lookupStore: ReturnType<typeof createPgCredentialLookupStore>;
  let jwtVerifier: ReturnType<typeof createJoseJwtVerifier>;
  let app: ReturnType<typeof createApiApp>;
  let ownerAJwt: string;
  let memberAJwt: string;
  let ownerBJwt: string;
  let currentNow = new Date();

  beforeAll(async () => {
    const keyRing = parseSecretKeyRing({
      NECH_SECRET_KEYS: `b10api:${keyBase64}`,
      NECH_SECRET_ACTIVE_KEY_ID: "b10api",
    });
    if (!keyRing.ok) throw new Error(keyRing.error.reason);
    const secretCipher = createSecretCipher(keyRing.value);
    runtimeDb = createRlsDb({ connectionString: RUNTIME_URL, max: 8 });
    processRuntime = createProcessRuntime(
      createRlsProcessLayer(runtimeDb, { secretCipher }),
    );
    lookupStore = createPgCredentialLookupStore(runtimeDb);

    const { publicKey, privateKey } = await generateKeyPair("ES256");
    const jwk = await exportJWK(publicKey);
    jwk.kid = "b10-oauth-es256";
    jwtVerifier = createJoseJwtVerifier({
      mode: "jwks",
      jwks: { keys: [jwk] },
      issuer: TEST_ISSUER,
      audience: TEST_AUDIENCE,
    });

    const signJwt = async (userId: string) =>
      new SignJWT({ role: "authenticated" })
        .setProtectedHeader({ alg: "ES256", kid: "b10-oauth-es256" })
        .setSubject(userId)
        .setIssuer(TEST_ISSUER)
        .setAudience(TEST_AUDIENCE)
        .setExpirationTime("2h")
        .sign(privateKey);

    ownerAJwt = await signJwt(ownerAUserId);
    memberAJwt = await signJwt(memberAUserId);
    ownerBJwt = await signJwt(ownerBUserId);

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsAId}::uuid, ${`b10-oauth-a-${wsAId.slice(0, 8)}`}, 'B10 OAuth Workspace A'),
      (${wsBId}::uuid, ${`b10-oauth-b-${wsBId.slice(0, 8)}`}, 'B10 OAuth Workspace B')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${partOwnerAId}::uuid, ${wsAId}::uuid, 'human', 'owner', ${ownerAUserId}::uuid, 'Owner A'),
      (${partMemberAId}::uuid, ${wsAId}::uuid, 'human', 'member', ${memberAUserId}::uuid, 'Member A'),
      (${partAgentAId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'Agent A'),
      (${partOwnerBId}::uuid, ${wsBId}::uuid, 'human', 'owner', ${ownerBUserId}::uuid, 'Owner B'),
      (${partAgentBId}::uuid, ${wsBId}::uuid, 'agent', 'member', null, 'Agent B')`;
    await admin`update public.participants set owner_participant_id = ${partOwnerAId}::uuid where id = ${partAgentAId}::uuid`;
    await admin`update public.participants set owner_participant_id = ${partOwnerBId}::uuid where id = ${partAgentBId}::uuid`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values
      (${connMcpAId}::uuid, ${wsAId}::uuid, ${partAgentAId}::uuid, 'mcp', 'chatgpt'),
      (${connWebhookAId}::uuid, ${wsAId}::uuid, ${partAgentAId}::uuid, 'webhook', 'custom'),
      (${connMcpBId}::uuid, ${wsBId}::uuid, ${partAgentBId}::uuid, 'mcp', 'grok')`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_prefix, token_hint, token_hash, scopes) values
      (${credPatAId}::uuid, ${wsAId}::uuid, ${partAgentAId}::uuid, ${connMcpAId}::uuid, null, 'machine', 'nech_pat_', ${patTokenA.slice(-4)}, ${hashBearerToken(patTokenA)}, array['messages:read', 'messages:send'])`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${convAId}::uuid, ${wsAId}::uuid, 'public_channel'),
      (${convBId}::uuid, ${wsBId}::uuid, 'public_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values
      (${convAId}::uuid, ${wsAId}::uuid, 'general', 'General A', 'Workspace A general'),
      (${convBId}::uuid, ${wsBId}::uuid, 'general', 'General B', 'Workspace B general')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsAId}::uuid, ${convAId}::uuid, ${partOwnerAId}::uuid, 'owner'),
      (${wsAId}::uuid, ${convAId}::uuid, ${partMemberAId}::uuid, 'member'),
      (${wsAId}::uuid, ${convAId}::uuid, ${partAgentAId}::uuid, 'member'),
      (${wsBId}::uuid, ${convBId}::uuid, ${partOwnerBId}::uuid, 'owner'),
      (${wsBId}::uuid, ${convBId}::uuid, ${partAgentBId}::uuid, 'member')`;

    app = createApiApp({
      runtime: processRuntime,
      lookupStore,
      jwtVerifier,
      publicApiOrigin: PUBLIC_API_ORIGIN,
      webOrigin: WEB_ORIGIN,
      now: () => currentNow,
      oauthRegisterRateLimit: {
        maxRequests: 50,
        windowMs: 60_000,
        maxEntries: 64,
      },
    });
  });

  afterAll(async () => {
    await processRuntime.dispose();
    await runtimeDb.close();
    await admin.end({ timeout: 5 });
  });

  async function registerClient(
    targetApp: ReturnType<typeof createApiApp>,
    overrides: Readonly<Record<string, unknown>> = {},
    remoteAddress?: string,
  ): Promise<Response> {
    const req = new Request(`${PUBLIC_API_ORIGIN}/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "Test MCP Client",
        redirect_uris: [
          "http://127.0.0.1/callback",
          "https://client.example.com/cb",
        ],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        ...overrides,
      }),
    });
    return remoteAddress !== undefined
      ? targetApp.fetch(req, { remoteAddress })
      : targetApp.fetch(req);
  }

  async function approveCode(params: {
    readonly clientId: string;
    readonly redirectUri: string;
    readonly codeChallenge: string;
    readonly scopes: readonly string[];
    readonly resource?: string;
    readonly state?: string;
    readonly target?: Readonly<Record<string, unknown>>;
    readonly jwt?: string;
    readonly workspaceId?: string;
  }): Promise<Response> {
    return app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/oauth/approve`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${params.jwt ?? ownerAJwt}`,
          "x-nech-workspace-id": params.workspaceId ?? wsAId,
        },
        body: JSON.stringify({
          clientId: params.clientId,
          redirectUri: params.redirectUri,
          codeChallenge: params.codeChallenge,
          codeChallengeMethod: "S256",
          scopes: params.scopes,
          ...(params.resource !== undefined
            ? { resource: params.resource }
            : {}),
          ...(params.state !== undefined ? { state: params.state } : {}),
          target: params.target ?? {
            mode: "existing",
            connectionId: connMcpAId,
          },
        }),
      }),
    );
  }

  test("[control:b10-mcp-discovery] parses origin env fail-closed and serves RFC 9728 and RFC 8414 metadata with scoped CORS", async () => {
    expect(parseApiOriginConfig({}, 3701)).toEqual({
      publicApiOrigin: "http://127.0.0.1:3701",
      webOrigin: "http://localhost:3700",
      canonicalMcpResource: "http://127.0.0.1:3701/mcp",
      trustProxy: false,
    });
    expect(
      parseApiOriginConfig(
        {
          NODE_ENV: "production",
          NECH_PUBLIC_API_URL: "https://api.nech.example",
          NECH_WEB_ORIGIN: "https://app.nech.example",
          NECH_TRUST_PROXY: "1",
        },
        3701,
      ),
    ).toEqual({
      publicApiOrigin: "https://api.nech.example",
      webOrigin: "https://app.nech.example",
      canonicalMcpResource: "https://api.nech.example/mcp",
      trustProxy: true,
    });
    expect(() =>
      parseApiOriginConfig({ NODE_ENV: "production" }, 3701),
    ).toThrow(/NECH_PUBLIC_API_URL/);
    expect(() =>
      parseApiOriginConfig(
        {
          NODE_ENV: "production",
          NECH_PUBLIC_API_URL: "http://api.nech.example",
          NECH_WEB_ORIGIN: "https://app.nech.example",
        },
        3701,
      ),
    ).toThrow(/https/);
    expect(() =>
      parseApiOriginConfig(
        {
          NECH_PUBLIC_API_URL: "https://api.nech.example/",
          NECH_WEB_ORIGIN: "https://app.nech.example",
        },
        3701,
      ),
    ).toThrow(/trailing slash/);
    expect(() =>
      parseApiOriginConfig(
        {
          NODE_ENV: "production",
          NECH_PUBLIC_API_URL: "https://api.nech.example",
        },
        3701,
      ),
    ).toThrow(/NECH_WEB_ORIGIN/);
    expect(() =>
      parseApiOriginConfig({ NECH_TRUST_PROXY: "yes" }, 3701),
    ).toThrow(/NECH_TRUST_PROXY/);

    for (const path of [
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource/mcp",
    ]) {
      const opt = await app.fetch(
        new Request(`${PUBLIC_API_ORIGIN}${path}`, { method: "OPTIONS" }),
      );
      expect(opt.status).toBe(204);
      expect(opt.headers.get("access-control-allow-origin")).toBe("*");
      expect(opt.headers.get("access-control-allow-credentials")).toBeNull();
      expect(opt.headers.get("access-control-expose-headers")).toContain(
        "WWW-Authenticate",
      );

      const res = await app.fetch(new Request(`${PUBLIC_API_ORIGIN}${path}`));
      expect(res.status).toBe(200);
      expect(res.headers.get("access-control-allow-origin")).toBe("*");
      expect(res.headers.get("access-control-allow-credentials")).toBeNull();
      expect(res.headers.get("cache-control")).toBe("public, max-age=300");
      expect(await res.json()).toEqual({
        resource: CANONICAL_RESOURCE,
        resource_name: NECH_RESOURCE_NAME,
        authorization_servers: [PUBLIC_API_ORIGIN],
        bearer_methods_supported: ["header"],
        scopes_supported: [...PARTICIPANT_SCOPES],
        resource_documentation: NECH_MCP_DOCS_URL,
      });
    }

    const expectedAsDoc = {
      issuer: PUBLIC_API_ORIGIN,
      authorization_endpoint: `${WEB_ORIGIN}/oauth/authorize`,
      token_endpoint: `${PUBLIC_API_ORIGIN}/oauth/token`,
      registration_endpoint: `${PUBLIC_API_ORIGIN}/oauth/register`,
      revocation_endpoint: `${PUBLIC_API_ORIGIN}/oauth/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      revocation_endpoint_auth_methods_supported: ["none"],
      client_id_metadata_document_supported: true,
      scopes_supported: [...PARTICIPANT_SCOPES],
      service_documentation: NECH_MCP_DOCS_URL,
    };

    for (const path of [
      "/.well-known/oauth-authorization-server",
      "/.well-known/openid-configuration",
    ]) {
      const opt = await app.fetch(
        new Request(`${PUBLIC_API_ORIGIN}${path}`, { method: "OPTIONS" }),
      );
      expect(opt.status).toBe(204);
      expect(opt.headers.get("access-control-allow-origin")).toBe("*");
      expect(opt.headers.get("access-control-allow-credentials")).toBeNull();

      const asRes = await app.fetch(new Request(`${PUBLIC_API_ORIGIN}${path}`));
      expect(asRes.status).toBe(200);
      expect(asRes.headers.get("access-control-allow-origin")).toBe("*");
      expect(asRes.headers.get("access-control-allow-credentials")).toBeNull();
      expect(asRes.headers.get("cache-control")).toBe("public, max-age=300");
      const asJson = await readJsonObj(asRes);
      expect(asJson).toEqual(expectedAsDoc);
      expect("op_policy_uri" in asJson).toBe(false);
      expect("op_tos_uri" in asJson).toBe(false);
      expect("jwks_uri" in asJson).toBe(false);
      expect("id_token_signing_alg_values_supported" in asJson).toBe(false);
      expect("subject_types_supported" in asJson).toBe(false);
    }
  });

  test("[control:b10-oauth-dcr-harden] enforces RFC 7591 public PKCE metadata, requestIP rate limits, X-Forwarded-For spoofing immunity, and bounded map eviction", async () => {
    let clockMs = Date.now();
    const limitedApp = createApiApp({
      runtime: processRuntime,
      lookupStore,
      jwtVerifier,
      publicApiOrigin: PUBLIC_API_ORIGIN,
      webOrigin: WEB_ORIGIN,
      trustProxy: false,
      now: () => new Date(clockMs),
      oauthRegisterRateLimit: {
        maxRequests: 2,
        windowMs: 60_000,
        maxEntries: 2,
      },
    });

    const bunHandler = createBunApiFetchHandler(limitedApp);
    const makeRegReq = (xff: string) =>
      new Request(`${PUBLIC_API_ORIGIN}/oauth/register`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": xff,
        },
        body: JSON.stringify({
          client_name: "Spoof Test",
          redirect_uris: ["http://127.0.0.1/cb"],
          token_endpoint_auth_method: "none",
        }),
      });
    const fakeServer = (ip: string) => ({
      timeout: () => undefined,
      requestIP: () => ({ address: ip }),
    });

    const r1 = await bunHandler(
      makeRegReq("1.1.1.1"),
      fakeServer("198.51.100.10"),
    );
    expect(r1.status).toBe(201);
    const r2 = await bunHandler(
      makeRegReq("2.2.2.2"),
      fakeServer("198.51.100.10"),
    );
    expect(r2.status).toBe(201);
    const r3 = await bunHandler(
      makeRegReq("3.3.3.3"),
      fakeServer("198.51.100.10"),
    );
    expect(r3.status).toBe(429);
    expect(Number(r3.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    expect(r3.headers.get("access-control-allow-origin")).toBe("*");

    const rOtherIp1 = await bunHandler(
      makeRegReq("4.4.4.4"),
      fakeServer("198.51.100.11"),
    );
    expect(rOtherIp1.status).toBe(201);
    const rOtherIp2 = await bunHandler(
      makeRegReq("5.5.5.5"),
      fakeServer("198.51.100.12"),
    );
    expect(rOtherIp2.status).toBe(201);
    clockMs += 1_000;
    const rEvictedIp = await bunHandler(
      makeRegReq("6.6.6.6"),
      fakeServer("198.51.100.10"),
    );
    expect(rEvictedIp.status).toBe(201);

    const proxyApp = createApiApp({
      runtime: processRuntime,
      lookupStore,
      jwtVerifier,
      publicApiOrigin: PUBLIC_API_ORIGIN,
      webOrigin: WEB_ORIGIN,
      trustProxy: true,
      oauthRegisterRateLimit: {
        maxRequests: 1,
        windowMs: 60_000,
        maxEntries: 8,
      },
    });
    const proxyHandler = createBunApiFetchHandler(proxyApp);
    const p1 = await proxyHandler(
      makeRegReq("1.1.1.1, 203.0.113.7"),
      fakeServer("10.0.0.1"),
    );
    expect(p1.status).toBe(201);
    const p2 = await proxyHandler(
      makeRegReq("2.2.2.2, 203.0.113.7"),
      fakeServer("10.0.0.2"),
    );
    expect(p2.status).toBe(429);
    const p3 = await proxyHandler(
      makeRegReq("1.1.1.1, 203.0.113.8"),
      fakeServer("10.0.0.1"),
    );
    expect(p3.status).toBe(201);
    const makeFlyRegReq = (flyClientIp: string, xff: string) =>
      new Request(`${PUBLIC_API_ORIGIN}/oauth/register`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "fly-client-ip": flyClientIp,
          "x-forwarded-for": xff,
        },
        body: JSON.stringify({
          client_name: "Fly Proxy Client",
          redirect_uris: ["http://127.0.0.1/cb"],
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
        }),
      });
    const f1 = await proxyHandler(
      makeFlyRegReq("198.51.100.77", "9.9.9.1, 10.0.0.1"),
      fakeServer("10.0.0.1"),
    );
    expect(f1.status).toBe(201);
    const f2 = await proxyHandler(
      makeFlyRegReq("198.51.100.77", "9.9.9.2, 10.0.0.2"),
      fakeServer("10.0.0.2"),
    );
    expect(f2.status).toBe(429);

    const confidentialRes = await registerClient(app, {
      token_endpoint_auth_method: "client_secret_basic",
    });
    expect(confidentialRes.status).toBe(400);
    expect((await readJsonObj(confidentialRes)).error).toBe(
      "invalid_client_metadata",
    );

    const withSecretRes = await registerClient(app, {
      client_secret: "should-fail",
    });
    expect(withSecretRes.status).toBe(400);
    expect((await readJsonObj(withSecretRes)).error).toBe(
      "invalid_client_metadata",
    );

    const ssrfUriRes = await registerClient(app, {
      redirect_uris: ["http://169.254.169.254/latest/meta-data"],
    });
    expect(ssrfUriRes.status).toBe(400);
    expect((await readJsonObj(ssrfUriRes)).error).toBe("invalid_redirect_uri");

    const customSchemeRes = await registerClient(app, {
      redirect_uris: ["myapp://callback"],
    });
    expect(customSchemeRes.status).toBe(400);
    expect((await readJsonObj(customSchemeRes)).error).toBe(
      "invalid_redirect_uri",
    );
  });

  test("[control:b10-oauth-pkce-http] [control:b10-oauth-resource-http] [control:b10-oauth-token-contract] [control:b10-oauth-tx-commit-http] [control:b10-oauth-replay-family] enforces authorize validation, S256 PKCE, RFC 8707 resource, form-only token contract, committed burns, and replay family revocation", async () => {
    const regRes = await registerClient(app, {
      client_name: "PKCE Lifecycle Client",
      redirect_uris: ["http://127.0.0.1/callback"],
    });
    expect(regRes.status).toBe(201);
    const regJson = await readJsonObj(regRes);
    const clientId = String(regJson.client_id);

    const pkce = makePkcePair();
    const dynamicRedirect = "http://127.0.0.1:49221/callback";

    const unverifiedValidate = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/oauth/authorize/validate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_id: clientId,
          redirect_uri: "https://evil.example.com/steal",
          response_type: "code",
          code_challenge: pkce.challenge,
          code_challenge_method: "S256",
        }),
      }),
    );
    expect(unverifiedValidate.status).toBe(200);
    expect(
      unverifiedValidate.headers.get("access-control-allow-origin"),
    ).toBeNull();
    expect(await readJsonObj(unverifiedValidate)).toMatchObject({
      valid: false,
      redirectAllowed: false,
      error: "invalid_redirect_uri",
    });

    const plainPkceValidate = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/oauth/authorize/validate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_id: clientId,
          redirect_uri: dynamicRedirect,
          response_type: "code",
          code_challenge: pkce.challenge,
          code_challenge_method: "plain",
          state: "st-plain-1",
        }),
      }),
    );
    const plainJson = await readJsonObj(plainPkceValidate);
    expect(plainJson.valid).toBe(false);
    expect(plainJson.redirectAllowed).toBe(true);
    expect(String(plainJson.redirectTo)).toContain("error=invalid_request");
    expect(String(plainJson.redirectTo)).toContain("state=st-plain-1");

    const okValidate = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/oauth/authorize/validate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_id: clientId,
          redirect_uri: dynamicRedirect,
          response_type: "code",
          code_challenge: pkce.challenge,
          code_challenge_method: "S256",
          resource: "https://API.NECH.EXAMPLE/mcp/",
          scope: "messages:read messages:send",
          state: "st-ok-1",
        }),
      }),
    );
    expect(await readJsonObj(okValidate)).toMatchObject({
      valid: true,
      clientId,
      redirectUri: dynamicRedirect,
      resource: CANONICAL_RESOURCE,
      scopes: ["messages:read", "messages:send"],
      state: "st-ok-1",
    });

    const memberApprove = await approveCode({
      clientId,
      redirectUri: dynamicRedirect,
      codeChallenge: pkce.challenge,
      scopes: ["messages:read"],
      jwt: memberAJwt,
    });
    expect(memberApprove.status).toBe(403);
    expect(memberApprove.headers.get("access-control-allow-origin")).toBeNull();
    expect(memberApprove.headers.get("referrer-policy")).toBe("no-referrer");

    const patApprove = await approveCode({
      clientId,
      redirectUri: dynamicRedirect,
      codeChallenge: pkce.challenge,
      scopes: ["messages:read"],
      jwt: patTokenA,
    });
    expect(patApprove.status).toBe(403);

    const jsonTokenRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ grant_type: "authorization_code" }),
      }),
    );
    expect(jsonTokenRes.status).toBe(400);
    expect(jsonTokenRes.headers.get("cache-control")).toBe("no-store");
    expect(jsonTokenRes.headers.get("pragma")).toBe("no-cache");
    expect((await readJsonObj(jsonTokenRes)).error).toBe("invalid_request");

    const queryTokenRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/oauth/token?code=leak`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "grant_type=authorization_code",
      }),
    );
    expect(queryTokenRes.status).toBe(400);
    expect((await readJsonObj(queryTokenRes)).error).toBe("invalid_request");

    const dupKeyTokenRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: `grant_type=authorization_code&client_id=${clientId}&resource=a&resource=b`,
      }),
    );
    expect(dupKeyTokenRes.status).toBe(400);
    expect((await readJsonObj(dupKeyTokenRes)).error).toBe("invalid_request");

    const basicAuthTokenRes = await app.fetch(
      formRequest(
        "/oauth/token",
        { grant_type: "authorization_code", client_id: clientId },
        { authorization: "Basic dGVzdDpzZWNyZXQ=" },
      ),
    );
    expect(basicAuthTokenRes.status).toBe(400);
    expect((await readJsonObj(basicAuthTokenRes)).error).toBe("invalid_client");

    const clientSecretTokenRes = await app.fetch(
      formRequest("/oauth/token", {
        grant_type: "authorization_code",
        client_id: clientId,
        client_secret: "secret",
      }),
    );
    expect(clientSecretTokenRes.status).toBe(400);
    expect((await readJsonObj(clientSecretTokenRes)).error).toBe(
      "invalid_client",
    );

    const wrongResourceApprove = await approveCode({
      clientId,
      redirectUri: dynamicRedirect,
      codeChallenge: pkce.challenge,
      scopes: ["messages:read"],
    });
    expect(wrongResourceApprove.status).toBe(201);
    const wrongResourceCode = String(
      (await readJsonObj(wrongResourceApprove)).code,
    );

    const badTargetTokenRes = await app.fetch(
      formRequest("/oauth/token", {
        grant_type: "authorization_code",
        client_id: clientId,
        code: wrongResourceCode,
        redirect_uri: dynamicRedirect,
        code_verifier: pkce.verifier,
        resource: "https://evil.example/mcp",
      }),
    );
    expect(badTargetTokenRes.status).toBe(400);
    expect((await readJsonObj(badTargetTokenRes)).error).toBe("invalid_target");

    const retryBurnedRes = await app.fetch(
      formRequest("/oauth/token", {
        grant_type: "authorization_code",
        client_id: clientId,
        code: wrongResourceCode,
        redirect_uri: dynamicRedirect,
        code_verifier: pkce.verifier,
      }),
    );
    expect(retryBurnedRes.status).toBe(400);
    expect((await readJsonObj(retryBurnedRes)).error).toBe("invalid_grant");

    const wrongPortApprove = await approveCode({
      clientId,
      redirectUri: dynamicRedirect,
      codeChallenge: pkce.challenge,
      scopes: ["messages:read"],
    });
    const wrongPortCode = String((await readJsonObj(wrongPortApprove)).code);
    const wrongPortRes = await app.fetch(
      formRequest("/oauth/token", {
        grant_type: "authorization_code",
        client_id: clientId,
        code: wrongPortCode,
        redirect_uri: "http://127.0.0.1:49222/callback",
        code_verifier: pkce.verifier,
      }),
    );
    expect(wrongPortRes.status).toBe(400);
    expect((await readJsonObj(wrongPortRes)).error).toBe("invalid_grant");

    const goodApprove = await approveCode({
      clientId,
      redirectUri: dynamicRedirect,
      codeChallenge: pkce.challenge,
      scopes: ["messages:read", "messages:send"],
      state: "ok-state",
    });
    expect(goodApprove.status).toBe(201);
    expect(goodApprove.headers.get("access-control-allow-origin")).toBeNull();
    expect(goodApprove.headers.get("cache-control")).toBe("no-store");
    expect(goodApprove.headers.get("referrer-policy")).toBe("no-referrer");
    const goodApproveJson = await readJsonObj(goodApprove);
    const authCode = String(goodApproveJson.code);
    expect(String(goodApproveJson.redirectTo)).toContain(`code=${authCode}`);
    expect(String(goodApproveJson.redirectTo)).toContain("state=ok-state");

    const tokenRes = await app.fetch(
      formRequest("/oauth/token", {
        grant_type: "authorization_code",
        client_id: clientId,
        code: authCode,
        redirect_uri: dynamicRedirect,
        code_verifier: pkce.verifier,
      }),
    );
    expect(tokenRes.status).toBe(200);
    expect(tokenRes.headers.get("cache-control")).toBe("no-store");
    expect(tokenRes.headers.get("pragma")).toBe("no-cache");
    const tokenJson = await readJsonObj(tokenRes);
    const accessToken1 = String(tokenJson.access_token);
    const refreshToken1 = String(tokenJson.refresh_token);
    expect(accessToken1.startsWith("nech_mcp_")).toBe(true);
    expect(refreshToken1.startsWith("nech_mrf_")).toBe(true);
    expect(tokenJson.token_type).toBe("Bearer");
    expect(tokenJson.expires_in).toBe(3600);
    expect(tokenJson.scope).toBe("messages:read messages:send");

    const escalateRes = await app.fetch(
      formRequest("/oauth/token", {
        grant_type: "refresh_token",
        client_id: clientId,
        refresh_token: refreshToken1,
        scope: "messages:read channels:write",
      }),
    );
    expect(escalateRes.status).toBe(400);
    expect((await readJsonObj(escalateRes)).error).toBe("invalid_scope");

    const downscopeRes = await app.fetch(
      formRequest("/oauth/token", {
        grant_type: "refresh_token",
        client_id: clientId,
        refresh_token: refreshToken1,
        resource: `${CANONICAL_RESOURCE}/`,
        scope: "messages:read",
      }),
    );
    expect(downscopeRes.status).toBe(200);
    const downscopeJson = await readJsonObj(downscopeRes);
    const accessToken2 = String(downscopeJson.access_token);
    const refreshToken2 = String(downscopeJson.refresh_token);
    expect(downscopeJson.scope).toBe("messages:read");
    expect(accessToken2).not.toBe(accessToken1);
    expect(refreshToken2).not.toBe(refreshToken1);

    const replayCodeRes = await app.fetch(
      formRequest("/oauth/token", {
        grant_type: "authorization_code",
        client_id: clientId,
        code: authCode,
        redirect_uri: dynamicRedirect,
        code_verifier: pkce.verifier,
      }),
    );
    expect(replayCodeRes.status).toBe(400);
    expect((await readJsonObj(replayCodeRes)).error).toBe("invalid_grant");

    const mcpAfterCodeReplay = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${accessToken2}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/list",
          params: {},
        }),
      }),
    );
    expect(mcpAfterCodeReplay.status).toBe(401);

    const authOnlyClientRes = await registerClient(app, {
      client_name: "Auth Code Only Client",
      grant_types: ["authorization_code"],
      redirect_uris: ["http://127.0.0.1/auth-only-cb"],
    });
    expect(authOnlyClientRes.status).toBe(201);
    const authOnlyClientId = String(
      (await readJsonObj(authOnlyClientRes)).client_id,
    );
    const authOnlyPkce = makePkcePair();
    const authOnlyApprove = await approveCode({
      clientId: authOnlyClientId,
      redirectUri: "http://127.0.0.1:49991/auth-only-cb",
      codeChallenge: authOnlyPkce.challenge,
      scopes: ["messages:read"],
    });
    expect(authOnlyApprove.status).toBe(201);
    const authOnlyCode = String((await readJsonObj(authOnlyApprove)).code);
    const authOnlyTokenRes = await app.fetch(
      formRequest("/oauth/token", {
        grant_type: "authorization_code",
        client_id: authOnlyClientId,
        code: authOnlyCode,
        redirect_uri: "http://127.0.0.1:49991/auth-only-cb",
        code_verifier: authOnlyPkce.verifier,
      }),
    );
    expect(authOnlyTokenRes.status).toBe(200);
    const authOnlyTokenJson = await readJsonObj(authOnlyTokenRes);
    expect(String(authOnlyTokenJson.access_token)).toStartWith("nech_mcp_");
    expect(authOnlyTokenJson.refresh_token).toBeUndefined();

    const nulClientNameRes = await registerClient(app, {
      client_name: "bot\u0000x",
    });
    expect(nulClientNameRes.status).toBe(400);
    expect((await readJsonObj(nulClientNameRes)).error).toBe(
      "invalid_client_metadata",
    );

    const longStateValidateRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/oauth/authorize/validate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_id: clientId,
          redirect_uri: dynamicRedirect,
          response_type: "code",
          code_challenge: pkce.challenge,
          code_challenge_method: "S256",
          state: "s".repeat(513),
        }),
      }),
    );
    expect(longStateValidateRes.status).toBe(200);
    const longStateBody = await readJsonObj(longStateValidateRes);
    expect(longStateBody.valid).toBe(false);
    expect(longStateBody.error).toBe("invalid_request");

    const nulPkce = makePkcePair();
    const nulApprove = await approveCode({
      clientId,
      redirectUri: dynamicRedirect,
      codeChallenge: nulPkce.challenge,
      scopes: ["messages:read"],
    });
    expect(nulApprove.status).toBe(201);
    const nulCode = String((await readJsonObj(nulApprove)).code);
    const nulRedirectExchange = await app.fetch(
      formRequest("/oauth/token", {
        grant_type: "authorization_code",
        client_id: clientId,
        code: nulCode,
        redirect_uri: `${dynamicRedirect}\u0000`,
        code_verifier: nulPkce.verifier,
      }),
    );
    expect(nulRedirectExchange.status).toBe(400);
    expect((await readJsonObj(nulRedirectExchange)).error).toBe(
      "invalid_grant",
    );

    const retryAfterNulBurn = await app.fetch(
      formRequest("/oauth/token", {
        grant_type: "authorization_code",
        client_id: clientId,
        code: nulCode,
        redirect_uri: dynamicRedirect,
        code_verifier: nulPkce.verifier,
      }),
    );
    expect(retryAfterNulBurn.status).toBe(400);
    expect((await readJsonObj(retryAfterNulBurn)).error).toBe("invalid_grant");
    expect(mcpAfterCodeReplay.headers.get("www-authenticate")).toBe(
      `Bearer resource_metadata="${PUBLIC_API_ORIGIN}/.well-known/oauth-protected-resource/mcp", error="invalid_token"`,
    );

    const refreshAfterCodeReplay = await app.fetch(
      formRequest("/oauth/token", {
        grant_type: "refresh_token",
        client_id: clientId,
        refresh_token: refreshToken2,
      }),
    );
    expect(refreshAfterCodeReplay.status).toBe(400);
    expect((await readJsonObj(refreshAfterCodeReplay)).error).toBe(
      "invalid_grant",
    );

    const formatted = formatOAuthTokenResult({
      _tag: "InvalidGrant",
      reason: `bad ${accessToken2}`,
    });
    expect(formatted.status).toBe(400);
    expect(String(formatted.body.error_description)).not.toContain(
      accessToken2,
    );
  });

  test("[control:b10-mcp-http-edge] [control:b10-oauth-audience-http] [control:b10-oauth-admin-revoke-family-http] [control:b10-oauth-revoke-client-http] enforces /mcp 401/403/405/CORS, derived workspace MCP SDK calls, audience isolation, admin synchronous family revoke, and client-owned /oauth/revoke", async () => {
    const regA = await registerClient(app, {
      client_name: "MCP Client A",
      redirect_uris: ["https://mcp-a.example.com/callback"],
    });
    const clientAId = String((await readJsonObj(regA)).client_id);
    const regB = await registerClient(app, {
      client_name: "MCP Client B",
      redirect_uris: ["https://mcp-b.example.com/callback"],
    });
    const clientBId = String((await readJsonObj(regB)).client_id);

    const unauthMcp = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/list",
          params: {},
        }),
      }),
    );
    expect(unauthMcp.status).toBe(401);
    expect(unauthMcp.headers.get("www-authenticate")).toBe(
      `Bearer resource_metadata="${PUBLIC_API_ORIGIN}/.well-known/oauth-protected-resource/mcp"`,
    );
    expect(unauthMcp.headers.get("access-control-allow-origin")).toBe("*");
    expect(unauthMcp.headers.get("access-control-expose-headers")).toContain(
      "WWW-Authenticate",
    );

    for (const method of ["GET", "DELETE", "HEAD"] as const) {
      const mRes = await app.fetch(
        new Request(`${PUBLIC_API_ORIGIN}/mcp`, { method }),
      );
      expect(mRes.status).toBe(405);
      expect(mRes.headers.get("allow")).toBe("GET, POST, DELETE, OPTIONS");
      expect(mRes.headers.get("access-control-allow-origin")).toBe("*");
      if (method === "HEAD") {
        expect(await mRes.text()).toBe("");
      }
    }
    const optMcp = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/mcp`, { method: "OPTIONS" }),
    );
    expect(optMcp.status).toBe(204);
    expect(optMcp.headers.get("access-control-allow-origin")).toBe("*");

    const pkce = makePkcePair();
    const approveNewConn = await approveCode({
      clientId: clientAId,
      redirectUri: "https://mcp-a.example.com/callback",
      codeChallenge: pkce.challenge,
      scopes: ["messages:read", "messages:send"],
      target: {
        mode: "create",
        displayName: "OAuth Created Agent",
        participantKind: "agent",
        provider: "chatgpt",
      },
    });
    expect(approveNewConn.status).toBe(201);
    const approveJson = await readJsonObj(approveNewConn);
    const createdConnectionId = String(approveJson.connectionId);

    const exchanged = await app.fetch(
      formRequest("/oauth/token", {
        grant_type: "authorization_code",
        client_id: clientAId,
        code: String(approveJson.code),
        redirect_uri: "https://mcp-a.example.com/callback",
        code_verifier: pkce.verifier,
      }),
    );
    expect(exchanged.status).toBe(200);
    const token1 = await readJsonObj(exchanged);
    const mcpAccess1 = String(token1.access_token);
    const mcpRefresh1 = String(token1.refresh_token);

    const client = new Client({ name: "oauth-sdk-client", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(
      new URL(CANONICAL_RESOURCE),
      {
        requestInit: {
          headers: { authorization: `Bearer ${mcpAccess1}` },
        },
        fetch: async (input, init) =>
          app.fetch(new Request(String(input), init)),
      },
    );
    await client.connect(transport);
    try {
      const listed = await client.listTools();
      const toolNames = listed.tools.map((tool) => tool.name);
      expect(toolNames).toContain("workspaces_shell");
      expect(toolNames).toContain("messages_send");
      expect(toolNames).not.toContain("channels_create");
      expect(
        toolNames
          .filter((name) => /connection|deliver|oauth/i.test(name))
          .sort(),
      ).toEqual([
        "connections_create_sandbox_token",
        "connections_list_sandbox_tokens",
        "connections_revoke_sandbox_token",
      ]);

      const shellResult = await client.callTool({
        name: "workspaces_shell",
        arguments: {},
      });
      expect(shellResult.isError).not.toBe(true);
      expect(shellResult.structuredContent).toMatchObject({
        workspace: { id: wsAId },
      });
    } finally {
      await client.close();
    }

    const malformedWsHeader = await app.fetch(
      new Request(CANONICAL_RESOURCE, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${mcpAccess1}`,
          "x-nech-workspace-id": "not-a-uuid",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/list",
          params: {},
        }),
      }),
    );
    expect(malformedWsHeader.status).toBe(401);

    const mismatchedWsHeader = await app.fetch(
      new Request(CANONICAL_RESOURCE, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${mcpAccess1}`,
          "x-nech-workspace-id": wsBId,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/list",
          params: {},
        }),
      }),
    );
    expect(mismatchedWsHeader.status).toBe(403);
    expect(mismatchedWsHeader.headers.get("www-authenticate")).toBeNull();

    for (const req of [
      new Request(`${PUBLIC_API_ORIGIN}/v1/workspace-shell`, {
        method: "GET",
        headers: {
          authorization: `Bearer ${mcpAccess1}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
      new Request(`${PUBLIC_API_ORIGIN}/trpc/workspaces.shell?input=%7B%7D`, {
        method: "GET",
        headers: {
          authorization: `Bearer ${mcpAccess1}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
      new Request(`${PUBLIC_API_ORIGIN}/v1/realtime/tickets`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${mcpAccess1}`,
          "x-nech-workspace-id": wsAId,
        },
        body: "{}",
      }),
      new Request(`${PUBLIC_API_ORIGIN}/v1/me/workspaces`, {
        method: "GET",
        headers: { authorization: `Bearer ${mcpAccess1}` },
      }),
    ]) {
      const isolatedRes = await app.fetch(req);
      expect(isolatedRes.status).toBe(401);
    }

    const refreshed = await app.fetch(
      formRequest("/oauth/token", {
        grant_type: "refresh_token",
        client_id: clientAId,
        refresh_token: mcpRefresh1,
      }),
    );
    expect(refreshed.status).toBe(200);
    const token2 = await readJsonObj(refreshed);
    const mcpAccess2 = String(token2.access_token);
    const mcpRefresh2 = String(token2.refresh_token);

    const listCredsRes = await app.fetch(
      new Request(
        `${PUBLIC_API_ORIGIN}/v1/connection-credentials?connectionId=${createdConnectionId}`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${ownerAJwt}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(listCredsRes.status).toBe(200);
    const credsJson = await readJsonObj(listCredsRes);
    const credentials = Array.isArray(credsJson.credentials)
      ? credsJson.credentials.filter(isRecord)
      : [];
    expect(credentials.length).toBe(2);
    const firstMcpCredId = String(credentials[0]?.credentialId);

    const rotateMcpRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/connection-credentials/rotate`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${ownerAJwt}`,
          "x-nech-workspace-id": wsAId,
        },
        body: JSON.stringify({ credentialId: firstMcpCredId }),
      }),
    );
    expect(rotateMcpRes.status).toBe(400);

    const crossClientRevoke = await app.fetch(
      formRequest("/oauth/revoke", {
        client_id: clientBId,
        token: mcpRefresh2,
      }),
    );
    expect(crossClientRevoke.status).toBe(200);

    const stillAliveAfterCrossRevoke = await app.fetch(
      new Request(CANONICAL_RESOURCE, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${mcpAccess2}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/list",
          params: {},
        }),
      }),
    );
    expect(stillAliveAfterCrossRevoke.status).toBe(200);

    const unknownClientRevoke = await app.fetch(
      formRequest("/oauth/revoke", {
        client_id: randomUUID(),
        token: mcpRefresh2,
      }),
    );
    expect(unknownClientRevoke.status).toBe(400);
    expect((await readJsonObj(unknownClientRevoke)).error).toBe(
      "invalid_client",
    );

    const adminRevokeRes = await app.fetch(
      new Request(
        `${PUBLIC_API_ORIGIN}/v1/connection-credentials?credentialId=${firstMcpCredId}`,
        {
          method: "DELETE",
          headers: {
            authorization: `Bearer ${ownerAJwt}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(adminRevokeRes.status).toBe(200);

    for (const token of [mcpAccess1, mcpAccess2]) {
      const deadMcp = await app.fetch(
        new Request(CANONICAL_RESOURCE, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/list",
            params: {},
          }),
        }),
      );
      expect(deadMcp.status).toBe(401);
    }
    const deadRefresh = await app.fetch(
      formRequest("/oauth/token", {
        grant_type: "refresh_token",
        client_id: clientAId,
        refresh_token: mcpRefresh2,
      }),
    );
    expect(deadRefresh.status).toBe(400);

    const pkce2 = makePkcePair();
    const approveForOwnerRevoke = await approveCode({
      clientId: clientAId,
      redirectUri: "https://mcp-a.example.com/callback",
      codeChallenge: pkce2.challenge,
      scopes: ["messages:read"],
    });
    const tokenForRevoke = await readJsonObj(
      await app.fetch(
        formRequest("/oauth/token", {
          grant_type: "authorization_code",
          client_id: clientAId,
          code: String((await readJsonObj(approveForOwnerRevoke)).code),
          redirect_uri: "https://mcp-a.example.com/callback",
          code_verifier: pkce2.verifier,
        }),
      ),
    );
    const ownerRevoke = await app.fetch(
      formRequest("/oauth/revoke", {
        client_id: clientAId,
        token: String(tokenForRevoke.access_token),
      }),
    );
    expect(ownerRevoke.status).toBe(200);
    expect(await ownerRevoke.text()).toBe("");
    const revokedRefresh = await app.fetch(
      formRequest("/oauth/token", {
        grant_type: "refresh_token",
        client_id: clientAId,
        refresh_token: String(tokenForRevoke.refresh_token),
      }),
    );
    expect(revokedRefresh.status).toBe(400);
  });

  test("[control:b10-secrets-door-http] [control:b10-signing-secret-meta-http] GET /v1/connection-signing-secrets returns admin-only metadata with zero ciphertext or plaintext bytes and enforces 403/404 isolation", async () => {
    const rawInboundSentinel = `whsec_${randomBytes(32).toString("base64")}`;
    const setInbound = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/connection-signing-secrets`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${ownerAJwt}`,
          "x-nech-workspace-id": wsAId,
        },
        body: JSON.stringify({
          connectionId: connWebhookAId,
          purpose: "inbound_verify",
          secret: rawInboundSentinel,
        }),
      }),
    );
    expect(setInbound.status).toBe(201);
    const setOutbound = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/connection-signing-secrets`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${ownerAJwt}`,
          "x-nech-workspace-id": wsAId,
        },
        body: JSON.stringify({
          connectionId: connWebhookAId,
          purpose: "outbound_sign",
        }),
      }),
    );
    expect(setOutbound.status).toBe(201);
    const outboundJson = await readJsonObj(setOutbound);
    const outboundSecretSentinel = String(outboundJson.signingSecret);

    const restList = await app.fetch(
      new Request(
        `${PUBLIC_API_ORIGIN}/v1/connection-signing-secrets?connectionId=${connWebhookAId}`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${ownerAJwt}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(restList.status).toBe(200);
    expect(restList.headers.get("cache-control")).toBe("no-store");
    const restText = await restList.text();
    expect(restText).not.toContain(rawInboundSentinel);
    expect(restText).not.toContain(outboundSecretSentinel);
    expect(restText).not.toContain("ciphertext");
    expect(restText).not.toContain("keyId");
    expect(restText).not.toContain("key_id");
    expect(restText).not.toContain("authTag");
    const restBody: unknown = JSON.parse(restText);
    expect(isRecord(restBody)).toBe(true);
    if (!isRecord(restBody)) return;
    expect(Array.isArray(restBody.secrets)).toBe(true);
    if (!Array.isArray(restBody.secrets)) return;
    expect(restBody.secrets.length).toBe(2);
    for (const item of restBody.secrets) {
      expect(isRecord(item)).toBe(true);
      if (!isRecord(item)) continue;
      expect(Object.keys(item).sort()).toEqual([
        "connectionId",
        "createdAt",
        "expiresAt",
        "purpose",
        "revokedAt",
        "secretId",
        "status",
        "version",
        "workspaceId",
      ]);
      expect(item.connectionId).toBe(connWebhookAId);
      expect(item.workspaceId).toBe(wsAId);
      expect(item.status).toBe("active");
    }

    const trpcList = await app.fetch(
      new Request(
        `${PUBLIC_API_ORIGIN}/trpc/connections.listSigningSecrets?input=${encodeURIComponent(JSON.stringify({ connectionId: connWebhookAId }))}`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${ownerAJwt}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(trpcList.status).toBe(200);
    const trpcJson = await readJsonObj(trpcList);
    expect(isRecord(trpcJson.result) && trpcJson.result.data).toEqual(restBody);

    const memberList = await app.fetch(
      new Request(
        `${PUBLIC_API_ORIGIN}/v1/connection-signing-secrets?connectionId=${connWebhookAId}`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${memberAJwt}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(memberList.status).toBe(403);

    const patList = await app.fetch(
      new Request(
        `${PUBLIC_API_ORIGIN}/v1/connection-signing-secrets?connectionId=${connWebhookAId}`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${patTokenA}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(patList.status).toBe(403);

    const crossWsList = await app.fetch(
      new Request(
        `${PUBLIC_API_ORIGIN}/v1/connection-signing-secrets?connectionId=${connWebhookAId}`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${ownerBJwt}`,
            "x-nech-workspace-id": wsBId,
          },
        },
      ),
    );
    expect(crossWsList.status).toBe(404);
  });

  test("[control:mcp-server-info-http] /mcp initialize returns full Implementation across every supported protocolVersion and unknown fallback", async () => {
    const expectedInfo = buildMcpServerInfo();
    const versionMatrix = [
      ...SUPPORTED_PROTOCOL_VERSIONS.map((v) => [v, v] as const),
      ["2099-01-01", LATEST_PROTOCOL_VERSION] as const,
    ];

    for (const [requestedVersion, expectedVersion] of versionMatrix) {
      const res = await app.fetch(
        new Request(`${PUBLIC_API_ORIGIN}/mcp`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${patTokenA}`,
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            "x-nech-workspace-id": wsAId,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: {
              protocolVersion: requestedVersion,
              capabilities: {},
              clientInfo: { name: "mcp-identity-test", version: "1.0.0" },
            },
          }),
        }),
      );
      expect(res.status).toBe(200);
      const body = await readJsonObj(res);
      expect(isRecord(body.result)).toBe(true);
      if (!isRecord(body.result)) continue;
      expect(body.result.protocolVersion).toBe(expectedVersion);
      expect(isRecord(body.result.capabilities)).toBe(true);
      if (isRecord(body.result.capabilities)) {
        expect(body.result.capabilities.tools).toEqual({});
        expect(body.result.capabilities.prompts).toEqual({});
        expect(body.result.capabilities.events).toEqual({});
      }
      const parsed = ImplementationSchema.parse(body.result.serverInfo);
      expect(parsed).toEqual(expectedInfo);
      expect(body.result.serverInfo).toEqual(expectedInfo);
      expect(JSON.stringify(body.result.serverInfo).length).toBeLessThan(
        MAX_SERVER_INFO_JSON_CHARS,
      );
      const icons = parsed.icons ?? [];
      expect(icons).toHaveLength(2);
      expect(icons[0]?.src.startsWith("data:image/png;base64,")).toBe(true);
      expect(icons[0]?.src.length ?? MAX_INLINE_ICON_BYTES).toBeLessThan(
        MAX_INLINE_ICON_BYTES,
      );
      expect(icons[1]?.src).toBe(NECH_ICON_PNG_URL);
    }
  });

  test("[control:mcp-client-metadata-api] /oauth/register echoes validated RFC 7591 HTTPS metadata, surfaces it in /oauth/authorize/validate, rejects invalid values with 400 and zero inserts, and hides revoked clients", async () => {
    const pkce = makePkcePair();
    const regFull = await registerClient(app, {
      client_name: "Metadata Aware MCP Client",
      redirect_uris: ["https://client.example.com/oauth/callback"],
      token_endpoint_auth_method: "none",
      scope: "messages:read messages:send",
      logo_uri: "https://cdn.example.com/logo.png",
      client_uri: "https://client.example.com",
      policy_uri: "https://client.example.com/legal#privacy",
      tos_uri: "https://client.example.com/legal#terms",
    });
    expect(regFull.status).toBe(201);
    const fullBody = await readJsonObj(regFull);
    expect(fullBody.logo_uri).toBe("https://cdn.example.com/logo.png");
    expect(fullBody.client_uri).toBe("https://client.example.com");
    expect(fullBody.policy_uri).toBe(
      "https://client.example.com/legal#privacy",
    );
    expect(fullBody.tos_uri).toBe("https://client.example.com/legal#terms");

    const validateFullRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/oauth/authorize/validate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_id: fullBody.client_id,
          redirect_uri: "https://client.example.com/oauth/callback",
          response_type: "code",
          code_challenge: pkce.challenge,
          code_challenge_method: "S256",
          scope: "messages:read",
          resource: CANONICAL_RESOURCE,
        }),
      }),
    );
    expect(validateFullRes.status).toBe(200);
    const validateFull = await readJsonObj(validateFullRes);
    expect(validateFull.valid).toBe(true);
    expect(validateFull.logoUri).toBe("https://cdn.example.com/logo.png");
    expect(validateFull.clientUri).toBe("https://client.example.com");
    expect(validateFull.policyUri).toBe(
      "https://client.example.com/legal#privacy",
    );
    expect(validateFull.tosUri).toBe("https://client.example.com/legal#terms");

    const regPlain = await registerClient(app, {
      client_name: "Plain MCP Client",
      redirect_uris: ["http://127.0.0.1/cb"],
      token_endpoint_auth_method: "none",
    });
    expect(regPlain.status).toBe(201);
    const plainBody = await readJsonObj(regPlain);
    expect("logo_uri" in plainBody).toBe(false);
    expect("client_uri" in plainBody).toBe(false);
    expect("policy_uri" in plainBody).toBe(false);
    expect("tos_uri" in plainBody).toBe(false);

    const badPayloads: readonly Record<string, unknown>[] = [
      { logo_uri: null },
      { client_uri: 123 },
      { policy_uri: ["https://example.com/p"] },
      { tos_uri: "" },
      { logo_uri: "http://example.com/logo.png" },
      { logo_uri: "javascript:alert(1)" },
      { logo_uri: "data:image/png;base64,AAAA" },
      { logo_uri: "https://example.com/logo.png#frag" },
      { client_uri: "https://127.0.0.1/client" },
      { policy_uri: "https://service.local/policy" },
      { tos_uri: "https://user:pass@example.com/terms" },
      { client_uri: "https://bücher.com/" },
    ];
    for (const [idx, badField] of badPayloads.entries()) {
      const badName = `Rejected Meta ${idx}-${randomUUID().slice(0, 6)}`;
      const badRes = await registerClient(app, {
        client_name: badName,
        redirect_uris: ["http://127.0.0.1/cb"],
        token_endpoint_auth_method: "none",
        ...badField,
      });
      expect(badRes.status).toBe(400);
      const badJson = await readJsonObj(badRes);
      expect(badJson.error).toBe("invalid_client_metadata");
      const countRows = await admin`
        select count(*)::integer as count
        from private.oauth_clients
        where client_name = ${badName}
      `;
      expect(Number(countRows[0]?.count ?? -1)).toBe(0);
    }

    await admin`
      update private.oauth_clients
      set revoked_at = now()
      where id = ${String(fullBody.client_id)}::uuid
    `;
    const revokedValidateRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/oauth/authorize/validate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_id: fullBody.client_id,
          redirect_uri: "https://client.example.com/oauth/callback",
          response_type: "code",
          code_challenge: pkce.challenge,
          code_challenge_method: "S256",
          scope: "messages:read",
          resource: CANONICAL_RESOURCE,
        }),
      }),
    );
    expect(revokedValidateRes.status).toBe(200);
    const revokedValidate = await readJsonObj(revokedValidateRes);
    expect(revokedValidate.valid).toBe(false);
    expect(revokedValidate.error).toBe("invalid_client");
    expect("logoUri" in revokedValidate).toBe(false);
  });

  test("[control:cimd-oauth-lifecycle] CIMD authorize, cacheable/304/no_store modes, metadata drift at approve, offline token/refresh/revoke, error non-caching, and per-IP uncached rate limit", async () => {
    const suffix = randomUUID().slice(0, 8);
    const cacheableUri = `https://agent-${suffix}.acme.dev/oauth/client.json`;
    const noStoreUri = `https://nostore-${suffix}.acme.dev/oauth/client.json`;
    const hostileUri = `https://hostile-${suffix}.acme.dev/oauth/client.json`;
    const redirectUri = `https://agent-${suffix}.acme.dev/callback`;
    const otherRedirectUri = `https://agent-${suffix}.acme.dev/callback-v2`;

    let cimdClockMs = Date.parse("2026-12-20T12:00:00.000Z");
    const fetchLog: CimdFetchRequest[] = [];
    let fetchHandler: (req: CimdFetchRequest) => CimdFetchResult = () => ({
      kind: "unavailable",
      reason: "network",
    });

    const cimdRuntime = createProcessRuntime(
      createRlsProcessLayer(runtimeDb, {
        now: () => new Date(cimdClockMs),
        cimdMetadataLayer: makeCimdMetadataFake(
          (req) => {
            fetchLog.push(req);
            return fetchHandler(req);
          },
          { now: () => new Date(cimdClockMs) },
        ),
      }),
    );

    const cimdApp = createApiApp({
      runtime: cimdRuntime,
      lookupStore,
      jwtVerifier,
      publicApiOrigin: PUBLIC_API_ORIGIN,
      webOrigin: WEB_ORIGIN,
      trustProxy: true,
      now: () => new Date(cimdClockMs),
      oauthCimdFetchRateLimit: { maxRequests: 3, windowMs: 60_000 },
    });

    const validate = (
      payload: Readonly<Record<string, unknown>>,
      ip = "198.51.100.10",
    ) =>
      cimdApp.fetch(
        new Request(`${PUBLIC_API_ORIGIN}/oauth/authorize/validate`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "fly-client-ip": ip,
          },
          body: JSON.stringify(payload),
        }),
      );

    const cimdForm = (path: string, fields: Readonly<Record<string, string>>) =>
      cimdApp.fetch(
        new Request(`${PUBLIC_API_ORIGIN}${path}`, {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            "fly-client-ip": "198.51.100.10",
          },
          body: new URLSearchParams(fields).toString(),
        }),
      );

    const pkce = makePkcePair();

    fetchHandler = () => ({
      kind: "document",
      headers: {
        "cache-control": "max-age=300",
        etag: '"acme-v1"',
      },
      document: {
        client_id: cacheableUri,
        client_name: "Acme CIMD Bot",
        redirect_uris: [redirectUri],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        scope: "messages:read messages:send",
        logo_uri: "https://cdn.acme.dev/logo.png",
        client_uri: "https://acme.dev",
      },
    });

    const firstValRes = await validate({
      client_id: cacheableUri,
      redirect_uri: redirectUri,
      response_type: "code",
      code_challenge: pkce.challenge,
      code_challenge_method: "S256",
      scope: "messages:read",
      resource: CANONICAL_RESOURCE,
      state: "st-cimd-1",
    });
    expect(firstValRes.status).toBe(200);
    const firstVal = await readJsonObj(firstValRes);
    expect(firstVal.valid).toBe(true);
    expect(firstVal.clientId).toBe(cacheableUri);
    expect(firstVal.clientIdKind).toBe("cimd");
    expect(firstVal.clientIdHost).toBe(`agent-${suffix}.acme.dev`);
    expect(firstVal.clientName).toBe("Acme CIMD Bot");
    expect(firstVal.logoUri).toBe("https://cdn.acme.dev/logo.png");
    expect(fetchLog).toHaveLength(1);
    expect(fetchLog[0]?.allowNotModified).toBe(false);

    for (let i = 0; i < 5; i += 1) {
      const hitRes = await validate({
        client_id: cacheableUri,
        redirect_uri: redirectUri,
        response_type: "code",
        code_challenge: pkce.challenge,
        code_challenge_method: "S256",
        scope: "messages:read",
        resource: CANONICAL_RESOURCE,
      });
      expect(hitRes.status).toBe(200);
      expect((await readJsonObj(hitRes)).valid).toBe(true);
    }
    expect(fetchLog).toHaveLength(1);

    const approveRes = await cimdApp.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/oauth/approve`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${ownerBJwt}`,
          "x-nech-workspace-id": wsBId,
        },
        body: JSON.stringify({
          clientId: cacheableUri,
          redirectUri,
          resource: CANONICAL_RESOURCE,
          codeChallenge: pkce.challenge,
          codeChallengeMethod: "S256",
          scopes: ["messages:read"],
          state: "st-cimd-1",
          target: { mode: "existing", connectionId: connMcpBId },
        }),
      }),
    );
    expect(approveRes.status).toBe(201);
    const approved = await readJsonObj(approveRes);
    const authCode = String(approved.code);
    expect(fetchLog).toHaveLength(1);

    fetchHandler = () => {
      throw new Error("token and revoke endpoints must never fetch CIMD URLs");
    };

    const tokenRes = await cimdForm("/oauth/token", {
      grant_type: "authorization_code",
      client_id: cacheableUri,
      code: authCode,
      redirect_uri: redirectUri,
      code_verifier: pkce.verifier,
      resource: CANONICAL_RESOURCE,
    });
    expect(tokenRes.status).toBe(200);
    const token1 = await readJsonObj(tokenRes);
    const access1 = String(token1.access_token);
    const refresh1 = String(token1.refresh_token);
    expect(fetchLog).toHaveLength(1);

    const mcpOk = await cimdApp.fetch(
      new Request(CANONICAL_RESOURCE, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${access1}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/list",
          params: {},
        }),
      }),
    );
    expect(mcpOk.status).toBe(200);

    const refreshRes = await cimdForm("/oauth/token", {
      grant_type: "refresh_token",
      client_id: cacheableUri,
      refresh_token: refresh1,
      resource: CANONICAL_RESOURCE,
    });
    expect(refreshRes.status).toBe(200);
    const token2 = await readJsonObj(refreshRes);
    const access2 = String(token2.access_token);
    const refresh2 = String(token2.refresh_token);
    expect(fetchLog).toHaveLength(1);

    const revokeRes = await cimdForm("/oauth/revoke", {
      client_id: cacheableUri,
      token: refresh2,
    });
    expect(revokeRes.status).toBe(200);
    expect(fetchLog).toHaveLength(1);

    const postRevokeMcp = await cimdApp.fetch(
      new Request(CANONICAL_RESOURCE, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${access2}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/list",
          params: {},
        }),
      }),
    );
    expect(postRevokeMcp.status).toBe(401);

    cimdClockMs += 301_000;
    fetchHandler = () => ({
      kind: "not_modified",
      headers: {
        "cache-control": "max-age=600",
        etag: '"acme-v2"',
      },
    });
    const revalRes = await validate(
      {
        client_id: cacheableUri,
        redirect_uri: redirectUri,
        response_type: "code",
        code_challenge: pkce.challenge,
        code_challenge_method: "S256",
        scope: "messages:read",
        resource: CANONICAL_RESOURCE,
      },
      "198.51.100.11",
    );
    expect(revalRes.status).toBe(200);
    expect((await readJsonObj(revalRes)).valid).toBe(true);
    expect(fetchLog).toHaveLength(2);
    expect(fetchLog[1]?.allowNotModified).toBe(true);
    expect(fetchLog[1]?.ifNoneMatch).toBe('"acme-v1"');

    const revalHitRes = await validate(
      {
        client_id: cacheableUri,
        redirect_uri: redirectUri,
        response_type: "code",
        code_challenge: pkce.challenge,
        code_challenge_method: "S256",
        scope: "messages:read",
        resource: CANONICAL_RESOURCE,
      },
      "198.51.100.11",
    );
    expect(revalHitRes.status).toBe(200);
    expect(fetchLog).toHaveLength(2);

    cimdClockMs += 601_000;
    fetchHandler = () => ({
      kind: "document",
      headers: { "cache-control": "max-age=300", etag: '"acme-v3"' },
      document: {
        client_id: cacheableUri,
        client_name: "Acme CIMD Bot",
        redirect_uris: [otherRedirectUri],
        grant_types: ["authorization_code"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        scope: "messages:read",
      },
    });
    const driftedApprove = await cimdApp.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/oauth/approve`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${ownerBJwt}`,
          "x-nech-workspace-id": wsBId,
        },
        body: JSON.stringify({
          clientId: cacheableUri,
          redirectUri,
          resource: CANONICAL_RESOURCE,
          codeChallenge: pkce.challenge,
          codeChallengeMethod: "S256",
          scopes: ["messages:read"],
          target: { mode: "existing", connectionId: connMcpBId },
        }),
      }),
    );
    expect(driftedApprove.status).toBe(400);
    expect(fetchLog).toHaveLength(3);

    fetchHandler = () => ({
      kind: "document",
      headers: {
        "cache-control": "no-store",
        etag: '"must-not-store"',
      },
      document: {
        client_id: noStoreUri,
        client_name: "NoStore CIMD Bot",
        redirect_uris: [redirectUri],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        scope: "messages:read",
      },
    });
    const noStoreVal1 = await validate(
      {
        client_id: noStoreUri,
        redirect_uri: redirectUri,
        response_type: "code",
        code_challenge: pkce.challenge,
        code_challenge_method: "S256",
        scope: "messages:read",
        resource: CANONICAL_RESOURCE,
      },
      "198.51.100.12",
    );
    expect(noStoreVal1.status).toBe(200);
    expect((await readJsonObj(noStoreVal1)).valid).toBe(true);
    const noStoreBeforeApprove = await admin`
      select count(*)::integer as count
      from private.oauth_clients
      where client_id_uri = ${noStoreUri}
    `;
    expect(Number(noStoreBeforeApprove[0]?.count ?? -1)).toBe(0);

    const pkceNoStore = makePkcePair();
    const noStoreApprove = await cimdApp.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/oauth/approve`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${ownerBJwt}`,
          "x-nech-workspace-id": wsBId,
        },
        body: JSON.stringify({
          clientId: noStoreUri,
          redirectUri,
          resource: CANONICAL_RESOURCE,
          codeChallenge: pkceNoStore.challenge,
          codeChallengeMethod: "S256",
          scopes: ["messages:read"],
          target: { mode: "existing", connectionId: connMcpBId },
        }),
      }),
    );
    expect(noStoreApprove.status).toBe(201);
    const noStoreCode = String((await readJsonObj(noStoreApprove)).code);
    const noStoreRow = await admin`
      select metadata_cache_mode, metadata_etag, metadata_last_modified
      from private.oauth_clients
      where client_id_uri = ${noStoreUri}
    `;
    expect(noStoreRow[0]).toEqual({
      metadata_cache_mode: "no_store",
      metadata_etag: null,
      metadata_last_modified: null,
    });

    const fetchesBeforeNoStoreToken = fetchLog.length;
    const noStoreTokenRes = await cimdForm("/oauth/token", {
      grant_type: "authorization_code",
      client_id: noStoreUri,
      code: noStoreCode,
      redirect_uri: redirectUri,
      code_verifier: pkceNoStore.verifier,
      resource: CANONICAL_RESOURCE,
    });
    expect(noStoreTokenRes.status).toBe(200);
    expect(fetchLog).toHaveLength(fetchesBeforeNoStoreToken);

    const noStoreValAfter = await validate(
      {
        client_id: noStoreUri,
        redirect_uri: redirectUri,
        response_type: "code",
        code_challenge: pkce.challenge,
        code_challenge_method: "S256",
        scope: "messages:read",
        resource: CANONICAL_RESOURCE,
      },
      "198.51.100.12",
    );
    expect(noStoreValAfter.status).toBe(200);
    expect(fetchLog.at(-1)?.allowNotModified).toBe(false);
    expect(fetchLog.at(-1)?.ifNoneMatch).toBeNull();

    for (const hostileResult of [
      {
        kind: "document" as const,
        headers: { "cache-control": "max-age=600" },
        document: {
          client_id: "https://mismatch.acme.dev/client.json",
          client_name: "Wrong ID",
          redirect_uris: [redirectUri],
        },
      },
      {
        kind: "document" as const,
        headers: { "cache-control": "max-age=600" },
        document: {
          client_id: hostileUri,
          client_name: "Confidential",
          redirect_uris: [redirectUri],
          token_endpoint_auth_method: "client_secret_basic",
          client_secret: "nope",
        },
      },
      { kind: "unavailable" as const, reason: "redirect" as const },
    ]) {
      fetchHandler = () => hostileResult;
      const hostileRes = await validate(
        {
          client_id: hostileUri,
          redirect_uri: redirectUri,
          response_type: "code",
          code_challenge: pkce.challenge,
          code_challenge_method: "S256",
          scope: "messages:read",
          resource: CANONICAL_RESOURCE,
        },
        "198.51.100.13",
      );
      expect(hostileRes.status).toBe(200);
      const hostileJson = await readJsonObj(hostileRes);
      expect(hostileJson.valid).toBe(false);
      expect(hostileJson.redirectAllowed).toBe(false);
      expect(hostileJson.error).toBe("invalid_client");
    }
    const hostileRows = await admin`
      select count(*)::integer as count
      from private.oauth_clients
      where client_id_uri = ${hostileUri}
    `;
    expect(Number(hostileRows[0]?.count ?? -1)).toBe(0);

    const rateLimitedRes = await validate(
      {
        client_id: hostileUri,
        redirect_uri: redirectUri,
        response_type: "code",
        code_challenge: pkce.challenge,
        code_challenge_method: "S256",
        scope: "messages:read",
        resource: CANONICAL_RESOURCE,
      },
      "198.51.100.13",
    );
    expect(rateLimitedRes.status).toBe(429);
    expect(
      Number(rateLimitedRes.headers.get("retry-after") ?? "0"),
    ).toBeGreaterThan(0);
    const rateLimitedJson = await readJsonObj(rateLimitedRes);
    expect(rateLimitedJson.valid).toBe(false);
    expect(rateLimitedJson.redirectAllowed).toBe(false);
    expect(rateLimitedJson.error).toBe("invalid_client");

    await cimdRuntime.dispose();
  });

  test("regression (S5): 304 without freshness headers preserves stored revalidate policy instead of defaulting to 300s", async () => {
    const suffix = randomUUID().slice(0, 8);
    const revalUri = `https://reval-s5-${suffix}.acme.dev/oauth/client.json`;
    const redirectUri = `https://reval-s5-${suffix}.acme.dev/callback`;
    const pkce = makePkcePair();
    const clockMs = Date.parse("2026-12-20T13:00:00.000Z");
    const calls: CimdFetchRequest[] = [];
    let step = 0;

    const s5Runtime = createProcessRuntime(
      createRlsProcessLayer(runtimeDb, {
        now: () => new Date(clockMs),
        cimdMetadataLayer: makeCimdMetadataFake(
          (req) => {
            calls.push(req);
            step += 1;
            if (step === 1) {
              return {
                kind: "document",
                headers: {
                  "cache-control": "no-cache",
                  etag: '"nc-v1"',
                },
                document: {
                  client_id: revalUri,
                  client_name: "Revalidate S5 Client",
                  redirect_uris: [redirectUri],
                  token_endpoint_auth_method: "none",
                  scope: "messages:read",
                },
              };
            }
            return {
              kind: "not_modified",
              headers: { etag: '"nc-v1"' },
            };
          },
          { now: () => new Date(clockMs) },
        ),
      }),
    );

    const s5App = createApiApp({
      runtime: s5Runtime,
      lookupStore,
      jwtVerifier,
      publicApiOrigin: PUBLIC_API_ORIGIN,
      webOrigin: WEB_ORIGIN,
      trustProxy: true,
      now: () => new Date(clockMs),
    });

    const runValidate = () =>
      s5App.fetch(
        new Request(`${PUBLIC_API_ORIGIN}/oauth/authorize/validate`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "fly-client-ip": "198.51.100.55",
          },
          body: JSON.stringify({
            client_id: revalUri,
            redirect_uri: redirectUri,
            response_type: "code",
            code_challenge: pkce.challenge,
            code_challenge_method: "S256",
            scope: "messages:read",
            resource: CANONICAL_RESOURCE,
          }),
        }),
      );

    expect((await runValidate()).status).toBe(200);
    expect((await runValidate()).status).toBe(200);
    expect((await runValidate()).status).toBe(200);
    expect(calls).toHaveLength(3);
    expect(calls[1]?.allowNotModified).toBe(true);
    expect(calls[2]?.allowNotModified).toBe(true);
    expect(calls[2]?.ifNoneMatch).toBe('"nc-v1"');

    await s5Runtime.dispose();
  });

  test("regression (S3): validateAuthorize strips stale validators on no-store transitions without storing response payloads and writes zero rows for uncached no-store clients", async () => {
    const suffix = randomUUID().slice(0, 8);
    const uriFreshNoStore = `https://nostore-fresh-s3-${suffix}.acme.dev/oauth/client.json`;
    const uri200 = `https://nostore200-s3-${suffix}.acme.dev/oauth/client.json`;
    const uri304 = `https://nostore304-s3-${suffix}.acme.dev/oauth/client.json`;
    const redirectUri = `https://nostore-s3-${suffix}.acme.dev/callback`;
    const pkce = makePkcePair();
    let clockMs = Date.parse("2026-12-20T14:00:00.000Z");

    const seenReqs: CimdFetchRequest[] = [];
    let phase: "seed" | "no_store_200" | "no_store_304" = "seed";
    const s3Runtime = createProcessRuntime(
      createRlsProcessLayer(runtimeDb, {
        now: () => new Date(clockMs),
        cimdMetadataLayer: makeCimdMetadataFake(
          (req) => {
            seenReqs.push(req);
            if (phase === "seed") {
              return {
                kind: "document",
                headers: { "cache-control": "max-age=60", etag: '"seed-v1"' },
                document: {
                  client_id: req.clientIdUri,
                  client_name: "Seeded S3 Client",
                  redirect_uris: [redirectUri],
                  token_endpoint_auth_method: "none",
                  scope: "messages:read",
                },
              };
            }
            if (phase === "no_store_200") {
              return {
                kind: "document",
                headers: { "cache-control": "no-store" },
                document: {
                  client_id: req.clientIdUri,
                  client_name: "Transient NoStore Client",
                  redirect_uris: [redirectUri],
                  token_endpoint_auth_method: "none",
                  scope: "messages:read",
                },
              };
            }
            return {
              kind: "not_modified",
              headers: { "cache-control": "no-store" },
            };
          },
          { now: () => new Date(clockMs) },
        ),
      }),
    );

    const s3App = createApiApp({
      runtime: s3Runtime,
      lookupStore,
      jwtVerifier,
      publicApiOrigin: PUBLIC_API_ORIGIN,
      webOrigin: WEB_ORIGIN,
      trustProxy: true,
      now: () => new Date(clockMs),
    });

    const runValidate = (uri: string) =>
      s3App.fetch(
        new Request(`${PUBLIC_API_ORIGIN}/oauth/authorize/validate`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "fly-client-ip": "198.51.100.53",
          },
          body: JSON.stringify({
            client_id: uri,
            redirect_uri: redirectUri,
            response_type: "code",
            code_challenge: pkce.challenge,
            code_challenge_method: "S256",
            scope: "messages:read",
            resource: CANONICAL_RESOURCE,
          }),
        }),
      );

    phase = "no_store_200";
    expect((await runValidate(uriFreshNoStore)).status).toBe(200);
    const freshRows = await admin`
      select count(*)::integer as count
      from private.oauth_clients
      where client_id_uri = ${uriFreshNoStore}
    `;
    expect(Number(freshRows[0]?.count ?? -1)).toBe(0);

    phase = "seed";
    expect((await runValidate(uri200)).status).toBe(200);
    expect((await runValidate(uri304)).status).toBe(200);

    clockMs += 61_000;
    phase = "no_store_200";
    const res200 = await runValidate(uri200);
    expect(res200.status).toBe(200);
    const json200 = await readJsonObj(res200);
    expect(json200.valid).toBe(true);
    expect(json200.clientName).toBe("Transient NoStore Client");

    phase = "no_store_304";
    const res304 = await runValidate(uri304);
    expect(res304.status).toBe(200);
    expect((await readJsonObj(res304)).valid).toBe(true);

    const [after200] = await admin`
      select client_name, metadata_cache_mode, metadata_cache_max_age_seconds, metadata_etag, metadata_last_modified, metadata_cached_at, metadata_expires_at
      from private.oauth_clients
      where client_id_uri = ${uri200}
    `;
    const [after304] = await admin`
      select client_name, metadata_cache_mode, metadata_cache_max_age_seconds, metadata_etag, metadata_last_modified, metadata_cached_at, metadata_expires_at
      from private.oauth_clients
      where client_id_uri = ${uri304}
    `;

    expect(after200?.client_name).toBe("Seeded S3 Client");
    expect(after200?.metadata_cache_mode).toBe("no_store");
    expect(after200?.metadata_cache_max_age_seconds).toBeNull();
    expect(after200?.metadata_etag).toBeNull();
    expect(after200?.metadata_last_modified).toBeNull();
    expect(after200?.metadata_expires_at).toEqual(after200?.metadata_cached_at);

    expect(after304?.client_name).toBe("Seeded S3 Client");
    expect(after304?.metadata_cache_mode).toBe("no_store");
    expect(after304?.metadata_cache_max_age_seconds).toBeNull();
    expect(after304?.metadata_etag).toBeNull();
    expect(after304?.metadata_last_modified).toBeNull();
    expect(after304?.metadata_expires_at).toEqual(after304?.metadata_cached_at);

    clockMs += 5_000;
    phase = "no_store_200";
    seenReqs.length = 0;
    expect((await runValidate(uri200)).status).toBe(200);
    expect((await runValidate(uri304)).status).toBe(200);
    expect(seenReqs).toHaveLength(2);
    expect(seenReqs[0]?.allowNotModified).toBe(false);
    expect(seenReqs[0]?.ifNoneMatch).toBeNull();
    expect(seenReqs[0]?.ifModifiedSince).toBeNull();
    expect(seenReqs[1]?.allowNotModified).toBe(false);
    expect(seenReqs[1]?.ifNoneMatch).toBeNull();
    expect(seenReqs[1]?.ifModifiedSince).toBeNull();

    const [afterSecond200] = await admin`
      select client_name, metadata_cache_mode, metadata_etag, metadata_cached_at, metadata_expires_at
      from private.oauth_clients
      where client_id_uri = ${uri200}
    `;
    expect(afterSecond200?.metadata_cached_at).toEqual(
      after200?.metadata_cached_at,
    );

    await s3Runtime.dispose();
  });

  test("regression (S4): failed approval leaves zero no_store CIMD anchor rows in private.oauth_clients", async () => {
    const suffix = randomUUID().slice(0, 8);
    const noStoreForbiddenUri = `https://nostore-s4-forb-${suffix}.acme.dev/oauth/client.json`;
    const noStoreCreateFailUri = `https://nostore-s4-fail-${suffix}.acme.dev/oauth/client.json`;
    const redirectUri = `https://nostore-s4-${suffix}.acme.dev/callback`;
    const pkce = makePkcePair();
    const clockMs = Date.parse("2026-12-20T15:00:00.000Z");

    const s4Runtime = createProcessRuntime(
      createRlsProcessLayer(runtimeDb, {
        now: () => new Date(clockMs),
        cimdMetadataLayer: makeCimdMetadataFake(
          (req) => ({
            kind: "document",
            headers: { "cache-control": "no-store" },
            document: {
              client_id: req.clientIdUri,
              client_name: "Atomic S4 NoStore Client",
              redirect_uris: [redirectUri],
              token_endpoint_auth_method: "none",
              scope: "messages:read",
            },
          }),
          { now: () => new Date(clockMs) },
        ),
      }),
    );

    const s4App = createApiApp({
      runtime: s4Runtime,
      lookupStore,
      jwtVerifier,
      publicApiOrigin: PUBLIC_API_ORIGIN,
      webOrigin: WEB_ORIGIN,
      trustProxy: true,
      now: () => new Date(clockMs),
    });

    const forbiddenRes = await s4App.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/oauth/approve`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${memberAJwt}`,
          "x-nech-workspace-id": wsAId,
        },
        body: JSON.stringify({
          clientId: noStoreForbiddenUri,
          redirectUri,
          resource: CANONICAL_RESOURCE,
          codeChallenge: pkce.challenge,
          codeChallengeMethod: "S256",
          scopes: ["messages:read"],
          target: { mode: "existing", connectionId: connMcpAId },
        }),
      }),
    );
    expect(forbiddenRes.status).toBe(403);

    const createFailRes = await s4App.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/oauth/approve`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${memberAJwt}`,
          "x-nech-workspace-id": wsAId,
        },
        body: JSON.stringify({
          clientId: noStoreCreateFailUri,
          redirectUri,
          resource: CANONICAL_RESOURCE,
          codeChallenge: pkce.challenge,
          codeChallengeMethod: "S256",
          scopes: ["messages:read"],
          target: {
            mode: "create",
            displayName: "Member Blocked Service",
            participantKind: "service",
          },
        }),
      }),
    );
    expect(createFailRes.status).toBe(403);

    const leakedRows = await admin`
      select count(*)::integer as count
      from private.oauth_clients
      where client_id_uri in (${noStoreForbiddenUri}, ${noStoreCreateFailUri})
    `;
    expect(Number(leakedRows[0]?.count ?? -1)).toBe(0);

    await s4Runtime.dispose();
  });

  test("regression (S9): validateAuthorize fails closed with 503 when the CIMD rate limiter throws", async () => {
    const suffix = randomUUID().slice(0, 8);
    const uri = `https://s9-${suffix}.acme.dev/oauth/client.json`;
    const redirectUri = `https://s9-${suffix}.acme.dev/callback`;
    const pkce = makePkcePair();
    const clockMs = Date.parse("2026-12-20T18:00:00.000Z");
    let fetchCount = 0;

    const s9Runtime = createProcessRuntime(
      createRlsProcessLayer(runtimeDb, {
        now: () => new Date(clockMs),
        cimdMetadataLayer: makeCimdMetadataFake(
          () => {
            fetchCount += 1;
            return {
              kind: "document",
              headers: { "cache-control": "public, max-age=300" },
              document: {
                client_id: uri,
                client_name: "S9 Client",
                redirect_uris: [redirectUri],
                token_endpoint_auth_method: "none",
                scope: "messages:read",
              },
            };
          },
          { now: () => new Date(clockMs) },
        ),
      }),
    );

    const s9App = createApiApp({
      runtime: s9Runtime,
      lookupStore,
      jwtVerifier,
      publicApiOrigin: PUBLIC_API_ORIGIN,
      webOrigin: WEB_ORIGIN,
      trustProxy: true,
      now: () => new Date(clockMs),
      sharedLimiter: {
        hit: async () => {
          throw new Error("redis unavailable");
        },
        peek: async () => {
          throw new Error("redis unavailable");
        },
      },
    });

    const res = await s9App.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/oauth/authorize/validate`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "fly-client-ip": "198.51.100.99",
        },
        body: JSON.stringify({
          client_id: uri,
          redirect_uri: redirectUri,
          response_type: "code",
          code_challenge: pkce.challenge,
          code_challenge_method: "S256",
          scope: "messages:read",
          resource: CANONICAL_RESOURCE,
        }),
      }),
    );

    expect(res.status).toBe(503);
    const body = await readJsonObj(res);
    expect(body.error).toBe("temporarily_unavailable");
    expect(fetchCount).toBe(0);

    await s9Runtime.dispose();
  });

  test("regression (S2): approve shares the oauth-cimd-fetch rate limit for uncached, no_store, and stale fetches while keeping fresh cache hits free", async () => {
    const suffix = randomUUID().slice(0, 8);
    const freshUri = `https://s2-fresh-${suffix}.acme.dev/oauth/client.json`;
    const noStoreUri = `https://s2-nostore-${suffix}.acme.dev/oauth/client.json`;
    const staleUri = `https://s2-stale-${suffix}.acme.dev/oauth/client.json`;
    const redirectUri = `https://s2-${suffix}.acme.dev/callback`;
    const pkce = makePkcePair();
    let clockMs = Date.parse("2026-12-20T19:00:00.000Z");
    const fetchedUris: string[] = [];

    const s2Runtime = createProcessRuntime(
      createRlsProcessLayer(runtimeDb, {
        now: () => new Date(clockMs),
        cimdMetadataLayer: makeCimdMetadataFake(
          (req) => {
            fetchedUris.push(req.clientIdUri);
            if (req.clientIdUri === noStoreUri) {
              return {
                kind: "document",
                headers: { "cache-control": "no-store" },
                document: {
                  client_id: noStoreUri,
                  client_name: "S2 NoStore Client",
                  redirect_uris: [redirectUri],
                  token_endpoint_auth_method: "none",
                  scope: "messages:read",
                },
              };
            }
            return {
              kind: "document",
              headers: {
                "cache-control":
                  req.clientIdUri === freshUri
                    ? "public, max-age=600"
                    : "public, max-age=30",
              },
              document: {
                client_id: req.clientIdUri,
                client_name: "S2 Cacheable Client",
                redirect_uris: [redirectUri],
                token_endpoint_auth_method: "none",
                scope: "messages:read",
              },
            };
          },
          { now: () => new Date(clockMs) },
        ),
      }),
    );

    const s2App = createApiApp({
      runtime: s2Runtime,
      lookupStore,
      jwtVerifier,
      publicApiOrigin: PUBLIC_API_ORIGIN,
      webOrigin: WEB_ORIGIN,
      trustProxy: true,
      now: () => new Date(clockMs),
      oauthCimdFetchRateLimit: { maxRequests: 2, windowMs: 60_000 },
    });

    const ip = "198.51.100.77";
    const validate = (uri: string) =>
      s2App.fetch(
        new Request(`${PUBLIC_API_ORIGIN}/oauth/authorize/validate`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "fly-client-ip": ip,
          },
          body: JSON.stringify({
            client_id: uri,
            redirect_uri: redirectUri,
            response_type: "code",
            code_challenge: pkce.challenge,
            code_challenge_method: "S256",
            scope: "messages:read",
            resource: CANONICAL_RESOURCE,
          }),
        }),
      );

    const approve = (uri: string, callerIp = ip) =>
      s2App.fetch(
        new Request(`${PUBLIC_API_ORIGIN}/v1/oauth/approve`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${ownerAJwt}`,
            "x-nech-workspace-id": wsAId,
            "fly-client-ip": callerIp,
          },
          body: JSON.stringify({
            clientId: uri,
            redirectUri,
            resource: CANONICAL_RESOURCE,
            codeChallenge: pkce.challenge,
            codeChallengeMethod: "S256",
            scopes: ["messages:read"],
            target: { mode: "existing", connectionId: connMcpAId },
          }),
        }),
      );

    expect((await validate(freshUri)).status).toBe(200);
    expect((await validate(staleUri)).status).toBe(200);
    expect(fetchedUris).toEqual([freshUri, staleUri]);

    const limitedNoStore = await approve(noStoreUri);
    expect(limitedNoStore.status).toBe(429);
    expect(
      Number(limitedNoStore.headers.get("retry-after") ?? "0"),
    ).toBeGreaterThan(0);
    const limitedBody = await readJsonObj(limitedNoStore);
    expect(
      isRecord(limitedBody.error) ? limitedBody.error.code : undefined,
    ).toBe("RATE_LIMITED");
    expect(fetchedUris.length).toBe(2);

    clockMs += 35_000;
    const limitedStale = await approve(staleUri);
    expect(limitedStale.status).toBe(429);
    expect(
      Number(limitedStale.headers.get("retry-after") ?? "0"),
    ).toBeGreaterThan(0);
    expect(fetchedUris.length).toBe(2);

    const freshApprove = await approve(freshUri);
    expect(freshApprove.status).toBe(201);
    expect(fetchedUris.length).toBe(2);

    const otherIpApprove = await approve(noStoreUri, "198.51.100.78");
    expect(otherIpApprove.status).toBe(201);
    expect(fetchedUris).toEqual([freshUri, staleUri, noStoreUri]);

    const throwingApp = createApiApp({
      runtime: s2Runtime,
      lookupStore,
      jwtVerifier,
      publicApiOrigin: PUBLIC_API_ORIGIN,
      webOrigin: WEB_ORIGIN,
      trustProxy: true,
      now: () => new Date(clockMs),
      sharedLimiter: {
        hit: async () => {
          throw new Error("redis unavailable");
        },
        peek: async () => {
          throw new Error("redis unavailable");
        },
      },
    });
    const fetchCountBeforeThrow = fetchedUris.length;
    const throwApprove = await throwingApp.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/oauth/approve`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${ownerAJwt}`,
          "x-nech-workspace-id": wsAId,
          "fly-client-ip": "198.51.100.79",
        },
        body: JSON.stringify({
          clientId: noStoreUri,
          redirectUri,
          resource: CANONICAL_RESOURCE,
          codeChallenge: pkce.challenge,
          codeChallengeMethod: "S256",
          scopes: ["messages:read"],
          target: { mode: "existing", connectionId: connMcpAId },
        }),
      }),
    );
    expect(throwApprove.status).toBe(503);
    expect(fetchedUris.length).toBe(fetchCountBeforeThrow);

    await s2Runtime.dispose();
  });

  test("regression (S7): signed client IP attestation isolates users behind a shared proxy IP while ignoring forged or expired headers", async () => {
    const suffix = randomUUID().slice(0, 8);
    const uriA = `https://s7-a-${suffix}.acme.dev/oauth/client.json`;
    const uriB = `https://s7-b-${suffix}.acme.dev/oauth/client.json`;
    const uriC = `https://s7-c-${suffix}.acme.dev/oauth/client.json`;
    const redirectUri = `https://s7-${suffix}.acme.dev/callback`;
    const pkce = makePkcePair();
    const clockMs = Date.parse("2026-12-20T20:00:00.000Z");
    const secret = "s7-internal-client-ip-secret-value-at-least-32-bytes";
    const sharedProxyIp = "76.76.21.21";

    const signIp = (ip: string, tsSec: number, key = secret) => {
      const mac = createHmac("sha256", key)
        .update(`nech-client-ip:v1:${tsSec}:${ip}`, "utf8")
        .digest("base64url");
      return {
        "x-nech-client-ip": ip,
        "x-nech-client-ip-sig": `v1.${tsSec}.${mac}`,
      };
    };

    const s7Runtime = createProcessRuntime(
      createRlsProcessLayer(runtimeDb, {
        now: () => new Date(clockMs),
        cimdMetadataLayer: makeCimdMetadataFake(
          (req) => ({
            kind: "document",
            headers: { "cache-control": "no-store" },
            document: {
              client_id: req.clientIdUri,
              client_name: "S7 Client",
              redirect_uris: [redirectUri],
              token_endpoint_auth_method: "none",
              scope: "messages:read",
            },
          }),
          { now: () => new Date(clockMs) },
        ),
      }),
    );

    const s7App = createApiApp({
      runtime: s7Runtime,
      lookupStore,
      jwtVerifier,
      publicApiOrigin: PUBLIC_API_ORIGIN,
      webOrigin: WEB_ORIGIN,
      trustProxy: true,
      internalClientIpSecret: secret,
      now: () => new Date(clockMs),
      oauthCimdFetchRateLimit: { maxRequests: 1, windowMs: 60_000 },
    });

    const nowSec = Math.floor(clockMs / 1000);
    const validateWithHeaders = (
      uri: string,
      extraHeaders: Readonly<Record<string, string>>,
    ) =>
      s7App.fetch(
        new Request(`${PUBLIC_API_ORIGIN}/oauth/authorize/validate`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "fly-client-ip": sharedProxyIp,
            ...extraHeaders,
          },
          body: JSON.stringify({
            client_id: uri,
            redirect_uri: redirectUri,
            response_type: "code",
            code_challenge: pkce.challenge,
            code_challenge_method: "S256",
            scope: "messages:read",
            resource: CANONICAL_RESOURCE,
          }),
        }),
      );

    const approveWithHeaders = (
      uri: string,
      extraHeaders: Readonly<Record<string, string>>,
    ) =>
      s7App.fetch(
        new Request(`${PUBLIC_API_ORIGIN}/v1/oauth/approve`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${ownerAJwt}`,
            "x-nech-workspace-id": wsAId,
            "fly-client-ip": sharedProxyIp,
            ...extraHeaders,
          },
          body: JSON.stringify({
            clientId: uri,
            redirectUri,
            resource: CANONICAL_RESOURCE,
            codeChallenge: pkce.challenge,
            codeChallengeMethod: "S256",
            scopes: ["messages:read"],
            target: { mode: "existing", connectionId: connMcpAId },
          }),
        }),
      );

    expect(
      (await validateWithHeaders(uriA, signIp("203.0.113.10", nowSec))).status,
    ).toBe(200);
    expect(
      (await validateWithHeaders(uriA, signIp("203.0.113.10", nowSec))).status,
    ).toBe(429);

    expect(
      (await validateWithHeaders(uriB, signIp("203.0.113.11", nowSec))).status,
    ).toBe(200);
    expect(
      (await approveWithHeaders(uriB, signIp("203.0.113.11", nowSec))).status,
    ).toBe(429);
    expect(
      (await approveWithHeaders(uriC, signIp("203.0.113.12", nowSec))).status,
    ).toBe(201);

    expect((await validateWithHeaders(uriA, {})).status).toBe(200);
    expect(
      (
        await validateWithHeaders(uriA, {
          "x-nech-client-ip": "203.0.113.99",
          "x-nech-client-ip-sig": `v1.${nowSec}.${"a".repeat(43)}`,
        })
      ).status,
    ).toBe(429);
    expect(
      (await validateWithHeaders(uriA, signIp("203.0.113.98", nowSec - 120)))
        .status,
    ).toBe(429);

    expect(() =>
      parseApiOriginConfig(
        { NECH_INTERNAL_CLIENT_IP_SECRET: "too-short" },
        3701,
      ),
    ).toThrow(/NECH_INTERNAL_CLIENT_IP_SECRET/);

    await s7Runtime.dispose();
  });

  test("regression (R2-5/S5): headerless 304 does not extend an expired absolute Expires deadline while preserving reusable max-age", async () => {
    const suffix = randomUUID().slice(0, 8);
    const expiresUri = `https://r2-5-exp-${suffix}.acme.dev/oauth/client.json`;
    const maxAgeUri = `https://r2-5-ma-${suffix}.acme.dev/oauth/client.json`;
    const redirectUri = `https://r2-5-${suffix}.acme.dev/callback`;
    const pkce = makePkcePair();
    let clockMs = Date.parse("2026-12-20T21:00:00.000Z");
    const expiresHeader = new Date(clockMs + 60_000).toUTCString();
    const fetchCounts = new Map<string, number>();

    const r25Runtime = createProcessRuntime(
      createRlsProcessLayer(runtimeDb, {
        now: () => new Date(clockMs),
        cimdMetadataLayer: makeCimdMetadataFake(
          (req) => {
            const count = (fetchCounts.get(req.clientIdUri) ?? 0) + 1;
            fetchCounts.set(req.clientIdUri, count);
            if (count === 1) {
              return {
                kind: "document",
                headers:
                  req.clientIdUri === expiresUri
                    ? {
                        expires: expiresHeader,
                        etag: '"exp-v1"',
                      }
                    : {
                        "cache-control": "public, max-age=60",
                        etag: '"ma-v1"',
                      },
                document: {
                  client_id: req.clientIdUri,
                  client_name: "R2-5 Client",
                  redirect_uris: [redirectUri],
                  token_endpoint_auth_method: "none",
                  scope: "messages:read",
                },
              };
            }
            return {
              kind: "not_modified",
              headers: {},
            };
          },
          { now: () => new Date(clockMs) },
        ),
      }),
    );

    const r25App = createApiApp({
      runtime: r25Runtime,
      lookupStore,
      jwtVerifier,
      publicApiOrigin: PUBLIC_API_ORIGIN,
      webOrigin: WEB_ORIGIN,
      trustProxy: true,
      now: () => new Date(clockMs),
    });

    const validate = (uri: string) =>
      r25App.fetch(
        new Request(`${PUBLIC_API_ORIGIN}/oauth/authorize/validate`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "fly-client-ip": "198.51.100.125",
          },
          body: JSON.stringify({
            client_id: uri,
            redirect_uri: redirectUri,
            response_type: "code",
            code_challenge: pkce.challenge,
            code_challenge_method: "S256",
            scope: "messages:read",
            resource: CANONICAL_RESOURCE,
          }),
        }),
      );

    expect((await validate(expiresUri)).status).toBe(200);
    expect((await validate(maxAgeUri)).status).toBe(200);
    expect(fetchCounts.get(expiresUri)).toBe(1);
    expect(fetchCounts.get(maxAgeUri)).toBe(1);

    clockMs += 120_000;
    expect((await validate(expiresUri)).status).toBe(200);
    expect((await validate(maxAgeUri)).status).toBe(200);
    expect(fetchCounts.get(expiresUri)).toBe(2);
    expect(fetchCounts.get(maxAgeUri)).toBe(2);

    clockMs += 1_000;
    expect((await validate(expiresUri)).status).toBe(200);
    expect((await validate(maxAgeUri)).status).toBe(200);
    expect(fetchCounts.get(expiresUri)).toBe(3);
    expect(fetchCounts.get(maxAgeUri)).toBe(2);

    await r25Runtime.dispose();
  });

  test("regression (R2-2/S4): delayed 304 approval cannot overwrite newer concurrent CIMD metadata", async () => {
    const suffix = randomUUID().slice(0, 8);
    const uri = `https://r2-2-${suffix}.acme.dev/oauth/client.json`;
    const redirectUriV1 = `https://r2-2-${suffix}.acme.dev/callback-v1`;
    const redirectUriV2 = `https://r2-2-${suffix}.acme.dev/callback-v2`;
    const pkce = makePkcePair();
    let clockMs = Date.parse("2026-12-20T22:00:00.000Z");

    let mode: "seed_v1" | "pause_304" | "serve_v2" | "plain_304" = "seed_v1";
    let releaseApprovalFetch: (() => void) | undefined;
    let approvalFetchStarted: (() => void) | undefined;
    const approvalFetchPaused = new Promise<void>((resolve) => {
      approvalFetchStarted = resolve;
    });

    const r22Runtime = createProcessRuntime(
      createRlsProcessLayer(runtimeDb, {
        now: () => new Date(clockMs),
        cimdMetadataLayer: makeCimdMetadataFake(
          async () => {
            if (mode === "seed_v1") {
              return {
                kind: "document",
                headers: {
                  "cache-control": "public, max-age=60",
                  etag: '"v1"',
                },
                document: {
                  client_id: uri,
                  client_name: "V1 Original",
                  redirect_uris: [redirectUriV1],
                  token_endpoint_auth_method: "none",
                  scope: "messages:read",
                },
              };
            }
            if (mode === "pause_304") {
              mode = "serve_v2";
              approvalFetchStarted?.();
              await new Promise<void>((resolve) => {
                releaseApprovalFetch = resolve;
              });
              return {
                kind: "not_modified",
                headers: {},
              };
            }
            if (mode === "plain_304") {
              return {
                kind: "not_modified",
                headers: {},
              };
            }
            return {
              kind: "document",
              headers: { "cache-control": "public, max-age=600", etag: '"v2"' },
              document: {
                client_id: uri,
                client_name: "V2 Updated",
                redirect_uris: [redirectUriV2],
                token_endpoint_auth_method: "none",
                scope: "messages:read",
              },
            };
          },
          { now: () => new Date(clockMs) },
        ),
      }),
    );

    const r22App = createApiApp({
      runtime: r22Runtime,
      lookupStore,
      jwtVerifier,
      publicApiOrigin: PUBLIC_API_ORIGIN,
      webOrigin: WEB_ORIGIN,
      trustProxy: true,
      now: () => new Date(clockMs),
    });

    const seedRes = await r22App.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/oauth/authorize/validate`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "fly-client-ip": "198.51.100.220",
        },
        body: JSON.stringify({
          client_id: uri,
          redirect_uri: redirectUriV1,
          response_type: "code",
          code_challenge: pkce.challenge,
          code_challenge_method: "S256",
          scope: "messages:read",
          resource: CANONICAL_RESOURCE,
        }),
      }),
    );
    expect(seedRes.status).toBe(200);

    clockMs += 61_000;
    mode = "pause_304";
    const approvePromise = r22App.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/oauth/approve`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${ownerAJwt}`,
          "x-nech-workspace-id": wsAId,
          "fly-client-ip": "198.51.100.221",
        },
        body: JSON.stringify({
          clientId: uri,
          redirectUri: redirectUriV1,
          resource: CANONICAL_RESOURCE,
          codeChallenge: pkce.challenge,
          codeChallengeMethod: "S256",
          scopes: ["messages:read"],
          target: { mode: "existing", connectionId: connMcpAId },
        }),
      }),
    );

    await approvalFetchPaused;

    clockMs += 5_000;
    const v2Validate = await r22App.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/oauth/authorize/validate`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "fly-client-ip": "198.51.100.222",
        },
        body: JSON.stringify({
          client_id: uri,
          redirect_uri: redirectUriV2,
          response_type: "code",
          code_challenge: pkce.challenge,
          code_challenge_method: "S256",
          scope: "messages:read",
          resource: CANONICAL_RESOURCE,
        }),
      }),
    );
    expect(v2Validate.status).toBe(200);
    expect((await readJsonObj(v2Validate)).clientName).toBe("V2 Updated");

    releaseApprovalFetch?.();
    const approveRes = await approvePromise;
    expect(approveRes.status).toBe(409);

    const [stored] = await admin`
      select client_name, redirect_uris, metadata_etag
      from private.oauth_clients
      where client_id_uri = ${uri}
    `;
    expect(stored?.client_name).toBe("V2 Updated");
    expect(stored?.redirect_uris).toEqual([redirectUriV2]);
    expect(stored?.metadata_etag).toBe('"v2"');

    clockMs += 601_000;
    mode = "plain_304";
    const freshApproveV2 = await r22App.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/oauth/approve`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${ownerAJwt}`,
          "x-nech-workspace-id": wsAId,
          "fly-client-ip": "198.51.100.223",
        },
        body: JSON.stringify({
          clientId: uri,
          redirectUri: redirectUriV2,
          resource: CANONICAL_RESOURCE,
          codeChallenge: pkce.challenge,
          codeChallengeMethod: "S256",
          scopes: ["messages:read"],
          target: { mode: "existing", connectionId: connMcpAId },
        }),
      }),
    );
    expect(freshApproveV2.status).toBe(201);
    const [afterTouch] = await admin`
      select client_name, redirect_uris, metadata_etag
      from private.oauth_clients
      where client_id_uri = ${uri}
    `;
    expect(afterTouch?.client_name).toBe("V2 Updated");
    expect(afterTouch?.redirect_uris).toEqual([redirectUriV2]);
    expect(afterTouch?.metadata_etag).toBe('"v2"');

    await r22Runtime.dispose();
  });

  test("regression (R2-3/S4): concurrent CIMD create and existing-participant approvals serialize cleanly with zero deadlocks", async () => {
    const suffix = randomUUID().slice(0, 8);
    const uri = `https://r2-3-${suffix}.acme.dev/oauth/client.json`;
    const redirectUri = `https://r2-3-${suffix}.acme.dev/callback`;
    const pkce = makePkcePair();
    const clockMs = Date.parse("2026-12-20T22:30:00.000Z");

    const r23Runtime = createProcessRuntime(
      createRlsProcessLayer(runtimeDb, {
        now: () => new Date(clockMs),
        cimdMetadataLayer: makeCimdMetadataFake(
          () => ({
            kind: "document",
            headers: { "cache-control": "no-store" },
            document: {
              client_id: uri,
              client_name: "R2-3 Lock Order Client",
              redirect_uris: [redirectUri],
              token_endpoint_auth_method: "none",
              scope: "messages:read",
            },
          }),
          { now: () => new Date(clockMs) },
        ),
      }),
    );

    const r23App = createApiApp({
      runtime: r23Runtime,
      lookupStore,
      jwtVerifier,
      publicApiOrigin: PUBLIC_API_ORIGIN,
      webOrigin: WEB_ORIGIN,
      trustProxy: true,
      now: () => new Date(clockMs),
    });

    const createTargetRes = await r23App.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/oauth/approve`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${ownerAJwt}`,
          "x-nech-workspace-id": wsAId,
          "fly-client-ip": "198.51.100.230",
        },
        body: JSON.stringify({
          clientId: uri,
          redirectUri,
          resource: CANONICAL_RESOURCE,
          codeChallenge: pkce.challenge,
          codeChallengeMethod: "S256",
          scopes: ["messages:read"],
          target: {
            mode: "create",
            displayName: `R2-3 Agent ${suffix}`,
            participantKind: "agent",
          },
        }),
      }),
    );
    expect(createTargetRes.status).toBe(201);

    const [createdAgent] = await admin`
      select id
      from public.participants
      where workspace_id = ${wsAId}::uuid
        and display_name = ${`R2-3 Agent ${suffix}`}
    `;
    expect(typeof createdAgent?.id).toBe("string");

    const [existingParticipantRes, existingConnRes] = await Promise.all([
      r23App.fetch(
        new Request(`${PUBLIC_API_ORIGIN}/v1/oauth/approve`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${ownerAJwt}`,
            "x-nech-workspace-id": wsAId,
            "fly-client-ip": "198.51.100.231",
          },
          body: JSON.stringify({
            clientId: uri,
            redirectUri,
            resource: CANONICAL_RESOURCE,
            codeChallenge: pkce.challenge,
            codeChallengeMethod: "S256",
            scopes: ["messages:read"],
            target: {
              mode: "existing-participant",
              participantId: String(createdAgent?.id),
            },
          }),
        }),
      ),
      r23App.fetch(
        new Request(`${PUBLIC_API_ORIGIN}/v1/oauth/approve`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${ownerAJwt}`,
            "x-nech-workspace-id": wsAId,
            "fly-client-ip": "198.51.100.232",
          },
          body: JSON.stringify({
            clientId: uri,
            redirectUri,
            resource: CANONICAL_RESOURCE,
            codeChallenge: pkce.challenge,
            codeChallengeMethod: "S256",
            scopes: ["messages:read"],
            target: { mode: "existing", connectionId: connMcpAId },
          }),
        }),
      ),
    ]);

    expect(existingParticipantRes.status).toBe(201);
    expect(existingConnRes.status).toBe(201);

    await r23Runtime.dispose();
  });

  test("regression (R3-1/S3): delayed validation 304 and 200 cannot restore validators after concurrent no-store transition", async () => {
    const suffix = randomUUID().slice(0, 8);
    const uri304 = `https://r3-1-304-${suffix}.acme.dev/oauth/client.json`;
    const uri200 = `https://r3-1-200-${suffix}.acme.dev/oauth/client.json`;
    const redirectUri = `https://r3-1-${suffix}.acme.dev/callback`;
    const pkce = makePkcePair();
    let clockMs = Date.parse("2026-12-20T23:00:00.000Z");

    let stage304:
      "seed" | "pause_304" | "serve_no_store" | "verify_no_validators" = "seed";
    let release304: (() => void) | undefined;
    let started304: (() => void) | undefined;
    const paused304 = new Promise<void>((resolve) => {
      started304 = resolve;
    });
    const observedAfter304: Array<{
      allowNotModified: boolean;
      ifNoneMatch: string | null;
      ifModifiedSince: string | null;
    }> = [];

    let stage200: "seed" | "pause_200" | "serve_no_store" = "seed";
    let release200: (() => void) | undefined;
    let started200: (() => void) | undefined;
    const paused200 = new Promise<void>((resolve) => {
      started200 = resolve;
    });

    const r31Runtime = createProcessRuntime(
      createRlsProcessLayer(runtimeDb, {
        now: () => new Date(clockMs),
        cimdMetadataLayer: makeCimdMetadataFake(
          async (req) => {
            if (req.clientIdUri === uri304) {
              if (stage304 === "seed") {
                return {
                  kind: "document",
                  headers: {
                    "cache-control": "public, max-age=60",
                    etag: '"v1-304"',
                  },
                  document: {
                    client_id: uri304,
                    client_name: "R3-1 304 Client V1",
                    redirect_uris: [redirectUri],
                    token_endpoint_auth_method: "none",
                    scope: "messages:read",
                  },
                };
              }
              if (stage304 === "pause_304") {
                stage304 = "serve_no_store";
                started304?.();
                await new Promise<void>((resolve) => {
                  release304 = resolve;
                });
                return {
                  kind: "not_modified",
                  headers: {
                    "cache-control": "public, max-age=600",
                    etag: '"v1-304"',
                  },
                };
              }
              if (stage304 === "verify_no_validators") {
                observedAfter304.push({
                  allowNotModified: req.allowNotModified,
                  ifNoneMatch: req.ifNoneMatch,
                  ifModifiedSince: req.ifModifiedSince,
                });
              }
              return {
                kind: "document",
                headers: { "cache-control": "no-store" },
                document: {
                  client_id: uri304,
                  client_name: "R3-1 304 Client NoStore",
                  redirect_uris: [redirectUri],
                  token_endpoint_auth_method: "none",
                  scope: "messages:read",
                },
              };
            }

            if (stage200 === "seed") {
              return {
                kind: "document",
                headers: {
                  "cache-control": "public, max-age=60",
                  etag: '"v1-200"',
                },
                document: {
                  client_id: uri200,
                  client_name: "R3-1 200 Client V1",
                  redirect_uris: [redirectUri],
                  token_endpoint_auth_method: "none",
                  scope: "messages:read",
                },
              };
            }
            if (stage200 === "pause_200") {
              stage200 = "serve_no_store";
              started200?.();
              await new Promise<void>((resolve) => {
                release200 = resolve;
              });
              return {
                kind: "document",
                headers: {
                  "cache-control": "public, max-age=600",
                  etag: '"v1-200-late"',
                },
                document: {
                  client_id: uri200,
                  client_name: "R3-1 200 Client Late V1",
                  redirect_uris: [redirectUri],
                  token_endpoint_auth_method: "none",
                  scope: "messages:read",
                },
              };
            }
            return {
              kind: "document",
              headers: { "cache-control": "no-store" },
              document: {
                client_id: uri200,
                client_name: "R3-1 200 Client NoStore",
                redirect_uris: [redirectUri],
                token_endpoint_auth_method: "none",
                scope: "messages:read",
              },
            };
          },
          { now: () => new Date(clockMs) },
        ),
      }),
    );

    const r31App = createApiApp({
      runtime: r31Runtime,
      lookupStore,
      jwtVerifier,
      publicApiOrigin: PUBLIC_API_ORIGIN,
      webOrigin: WEB_ORIGIN,
      trustProxy: true,
      now: () => new Date(clockMs),
    });

    const validate = (uri: string, ip: string) =>
      r31App.fetch(
        new Request(`${PUBLIC_API_ORIGIN}/oauth/authorize/validate`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "fly-client-ip": ip,
          },
          body: JSON.stringify({
            client_id: uri,
            redirect_uri: redirectUri,
            response_type: "code",
            code_challenge: pkce.challenge,
            code_challenge_method: "S256",
            scope: "messages:read",
            resource: CANONICAL_RESOURCE,
          }),
        }),
      );

    expect(
      (await readJsonObj(await validate(uri304, "198.51.100.240"))).valid,
    ).toBe(true);
    clockMs += 61_000;
    stage304 = "pause_304";
    const delayed304Promise = validate(uri304, "198.51.100.241");
    await paused304;

    clockMs += 5_000;
    const noStore304Body = await readJsonObj(
      await validate(uri304, "198.51.100.242"),
    );
    expect(noStore304Body.valid).toBe(true);

    clockMs += 5_000;
    release304?.();
    const delayed304Body = await readJsonObj(await delayed304Promise);
    expect(delayed304Body.valid).toBe(false);
    expect(delayed304Body.error).toBe("invalid_client");

    const [row304] = await admin`
      select metadata_cache_mode, metadata_cache_max_age_seconds, metadata_etag, metadata_last_modified
      from private.oauth_clients
      where client_id_uri = ${uri304}
    `;
    expect(row304?.metadata_cache_mode).toBe("no_store");
    expect(row304?.metadata_cache_max_age_seconds).toBeNull();
    expect(row304?.metadata_etag).toBeNull();
    expect(row304?.metadata_last_modified).toBeNull();

    stage304 = "verify_no_validators";
    const followUp304Body = await readJsonObj(
      await validate(uri304, "198.51.100.243"),
    );
    expect(followUp304Body.valid).toBe(true);
    expect(observedAfter304).toEqual([
      { allowNotModified: false, ifNoneMatch: null, ifModifiedSince: null },
    ]);

    expect(
      (await readJsonObj(await validate(uri200, "198.51.100.244"))).valid,
    ).toBe(true);
    clockMs += 61_000;
    stage200 = "pause_200";
    const delayed200Promise = validate(uri200, "198.51.100.245");
    await paused200;

    clockMs += 5_000;
    const noStore200Body = await readJsonObj(
      await validate(uri200, "198.51.100.246"),
    );
    expect(noStore200Body.valid).toBe(true);

    clockMs += 5_000;
    release200?.();
    const delayed200Body = await readJsonObj(await delayed200Promise);
    expect(delayed200Body.valid).toBe(false);
    expect(delayed200Body.error).toBe("invalid_client");

    const [row200] = await admin`
      select metadata_cache_mode, metadata_cache_max_age_seconds, metadata_etag, metadata_last_modified
      from private.oauth_clients
      where client_id_uri = ${uri200}
    `;
    expect(row200?.metadata_cache_mode).toBe("no_store");
    expect(row200?.metadata_cache_max_age_seconds).toBeNull();
    expect(row200?.metadata_etag).toBeNull();
    expect(row200?.metadata_last_modified).toBeNull();

    await r31Runtime.dispose();
  });

  test("regression (R3-2/S4): delayed 200 approval cannot overwrite newer concurrent CIMD metadata from cached or uncached start", async () => {
    const suffix = randomUUID().slice(0, 8);
    const cachedUri = `https://r3-2-cached-${suffix}.acme.dev/oauth/client.json`;
    const absentUri = `https://r3-2-absent-${suffix}.acme.dev/oauth/client.json`;
    const cbV1 = `https://r3-2-${suffix}.acme.dev/callback-v1`;
    const cbV2 = `https://r3-2-${suffix}.acme.dev/callback-v2`;
    const pkce = makePkcePair();
    let clockMs = Date.parse("2026-12-20T23:30:00.000Z");

    let cachedStage: "seed_v1" | "pause_200_v1" | "serve_v2" | "serve_v3" =
      "seed_v1";
    let releaseCachedApproval: (() => void) | undefined;
    let startedCachedApproval: (() => void) | undefined;
    const pausedCachedApproval = new Promise<void>((resolve) => {
      startedCachedApproval = resolve;
    });

    let absentStage: "pause_200_v1" | "serve_v2" = "pause_200_v1";
    let releaseAbsentApproval: (() => void) | undefined;
    let startedAbsentApproval: (() => void) | undefined;
    const pausedAbsentApproval = new Promise<void>((resolve) => {
      startedAbsentApproval = resolve;
    });

    const r32Runtime = createProcessRuntime(
      createRlsProcessLayer(runtimeDb, {
        now: () => new Date(clockMs),
        cimdMetadataLayer: makeCimdMetadataFake(
          async (req) => {
            if (req.clientIdUri === cachedUri) {
              if (cachedStage === "seed_v1") {
                return {
                  kind: "document",
                  headers: {
                    "cache-control": "public, max-age=60",
                    etag: '"r3-2-v1"',
                  },
                  document: {
                    client_id: cachedUri,
                    client_name: "V1 Original",
                    redirect_uris: [cbV1],
                    token_endpoint_auth_method: "none",
                    scope: "messages:read",
                  },
                };
              }
              if (cachedStage === "pause_200_v1") {
                cachedStage = "serve_v2";
                startedCachedApproval?.();
                await new Promise<void>((resolve) => {
                  releaseCachedApproval = resolve;
                });
                return {
                  kind: "document",
                  headers: {
                    "cache-control": "public, max-age=600",
                    etag: '"r3-2-v1-late"',
                  },
                  document: {
                    client_id: cachedUri,
                    client_name: "V1 Delayed 200",
                    redirect_uris: [cbV1],
                    token_endpoint_auth_method: "none",
                    scope: "messages:read",
                  },
                };
              }
              if (cachedStage === "serve_v3") {
                return {
                  kind: "document",
                  headers: {
                    "cache-control": "public, max-age=600",
                    etag: '"r3-2-v3"',
                  },
                  document: {
                    client_id: cachedUri,
                    client_name: "V3 Clean",
                    redirect_uris: [cbV2],
                    token_endpoint_auth_method: "none",
                    scope: "messages:read",
                  },
                };
              }
              return {
                kind: "document",
                headers: {
                  "cache-control": "public, max-age=600",
                  etag: '"r3-2-v2"',
                },
                document: {
                  client_id: cachedUri,
                  client_name: "V2 Updated",
                  redirect_uris: [cbV2],
                  token_endpoint_auth_method: "none",
                  scope: "messages:read",
                },
              };
            }

            if (absentStage === "pause_200_v1") {
              absentStage = "serve_v2";
              startedAbsentApproval?.();
              await new Promise<void>((resolve) => {
                releaseAbsentApproval = resolve;
              });
              return {
                kind: "document",
                headers: {
                  "cache-control": "public, max-age=600",
                  etag: '"r3-2-absent-v1"',
                },
                document: {
                  client_id: absentUri,
                  client_name: "V1 Late Uncached",
                  redirect_uris: [cbV1],
                  token_endpoint_auth_method: "none",
                  scope: "messages:read",
                },
              };
            }
            return {
              kind: "document",
              headers: {
                "cache-control": "public, max-age=600",
                etag: '"r3-2-absent-v2"',
              },
              document: {
                client_id: absentUri,
                client_name: "V2 First Writer",
                redirect_uris: [cbV2],
                token_endpoint_auth_method: "none",
                scope: "messages:read",
              },
            };
          },
          { now: () => new Date(clockMs) },
        ),
      }),
    );

    const r32App = createApiApp({
      runtime: r32Runtime,
      lookupStore,
      jwtVerifier,
      publicApiOrigin: PUBLIC_API_ORIGIN,
      webOrigin: WEB_ORIGIN,
      trustProxy: true,
      now: () => new Date(clockMs),
    });

    const validate = (uri: string, redirectUri: string, ip: string) =>
      r32App.fetch(
        new Request(`${PUBLIC_API_ORIGIN}/oauth/authorize/validate`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "fly-client-ip": ip,
          },
          body: JSON.stringify({
            client_id: uri,
            redirect_uri: redirectUri,
            response_type: "code",
            code_challenge: pkce.challenge,
            code_challenge_method: "S256",
            scope: "messages:read",
            resource: CANONICAL_RESOURCE,
          }),
        }),
      );

    const approve = (uri: string, redirectUri: string, ip: string) =>
      r32App.fetch(
        new Request(`${PUBLIC_API_ORIGIN}/v1/oauth/approve`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${ownerAJwt}`,
            "x-nech-workspace-id": wsAId,
            "fly-client-ip": ip,
          },
          body: JSON.stringify({
            clientId: uri,
            redirectUri,
            resource: CANONICAL_RESOURCE,
            codeChallenge: pkce.challenge,
            codeChallengeMethod: "S256",
            scopes: ["messages:read"],
            target: { mode: "existing", connectionId: connMcpAId },
          }),
        }),
      );

    expect(
      (await readJsonObj(await validate(cachedUri, cbV1, "198.51.100.250")))
        .valid,
    ).toBe(true);

    clockMs += 61_000;
    cachedStage = "pause_200_v1";
    const delayedCachedApprove = approve(cachedUri, cbV1, "198.51.100.251");
    await pausedCachedApproval;

    clockMs += 5_000;
    const v2Validate = await readJsonObj(
      await validate(cachedUri, cbV2, "198.51.100.252"),
    );
    expect(v2Validate.valid).toBe(true);
    expect(v2Validate.clientName).toBe("V2 Updated");

    clockMs += 5_000;
    releaseCachedApproval?.();
    const delayedCachedRes = await delayedCachedApprove;
    expect(delayedCachedRes.status).toBe(409);

    const [storedCached] = await admin`
      select client_name, redirect_uris, metadata_etag
      from private.oauth_clients
      where client_id_uri = ${cachedUri}
    `;
    expect(storedCached?.client_name).toBe("V2 Updated");
    expect(storedCached?.redirect_uris).toEqual([cbV2]);
    expect(storedCached?.metadata_etag).toBe('"r3-2-v2"');

    const delayedAbsentApprove = approve(absentUri, cbV1, "198.51.100.253");
    await pausedAbsentApproval;

    clockMs += 5_000;
    const absentV2Validate = await readJsonObj(
      await validate(absentUri, cbV2, "198.51.100.254"),
    );
    expect(absentV2Validate.valid).toBe(true);
    expect(absentV2Validate.clientName).toBe("V2 First Writer");

    clockMs += 5_000;
    releaseAbsentApproval?.();
    const delayedAbsentRes = await delayedAbsentApprove;
    expect(delayedAbsentRes.status).toBe(409);

    const [storedAbsent] = await admin`
      select client_name, redirect_uris, metadata_etag
      from private.oauth_clients
      where client_id_uri = ${absentUri}
    `;
    expect(storedAbsent?.client_name).toBe("V2 First Writer");
    expect(storedAbsent?.redirect_uris).toEqual([cbV2]);
    expect(storedAbsent?.metadata_etag).toBe('"r3-2-absent-v2"');

    clockMs += 601_000;
    cachedStage = "serve_v3";
    const cleanV3Approve = await approve(cachedUri, cbV2, "198.51.100.255");
    expect(cleanV3Approve.status).toBe(201);
    const [storedV3] = await admin`
      select client_name, metadata_etag
      from private.oauth_clients
      where client_id_uri = ${cachedUri}
    `;
    expect(storedV3?.client_name).toBe("V3 Clean");
    expect(storedV3?.metadata_etag).toBe('"r3-2-v3"');

    await r32Runtime.dispose();
  });

  test("regression (R4-1/S5): default 300s lifetime yields to an expired Expires header on 304 while renewing on headerless 304", async () => {
    const suffix = randomUUID().slice(0, 8);
    const expired304Uri = `https://r4-1-exp-${suffix}.acme.dev/oauth/client.json`;
    const headerless304Uri = `https://r4-1-hdr-${suffix}.acme.dev/oauth/client.json`;
    const redirectUri = `https://r4-1-${suffix}.acme.dev/callback`;
    const pkce = makePkcePair();
    let clockMs = Date.parse("2026-12-20T23:45:00.000Z");
    const fetchCounts = new Map<string, number>();

    const r41Runtime = createProcessRuntime(
      createRlsProcessLayer(runtimeDb, {
        now: () => new Date(clockMs),
        cimdMetadataLayer: makeCimdMetadataFake(
          (req) => {
            const count = (fetchCounts.get(req.clientIdUri) ?? 0) + 1;
            fetchCounts.set(req.clientIdUri, count);
            if (count === 1) {
              return {
                kind: "document",
                headers: { etag: `"default-${suffix}"` },
                document: {
                  client_id: req.clientIdUri,
                  client_name: "R4-1 Default TTL Client",
                  redirect_uris: [redirectUri],
                  token_endpoint_auth_method: "none",
                  scope: "messages:read",
                },
              };
            }
            if (req.clientIdUri === expired304Uri) {
              return {
                kind: "not_modified",
                headers: {
                  expires: new Date(clockMs - 60_000).toUTCString(),
                },
              };
            }
            return {
              kind: "not_modified",
              headers: {},
            };
          },
          { now: () => new Date(clockMs) },
        ),
      }),
    );

    const r41App = createApiApp({
      runtime: r41Runtime,
      lookupStore,
      jwtVerifier,
      publicApiOrigin: PUBLIC_API_ORIGIN,
      webOrigin: WEB_ORIGIN,
      trustProxy: true,
      now: () => new Date(clockMs),
    });

    const validate = (uri: string, ip: string) =>
      r41App.fetch(
        new Request(`${PUBLIC_API_ORIGIN}/oauth/authorize/validate`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "fly-client-ip": ip,
          },
          body: JSON.stringify({
            client_id: uri,
            redirect_uri: redirectUri,
            response_type: "code",
            code_challenge: pkce.challenge,
            code_challenge_method: "S256",
            scope: "messages:read",
            resource: CANONICAL_RESOURCE,
          }),
        }),
      );

    expect(
      (await readJsonObj(await validate(expired304Uri, "198.51.100.140")))
        .valid,
    ).toBe(true);
    expect(
      (await readJsonObj(await validate(headerless304Uri, "198.51.100.141")))
        .valid,
    ).toBe(true);
    expect(fetchCounts.get(expired304Uri)).toBe(1);
    expect(fetchCounts.get(headerless304Uri)).toBe(1);

    clockMs += 301_000;
    expect(
      (await readJsonObj(await validate(expired304Uri, "198.51.100.142")))
        .valid,
    ).toBe(true);
    expect(
      (await readJsonObj(await validate(headerless304Uri, "198.51.100.143")))
        .valid,
    ).toBe(true);
    expect(fetchCounts.get(expired304Uri)).toBe(2);
    expect(fetchCounts.get(headerless304Uri)).toBe(2);

    clockMs += 1_000;
    expect(
      (await readJsonObj(await validate(expired304Uri, "198.51.100.144")))
        .valid,
    ).toBe(true);
    expect(
      (await readJsonObj(await validate(headerless304Uri, "198.51.100.145")))
        .valid,
    ).toBe(true);
    expect(fetchCounts.get(expired304Uri)).toBe(3);
    expect(fetchCounts.get(headerless304Uri)).toBe(2);

    await r41Runtime.dispose();
  });
});
