import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  hashBearerToken,
  parseWorkspaceId,
  type HumanJwtVerifier,
} from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  type RlsDb,
} from "@nech/db";
import {
  createProcessRuntime,
  createRlsProcessLayer,
  getSelfProfileContract,
  isRecord,
  listMessagesContract,
  type NechProcessRuntime,
} from "@nech/runtime";
import { initTRPC } from "@trpc/server";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import postgres from "postgres";
import { createApiApp, createJoseJwtVerifier } from "../src";
import { callQueryDoors, type QueryDoorRoute } from "../src/parity";
import {
  createAppRouter,
  listProjectedDoors,
  type ApiContext,
  type ProcedureMeta,
} from "../src/router";

const ADMIN_URL =
  process.env.NECH_TEST_ADMIN_DB_URL ??
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres";
const RUNTIME_URL =
  process.env.NECH_TEST_RUNTIME_DB_URL ??
  "postgresql://nech_runtime:nech_local_runtime@127.0.0.1:55322/postgres";
const TEST_ISSUER = "http://127.0.0.1:55321/auth/v1";
const TEST_AUDIENCE = "authenticated";
const PUBLIC_API_ORIGIN = "http://127.0.0.1:3701";
const MAX_SIGNED_INT64 = "9223372036854775807";

const WHOAMI: QueryDoorRoute = {
  procedurePath: "participants.me",
  restPath: "/v1/participants/me",
  toolName: "whoami",
};

function headersFor(
  token: string,
  workspaceId?: string,
): Record<string, string> {
  return {
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
    ...(workspaceId !== undefined
      ? { "x-nech-workspace-id": workspaceId }
      : {}),
  };
}

async function readJson(res: Response): Promise<unknown> {
  return JSON.parse(await res.text());
}

describe("B16 participants.me, self access, and messages.list doors", () => {
  const admin = postgres(ADMIN_URL, {
    max: 3,
    prepare: false,
    onnotice: () => {},
  });
  const wsId = randomUUID();
  const otherWsId = randomUUID();
  const userId = randomUUID();
  const humanId = randomUUID();
  const agentId = randomUUID();
  const memWriteId = randomUUID();
  const guestId = randomUUID();
  const oauthAgentId = randomUUID();
  const lateRevokedId = randomUUID();
  const agentConnId = randomUUID();
  const memWriteConnId = randomUUID();
  const oauthConnId = randomUUID();
  const lateRevokedConnId = randomUUID();
  const guestContactId = randomUUID();
  const lateRevokedCredId = randomUUID();
  const channelId = randomUUID();
  const otherChannelId = randomUUID();
  const agentToken = `nech_b16_agent_${randomUUID()}`;
  const memWriteToken = `nech_b16_mwo_${randomUUID()}`;
  const guestToken = `nech_b16_guest_${randomUUID()}`;
  const lateRevokedToken = `nech_b16_late_${randomUUID()}`;
  const oauthToken = `nech_mcp_${randomBytes(32).toString("base64url")}`;
  const oauthExpiresAt = new Date(Date.now() + 3_600_000);
  oauthExpiresAt.setMilliseconds(0);

  let rlsDb: RlsDb;
  let runtime: NechProcessRuntime;
  let humanJwt: string;
  let lateHumanJwt: string;
  const lateHumanUserId = randomUUID();
  const lateHumanPartId = randomUUID();
  let jwtVerifier: HumanJwtVerifier;
  let app: ReturnType<typeof createApiApp>;
  const seededSequences: string[] = [];

  async function mcpCall(
    headers: Readonly<Record<string, string>>,
    method: "tools/list" | "tools/call",
    params: Readonly<Record<string, unknown>>,
  ): Promise<{ readonly status: number; readonly body: unknown }> {
    const res = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/mcp`, {
        method: "POST",
        headers: { ...headers, accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      }),
    );
    return { status: res.status, body: await readJson(res) };
  }

  async function listedTools(
    headers: Readonly<Record<string, string>>,
  ): Promise<readonly string[]> {
    const listed = await mcpCall(headers, "tools/list", {});
    const tools =
      isRecord(listed.body) &&
      isRecord(listed.body.result) &&
      Array.isArray(listed.body.result.tools)
        ? listed.body.result.tools
        : [];
    return tools.flatMap((tool) =>
      isRecord(tool) && typeof tool.name === "string" ? [tool.name] : [],
    );
  }

  async function restGet(
    path: string,
    headers: Readonly<Record<string, string>>,
  ): Promise<{ readonly status: number; readonly body: unknown }> {
    const res = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}${path}`, { headers }),
    );
    return { status: res.status, body: await readJson(res) };
  }

  beforeAll(async () => {
    rlsDb = createRlsDb({ connectionString: RUNTIME_URL, max: 6 });
    runtime = createProcessRuntime(createRlsProcessLayer(rlsDb));

    const { publicKey, privateKey } = await generateKeyPair("ES256");
    const jwk = await exportJWK(publicKey);
    jwk.kid = "nech-b16-es256";
    humanJwt = await new SignJWT({ role: "authenticated" })
      .setProtectedHeader({ alg: "ES256", kid: "nech-b16-es256" })
      .setSubject(userId)
      .setIssuer(TEST_ISSUER)
      .setAudience(TEST_AUDIENCE)
      .setExpirationTime("1h")
      .sign(privateKey);
    lateHumanJwt = await new SignJWT({ role: "authenticated" })
      .setProtectedHeader({ alg: "ES256", kid: "nech-b16-es256" })
      .setSubject(lateHumanUserId)
      .setIssuer(TEST_ISSUER)
      .setAudience(TEST_AUDIENCE)
      .setExpirationTime("1h")
      .sign(privateKey);
    jwtVerifier = createJoseJwtVerifier({
      mode: "jwks",
      jwks: { keys: [jwk] },
      issuer: TEST_ISSUER,
      audience: TEST_AUDIENCE,
    });

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsId}::uuid, ${`b16-doors-${wsId.slice(0, 8)}`}, 'B16 Doors'),
      (${otherWsId}::uuid, ${`b16-other-${otherWsId.slice(0, 8)}`}, 'B16 Other')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name, handle) values
      (${humanId}::uuid, ${wsId}::uuid, 'human', 'owner', ${userId}::uuid, 'Hana Human', 'b16-hana'),
      (${agentId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Ari Agent', 'b16-ari'),
      (${memWriteId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Mo Memory', 'b16-mo'),
      (${guestId}::uuid, ${wsId}::uuid, 'external_contact', 'contact', null, 'Gil Guest', 'b16-gil'),
      (${oauthAgentId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Oz OAuth', 'b16-oz'),
      (${lateRevokedId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Lu Late', 'b16-lu')`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values
      (${agentConnId}::uuid, ${wsId}::uuid, ${agentId}::uuid, 'mcp', 'chatgpt'),
      (${memWriteConnId}::uuid, ${wsId}::uuid, ${memWriteId}::uuid, 'mcp', 'chatgpt'),
      (${oauthConnId}::uuid, ${wsId}::uuid, ${oauthAgentId}::uuid, 'mcp', 'chatgpt'),
      (${lateRevokedConnId}::uuid, ${wsId}::uuid, ${lateRevokedId}::uuid, 'mcp', 'chatgpt')`;
    await admin`insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes) values
      (${guestContactId}::uuid, ${wsId}::uuid, ${guestId}::uuid, 'b16-guest@external.test', array['messages:read'])`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes) values
      (${randomUUID()}::uuid, ${wsId}::uuid, ${agentId}::uuid, ${agentConnId}::uuid, null, 'machine', ${hashBearerToken(agentToken)}, array['messages:read', 'messages:send']),
      (${randomUUID()}::uuid, ${wsId}::uuid, ${memWriteId}::uuid, ${memWriteConnId}::uuid, null, 'machine', ${hashBearerToken(memWriteToken)}, array['memory:write']),
      (${randomUUID()}::uuid, ${wsId}::uuid, ${guestId}::uuid, null, ${guestContactId}::uuid, 'external-contact', ${hashBearerToken(guestToken)}, array['messages:read']),
      (${lateRevokedCredId}::uuid, ${wsId}::uuid, ${lateRevokedId}::uuid, ${lateRevokedConnId}::uuid, null, 'machine', ${hashBearerToken(lateRevokedToken)}, array['messages:read'])`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes, usage, token_prefix, oauth_resource, expires_at) values
      (${randomUUID()}::uuid, ${wsId}::uuid, ${oauthAgentId}::uuid, ${oauthConnId}::uuid, 'machine', ${hashBearerToken(oauthToken)}, array['messages:read'], 'bearer', 'nech_mcp_', ${`${PUBLIC_API_ORIGIN}/mcp`}, ${oauthExpiresAt})`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${channelId}::uuid, ${wsId}::uuid, 'public_channel'),
      (${otherChannelId}::uuid, ${otherWsId}::uuid, 'public_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name) values
      (${channelId}::uuid, ${wsId}::uuid, 'general', 'General'),
      (${otherChannelId}::uuid, ${otherWsId}::uuid, 'general', 'Other General')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence) values
      (${wsId}::uuid, ${channelId}::uuid, ${humanId}::uuid, 'owner', 'authorised', 0),
      (${wsId}::uuid, ${channelId}::uuid, ${agentId}::uuid, 'member', 'authorised', 0),
      (${wsId}::uuid, ${channelId}::uuid, ${guestId}::uuid, 'guest', 'authorised', 0),
      (${wsId}::uuid, ${channelId}::uuid, ${oauthAgentId}::uuid, 'member', 'authorised', 0)`;

    app = createApiApp({
      runtime,
      lookupStore: createPgCredentialLookupStore(rlsDb),
      jwtVerifier: createJoseJwtVerifier({
        mode: "jwks",
        jwks: { keys: [jwk] },
        issuer: TEST_ISSUER,
        audience: TEST_AUDIENCE,
      }),
      publicApiOrigin: PUBLIC_API_ORIGIN,
    });

    for (let index = 1; index <= 5; index += 1) {
      const res = await app.fetch(
        new Request(`${PUBLIC_API_ORIGIN}/v1/messages`, {
          method: "POST",
          headers: headersFor(humanJwt, wsId),
          body: JSON.stringify({
            conversationId: channelId,
            idempotencyKey: `b16-doors-${String(index)}-${randomUUID()}`,
            blocks: [{ type: "text", text: `feed message ${String(index)}` }],
          }),
        }),
      );
      const body = await readJson(res);
      if (!isRecord(body) || typeof body.sequence !== "string") {
        throw new Error(`failed to seed feed message ${String(index)}`);
      }
      seededSequences.push(body.sequence);
    }
  }, 60_000);

  afterAll(async () => {
    await runtime.dispose();
    await rlsDb.close();
    await admin`delete from public.outbox_events where workspace_id in (${wsId}::uuid, ${otherWsId}::uuid)`;
    await admin.end({ timeout: 5 });
  });

  test("[control:b16-whoami] participants.me returns exact identity for contacts, scope-free self access, MCP OAuth with optional matching workspace, and 401/403 after mid-flight revocation", async () => {
    const guest = await restGet(
      "/v1/participants/me",
      headersFor(guestToken, wsId),
    );
    expect(guest).toEqual({
      status: 200,
      body: {
        workspaceId: wsId,
        participant: {
          participantId: guestId,
          handle: "b16-gil",
          displayName: "Gil Guest",
          kind: "external_contact",
          role: "contact",
          ownerParticipantId: null,
          primaryProvider: null,
          description: null,
          capabilities: [],
          knowledgeDomains: [],
          profileRevision: 0,
          active: true,
        },
        principalKind: "external-contact",
        scopes: ["messages:read"],
        credentialExpiresAt: null,
      },
    });

    const memWrite = await callQueryDoors(
      app,
      WHOAMI,
      headersFor(memWriteToken, wsId),
      {},
    );
    expect(memWrite.outcomes.rest.ok && memWrite.outcomes.rest.body).toEqual({
      workspaceId: wsId,
      participant: {
        participantId: memWriteId,
        handle: "b16-mo",
        displayName: "Mo Memory",
        kind: "agent",
        role: "member",
        ownerParticipantId: null,
        primaryProvider: "chatgpt",
        description: null,
        capabilities: [],
        knowledgeDomains: [],
        profileRevision: 0,
        active: true,
      },
      principalKind: "machine",
      scopes: ["memory:write"],
      credentialExpiresAt: null,
    });

    const oauthWithHeader = await mcpCall(
      headersFor(oauthToken, wsId),
      "tools/call",
      { name: "whoami", arguments: {} },
    );
    const oauthWithoutHeader = await mcpCall(
      headersFor(oauthToken),
      "tools/call",
      { name: "whoami", arguments: {} },
    );
    const oauthStructured = (body: unknown): unknown =>
      isRecord(body) && isRecord(body.result)
        ? body.result.structuredContent
        : undefined;
    const expectedOauthSelf = {
      workspaceId: wsId,
      participant: {
        participantId: oauthAgentId,
        handle: "b16-oz",
        displayName: "Oz OAuth",
        kind: "agent",
        role: "member",
        ownerParticipantId: null,
        primaryProvider: "chatgpt",
        description: null,
        capabilities: [],
        knowledgeDomains: [],
        profileRevision: 0,
        active: true,
      },
      principalKind: "machine",
      scopes: ["messages:read"],
      credentialExpiresAt: oauthExpiresAt.toISOString(),
    };
    expect(oauthWithHeader.status).toBe(200);
    expect(oauthStructured(oauthWithHeader.body)).toEqual(expectedOauthSelf);
    expect(oauthStructured(oauthWithoutHeader.body)).toEqual(expectedOauthSelf);

    const oauthWrongHeader = await mcpCall(
      headersFor(oauthToken, otherWsId),
      "tools/call",
      { name: "whoami", arguments: {} },
    );
    expect(oauthWrongHeader).toEqual({
      status: 403,
      body: {
        error: { code: "FORBIDDEN", message: "credential workspace mismatch" },
      },
    });
    expect(
      (await restGet("/v1/participants/me", headersFor(oauthToken, wsId)))
        .status,
    ).toBe(401);
    const trpcOauth = await app.fetch(
      new Request(
        `${PUBLIC_API_ORIGIN}/trpc/participants.me?input=${encodeURIComponent("{}")}`,
        { headers: headersFor(oauthToken, wsId) },
      ),
    );
    expect(trpcOauth.status).toBe(401);

    for (const headers of [
      headersFor(memWriteToken, wsId),
      headersFor(guestToken, wsId),
      headersFor(oauthToken),
    ]) {
      expect(await listedTools(headers)).toContain("whoami");
    }
    expect(await listedTools(headersFor(memWriteToken, wsId))).not.toContain(
      "messages_list",
    );

    const restExtra = await restGet(
      "/v1/participants/me?unexpected=1",
      headersFor(memWriteToken, wsId),
    );
    expect(restExtra.status).toBe(400);
    const trpcExtra = await app.fetch(
      new Request(
        `${PUBLIC_API_ORIGIN}/trpc/participants.me?input=${encodeURIComponent(JSON.stringify({ unexpected: "1" }))}`,
        { headers: headersFor(memWriteToken, wsId) },
      ),
    );
    expect(trpcExtra.status).toBe(400);
    const mcpExtra = await mcpCall(
      headersFor(memWriteToken, wsId),
      "tools/call",
      { name: "whoami", arguments: { unexpected: "1" } },
    );
    expect(mcpExtra.status).toBe(200);
    expect(
      isRecord(mcpExtra.body) &&
        isRecord(mcpExtra.body.result) &&
        mcpExtra.body.result.isError === true,
    ).toBe(true);

    const lookup = createPgCredentialLookupStore(rlsDb);
    const workspace = parseWorkspaceId(wsId);
    if (!workspace.ok) throw new Error("workspace id must parse");
    const lateAuth = await authenticateBearerToken(
      lookup,
      lateRevokedToken,
      workspace.value,
    );
    if (!lateAuth.ok)
      throw new Error("late revoked principal must authenticate");
    await admin`update private.credentials set revoked_at = now() where id = ${lateRevokedCredId}::uuid`;
    const lateSelf = await runtime.runGetSelfProfile(lateAuth.value, {});
    expect(lateSelf.ok).toBe(false);
    if (!lateSelf.ok) {
      expect(lateSelf.error._tag).toBe("Unauthenticated");
    }

    await admin`insert into public.participants
      (id, workspace_id, kind, role, user_id, display_name, handle)
      values (${lateHumanPartId}::uuid, ${wsId}::uuid, 'human', 'member', ${lateHumanUserId}::uuid, 'Revoked Human', 'revoked-human')`;
    const lateHumanAuth = await authenticateHumanJwt(
      jwtVerifier,
      lookup,
      lateHumanJwt,
      workspace.value,
    );
    if (!lateHumanAuth.ok) {
      throw new Error("late human principal must authenticate");
    }
    await admin`update public.participants set revoked_at = now() where id = ${lateHumanPartId}::uuid`;
    const lateHumanSelf = await runtime.runGetSelfProfile(
      lateHumanAuth.value,
      {},
    );
    expect(lateHumanSelf.ok).toBe(false);
    if (!lateHumanSelf.ok) {
      expect(lateHumanSelf.error._tag).toBe("Forbidden");
    }
  }, 30_000);

  test("[control:b16-doors-parity] 162 projected doors, 92 MCP tools, unique tool names across access kinds, self OpenAPI responses, and MCP auth challenges", async () => {
    const doors = listProjectedDoors(createAppRouter());
    const byAccess = new Map<string, number>();
    for (const door of doors) {
      byAccess.set(door.meta.access, (byAccess.get(door.meta.access) ?? 0) + 1);
    }
    expect(doors).toHaveLength(162);
    expect(Object.fromEntries(byAccess)).toEqual({
      participant: 87,
      self: 1,
      "workspace-admin": 27,
      contact: 4,
      human: 43,
    });
    expect(doors.filter((door) => "mcp" in door.meta)).toHaveLength(92);
    const me = doors.find((door) => door.procedurePath === "participants.me");
    expect(me?.meta.access).toBe("self");
    expect(me?.meta.rest).toEqual({
      method: "GET",
      path: "/v1/participants/me",
      status: 200,
    });
    const list = doors.find((door) => door.procedurePath === "messages.list");
    expect(list?.meta).toMatchObject({
      access: "participant",
      scope: "messages:read",
      rest: { method: "GET", path: "/v1/messages", status: 200 },
      mcp: { name: "messages_list" },
      contract: {
        inputJsonSchema: listMessagesContract.inputJsonSchema,
        outputJsonSchema: listMessagesContract.outputJsonSchema,
      },
    });
    expect(me?.meta.contract.outputJsonSchema).toEqual(
      getSelfProfileContract.outputJsonSchema,
    );

    const t = initTRPC.context<ApiContext>().meta<ProcedureMeta>().create();
    const contract = {
      inputJsonSchema: getSelfProfileContract.inputJsonSchema,
      outputJsonSchema: getSelfProfileContract.outputJsonSchema,
    };
    const participantMeta = (mcpName: string): ProcedureMeta => ({
      access: "participant",
      rest: { method: "GET", path: "/v1/synthetic/a", status: 200 },
      mcp: {
        name: mcpName,
        title: "Synthetic participant door",
        description: "synthetic participant door",
      },
      scope: "messages:read",
      contract,
    });
    const selfMeta = (mcpName: string): ProcedureMeta => ({
      access: "self",
      rest: { method: "GET", path: "/v1/synthetic/b", status: 200 },
      mcp: {
        name: mcpName,
        title: "Synthetic self door",
        description: "synthetic self door",
      },
      contract,
    });
    const syntheticRouter = (aName: string, bName: string) =>
      t.router({
        a: t.procedure.meta(participantMeta(aName)).query(() => "a"),
        b: t.procedure.meta(selfMeta(bName)).query(() => "b"),
      });
    expect(() => listProjectedDoors(syntheticRouter("dup", "dup"))).toThrow(
      "duplicate projected MCP tool: dup",
    );
    expect(
      listProjectedDoors(syntheticRouter("first", "second")).map(
        (door) => door.meta.access,
      ),
    ).toEqual(["participant", "self"]);

    const openApi = await readJson(
      await app.fetch(new Request(`${PUBLIC_API_ORIGIN}/openapi.json`)),
    );
    const selfOp =
      isRecord(openApi) &&
      isRecord(openApi.paths) &&
      isRecord(openApi.paths["/v1/participants/me"]) &&
      isRecord(openApi.paths["/v1/participants/me"].get)
        ? openApi.paths["/v1/participants/me"].get
        : undefined;
    expect(selfOp?.security).toEqual([{ bearerAuth: [] }]);
    expect(selfOp?.["x-nech-access"]).toBe("self");
    expect(
      isRecord(selfOp?.responses) ? Object.keys(selfOp.responses) : [],
    ).toEqual(["200", "400", "401", "403", "429", "503"]);
    expect(selfOp?.parameters).toEqual([
      {
        name: "x-nech-workspace-id",
        in: "header",
        required: true,
        description: "Target Workspace UUID for tenant authorization",
        schema: { type: "string", format: "uuid" },
      },
    ]);

    const unauthenticated = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "whoami", arguments: {} },
        }),
      }),
    );
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.headers.get("www-authenticate")).toBe(
      `Bearer resource_metadata="${PUBLIC_API_ORIGIN}/.well-known/oauth-protected-resource/mcp"`,
    );

    const readerShell = await restGet(
      "/v1/workspace-shell",
      headersFor(agentToken, wsId),
    );
    expect(readerShell.status).toBe(200);
    const shellParticipants =
      isRecord(readerShell.body) && Array.isArray(readerShell.body.participants)
        ? readerShell.body.participants
        : [];
    expect(shellParticipants.length).toBeGreaterThan(0);
    for (const participant of shellParticipants) {
      expect(
        isRecord(participant) ? Object.keys(participant).sort() : [],
      ).toEqual([
        "displayName",
        "handle",
        "kind",
        "participantId",
        "primaryProvider",
        "role",
      ]);
    }
  }, 30_000);

  test("[control:b16-messages-list] pages the channel feed with exact limits, cursors, and 400s for out-of-range limits and sequences on raw and normalized transports", async () => {
    const reader = headersFor(agentToken, wsId);
    const listRoute: QueryDoorRoute = {
      procedurePath: "messages.list",
      restPath: "/v1/messages",
      toolName: "messages_list",
    };
    const sequencesOf = (body: unknown): readonly string[] =>
      isRecord(body) && Array.isArray(body.messages)
        ? body.messages.flatMap((message) =>
            isRecord(message) && typeof message.sequence === "string"
              ? [message.sequence]
              : [],
          )
        : [];

    const full = await callQueryDoors(app, listRoute, reader, {
      conversationId: channelId,
      limit: 100,
    });
    expect(full.transport).toEqual({
      restStatus: 200,
      trpcStatus: 200,
      trpcCode: null,
      mcpStatus: 200,
      mcpIsError: false,
    });
    expect(full.outcomes.rest.ok && full.outcomes.rest.body).toMatchObject({
      hasMore: false,
      nextBeforeSequence: null,
    });
    expect(full.outcomes.mcp.ok && full.outcomes.mcp.body).toEqual(
      full.outcomes.rest.ok && full.outcomes.rest.body,
    );
    expect(
      sequencesOf(full.outcomes.rest.ok ? full.outcomes.rest.body : undefined),
    ).toEqual(seededSequences);

    const walked: string[][] = [];
    let cursor: string | null = null;
    for (let index = 0; index < 10; index += 1) {
      const query = new URLSearchParams({
        conversationId: channelId,
        limit: "1",
      });
      if (cursor !== null) query.set("beforeSequence", cursor);
      const page = await restGet(`/v1/messages?${query.toString()}`, reader);
      expect(page.status).toBe(200);
      walked.push([...sequencesOf(page.body)]);
      cursor =
        isRecord(page.body) && typeof page.body.nextBeforeSequence === "string"
          ? page.body.nextBeforeSequence
          : null;
      if (cursor === null) break;
    }
    expect(walked).toEqual(
      [...seededSequences].reverse().map((sequence) => [sequence]),
    );

    const emptyBeforeFirst = await restGet(
      `/v1/messages?conversationId=${channelId}&beforeSequence=1`,
      reader,
    );
    expect(emptyBeforeFirst).toEqual({
      status: 200,
      body: { messages: [], hasMore: false, nextBeforeSequence: null },
    });
    const maxCursor = await restGet(
      `/v1/messages?conversationId=${channelId}&beforeSequence=${MAX_SIGNED_INT64}&limit=100`,
      reader,
    );
    expect(sequencesOf(maxCursor.body)).toEqual(seededSequences);

    for (const badQuery of [
      "limit=0",
      "limit=101",
      "beforeSequence=0",
      "beforeSequence=9223372036854775808",
    ]) {
      const rejected = await restGet(
        `/v1/messages?conversationId=${channelId}&${badQuery}`,
        reader,
      );
      expect(rejected.status).toBe(400);
      expect(
        isRecord(rejected.body) && isRecord(rejected.body.error)
          ? rejected.body.error.code
          : undefined,
      ).toBe("INVALID_INPUT");
    }
    const overflow = await callQueryDoors(app, listRoute, reader, {
      conversationId: channelId,
      beforeSequence: "9223372036854775808",
    });
    expect(overflow.transport).toEqual({
      restStatus: 400,
      trpcStatus: 400,
      trpcCode: "BAD_REQUEST",
      mcpStatus: 200,
      mcpIsError: true,
    });

    const foreign = await restGet(
      `/v1/messages?conversationId=${otherChannelId}`,
      reader,
    );
    expect(foreign).toEqual({
      status: 404,
      body: {
        error: {
          code: "CONVERSATION_UNAVAILABLE",
          message: "conversation not found",
        },
      },
    });
  }, 30_000);
});
