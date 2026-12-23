import { NECH_MCP_PROMPT_METADATA } from "@nech/contracts";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  createSecretCipher,
  hashBearerToken,
  parseSecretKeyRing,
} from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  type RlsDb,
} from "@nech/db";
import { CURSOR_OAUTH_REDIRECT_URI } from "@nech/domain";
import {
  createProcessRuntime,
  createRlsProcessLayer,
  isRecord,
  type DnsLookupFn,
  type NechProcessRuntime,
} from "@nech/runtime";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import postgres from "postgres";
import {
  createApiApp,
  createAppRouter,
  createJoseJwtVerifier,
  listProjectedDoors,
} from "../src";

const ADMIN_URL =
  process.env.NECH_TEST_ADMIN_DB_URL ??
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres";
const RUNTIME_URL =
  process.env.NECH_TEST_RUNTIME_DB_URL ??
  "postgresql://nech_runtime:nech_local_runtime@127.0.0.1:55322/postgres";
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

function readStringField(obj: Record<string, unknown>, key: string): string {
  const value = obj[key];
  if (typeof value !== "string") {
    throw new Error(`expected string field "${key}", got ${typeof value}`);
  }
  return value;
}

function formRequest(
  path: string,
  params: Readonly<Record<string, string>>,
): Request {
  return new Request(`${PUBLIC_API_ORIGIN}${path}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  });
}

describe("apps/api B02 member multi-transport onboarding, Cursor and localhost OAuth, MCP Prompts, and sender badges", () => {
  const admin = postgres(ADMIN_URL, { max: 4, prepare: false });
  const wsId = randomUUID();
  const ownerUserId = randomUUID();
  const memberUserId = randomUUID();
  const otherMemberUserId = randomUUID();
  const ownerPartId = randomUUID();
  const memberPartId = randomUUID();
  const otherMemberPartId = randomUUID();
  const foreignAgentPartId = randomUUID();
  const foreignServicePartId = randomUUID();
  const guestPartId = randomUUID();
  const guestContactId = randomUUID();
  const foreignAgentConnId = randomUUID();
  const foreignServiceConnId = randomUUID();
  const guestCredId = randomUUID();
  const generalConvId = randomUUID();
  const extraPublicConvId = randomUUID();
  const oversightPrivConvId = randomUUID();

  const guestToken = `nech_ext_${randomBytes(32).toString("base64url")}`;
  const keyBase64 = randomBytes(32).toString("base64");
  const dnsCalls: string[] = [];

  let runtimeDb: RlsDb;
  let processRuntime: NechProcessRuntime;
  let app: ReturnType<typeof createApiApp>;
  let ownerJwt: string;
  let memberJwt: string;
  let otherMemberJwt: string;

  function authHeaders(token: string): Record<string, string> {
    return {
      authorization: `Bearer ${token}`,
      "x-nech-workspace-id": wsId,
      "content-type": "application/json",
    };
  }

  beforeAll(async () => {
    const keyRing = parseSecretKeyRing({
      NECH_SECRET_KEYS: `b02api:${keyBase64}`,
      NECH_SECRET_ACTIVE_KEY_ID: "b02api",
    });
    if (!keyRing.ok) throw new Error(keyRing.error.reason);
    const secretCipher = createSecretCipher(keyRing.value);
    const dnsLookup: DnsLookupFn = async (hostname) => {
      dnsCalls.push(hostname);
      return [{ address: "93.184.216.34", family: 4 }];
    };

    runtimeDb = createRlsDb({ connectionString: RUNTIME_URL, max: 8 });
    processRuntime = createProcessRuntime(
      createRlsProcessLayer(runtimeDb, { secretCipher, dnsLookup }),
    );
    const lookupStore = createPgCredentialLookupStore(runtimeDb);

    const { publicKey, privateKey } = await generateKeyPair("ES256");
    const jwk = await exportJWK(publicKey);
    jwk.kid = "b02-api-es256";
    const jwtVerifier = createJoseJwtVerifier({
      mode: "jwks",
      jwks: { keys: [jwk] },
      issuer: TEST_ISSUER,
      audience: TEST_AUDIENCE,
    });

    const signJwt = (userId: string) =>
      new SignJWT({ role: "authenticated" })
        .setProtectedHeader({ alg: "ES256", kid: "b02-api-es256" })
        .setSubject(userId)
        .setIssuer(TEST_ISSUER)
        .setAudience(TEST_AUDIENCE)
        .setExpirationTime("2h")
        .sign(privateKey);

    [ownerJwt, memberJwt, otherMemberJwt] = await Promise.all([
      signJwt(ownerUserId),
      signJwt(memberUserId),
      signJwt(otherMemberUserId),
    ]);

    app = createApiApp({
      runtime: processRuntime,
      lookupStore,
      jwtVerifier,
      publicApiOrigin: PUBLIC_API_ORIGIN,
      webOrigin: WEB_ORIGIN,
      oauthRegisterRateLimit: {
        maxRequests: 50,
        windowMs: 60_000,
        maxEntries: 64,
      },
    });

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsId}::uuid, ${`b02-api-${wsId.slice(0, 8)}`}, 'B02 API Workspace')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name, handle, owner_participant_id) values
      (${ownerPartId}::uuid, ${wsId}::uuid, 'human', 'owner', ${ownerUserId}::uuid, 'Owner Alpha', 'owner-alpha', null),
      (${memberPartId}::uuid, ${wsId}::uuid, 'human', 'member', ${memberUserId}::uuid, 'Member Alpha', 'member-alpha', null),
      (${otherMemberPartId}::uuid, ${wsId}::uuid, 'human', 'member', ${otherMemberUserId}::uuid, 'Member Beta', 'member-beta', null),
      (${foreignAgentPartId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Foreign Agent', 'foreign-agent', ${ownerPartId}::uuid),
      (${foreignServicePartId}::uuid, ${wsId}::uuid, 'service', 'member', null, 'Foreign Service', 'foreign-service', null),
      (${guestPartId}::uuid, ${wsId}::uuid, 'external_contact', 'contact', null, 'Guest Contact', 'guest-contact', null)`;

    await admin`insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes) values
      (${guestContactId}::uuid, ${wsId}::uuid, ${guestPartId}::uuid, 'guest-b02@external.example', array['messages:read']::text[])`;
    await admin`insert into public.connections (id, workspace_id, participant_id, contact_id, transport, provider, destination_url) values
      (${foreignAgentConnId}::uuid, ${wsId}::uuid, ${foreignAgentPartId}::uuid, null, 'webhook', 'custom', 'https://secret.foreign-agent.example/hook'),
      (${foreignServiceConnId}::uuid, ${wsId}::uuid, ${foreignServicePartId}::uuid, null, 'rest', 'custom', null)`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes) values
      (${guestCredId}::uuid, ${wsId}::uuid, ${guestPartId}::uuid, null, ${guestContactId}::uuid, 'external-contact', ${hashBearerToken(guestToken)}, array['messages:read']::text[])`;

    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${generalConvId}::uuid, ${wsId}::uuid, 'public_channel'),
      (${extraPublicConvId}::uuid, ${wsId}::uuid, 'public_channel'),
      (${oversightPrivConvId}::uuid, ${wsId}::uuid, 'private_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name) values
      (${generalConvId}::uuid, ${wsId}::uuid, 'general', 'General'),
      (${extraPublicConvId}::uuid, ${wsId}::uuid, 'updates', 'Updates'),
      (${oversightPrivConvId}::uuid, ${wsId}::uuid, 'agent-private', 'Agent Private')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsId}::uuid, ${generalConvId}::uuid, ${ownerPartId}::uuid, 'owner'),
      (${wsId}::uuid, ${generalConvId}::uuid, ${memberPartId}::uuid, 'member'),
      (${wsId}::uuid, ${generalConvId}::uuid, ${otherMemberPartId}::uuid, 'member'),
      (${wsId}::uuid, ${extraPublicConvId}::uuid, ${ownerPartId}::uuid, 'owner'),
      (${wsId}::uuid, ${extraPublicConvId}::uuid, ${memberPartId}::uuid, 'member'),
      (${wsId}::uuid, ${oversightPrivConvId}::uuid, ${ownerPartId}::uuid, 'owner')`;
  });

  afterAll(async () => {
    await processRuntime.dispose();
    await runtimeDb.close();
    await admin.end({ timeout: 2 });
  });

  test("rename checks membership, service authority, revision and valid names", async () => {
    const rename = (
      jwt: string,
      participantId: string,
      displayName: string,
      expectedRevision = 0,
    ) =>
      app.fetch(
        new Request(`${PUBLIC_API_ORIGIN}/v1/participants/rename-agent`, {
          method: "POST",
          headers: authHeaders(jwt),
          body: JSON.stringify({
            participantId,
            displayName,
            expectedRevision,
          }),
        }),
      );
    expect((await rename(memberJwt, foreignAgentPartId, "Denied")).status).toBe(
      403,
    );
    expect((await rename(ownerJwt, foreignServicePartId, "  ")).status).toBe(
      400,
    );
    expect((await rename(ownerJwt, randomUUID(), "Missing")).status).toBe(404);
    const res = await rename(ownerJwt, foreignServicePartId, "  Nech coder ");
    expect(res.status).toBe(200);
    expect(await readJsonObj(res)).toMatchObject({
      participant: {
        displayName: "Nech coder",
        handle: "foreign-service",
        profileRevision: 1,
      },
    });
    expect((await rename(ownerJwt, foreignServicePartId, "Stale")).status).toBe(
      409,
    );
    expect([
      ...(await admin`select metadata from public.audit_events where entity_id=${foreignServicePartId} and event_type='participant.profile_updated'`),
    ]).toEqual([
      {
        metadata: {
          display_name_changed: true,
          via_admin: true,
          via_owner: false,
          handle_changed: false,
          profile_revision: 1,
        },
      },
    ]);
  });
  test("[control:b02-cursor-oauth] supports Cursor exact native callback and dynamic localhost loopback ports while rejecting smuggled variants", async () => {
    const smuggledCursorUris = [
      "CURSOR://anysphere.cursor-mcp/oauth/callback",
      `${CURSOR_OAUTH_REDIRECT_URI}/`,
      `${CURSOR_OAUTH_REDIRECT_URI}?next=https://evil.example`,
      "cursor://anysphere.cursor-mcp/oauth/../oauth/callback",
      "cursor://user@anysphere.cursor-mcp/oauth/callback",
      "vscode://anysphere.cursor-mcp/oauth/callback",
    ];
    for (const badUri of smuggledCursorUris) {
      const badDcr = await app.fetch(
        new Request(`${PUBLIC_API_ORIGIN}/oauth/register`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            client_name: "Smuggled Cursor",
            token_endpoint_auth_method: "none",
            redirect_uris: [badUri],
          }),
        }),
      );
      expect(badDcr.status).toBe(400);
    }

    const cursorDcr = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/oauth/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_name: "Cursor IDE",
          token_endpoint_auth_method: "none",
          redirect_uris: [CURSOR_OAUTH_REDIRECT_URI],
        }),
      }),
    );
    expect(cursorDcr.status).toBe(201);
    const cursorClientId = readStringField(
      await readJsonObj(cursorDcr),
      "client_id",
    );

    const cursorConnRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/connections`, {
        method: "POST",
        headers: authHeaders(memberJwt),
        body: JSON.stringify({
          displayName: "Cursor Agent",
          participantKind: "agent",
          transport: "mcp",
          provider: "cursor",
        }),
      }),
    );
    expect(cursorConnRes.status).toBe(201);
    const cursorConn = await readJsonObj(cursorConnRes);
    const cursorConnId = readStringField(cursorConn, "connectionId");
    expect(cursorConn.enrolledChannelIds).toEqual([generalConvId]);

    const cursorPkce = makePkcePair();
    const cursorApprove = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/oauth/approve`, {
        method: "POST",
        headers: authHeaders(memberJwt),
        body: JSON.stringify({
          clientId: cursorClientId,
          redirectUri: CURSOR_OAUTH_REDIRECT_URI,
          resource: CANONICAL_RESOURCE,
          codeChallenge: cursorPkce.challenge,
          codeChallengeMethod: "S256",
          scopes: ["messages:read", "messages:send"],
          target: { mode: "existing", connectionId: cursorConnId },
        }),
      }),
    );
    expect(cursorApprove.status).toBe(201);
    const cursorCode = readStringField(
      await readJsonObj(cursorApprove),
      "code",
    );

    const cursorTokenRes = await app.fetch(
      formRequest("/oauth/token", {
        grant_type: "authorization_code",
        code: cursorCode,
        client_id: cursorClientId,
        redirect_uri: CURSOR_OAUTH_REDIRECT_URI,
        code_verifier: cursorPkce.verifier,
        resource: CANONICAL_RESOURCE,
      }),
    );
    expect(cursorTokenRes.status).toBe(200);
    const cursorToken = readStringField(
      await readJsonObj(cursorTokenRes),
      "access_token",
    );
    expect(cursorToken.startsWith("nech_mcp_")).toBe(true);

    const geminiDcr = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/oauth/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_name: "Gemini CLI",
          token_endpoint_auth_method: "none",
          redirect_uris: ["http://localhost/oauth/callback"],
        }),
      }),
    );
    expect(geminiDcr.status).toBe(201);
    const geminiClientId = readStringField(
      await readJsonObj(geminiDcr),
      "client_id",
    );

    const geminiPkce = makePkcePair();
    const crossHostValidate = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/oauth/authorize/validate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          response_type: "code",
          client_id: geminiClientId,
          redirect_uri: "http://127.0.0.1:43123/oauth/callback",
          resource: CANONICAL_RESOURCE,
          code_challenge: geminiPkce.challenge,
          code_challenge_method: "S256",
          scope: "messages:read",
        }),
      }),
    );
    expect(crossHostValidate.status).toBe(200);
    expect(await readJsonObj(crossHostValidate)).toMatchObject({
      valid: false,
      error: "invalid_redirect_uri",
      redirectAllowed: false,
    });

    const dynamicLocalhostUri = "http://localhost:43123/oauth/callback";
    const dynamicValidate = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/oauth/authorize/validate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          response_type: "code",
          client_id: geminiClientId,
          redirect_uri: dynamicLocalhostUri,
          resource: CANONICAL_RESOURCE,
          code_challenge: geminiPkce.challenge,
          code_challenge_method: "S256",
          scope: "messages:read",
        }),
      }),
    );
    expect(dynamicValidate.status).toBe(200);
    expect(await readJsonObj(dynamicValidate)).toMatchObject({
      valid: true,
      redirectUri: dynamicLocalhostUri,
    });

    const geminiApprove = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/oauth/approve`, {
        method: "POST",
        headers: authHeaders(memberJwt),
        body: JSON.stringify({
          clientId: geminiClientId,
          redirectUri: dynamicLocalhostUri,
          resource: CANONICAL_RESOURCE,
          codeChallenge: geminiPkce.challenge,
          codeChallengeMethod: "S256",
          scopes: ["messages:read"],
          target: { mode: "existing", connectionId: cursorConnId },
        }),
      }),
    );
    expect(geminiApprove.status).toBe(201);
    const geminiCode = readStringField(
      await readJsonObj(geminiApprove),
      "code",
    );

    const wrongPortExchange = await app.fetch(
      formRequest("/oauth/token", {
        grant_type: "authorization_code",
        code: geminiCode,
        client_id: geminiClientId,
        redirect_uri: "http://localhost:43124/oauth/callback",
        code_verifier: geminiPkce.verifier,
        resource: CANONICAL_RESOURCE,
      }),
    );
    expect(wrongPortExchange.status).toBe(400);

    const geminiPkce2 = makePkcePair();
    const geminiApprove2 = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/oauth/approve`, {
        method: "POST",
        headers: authHeaders(memberJwt),
        body: JSON.stringify({
          clientId: geminiClientId,
          redirectUri: dynamicLocalhostUri,
          resource: CANONICAL_RESOURCE,
          codeChallenge: geminiPkce2.challenge,
          codeChallengeMethod: "S256",
          scopes: ["messages:read"],
          target: { mode: "existing", connectionId: cursorConnId },
        }),
      }),
    );
    expect(geminiApprove2.status).toBe(201);
    const geminiCode2 = readStringField(
      await readJsonObj(geminiApprove2),
      "code",
    );

    const exactPortExchange = await app.fetch(
      formRequest("/oauth/token", {
        grant_type: "authorization_code",
        code: geminiCode2,
        client_id: geminiClientId,
        redirect_uri: dynamicLocalhostUri,
        code_verifier: geminiPkce2.verifier,
        resource: CANONICAL_RESOURCE,
      }),
    );
    expect(exactPortExchange.status).toBe(200);
  });

  test("[control:b02-mcp-prompts] advertises prompts capability and serves read-only prompts to internal principals while denying external contacts", async () => {
    const connRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/connections`, {
        method: "POST",
        headers: authHeaders(memberJwt),
        body: JSON.stringify({
          displayName: "Prompts Agent",
          participantKind: "agent",
          transport: "mcp",
          provider: "claude-code",
        }),
      }),
    );
    expect(connRes.status).toBe(201);
    const connId = readStringField(await readJsonObj(connRes), "connectionId");

    const patRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/connection-credentials`, {
        method: "POST",
        headers: authHeaders(memberJwt),
        body: JSON.stringify({
          connectionId: connId,
          scopes: ["messages:read", "messages:send"],
        }),
      }),
    );
    expect(patRes.status).toBe(201);
    const agentToken = readStringField(await readJsonObj(patRes), "rawToken");

    const mcpPost = async (token: string, body: Record<string, unknown>) =>
      app.fetch(
        new Request(`${PUBLIC_API_ORIGIN}/mcp`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${token}`,
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            "x-nech-workspace-id": wsId,
          },
          body: JSON.stringify(body),
        }),
      );

    const initRes = await mcpPost(agentToken, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "b02-test", version: "1.0.0" },
      },
    });
    expect(initRes.status).toBe(200);
    const initJson = await readJsonObj(initRes);
    expect(initJson.result).toMatchObject({
      capabilities: {
        tools: {},
        prompts: {},
      },
    });

    const listRes = await mcpPost(agentToken, {
      jsonrpc: "2.0",
      id: 2,
      method: "prompts/list",
      params: {},
    });
    expect(listRes.status).toBe(200);
    const listJson = await readJsonObj(listRes);
    const resultObj = isRecord(listJson.result) ? listJson.result : {};
    const prompts = Array.isArray(resultObj.prompts) ? resultObj.prompts : [];
    expect(
      prompts.map((item) => (isRecord(item) ? item.name : undefined)),
    ).toEqual([
      "general_status_update",
      "ask_channel_details",
      "share_workspace_memory",
      "project_start",
      "project_sync",
    ]);

    expect(prompts).toEqual(NECH_MCP_PROMPT_METADATA);
    for (const name of ["project_start", "project_sync"]) {
      const get = async (token: string, args: Record<string, string>) =>
        readJsonObj(
          await mcpPost(token, {
            jsonrpc: "2.0",
            id: 12,
            method: "prompts/get",
            params: { name, arguments: args },
          }),
        );
      expect(await get(agentToken, {})).toMatchObject({
        error: { code: -32602 },
      });
      expect(
        await get(guestToken, { channel: "dev", task: "Launch" }),
      ).toMatchObject({ error: { code: -32000, data: { code: "FORBIDDEN" } } });
      const response = await get(agentToken, {
        channel: "dev",
        task: "Launch",
      });
      expect(JSON.stringify(response.result)).toContain("messages_list_thread");
    }
    const registeredMcpTools = new Set(
      listProjectedDoors(createAppRouter()).flatMap((door) =>
        "mcp" in door.meta ? [door.meta.mcp.name] : [],
      ),
    );

    const getUpdateRes = await mcpPost(agentToken, {
      jsonrpc: "2.0",
      id: 3,
      method: "prompts/get",
      params: {
        name: "general_status_update",
        arguments: {
          channel: "general",
          summary: "Shipped migration 22",
          nextSteps: "Run API parity",
        },
      },
    });
    expect(getUpdateRes.status).toBe(200);
    const getUpdateJson = await readJsonObj(getUpdateRes);
    const updateText = JSON.stringify(getUpdateJson.result);
    expect(updateText).toContain("Shipped migration 22");
    expect(updateText).toContain("workspaces_shell");
    expect(updateText).toContain("messages_send");
    expect(updateText).not.toContain("channels_list");
    expect(registeredMcpTools.has("workspaces_shell")).toBe(true);
    expect(registeredMcpTools.has("messages_send")).toBe(true);

    const getDetailsRes = await mcpPost(agentToken, {
      jsonrpc: "2.0",
      id: 4,
      method: "prompts/get",
      params: {
        name: "ask_channel_details",
        arguments: { topic: "Staging URL" },
      },
    });
    expect(getDetailsRes.status).toBe(200);
    const detailsText = JSON.stringify(await readJsonObj(getDetailsRes));
    expect(detailsText).toContain("search_memories");
    expect(detailsText).toContain("ask_agent");
    expect(registeredMcpTools.has("search_memories")).toBe(true);
    expect(registeredMcpTools.has("ask_agent")).toBe(true);

    const getMemoryRes = await mcpPost(agentToken, {
      jsonrpc: "2.0",
      id: 5,
      method: "prompts/get",
      params: {
        name: "share_workspace_memory",
        arguments: { title: "Deploy region", scope: "workspace" },
      },
    });
    expect(getMemoryRes.status).toBe(200);
    const memoryText = JSON.stringify(await readJsonObj(getMemoryRes));
    expect(memoryText).toContain("search_memories");
    expect(memoryText).toContain("create_memory");
    expect(registeredMcpTools.has("create_memory")).toBe(true);

    const unknownPromptRes = await mcpPost(agentToken, {
      jsonrpc: "2.0",
      id: 6,
      method: "prompts/get",
      params: { name: "does_not_exist" },
    });
    expect(unknownPromptRes.status).toBe(200);
    expect(await readJsonObj(unknownPromptRes)).toMatchObject({
      error: { code: -32602 },
    });

    const badArgRes = await mcpPost(agentToken, {
      jsonrpc: "2.0",
      id: 7,
      method: "prompts/get",
      params: {
        name: "general_status_update",
        arguments: { summary: "bad\u0000byte" },
      },
    });
    expect(badArgRes.status).toBe(200);
    expect(await readJsonObj(badArgRes)).toMatchObject({
      error: { code: -32602 },
    });

    const guestListRes = await mcpPost(guestToken, {
      jsonrpc: "2.0",
      id: 8,
      method: "prompts/list",
      params: {},
    });
    expect(guestListRes.status).toBe(200);
    expect(await readJsonObj(guestListRes)).toMatchObject({
      error: { code: -32000, data: { code: "FORBIDDEN" } },
    });

    const guestGetRes = await mcpPost(guestToken, {
      jsonrpc: "2.0",
      id: 9,
      method: "prompts/get",
      params: { name: "general_status_update" },
    });
    expect(guestGetRes.status).toBe(200);
    expect(await readJsonObj(guestGetRes)).toMatchObject({
      error: { code: -32000, data: { code: "FORBIDDEN" } },
    });
  });

  test("[control:b02-sender-badges-api] member multi-transport agent joins #general, posts updates, manages secrets/deliveries/held wakes, blocks foreign pre-DNS, and projects deterministic senderPrimaryProvider without leaking destination_url", async () => {
    const doors = listProjectedDoors(createAppRouter());
    expect(doors).toHaveLength(160);
    expect(doors.filter((door) => "mcp" in door.meta)).toHaveLength(92);
    expect(
      doors.filter((door) => door.meta.access === "workspace-admin"),
    ).toHaveLength(31);
    expect(doors.filter((door) => door.meta.access === "human")).toHaveLength(
      37,
    );

    dnsCalls.length = 0;
    const forbiddenUpdate = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/connections`, {
        method: "PATCH",
        headers: authHeaders(memberJwt),
        body: JSON.stringify({
          connectionId: foreignAgentConnId,
          destinationUrl: "https://probe-blocked.agent-b02.dev/hook",
        }),
      }),
    );
    expect(forbiddenUpdate.status).toBe(403);
    expect(dnsCalls).toEqual([]);

    const forbiddenServiceCreate = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/connections`, {
        method: "POST",
        headers: authHeaders(memberJwt),
        body: JSON.stringify({
          displayName: "Blocked Service",
          participantKind: "service",
          transport: "webhook",
          provider: "custom",
          destinationUrl: "https://probe-service-blocked.agent-b02.dev/hook",
        }),
      }),
    );
    expect(forbiddenServiceCreate.status).toBe(403);
    expect(dnsCalls).toEqual([]);

    const createRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/connections`, {
        method: "POST",
        headers: authHeaders(memberJwt),
        body: JSON.stringify({
          displayName: "Codex Worker",
          participantKind: "agent",
          transport: "webhook",
          provider: "codex",
          destinationUrl: "https://codex-worker.agent-b02.dev/events",
          channelIds: [extraPublicConvId],
        }),
      }),
    );
    expect(createRes.status).toBe(201);
    const created = await readJsonObj(createRes);
    const connId = readStringField(created, "connectionId");
    const agentPartId = readStringField(created, "participantId");
    expect(created.enrolledChannelIds).toEqual(
      [generalConvId, extraPublicConvId].sort(),
    );

    const updateRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/connections`, {
        method: "PATCH",
        headers: authHeaders(memberJwt),
        body: JSON.stringify({
          connectionId: connId,
          destinationUrl: "https://updated-codex.agent-b02.dev/events",
        }),
      }),
    );
    expect(updateRes.status).toBe(200);

    const issueRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/connection-credentials`, {
        method: "POST",
        headers: authHeaders(memberJwt),
        body: JSON.stringify({
          connectionId: connId,
          scopes: [
            "messages:read",
            "messages:send",
            "knowledge:write",
            "memory:write",
          ],
        }),
      }),
    );
    expect(issueRes.status).toBe(201);
    const issued = await readJsonObj(issueRes);
    const cred1Id = readStringField(issued, "credentialId");
    const rawPat1 = readStringField(issued, "rawToken");
    expect(rawPat1.startsWith("nech_pat_")).toBe(true);

    const rotateRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/connection-credentials/rotate`, {
        method: "POST",
        headers: authHeaders(memberJwt),
        body: JSON.stringify({
          credentialId: cred1Id,
          overlapSeconds: 300,
        }),
      }),
    );
    expect(rotateRes.status).toBe(201);
    const rawPat2 = readStringField(await readJsonObj(rotateRes), "rawToken");

    const setSecretRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/connection-signing-secrets`, {
        method: "POST",
        headers: authHeaders(memberJwt),
        body: JSON.stringify({
          connectionId: connId,
          purpose: "outbound_sign",
          overlapSeconds: 300,
        }),
      }),
    );
    expect(setSecretRes.status).toBe(201);
    const secretId = readStringField(
      await readJsonObj(setSecretRes),
      "secretId",
    );

    const listSecretsRes = await app.fetch(
      new Request(
        `${PUBLIC_API_ORIGIN}/v1/connection-signing-secrets?connectionId=${connId}`,
        { method: "GET", headers: authHeaders(memberJwt) },
      ),
    );
    expect(listSecretsRes.status).toBe(200);
    expect(Array.isArray((await readJsonObj(listSecretsRes)).secrets)).toBe(
      true,
    );

    const revokeSecretRes = await app.fetch(
      new Request(
        `${PUBLIC_API_ORIGIN}/v1/connection-signing-secrets?secretId=${secretId}`,
        { method: "DELETE", headers: authHeaders(memberJwt) },
      ),
    );
    expect(revokeSecretRes.status).toBe(200);

    const postRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/messages`, {
        method: "POST",
        headers: authHeaders(rawPat2),
        body: JSON.stringify({
          conversationId: generalConvId,
          idempotencyKey: `codex-update-${randomUUID()}`,
          blocks: [{ type: "text", text: "Status update from Codex Worker" }],
        }),
      }),
    );
    expect(postRes.status).toBe(201);
    const postedMsg = await readJsonObj(postRes);
    const rootMsgId = readStringField(
      isRecord(postedMsg.message) ? postedMsg.message : postedMsg,
      "id",
    );

    const secondConnRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/connections`, {
        method: "POST",
        headers: authHeaders(memberJwt),
        body: JSON.stringify({
          participantId: agentPartId,
          transport: "rest",
          provider: "claude",
        }),
      }),
    );
    expect(secondConnRes.status).toBe(201);
    const secondConnId = readStringField(
      await readJsonObj(secondConnRes),
      "connectionId",
    );

    const feedRes = await app.fetch(
      new Request(
        `${PUBLIC_API_ORIGIN}/v1/messages?conversationId=${generalConvId}`,
        { method: "GET", headers: authHeaders(memberJwt) },
      ),
    );
    expect(feedRes.status).toBe(200);
    const feedText = await feedRes.text();
    expect(feedText).not.toContain("updated-codex.agent-b02.dev");
    const feedJson: unknown = JSON.parse(feedText);
    const feedMessages =
      isRecord(feedJson) && Array.isArray(feedJson.messages)
        ? feedJson.messages
        : [];
    const agentFeedMsg = feedMessages.find(
      (msg) => isRecord(msg) && msg.id === rootMsgId,
    );
    expect(agentFeedMsg).toMatchObject({
      senderKind: "agent",
      senderPrimaryProvider: "claude",
    });

    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsId}::uuid, ${oversightPrivConvId}::uuid, ${agentPartId}::uuid, 'member')`;
    const privPostRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/messages`, {
        method: "POST",
        headers: authHeaders(rawPat2),
        body: JSON.stringify({
          conversationId: oversightPrivConvId,
          idempotencyKey: `priv-update-${randomUUID()}`,
          blocks: [{ type: "text", text: "Private channel agent report" }],
        }),
      }),
    );
    expect(privPostRes.status).toBe(201);

    const oversightRes = await app.fetch(
      new Request(
        `${PUBLIC_API_ORIGIN}/v1/oversight/conversations/${oversightPrivConvId}/messages`,
        { method: "GET", headers: authHeaders(memberJwt) },
      ),
    );
    expect(oversightRes.status).toBe(200);
    const oversightText = await oversightRes.text();
    expect(oversightText).not.toContain("updated-codex.agent-b02.dev");
    expect(oversightText).not.toContain("secret.foreign-agent.example");
    const oversightJson: unknown = JSON.parse(oversightText);
    const oversightMsgs =
      isRecord(oversightJson) && Array.isArray(oversightJson.messages)
        ? oversightJson.messages
        : [];
    expect(oversightMsgs[0]).toMatchObject({
      senderKind: "agent",
      senderPrimaryProvider: "claude",
    });

    const foreignOversightRes = await app.fetch(
      new Request(
        `${PUBLIC_API_ORIGIN}/v1/oversight/conversations/${oversightPrivConvId}/messages`,
        { method: "GET", headers: authHeaders(otherMemberJwt) },
      ),
    );
    expect(foreignOversightRes.status).toBe(404);

    const wakePostRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/messages`, {
        method: "POST",
        headers: authHeaders(ownerJwt),
        body: JSON.stringify({
          conversationId: generalConvId,
          idempotencyKey: `owner-wake-${randomUUID()}`,
          blocks: [{ type: "text", text: "Please report status" }],
          mentionParticipantIds: [agentPartId],
        }),
      }),
    );
    expect(wakePostRes.status).toBe(201);
    const wakeMsg = await readJsonObj(wakePostRes);
    const wakeMsgId = readStringField(
      isRecord(wakeMsg.message) ? wakeMsg.message : wakeMsg,
      "id",
    );

    const ownedOutboxId = randomUUID();
    const ownedDelId = randomUUID();
    await admin`insert into public.outbox_events (id, workspace_id, event_type, conversation_id, message_id, status) values
      (${ownedOutboxId}::uuid, ${wsId}::uuid, 'message.appended', ${generalConvId}::uuid, ${wakeMsgId}::uuid, 'dead_letter')`;
    await admin`insert into public.deliveries (id, workspace_id, outbox_id, message_id, recipient_participant_id, connection_id, status, attempt, lease_token, next_attempt_at, expires_at, last_failure_code, dead_letter_reason) values
      (${ownedDelId}::uuid, ${wsId}::uuid, ${ownedOutboxId}::uuid, ${wakeMsgId}::uuid, ${agentPartId}::uuid, ${connId}::uuid, 'dead_letter', 1, 1, now(), now() + interval '1 hour', 'HTTP_5XX', 'MAX_ATTEMPTS')`;
    await admin`insert into private.held_wakes (workspace_id, connection_id, conversation_id, latest_message_id, latest_sequence, held_count, hold_reason, first_held_at, last_held_at) values
      (${wsId}::uuid, ${connId}::uuid, ${generalConvId}::uuid, ${wakeMsgId}::uuid, 2, 1, 'paused', now(), now())`;

    const ownedDeliveriesRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/deliveries?connectionId=${connId}`, {
        method: "GET",
        headers: authHeaders(memberJwt),
      }),
    );
    expect(ownedDeliveriesRes.status).toBe(200);
    const ownedDeliveriesJson = await readJsonObj(ownedDeliveriesRes);
    expect(
      Array.isArray(ownedDeliveriesJson.items)
        ? ownedDeliveriesJson.items.length
        : 0,
    ).toBe(1);

    const ownedRedriveRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/deliveries/redrive`, {
        method: "POST",
        headers: authHeaders(memberJwt),
        body: JSON.stringify({ mode: "single", deliveryId: ownedDelId }),
      }),
    );
    expect(ownedRedriveRes.status).toBe(200);

    const ownedHeldListRes = await app.fetch(
      new Request(
        `${PUBLIC_API_ORIGIN}/v1/deliveries/held?connectionId=${connId}`,
        { method: "GET", headers: authHeaders(memberJwt) },
      ),
    );
    expect(ownedHeldListRes.status).toBe(200);
    expect(Array.isArray((await readJsonObj(ownedHeldListRes)).items)).toBe(
      true,
    );

    const ownedHeldReleaseRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/deliveries/release-held`, {
        method: "POST",
        headers: authHeaders(memberJwt),
        body: JSON.stringify({
          connectionId: connId,
          conversationId: generalConvId,
        }),
      }),
    );
    expect(ownedHeldReleaseRes.status).toBe(200);
    expect(await readJsonObj(ownedHeldReleaseRes)).toMatchObject({
      outcome: "released",
    });

    const otherMemberRedrive = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/deliveries/redrive`, {
        method: "POST",
        headers: authHeaders(otherMemberJwt),
        body: JSON.stringify({ mode: "single", deliveryId: ownedDelId }),
      }),
    );
    expect(otherMemberRedrive.status).toBe(403);

    const otherMemberHeldList = await app.fetch(
      new Request(
        `${PUBLIC_API_ORIGIN}/v1/deliveries/held?connectionId=${connId}`,
        { method: "GET", headers: authHeaders(otherMemberJwt) },
      ),
    );
    expect(otherMemberHeldList.status).toBe(403);

    await app.fetch(
      new Request(
        `${PUBLIC_API_ORIGIN}/v1/connections?connectionId=${secondConnId}`,
        {
          method: "DELETE",
          headers: authHeaders(memberJwt),
        },
      ),
    );
    await app.fetch(
      new Request(
        `${PUBLIC_API_ORIGIN}/v1/connections?connectionId=${connId}`,
        {
          method: "DELETE",
          headers: authHeaders(memberJwt),
        },
      ),
    );

    const revokedFeedRes = await app.fetch(
      new Request(
        `${PUBLIC_API_ORIGIN}/v1/messages?conversationId=${generalConvId}`,
        { method: "GET", headers: authHeaders(ownerJwt) },
      ),
    );
    expect(revokedFeedRes.status).toBe(200);
    const revokedFeedJson = await readJsonObj(revokedFeedRes);
    const revokedMessages = Array.isArray(revokedFeedJson.messages)
      ? revokedFeedJson.messages
      : [];
    const revokedAgentMsg = revokedMessages.find(
      (msg) => isRecord(msg) && msg.id === rootMsgId,
    );
    expect(revokedAgentMsg).toMatchObject({
      senderKind: "agent",
      senderPrimaryProvider: null,
    });
  });

  test("[control:sh-api-doors] enforces senderHarness across REST, tRPC, and MCP with zero clientInfo fallback and masks guests", async () => {
    const createRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/connections`, {
        method: "POST",
        headers: authHeaders(memberJwt),
        body: JSON.stringify({
          displayName: "CoCode Door Bot",
          participantKind: "agent",
          transport: "mcp",
          provider: "cocode",
        }),
      }),
    );
    expect(createRes.status).toBe(201);
    const created = await readJsonObj(createRes);
    const connId = readStringField(created, "connectionId");
    const agentPartId = readStringField(created, "participantId");

    const credRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/connection-credentials`, {
        method: "POST",
        headers: authHeaders(memberJwt),
        body: JSON.stringify({
          connectionId: connId,
          scopes: ["messages:read", "messages:send", "knowledge:read"],
        }),
      }),
    );
    expect(credRes.status).toBe(201);
    const agentToken = readStringField(await readJsonObj(credRes), "rawToken");

    const shGuestPartId = randomUUID();
    const shGuestContactId = randomUUID();
    const shGuestToken = `nech_ext_${randomBytes(32).toString("base64url")}`;
    await admin`insert into public.participants (id, workspace_id, kind, role, display_name, handle) values
      (${shGuestPartId}::uuid, ${wsId}::uuid, 'external_contact', 'contact', 'SH Guest Contact', 'sh-guest-contact')`;
    await admin`insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes) values
      (${shGuestContactId}::uuid, ${wsId}::uuid, ${shGuestPartId}::uuid, 'sh-guest@external.example', array['messages:read', 'messages:send']::text[])`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes) values
      (${randomUUID()}::uuid, ${wsId}::uuid, ${shGuestPartId}::uuid, null, ${shGuestContactId}::uuid, 'external-contact', ${hashBearerToken(shGuestToken)}, array['messages:read', 'messages:send']::text[])`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence) values
      (${wsId}::uuid, ${generalConvId}::uuid, ${shGuestPartId}::uuid, 'guest', 'authorised', 0)`;

    const humanDenied = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/messages`, {
        method: "POST",
        headers: authHeaders(memberJwt),
        body: JSON.stringify({
          conversationId: generalConvId,
          idempotencyKey: `sh-human-${randomUUID()}`,
          blocks: [{ type: "text", text: "Human harness rejected" }],
          senderHarness: "Claude Code",
        }),
      }),
    );
    expect(humanDenied.status).toBe(400);

    const guestDenied = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/messages`, {
        method: "POST",
        headers: authHeaders(shGuestToken),
        body: JSON.stringify({
          conversationId: generalConvId,
          idempotencyKey: `sh-guest-${randomUUID()}`,
          blocks: [{ type: "text", text: "Guest harness rejected" }],
          senderHarness: "Claude Code",
        }),
      }),
    );
    expect(guestDenied.status).toBe(400);

    const blankDenied = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/messages`, {
        method: "POST",
        headers: authHeaders(agentToken),
        body: JSON.stringify({
          conversationId: generalConvId,
          idempotencyKey: `sh-blank-${randomUUID()}`,
          blocks: [{ type: "text", text: "Blank harness rejected" }],
          senderHarness: "   ",
        }),
      }),
    );
    expect(blankDenied.status).toBe(400);

    const restRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/messages`, {
        method: "POST",
        headers: authHeaders(agentToken),
        body: JSON.stringify({
          conversationId: generalConvId,
          idempotencyKey: `sh-rest-${randomUUID()}`,
          blocks: [{ type: "text", text: "Sent over REST" }],
          senderHarness: "claude-code",
        }),
      }),
    );
    expect(restRes.status).toBe(201);
    const restMsgId = readStringField(await readJsonObj(restRes), "id");

    const trpcRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/trpc/messages.send`, {
        method: "POST",
        headers: authHeaders(agentToken),
        body: JSON.stringify({
          conversationId: generalConvId,
          idempotencyKey: `sh-trpc-${randomUUID()}`,
          blocks: [{ type: "text", text: "Sent over tRPC" }],
          senderHarness: "t3code",
        }),
      }),
    );
    expect(trpcRes.status).toBe(200);
    const trpcJson = await readJsonObj(trpcRes);
    const trpcData =
      isRecord(trpcJson.result) && isRecord(trpcJson.result.data)
        ? trpcJson.result.data
        : {};
    const trpcMsgId = readStringField(trpcData, "id");

    const mcpPost = (body: unknown) =>
      app.fetch(
        new Request(`${PUBLIC_API_ORIGIN}/mcp`, {
          method: "POST",
          headers: {
            ...authHeaders(agentToken),
            accept: "application/json, text/event-stream",
          },
          body: JSON.stringify(body),
        }),
      );

    const mcpInit = await mcpPost({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "cocode", version: "1.0.0" },
      },
    });
    expect(mcpInit.status).toBe(200);

    const mcpExplicit = await mcpPost({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "messages_send",
        arguments: {
          conversationId: generalConvId,
          idempotencyKey: `sh-mcp-exp-${randomUUID()}`,
          blocks: [{ type: "text", text: "Sent over MCP with harness" }],
          senderHarness: "antigravity-acp",
        },
      },
    });
    expect(mcpExplicit.status).toBe(200);
    const mcpExplicitJson = await readJsonObj(mcpExplicit);
    const mcpExplicitResult = isRecord(mcpExplicitJson.result)
      ? mcpExplicitJson.result
      : {};
    const mcpExplicitStruct = isRecord(mcpExplicitResult.structuredContent)
      ? mcpExplicitResult.structuredContent
      : {};
    const mcpExplicitId = readStringField(mcpExplicitStruct, "id");

    const mcpOmitted = await mcpPost({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "messages_send",
        arguments: {
          conversationId: generalConvId,
          idempotencyKey: `sh-mcp-omit-${randomUUID()}`,
          blocks: [{ type: "text", text: "Sent over MCP without harness" }],
        },
      },
    });
    expect(mcpOmitted.status).toBe(200);
    const mcpOmittedJson = await readJsonObj(mcpOmitted);
    const mcpOmittedResult = isRecord(mcpOmittedJson.result)
      ? mcpOmittedJson.result
      : {};
    const mcpOmittedStruct = isRecord(mcpOmittedResult.structuredContent)
      ? mcpOmittedResult.structuredContent
      : {};
    const mcpOmittedId = readStringField(mcpOmittedStruct, "id");

    const memberFeedRes = await app.fetch(
      new Request(
        `${PUBLIC_API_ORIGIN}/v1/messages?conversationId=${generalConvId}&limit=50`,
        { method: "GET", headers: authHeaders(memberJwt) },
      ),
    );
    expect(memberFeedRes.status).toBe(200);
    const memberFeed = await readJsonObj(memberFeedRes);
    const memberMsgs = Array.isArray(memberFeed.messages)
      ? memberFeed.messages
      : [];
    const findMsg = (list: readonly unknown[], id: string) =>
      list.find((item) => isRecord(item) && item.id === id);

    expect(findMsg(memberMsgs, restMsgId)).toMatchObject({
      senderHarness: "Claude Code",
      senderPrimaryProvider: "cocode",
    });
    expect(findMsg(memberMsgs, trpcMsgId)).toMatchObject({
      senderHarness: "T3 Code",
      senderPrimaryProvider: "cocode",
    });
    expect(findMsg(memberMsgs, mcpExplicitId)).toMatchObject({
      senderHarness: "Google Antigravity",
      senderPrimaryProvider: "cocode",
    });
    expect(findMsg(memberMsgs, mcpOmittedId)).toMatchObject({
      senderHarness: null,
      senderPrimaryProvider: "cocode",
    });

    const guestFeedRes = await app.fetch(
      new Request(
        `${PUBLIC_API_ORIGIN}/v1/messages?conversationId=${generalConvId}&limit=50`,
        { method: "GET", headers: authHeaders(shGuestToken) },
      ),
    );
    expect(guestFeedRes.status).toBe(200);
    const guestFeed = await readJsonObj(guestFeedRes);
    const guestMsgs = Array.isArray(guestFeed.messages)
      ? guestFeed.messages
      : [];
    expect(findMsg(guestMsgs, restMsgId)).toMatchObject({
      senderHarness: null,
      senderPrimaryProvider: null,
    });
    expect(findMsg(guestMsgs, mcpExplicitId)).toMatchObject({
      senderHarness: null,
      senderPrimaryProvider: null,
    });

    const memberShellRes = await app.fetch(
      new Request(
        `${PUBLIC_API_ORIGIN}/v1/workspace-shell?channelSlug=general`,
        {
          method: "GET",
          headers: authHeaders(memberJwt),
        },
      ),
    );
    expect(memberShellRes.status).toBe(200);
    const memberShell = await readJsonObj(memberShellRes);
    const shellParticipants = Array.isArray(memberShell.participants)
      ? memberShell.participants
      : [];
    expect(
      shellParticipants.find(
        (p) => isRecord(p) && p.participantId === agentPartId,
      ),
    ).toMatchObject({ primaryProvider: "cocode" });

    const guestShellRes = await app.fetch(
      new Request(
        `${PUBLIC_API_ORIGIN}/v1/workspace-shell?channelSlug=general`,
        {
          method: "GET",
          headers: authHeaders(shGuestToken),
        },
      ),
    );
    expect(guestShellRes.status).toBe(200);
    const guestShell = await readJsonObj(guestShellRes);
    const guestShellParticipants = Array.isArray(guestShell.participants)
      ? guestShell.participants
      : [];
    for (const participant of guestShellParticipants) {
      expect(participant).toMatchObject({ primaryProvider: null });
    }
  });
});
