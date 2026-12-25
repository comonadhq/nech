import { createSecretCipher } from "@nech/auth";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { hashBearerToken, parseUserId } from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  type RlsDb,
} from "@nech/db";
import { StorageUnavailable } from "@nech/domain";
import {
  createMemoryArtefactObjectStore,
  createProcessRuntime,
  createRlsProcessLayer,
  isRecord,
  type NechProcessRuntime,
} from "@nech/runtime";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import postgres from "postgres";
import {
  createApiApp,
  createJoseJwtVerifier,
  DEFAULT_API_PORT,
  parseApiPort,
  runDoorParitySections,
} from "../src";

const ADMIN_URL =
  process.env.NECH_TEST_ADMIN_DB_URL ??
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres";
const RUNTIME_URL =
  process.env.NECH_TEST_RUNTIME_DB_URL ??
  "postgresql://nech_runtime:nech_local_runtime@127.0.0.1:55322/postgres";
const TEST_ISSUER = "http://127.0.0.1:55321/auth/v1";
const TEST_AUDIENCE = "authenticated";

describe("apps/api all-doors Hono projection and secret redaction", () => {
  const admin = postgres(ADMIN_URL, { max: 2, prepare: false });
  const wsAId = randomUUID();
  const wsBId = randomUUID();
  const userAId = randomUUID();
  const userMemberId = randomUUID();
  const userEmptyId = randomUUID();
  const partAHumanId = randomUUID();
  const partAMemberId = randomUUID();
  const partAAgentId = randomUUID();
  const partAPreB11AgentId = randomUUID();
  const partAReadOnlyId = randomUUID();
  const partASendOnlyId = randomUUID();
  const partAMemWriteOnlyId = randomUUID();
  const partAMemTwoScopeId = randomUUID();
  const partAGuestId = randomUUID();
  const partARevokedHumanId = randomUUID();
  const partARevokedAgentId = randomUUID();
  const userRevokedId = randomUUID();
  const connARevokedAgentId = randomUUID();
  const credARevokedAgentId = randomUUID();
  const revokedAgentToken = `nech_door_revoked_${randomUUID()}`;
  const partBHumanId = randomUUID();
  const connAAgentId = randomUUID();
  const connAPreB11AgentId = randomUUID();
  const connAReadOnlyId = randomUUID();
  const connASendOnlyId = randomUUID();
  const connAMemWriteOnlyId = randomUUID();
  const connAMemTwoScopeId = randomUUID();
  const contactAGuestId = randomUUID();
  const credAAgentId = randomUUID();
  const credAPreB11AgentId = randomUUID();
  const credAReadOnlyId = randomUUID();
  const credASendOnlyId = randomUUID();
  const credAMemWriteOnlyId = randomUUID();
  const credAMemTwoScopeId = randomUUID();
  const credAGuestId = randomUUID();
  const convAId = randomUUID();
  const convAPrivateId = randomUUID();
  const convBId = randomUUID();
  const agentToken = `nech_door_agent_${randomUUID()}`;
  const preB11AgentToken = `nech_door_preb11_${randomUUID()}`;
  const readOnlyToken = `nech_door_ro_${randomUUID()}`;
  const sendOnlyToken = `nech_door_so_${randomUUID()}`;
  const memoryWriteOnlyToken = `nech_door_mwo_${randomUUID()}`;
  const memoryTwoScopeToken = `nech_door_m2s_${randomUUID()}`;
  const guestToken = `nech_door_guest_${randomUUID()}`;

  let runtimeDb: RlsDb;
  let processRuntime: NechProcessRuntime;
  let humanJwt: string;
  let memberHumanJwt: string;
  let emptyHumanJwt: string;
  let revokedHumanJwt: string;
  let app: ReturnType<typeof createApiApp>;
  let paritySections: ReturnType<typeof runDoorParitySections>;

  beforeAll(async () => {
    runtimeDb = createRlsDb({ connectionString: RUNTIME_URL, max: 6 });
    processRuntime = createProcessRuntime(
      createRlsProcessLayer(runtimeDb, {
        secretCipher: createSecretCipher({
          activeKeyId: "parity",
          keys: new Map([
            ["parity", Buffer.from(crypto.getRandomValues(new Uint8Array(32)))],
          ]),
        }),
        artefactObjectStore: createMemoryArtefactObjectStore(),
      }),
    );

    const { publicKey, privateKey } = await generateKeyPair("ES256");
    const jwk = await exportJWK(publicKey);
    jwk.kid = "nech-test-es256";

    humanJwt = await new SignJWT({ role: "authenticated" })
      .setProtectedHeader({ alg: "ES256", kid: "nech-test-es256" })
      .setSubject(userAId)
      .setIssuer(TEST_ISSUER)
      .setAudience(TEST_AUDIENCE)
      .setExpirationTime("1h")
      .sign(privateKey);

    memberHumanJwt = await new SignJWT({ role: "authenticated" })
      .setProtectedHeader({ alg: "ES256", kid: "nech-test-es256" })
      .setSubject(userMemberId)
      .setIssuer(TEST_ISSUER)
      .setAudience(TEST_AUDIENCE)
      .setExpirationTime("1h")
      .sign(privateKey);

    emptyHumanJwt = await new SignJWT({ role: "authenticated" })
      .setProtectedHeader({ alg: "ES256", kid: "nech-test-es256" })
      .setSubject(userEmptyId)
      .setIssuer(TEST_ISSUER)
      .setAudience(TEST_AUDIENCE)
      .setExpirationTime("1h")
      .sign(privateKey);

    revokedHumanJwt = await new SignJWT({ role: "authenticated" })
      .setProtectedHeader({ alg: "ES256", kid: "nech-test-es256" })
      .setSubject(userRevokedId)
      .setIssuer(TEST_ISSUER)
      .setAudience(TEST_AUDIENCE)
      .setExpirationTime("1h")
      .sign(privateKey);

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsAId}::uuid, ${`b03-door-a-${wsAId.slice(0, 8)}`}, 'Door Workspace A'),
      (${wsBId}::uuid, ${`b03-door-b-${wsBId.slice(0, 8)}`}, 'Door Workspace B')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${partAHumanId}::uuid, ${wsAId}::uuid, 'human', 'owner', ${userAId}::uuid, 'Alice'),
      (${partAMemberId}::uuid, ${wsAId}::uuid, 'human', 'member', ${userMemberId}::uuid, 'Member A'),
      (${partAAgentId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'Agent A'),
      (${partAPreB11AgentId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'PreB11 Agent A'),
      (${partAReadOnlyId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'ReadOnly A'),
      (${partASendOnlyId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'SendOnly A'),
      (${partAMemWriteOnlyId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'MemWriteOnly A'),
      (${partAMemTwoScopeId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'MemTwoScope A'),
      (${partAGuestId}::uuid, ${wsAId}::uuid, 'external_contact', 'contact', null, 'Guest A'),
      (${partARevokedHumanId}::uuid, ${wsAId}::uuid, 'human', 'member', ${userRevokedId}::uuid, 'Revoked Human A'),
      (${partARevokedAgentId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'Revoked Agent A'),
      (${partBHumanId}::uuid, ${wsBId}::uuid, 'human', 'owner', ${randomUUID()}::uuid, 'Bob')`;
    await admin`update public.participants set owner_participant_id = ${partAHumanId}::uuid where id = ${partAAgentId}::uuid`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values
      (${connAAgentId}::uuid, ${wsAId}::uuid, ${partAAgentId}::uuid, 'mcp', 'chatgpt'),
      (${connAPreB11AgentId}::uuid, ${wsAId}::uuid, ${partAPreB11AgentId}::uuid, 'mcp', 'chatgpt'),
      (${connAReadOnlyId}::uuid, ${wsAId}::uuid, ${partAReadOnlyId}::uuid, 'mcp', 'grok'),
      (${connASendOnlyId}::uuid, ${wsAId}::uuid, ${partASendOnlyId}::uuid, 'mcp', 'chatgpt'),
      (${connAMemWriteOnlyId}::uuid, ${wsAId}::uuid, ${partAMemWriteOnlyId}::uuid, 'mcp', 'chatgpt'),
      (${connAMemTwoScopeId}::uuid, ${wsAId}::uuid, ${partAMemTwoScopeId}::uuid, 'mcp', 'chatgpt'),
      (${connARevokedAgentId}::uuid, ${wsAId}::uuid, ${partARevokedAgentId}::uuid, 'mcp', 'chatgpt')`;
    await admin`insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes) values
      (${contactAGuestId}::uuid, ${wsAId}::uuid, ${partAGuestId}::uuid, 'door-guest@external.test', array['messages:read'])`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes) values
      (${credAAgentId}::uuid, ${wsAId}::uuid, ${partAAgentId}::uuid, ${connAAgentId}::uuid, null, 'machine', ${hashBearerToken(agentToken)}, array['messages:send', 'messages:read', 'requests:read', 'requests:write', 'artefacts:read', 'artefacts:write', 'handoffs:read', 'handoffs:write', 'knowledge:read', 'knowledge:write', 'memory:read', 'memory:write','approvals:read','approvals:write']),
      (${credAPreB11AgentId}::uuid, ${wsAId}::uuid, ${partAPreB11AgentId}::uuid, ${connAPreB11AgentId}::uuid, null, 'machine', ${hashBearerToken(preB11AgentToken)}, array['messages:send', 'messages:read']),
      (${credAReadOnlyId}::uuid, ${wsAId}::uuid, ${partAReadOnlyId}::uuid, ${connAReadOnlyId}::uuid, null, 'machine', ${hashBearerToken(readOnlyToken)}, array['messages:read']),
      (${credASendOnlyId}::uuid, ${wsAId}::uuid, ${partASendOnlyId}::uuid, ${connASendOnlyId}::uuid, null, 'machine', ${hashBearerToken(sendOnlyToken)}, array['messages:send']),
      (${credAMemWriteOnlyId}::uuid, ${wsAId}::uuid, ${partAMemWriteOnlyId}::uuid, ${connAMemWriteOnlyId}::uuid, null, 'machine', ${hashBearerToken(memoryWriteOnlyToken)}, array['memory:write']),
      (${credAMemTwoScopeId}::uuid, ${wsAId}::uuid, ${partAMemTwoScopeId}::uuid, ${connAMemTwoScopeId}::uuid, null, 'machine', ${hashBearerToken(memoryTwoScopeToken)}, array['memory:read', 'memory:write']),
      (${credAGuestId}::uuid, ${wsAId}::uuid, ${partAGuestId}::uuid, null, ${contactAGuestId}::uuid, 'external-contact', ${hashBearerToken(guestToken)}, array['messages:read'])`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes, revoked_at) values
      (${credARevokedAgentId}::uuid, ${wsAId}::uuid, ${partARevokedAgentId}::uuid, ${connARevokedAgentId}::uuid, 'machine', ${hashBearerToken(revokedAgentToken)}, array['messages:read'], now())`;
    await admin`update public.participants set revoked_at = now() where id = ${partARevokedHumanId}::uuid`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${convAId}::uuid, ${wsAId}::uuid, 'public_channel'),
      (${convAPrivateId}::uuid, ${wsAId}::uuid, 'private_channel'),
      (${convBId}::uuid, ${wsBId}::uuid, 'public_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values
      (${convAId}::uuid, ${wsAId}::uuid, 'general', 'General', 'General channel'),
      (${convAPrivateId}::uuid, ${wsAId}::uuid, 'founders', 'Founders', 'Private founders channel'),
      (${convBId}::uuid, ${wsBId}::uuid, 'general', 'General B', 'Workspace B general')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence) values
      (${wsAId}::uuid, ${convAId}::uuid, ${partAHumanId}::uuid, 'owner', 'authorised', 0),
      (${wsAId}::uuid, ${convAId}::uuid, ${partAAgentId}::uuid, 'member', 'authorised', 0),
      (${wsAId}::uuid, ${convAId}::uuid, ${partAPreB11AgentId}::uuid, 'member', 'authorised', 0),
      (${wsAId}::uuid, ${convAId}::uuid, ${partAReadOnlyId}::uuid, 'member', 'authorised', 0),
      (${wsAId}::uuid, ${convAId}::uuid, ${partASendOnlyId}::uuid, 'member', 'authorised', 0),
      (${wsAId}::uuid, ${convAId}::uuid, ${partAMemWriteOnlyId}::uuid, 'member', 'authorised', 0),
      (${wsAId}::uuid, ${convAId}::uuid, ${partAMemTwoScopeId}::uuid, 'member', 'authorised', 0),
      (${wsAId}::uuid, ${convAId}::uuid, ${partAGuestId}::uuid, 'guest', 'authorised', 0),
      (${wsAId}::uuid, ${convAPrivateId}::uuid, ${partAHumanId}::uuid, 'owner', 'authorised', 0),
      (${wsBId}::uuid, ${convBId}::uuid, ${partBHumanId}::uuid, 'owner', 'authorised', 0)`;
    await admin`insert into private.answer_permissions (workspace_id, agent_participant_id, audience, conversation_id, guest_participant_id, granted_by_participant_id) values
      (${wsAId}::uuid, ${partAAgentId}::uuid, 'guest', ${convAId}::uuid, ${partAGuestId}::uuid, ${partAHumanId}::uuid)`;

    const jwtVerifier = createJoseJwtVerifier({
      mode: "jwks",
      jwks: { keys: [jwk] },
      issuer: TEST_ISSUER,
      audience: TEST_AUDIENCE,
    });
    const lookupStore = createPgCredentialLookupStore(runtimeDb);
    app = createApiApp({
      runtime: processRuntime,
      lookupStore,
      jwtVerifier,
    });
  });

  afterAll(async () => {
    await processRuntime.dispose();
    await runtimeDb.close();
    await admin.end({ timeout: 5 });
  });

  beforeAll(async () => {
    const partBAssigneeId = randomUUID();
    const otherWorkspaceRequestId = randomUUID();
    const otherWorkspaceArtefactId = randomUUID();
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${partBAssigneeId}::uuid, ${wsBId}::uuid, 'agent', 'member', null, 'Foreign Agent')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsBId}::uuid, ${convBId}::uuid, ${partBAssigneeId}::uuid, 'member')`;
    await admin`insert into public.requests (
      id, workspace_id, conversation_id, requester_participant_id, assignee_participant_id,
      title, body, input, status, awaiting, requires_review, expires_at, correlation_id,
      create_idempotency_key, create_payload_hash
    ) values (
      ${otherWorkspaceRequestId}::uuid, ${wsBId}::uuid, ${convBId}::uuid,
      ${partBHumanId}::uuid, ${partBAssigneeId}::uuid,
      'Foreign Request', 'Must return 404 REQUEST_UNAVAILABLE across all doors',
      '{}'::jsonb, 'requested', null, false, now() + interval '1 hour', ${randomUUID()}::uuid,
      ${`doors-other-${randomUUID()}`}, '0000000000000000000000000000000000000000000000000000000000000000'
    )`;
    await admin`insert into public.artefacts (
      id, workspace_id, conversation_id, created_by_participant_id, title, latest_version_number
    ) values (
      ${otherWorkspaceArtefactId}::uuid, ${wsBId}::uuid, ${convBId}::uuid,
      ${partBHumanId}::uuid, 'Foreign Artefact', 0
    )`;

    const expSeedRes = await app.fetch(
      new Request("http://localhost/v1/requests", {
        method: "POST",
        headers: {
          authorization: `Bearer ${humanJwt}`,
          "x-nech-workspace-id": wsAId,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          conversationId: convAId,
          assigneeParticipantId: partAAgentId,
          title: "Doors expired request",
          body: "Backdated to verify 409 REQUEST_EXPIRED parity",
          idempotencyKey: `doors-exp-seed-${randomUUID()}`,
        }),
      }),
    );
    const expSeedBody: unknown = await expSeedRes.json();
    const expiredRequestId =
      isRecord(expSeedBody) &&
      isRecord(expSeedBody.request) &&
      typeof expSeedBody.request.id === "string"
        ? expSeedBody.request.id
        : undefined;
    expect(expiredRequestId).toBeDefined();
    if (expiredRequestId === undefined)
      throw new Error("Expected the seeded request");
    await admin`
      update public.requests
         set expires_at = created_at + interval '1 microsecond'
       where id = ${expiredRequestId}::uuid`;

    paritySections = runDoorParitySections(app, {
      revokeTarget: partARevokedAgentId,
      setLocked: async (locked) => {
        if (locked)
          await admin`update public.billing_subscriptions set plan='personal',status='trialing',trial_ends_at=now()-interval '1 second' where workspace_id=${wsAId}`;
        else
          await admin`update public.billing_subscriptions set plan='beta',status='beta_active',trial_ends_at=null where workspace_id=${wsAId}`;
      },
      workspaceId: wsAId,
      otherWorkspaceId: wsBId,
      conversationId: convAId,
      otherConversationId: convBId,
      humanJwt,
      memberHumanJwt,
      agentToken,
      readOnlyToken,
      sendOnlyToken,
      memoryWriteOnlyToken,
      memoryTwoScopeToken,
      externalContactToken: guestToken,
      revokedHumanJwt,
      revokedAgentToken,
      preB11AgentToken,
      approvalApproverId: partAHumanId,
      requestAssigneeParticipantId: partAAgentId,
      otherWorkspaceRequestId,
      otherWorkspaceArtefactId,
      expiredRequestId,
      channelSlug: "general",
      privateChannelSlug: "founders",
      unprefixedSentinel: "raw-unprefixed-door-sentinel-445566",
      invalidBearerSentinel: "nech_sentinel_bearer_888222",
      sentinels: [
        agentToken,
        preB11AgentToken,
        readOnlyToken,
        sendOnlyToken,
        memoryWriteOnlyToken,
        memoryTwoScopeToken,
        guestToken,
        revokedAgentToken,
        humanJwt,
        memberHumanJwt,
        revokedHumanJwt,
      ],
    });
  });

  for (const [title, section, caseCount] of [
    [
      "[control:workspace-shell-doors] messages and the workspace shell agree on valid, replay, invalid, forbidden and unauthorized calls",
      "messages and workspace shell",
      14,
    ],
    ["channels and threads agree on each door", "channels and threads", 11],
    [
      "[control:b08-door-security] connections and deliveries stay closed to MCP, machines and other members",
      "connections and deliveries",
      9,
    ],
    ["requests and artefacts agree on each door", "requests and artefacts", 12],
    ["handoffs agree on each door", "handoffs", 8],
    [
      "participants and knowledge agree on each door",
      "participants and knowledge",
      13,
    ],
    ["[control:b15-doors-parity] memory agrees on each door", "memory", 18],
    [
      "policy, identity and message pages agree on each door",
      "policy, identity and message pages",
      13,
    ],
    ["adapters agree on each door", "adapters", 10],
    ["approvals agree on each door", "approvals", 10],
    ["contacts agree on each door", "contacts", 26],
    [
      "compliance, billing and workspace names agree on each door",
      "compliance, billing and workspace names",
      8,
    ],
  ] as const) {
    test(title, async () => {
      let step = await paritySections.next();
      while (step.done !== true && step.value.name !== section)
        step = await paritySections.next();
      if (step.done === true)
        throw new Error("Section already ran: " + section);
      expect(step.value.cases.filter((item) => !item.matched)).toEqual([]);
      expect(step.value.cases.length).toBe(caseCount);
    });
  }

  test("[control:parity-doors] [control:secret-redaction-doors] the whole report covers each door and leaks no sentinel", async () => {
    let step = await paritySections.next();
    while (step.done !== true) step = await paritySections.next();
    const report = step.value;
    expect(report.ok).toBe(true);
    expect(report.leakedSentinels).toEqual([]);
    expect(report.openApiHasSendPath).toBe(true);
    expect(report.openApiHasShellGetPath).toBe(true);
    expect(report.openApiHasB05Paths).toBe(true);
    expect(report.openApiHasB08Paths).toBe(true);
    expect(report.openApiHasB09Paths).toBe(true);
    expect(report.openApiHasB10Paths).toBe(true);
    expect(report.openApiHasB11Paths).toBe(true);
    expect(report.openApiHasB12Paths).toBe(true);
    expect(report.openApiHasB13Paths).toBe(true);
    expect(report.openApiHasB14Paths).toBe(true);
    expect(report.openApiHasB15Paths).toBe(true);
    expect(report.openApiHasB16Paths).toBe(true);
    expect(report.mcpListsSendTool).toBe(true);
    expect(report.mcpListsShellTool).toBe(true);
    expect(report.mcpExcludesAdminTools).toBe(true);
    expect(report.mcpExcludesHumanTools).toBe(true);
    expect(report.mcpExcludesBillingTools).toBe(true);
    expect(report.mcpScopeFiltered).toBe(true);
    expect(report.cases.every((item) => item.matched)).toBe(true);
    expect(report.openApiHasB17Paths).toBe(true);
    expect(report.openApiHasB02OversightPaths).toBe(true);
    expect(report.cases.length).toBe(152);
  });

  test("parseApiPort accepts only a valid port", () => {
    expect(parseApiPort(undefined)).toBe(DEFAULT_API_PORT);
    expect(DEFAULT_API_PORT).toBe(3701);
    expect(() => parseApiPort("0")).toThrow();
    expect(() => parseApiPort("70000")).toThrow();
    expect(() => parseApiPort("abc")).toThrow();
  });

  test("REST, tRPC and MCP answer a storage outage with the same error", async () => {
    const failingRuntime: NechProcessRuntime = {
      ...processRuntime,
      runPostMessage: async () => ({
        ok: false,
        error: new StorageUnavailable({ reason: "simulated outage" }),
      }),
    };
    const outageApp = createApiApp({
      runtime: failingRuntime,
      lookupStore: createPgCredentialLookupStore(runtimeDb),
      jwtVerifier: createJoseJwtVerifier({
        mode: "hs256",
        hs256Secret: "unused-outage-secret-key-32bytes",
        issuer: TEST_ISSUER,
        audience: TEST_AUDIENCE,
      }),
    });
    const payload = {
      conversationId: convAId,
      idempotencyKey: `outage-${randomUUID()}`,
      blocks: [{ type: "text", text: "Storage outage parity" }],
    };
    const authHeaders = {
      "content-type": "application/json",
      authorization: `Bearer ${agentToken}`,
      "x-nech-workspace-id": wsAId,
    };
    const restOutage = await outageApp.fetch(
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify(payload),
      }),
    );
    const trpcOutage = await outageApp.fetch(
      new Request("http://localhost/trpc/messages.send", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify(payload),
      }),
    );
    const mcpOutage = await outageApp.fetch(
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: {
          ...authHeaders,
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "messages_send", arguments: payload },
        }),
      }),
    );
    expect(restOutage.status).toBe(503);
    expect(trpcOutage.status).toBe(503);
    expect(await restOutage.json()).toEqual({
      error: {
        code: "STORAGE_UNAVAILABLE",
        message: "storage temporarily unavailable",
      },
    });
    const trpcOutageJson: unknown = await trpcOutage.json();
    expect(trpcOutageJson).toMatchObject({
      error: {
        data: {
          httpStatus: 503,
          apiError: {
            code: "STORAGE_UNAVAILABLE",
            message: "storage temporarily unavailable",
          },
        },
      },
    });
    const mcpOutageJson: unknown = await mcpOutage.json();
    expect(mcpOutageJson).toMatchObject({
      result: {
        isError: true,
        content: [
          {
            type: "text",
            text: JSON.stringify({
              error: {
                code: "STORAGE_UNAVAILABLE",
                message: "storage temporarily unavailable",
              },
            }),
          },
        ],
      },
    });
  });

  test("MCP SDK Client preserves structured success and tool error payloads without -32602 schema violations or tool-name echo", async () => {
    const authHeaders = {
      authorization: `Bearer ${agentToken}`,
      "x-nech-workspace-id": wsAId,
    };
    const okClient = new Client({ name: "nech-test-client", version: "0.1.0" });
    const okTransport = new StreamableHTTPClientTransport(
      new URL("http://localhost/mcp"),
      {
        requestInit: { headers: authHeaders },
        fetch: async (input, init) =>
          app.fetch(new Request(String(input), init)),
      },
    );
    await okClient.connect(okTransport);
    try {
      const listed = await okClient.listTools();
      expect(listed.tools.some((tool) => tool.name === "messages_send")).toBe(
        true,
      );

      const sent = await okClient.callTool({
        name: "messages_send",
        arguments: {
          conversationId: convAId,
          idempotencyKey: `mcp-sdk-client-${randomUUID()}`,
          blocks: [{ type: "text", text: "Via real MCP SDK Client" }],
        },
      });
      expect(sent.isError).not.toBe(true);
      expect(sent.structuredContent).toMatchObject({
        conversationId: convAId,
        replayed: false,
      });

      const sentinelToolName = "raw-unprefixed-tool-sentinel-112233";
      const unknownTool = await okClient.callTool({
        name: sentinelToolName,
        arguments: {},
      });
      expect(unknownTool.isError).toBe(true);
      expect(unknownTool.structuredContent).toBeUndefined();
      expect(JSON.stringify(unknownTool)).not.toContain(sentinelToolName);
    } finally {
      await okClient.close();
    }

    const outageRuntime: NechProcessRuntime = {
      ...processRuntime,
      runPostMessage: async () => ({
        ok: false,
        error: new StorageUnavailable({ reason: "simulated outage" }),
      }),
    };
    const outageApp = createApiApp({
      runtime: outageRuntime,
      lookupStore: createPgCredentialLookupStore(runtimeDb),
      jwtVerifier: createJoseJwtVerifier({
        mode: "hs256",
        hs256Secret: "unused-outage-secret-key-32bytes",
        issuer: TEST_ISSUER,
        audience: TEST_AUDIENCE,
      }),
    });
    const errClient = new Client({
      name: "nech-test-err-client",
      version: "0.1.0",
    });
    const errTransport = new StreamableHTTPClientTransport(
      new URL("http://localhost/mcp"),
      {
        requestInit: { headers: authHeaders },
        fetch: async (input, init) =>
          outageApp.fetch(new Request(String(input), init)),
      },
    );
    await errClient.connect(errTransport);
    try {
      await errClient.listTools();
      const failed = await errClient.callTool({
        name: "messages_send",
        arguments: {
          conversationId: convAId,
          idempotencyKey: `mcp-sdk-err-${randomUUID()}`,
          blocks: [{ type: "text", text: "Outage through MCP SDK Client" }],
        },
      });
      expect(failed.isError).toBe(true);
      expect(failed.structuredContent).toBeUndefined();
      expect(failed.content).toEqual([
        {
          type: "text",
          text: JSON.stringify({
            error: {
              code: "STORAGE_UNAVAILABLE",
              message: "storage temporarily unavailable",
            },
          }),
        },
      ]);
    } finally {
      await errClient.close();
    }
  });

  test("createJoseJwtVerifier rejects valid ES256 JWTs that omit the exp claim", async () => {
    const { publicKey, privateKey } = await generateKeyPair("ES256");
    const jwk = await exportJWK(publicKey);
    jwk.kid = "no-exp-kid";
    const verifier = createJoseJwtVerifier({
      mode: "jwks",
      jwks: { keys: [jwk] },
      issuer: TEST_ISSUER,
      audience: TEST_AUDIENCE,
    });
    const noExpToken = await new SignJWT({ role: "authenticated" })
      .setProtectedHeader({ alg: "ES256", kid: "no-exp-kid" })
      .setSubject(userAId)
      .setIssuer(TEST_ISSUER)
      .setAudience(TEST_AUDIENCE)
      .sign(privateKey);

    const verified = await verifier.verify(noExpToken, new Date());
    expect(verified).toEqual({
      ok: false,
      error: { _tag: "Unauthenticated", reason: "invalid jwt token" },
    });
  });

  test("[control:workspace-discovery-auth] GET /v1/me/workspaces enforces human JWT discovery without tenant headers, rejects machine tokens, and maps auth outages to 503", async () => {
    const okRes = await app.fetch(
      new Request(
        `http://localhost/v1/me/workspaces?userId=${randomUUID()}&workspaceId=${wsBId}`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${humanJwt}`,
            "x-nech-workspace-id": wsBId,
          },
        },
      ),
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("cache-control")).toContain("no-store");
    const okBody: unknown = await okRes.json();
    expect(okBody).toEqual({
      workspaces: [
        {
          workspaceId: wsAId,
          workspaceSlug: `b03-door-a-${wsAId.slice(0, 8)}`,
          workspaceName: "Door Workspace A",
          participantId: partAHumanId,
          role: "owner",
        },
      ],
    });

    const emptyRes = await app.fetch(
      new Request("http://localhost/v1/me/workspaces", {
        method: "GET",
        headers: { authorization: `Bearer ${emptyHumanJwt}` },
      }),
    );
    expect(emptyRes.status).toBe(200);
    expect(await emptyRes.json()).toEqual({ workspaces: [] });

    for (const badHeader of [
      undefined,
      `Bearer ${agentToken}`,
      `Bearer ${guestToken}`,
      "Bearer invalid.jwt.token",
    ]) {
      const res = await app.fetch(
        new Request("http://localhost/v1/me/workspaces", {
          method: "GET",
          ...(badHeader !== undefined
            ? { headers: { authorization: badHeader } }
            : {}),
        }),
      );
      expect(res.status).toBe(401);
      expect(res.headers.get("cache-control")).toContain("no-store");
    }

    const outageApp = createApiApp({
      runtime: processRuntime,
      lookupStore: createPgCredentialLookupStore(runtimeDb),
      jwtVerifier: {
        async verify() {
          return {
            ok: false,
            error: {
              _tag: "AuthUnavailable",
              reason: "jwks unreachable",
            },
          };
        },
      },
    });
    const outageRes = await outageApp.fetch(
      new Request("http://localhost/v1/me/workspaces", {
        method: "GET",
        headers: { authorization: `Bearer ${humanJwt}` },
      }),
    );
    expect(outageRes.status).toBe(503);
    expect(await outageRes.json()).toEqual({
      error: {
        code: "STORAGE_UNAVAILABLE",
        message: "authentication service unavailable",
      },
    });
  });

  test("[control:workspace-shell-auth] GET /v1/workspace-shell enforces external-contact read scope, hides non-member private channels, and denies revoked principals immediately", async () => {
    const guestRes = await app.fetch(
      new Request("http://localhost/v1/workspace-shell?channelSlug=general", {
        method: "GET",
        headers: {
          authorization: `Bearer ${guestToken}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    expect(guestRes.status).toBe(200);
    expect(guestRes.headers.get("cache-control")).toContain("no-store");
    const guestJson: unknown = await guestRes.json();
    expect(guestJson).toMatchObject({
      workspace: { id: wsAId },
      viewer: {
        participantId: partAGuestId,
        kind: "external_contact",
        canSend: false,
      },
      activeChannel: { slug: "general", conversationId: convAId },
    });
    expect(JSON.stringify(guestJson)).not.toContain("founders");

    const privateRes = await app.fetch(
      new Request("http://localhost/v1/workspace-shell?channelSlug=founders", {
        method: "GET",
        headers: {
          authorization: `Bearer ${guestToken}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    const missingRes = await app.fetch(
      new Request(
        "http://localhost/v1/workspace-shell?channelSlug=does-not-exist",
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${guestToken}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(privateRes.status).toBe(404);
    expect(missingRes.status).toBe(404);
    expect(await privateRes.json()).toEqual(await missingRes.json());

    const protoQueryRes = await app.fetch(
      new Request("http://localhost/v1/workspace-shell?__proto__=polluted", {
        method: "GET",
        headers: {
          authorization: `Bearer ${guestToken}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    expect(protoQueryRes.status).toBe(400);
    expect(await protoQueryRes.json()).toEqual({
      error: {
        code: "INVALID_INPUT",
        message: "invalid request payload",
      },
    });

    const trpcShellRes = await app.fetch(
      new Request(
        `http://localhost/trpc/workspaces.shell?input=${encodeURIComponent(JSON.stringify({ channelSlug: "general" }))}`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${guestToken}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(trpcShellRes.status).toBe(200);
    expect(trpcShellRes.headers.get("cache-control")).toContain("no-store");

    const participantId = randomUUID();
    const contactId = randomUUID();
    const token = `nech_door_revoke_${randomUUID()}`;
    await admin`insert into public.participants (id,workspace_id,kind,role,display_name)
      values (${participantId},${wsAId},'external_contact','contact','Temporary guest')`;
    await admin`insert into public.contacts (id,workspace_id,participant_id,external_identifier,scopes)
      values (${contactId},${wsAId},${participantId},'temporary@external.test',array['messages:read'])`;
    await admin`insert into private.credentials (id,workspace_id,participant_id,contact_id,principal_kind,token_hash,scopes)
      values (${randomUUID()},${wsAId},${participantId},${contactId},'external-contact',${hashBearerToken(token)},array['messages:read'])`;
    await admin`insert into public.conversation_members (workspace_id,conversation_id,participant_id,role,history_mode,history_floor_sequence)
      values (${wsAId},${convAId},${participantId},'guest','authorised',0)`;
    const readShell = () =>
      app.fetch(
        new Request("http://localhost/v1/workspace-shell?channelSlug=general", {
          method: "GET",
          headers: {
            authorization: `Bearer ${token}`,
            "x-nech-workspace-id": wsAId,
          },
        }),
      );
    expect((await readShell()).status).toBe(200);
    await admin`update public.contacts set revoked_at = now() where id = ${contactId}::uuid`;
    const revokedRes = await readShell();
    expect([401, 403]).toContain(revokedRes.status);
    expect(await revokedRes.text()).not.toContain("Door Workspace A");
  });

  test("[control:workspace-create-api] [control:workspace-create-retry-api] POST /v1/me/workspaces enforces human JWT auth, slug normalization and reserved names, idempotent replay, and ingress rate limits", async () => {
    for (const badHeader of [
      undefined,
      `Bearer ${agentToken}`,
      `Bearer ${guestToken}`,
      "Bearer invalid.jwt.token",
    ]) {
      const res = await app.fetch(
        new Request("http://localhost/v1/me/workspaces", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(badHeader !== undefined ? { authorization: badHeader } : {}),
          },
          body: JSON.stringify({
            slug: `unauth-${randomUUID().slice(0, 8)}`,
            name: "Should Fail",
          }),
        }),
      );
      expect(res.status).toBe(401);
      expect(res.headers.get("cache-control")).toContain("no-store");
    }

    const reservedRes = await app.fetch(
      new Request("http://localhost/v1/me/workspaces", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${emptyHumanJwt}`,
          "x-nech-workspace-id": wsBId,
        },
        body: JSON.stringify({
          slug: "onboarding",
          name: "Reserved Name",
        }),
      }),
    );
    expect(reservedRes.status).toBe(400);

    const forgedFieldRes = await app.fetch(
      new Request("http://localhost/v1/me/workspaces", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${emptyHumanJwt}`,
        },
        body: JSON.stringify({
          slug: `forged-${randomUUID().slice(0, 8)}`,
          name: "Forged",
          userId: userAId,
        }),
      }),
    );
    expect(forgedFieldRes.status).toBe(400);

    const idemKey = `create-ws-${randomUUID()}`;
    const rawSlug = `  API-Create-${randomUUID().slice(0, 8)}  `;
    const expectedSlug = rawSlug.trim().toLowerCase();

    const firstCreate = await app.fetch(
      new Request("http://localhost/v1/me/workspaces", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${emptyHumanJwt}`,
          "x-nech-workspace-id": wsBId,
        },
        body: JSON.stringify({
          slug: rawSlug,
          name: "Created Via API",
          idempotencyKey: idemKey,
        }),
      }),
    );
    expect(firstCreate.status).toBe(201);
    expect(firstCreate.headers.get("cache-control")).toContain("no-store");
    const createdJson: unknown = await firstCreate.json();
    expect(isRecord(createdJson)).toBe(true);
    if (!isRecord(createdJson)) return;
    expect(createdJson.workspaceSlug).toBe(expectedSlug);
    expect(createdJson.replayed).toBe(false);

    const replayCreate = await app.fetch(
      new Request("http://localhost/v1/me/workspaces", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${emptyHumanJwt}`,
        },
        body: JSON.stringify({
          slug: expectedSlug,
          name: "Created Via API",
          idempotencyKey: idemKey,
        }),
      }),
    );
    expect(replayCreate.status).toBe(200);
    expect(await replayCreate.json()).toEqual({
      ...createdJson,
      replayed: true,
    });

    const slugConflictRes = await app.fetch(
      new Request("http://localhost/v1/me/workspaces", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${humanJwt}`,
        },
        body: JSON.stringify({
          slug: expectedSlug,
          name: "Duplicate Slug",
        }),
      }),
    );
    expect(slugConflictRes.status).toBe(409);
    expect(await slugConflictRes.json()).toEqual({
      error: {
        code: "CONFLICT",
        message: "workspace slug is already taken",
      },
    });

    const parsedEmptyUser = parseUserId(userEmptyId);
    expect(parsedEmptyUser.ok).toBe(true);
    if (!parsedEmptyUser.ok) return;
    const rateLimitedApp = createApiApp({
      runtime: processRuntime,
      lookupStore: createPgCredentialLookupStore(runtimeDb),
      jwtVerifier: {
        async verify() {
          return {
            ok: true,
            value: {
              userId: parsedEmptyUser.value,
            },
          };
        },
      },
      workspaceCreateRateLimit: { maxRequests: 1, windowMs: 60_000 },
    });
    const firstBurst = await rateLimitedApp.fetch(
      new Request("http://localhost/v1/me/workspaces", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer header.payload.sig",
        },
        body: JSON.stringify({
          slug: `burst-a-${randomUUID().slice(0, 8)}`,
          name: "Burst A",
        }),
      }),
    );
    expect(firstBurst.status).toBe(201);

    const secondBurst = await rateLimitedApp.fetch(
      new Request("http://localhost/v1/me/workspaces", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer header.payload.sig",
        },
        body: JSON.stringify({
          slug: `burst-b-${randomUUID().slice(0, 8)}`,
          name: "Burst B",
        }),
      }),
    );
    expect(secondBurst.status).toBe(429);
    expect(await secondBurst.json()).toEqual({
      error: {
        code: "RATE_LIMITED",
        message: "too many workspace creation requests",
      },
    });
  });

  test("[control:invite-api-security] invite issuance, GET safety, POST-body preview/redeem, secret isolation, and uniform unavailable errors", async () => {
    const issueRes = await app.fetch(
      new Request("http://localhost/v1/workspace-invites", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${humanJwt}`,
          "x-nech-workspace-id": wsAId,
        },
        body: JSON.stringify({ role: "member", expiresInHours: 24 }),
      }),
    );
    expect(issueRes.status).toBe(201);
    expect(issueRes.headers.get("cache-control")).toContain("no-store");
    const issued: unknown = await issueRes.json();
    expect(
      isRecord(issued) &&
        isRecord(issued.invite) &&
        typeof issued.invite.id === "string" &&
        typeof issued.rawToken === "string",
    ).toBe(true);
    if (
      !isRecord(issued) ||
      !isRecord(issued.invite) ||
      typeof issued.invite.id !== "string" ||
      typeof issued.rawToken !== "string"
    ) {
      return;
    }
    const issuedInviteId = issued.invite.id;
    const issuedRawToken = issued.rawToken;
    expect(issuedRawToken.length).toBeGreaterThanOrEqual(32);

    const listRes = await app.fetch(
      new Request("http://localhost/v1/workspace-invites", {
        method: "GET",
        headers: {
          authorization: `Bearer ${humanJwt}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    expect(listRes.status).toBe(200);
    const listText = await listRes.text();
    expect(listText).toContain(issuedInviteId);
    expect(listText).not.toContain(issuedRawToken);

    const getPreviewRes = await app.fetch(
      new Request(
        `http://localhost/v1/invites/preview?token=${encodeURIComponent(issuedRawToken)}`,
        {
          method: "GET",
          headers: { authorization: `Bearer ${emptyHumanJwt}` },
        },
      ),
    );
    expect(getPreviewRes.status).toBe(404);

    const unauthPreviewRes = await app.fetch(
      new Request("http://localhost/v1/invites/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: issuedRawToken }),
      }),
    );
    expect(unauthPreviewRes.status).toBe(401);

    const previewRes = await app.fetch(
      new Request("http://localhost/v1/invites/preview", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${emptyHumanJwt}`,
        },
        body: JSON.stringify({ token: issuedRawToken }),
      }),
    );
    expect(previewRes.status).toBe(200);
    expect(previewRes.headers.get("cache-control")).toContain("no-store");
    expect(previewRes.headers.get("referrer-policy")).toBe("no-referrer");
    expect(await previewRes.json()).toMatchObject({
      workspaceName: "Door Workspace A",
      role: "member",
    });

    const activeMemberRedeem = await app.fetch(
      new Request("http://localhost/v1/invites/redeem", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${humanJwt}`,
        },
        body: JSON.stringify({ token: issuedRawToken }),
      }),
    );
    expect(activeMemberRedeem.status).toBe(409);
    expect(await activeMemberRedeem.json()).toEqual({
      error: {
        code: "CONFLICT",
        message: "already an active member of this workspace",
      },
    });

    const redeemRes = await app.fetch(
      new Request("http://localhost/v1/invites/redeem", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${emptyHumanJwt}`,
        },
        body: JSON.stringify({ token: issuedRawToken }),
      }),
    );
    expect(redeemRes.status).toBe(200);
    expect(await redeemRes.json()).toMatchObject({
      workspaceId: wsAId,
      role: "member",
    });

    const consumedRes = await app.fetch(
      new Request("http://localhost/v1/invites/preview", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${emptyHumanJwt}`,
        },
        body: JSON.stringify({ token: issuedRawToken }),
      }),
    );
    const unknownSentinel = `raw-unknown-invite-sentinel-${randomUUID()}`;
    const unknownRes = await app.fetch(
      new Request("http://localhost/v1/invites/preview", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${emptyHumanJwt}`,
        },
        body: JSON.stringify({ token: unknownSentinel }),
      }),
    );
    expect(consumedRes.status).toBe(404);
    expect(unknownRes.status).toBe(404);
    const consumedBody = await consumedRes.text();
    const unknownBody = await unknownRes.text();
    expect(consumedBody).toBe(unknownBody);
    expect(unknownBody).not.toContain(unknownSentinel);
    expect(consumedBody).not.toContain(issuedRawToken);

    const revokeWithBodyRes = await app.fetch(
      new Request(
        `http://localhost/v1/workspace-invites?inviteId=${issuedInviteId}`,
        {
          method: "DELETE",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${humanJwt}`,
            "x-nech-workspace-id": wsAId,
          },
          body: JSON.stringify({ inviteId: randomUUID() }),
        },
      ),
    );
    expect(revokeWithBodyRes.status).toBe(400);

    const dupQueryDeleteRes = await app.fetch(
      new Request(
        `http://localhost/v1/channels?conversationId=${convAId}&conversationId=${convAPrivateId}`,
        {
          method: "DELETE",
          headers: {
            authorization: `Bearer ${humanJwt}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(dupQueryDeleteRes.status).toBe(400);

    const guestCreateChannel = await app.fetch(
      new Request("http://localhost/v1/channels", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${guestToken}`,
          "x-nech-workspace-id": wsAId,
        },
        body: JSON.stringify({
          slug: `guest-ch-${randomUUID().slice(0, 8)}`,
          name: "Guest Should Fail",
        }),
      }),
    );
    expect(guestCreateChannel.status).toBe(403);

    const openApiRes = await app.fetch(
      new Request("http://localhost/openapi.json", { method: "GET" }),
    );
    expect(openApiRes.status).toBe(200);
    const openApiDoc: unknown = await openApiRes.json();
    const createWsPath =
      isRecord(openApiDoc) &&
      isRecord(openApiDoc.paths) &&
      isRecord(openApiDoc.paths["/v1/me/workspaces"])
        ? openApiDoc.paths["/v1/me/workspaces"].post
        : undefined;
    const reqBody = isRecord(createWsPath)
      ? createWsPath.requestBody
      : undefined;
    const content = isRecord(reqBody) ? reqBody.content : undefined;
    const appJson = isRecord(content) ? content["application/json"] : undefined;
    const createSchema = isRecord(appJson) ? appJson.schema : undefined;
    const slugSchema =
      isRecord(createSchema) && isRecord(createSchema.properties)
        ? createSchema.properties.slug
        : undefined;
    const slugSchemaText = JSON.stringify(slugSchema);
    expect(slugSchemaText).toContain('"minLength":2');
    expect(slugSchemaText).toContain('"maxLength":63');
    expect(slugSchemaText).toContain('"pattern"');
    expect(slugSchemaText).not.toContain('"not"');
    const createSchemaText = JSON.stringify(createSchema).toLowerCase();
    for (const privateTerm of ["slack", "openai", "google", "fuck", "admin"]) {
      expect(createSchemaText).not.toContain(privateTerm);
    }
    const renamePath =
      isRecord(openApiDoc) && isRecord(openApiDoc.paths)
        ? openApiDoc.paths["/v1/workspace"]
        : undefined;
    const renamePatch = isRecord(renamePath) ? renamePath.patch : undefined;
    expect(isRecord(renamePatch)).toBe(true);
    if (isRecord(renamePatch)) {
      const renameBodyText = JSON.stringify(
        renamePatch.requestBody,
      ).toLowerCase();
      for (const privateTerm of [
        "slack",
        "openai",
        "google",
        "fuck",
        "admin",
      ]) {
        expect(renameBodyText).not.toContain(privateTerm);
      }
      expect(renamePatch["x-nech-roles"]).toEqual(["owner"]);
      expect(
        isRecord(renamePatch.responses) &&
          isRecord(renamePatch.responses["402"]),
      ).toBe(true);
      expect(
        isRecord(renamePatch.responses) &&
          isRecord(renamePatch.responses["403"]),
      ).toBe(true);
    }
  });

  test("[control:b06-doors-and-scopes] [control:b06-get-query] enforces B06 REST GET/DELETE query rules, revision conflicts, scopes, and External Contact search isolation", async () => {
    const privateSecret = `privatesecret${randomUUID().replace(/-/g, "").slice(0, 10)}`;
    const sharedTerm = `sharedterm${randomUUID().replace(/-/g, "").slice(0, 10)}`;

    const privPost = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${humanJwt}`,
          "x-nech-workspace-id": wsAId,
        },
        body: JSON.stringify({
          conversationId: convAPrivateId,
          idempotencyKey: `b06-priv-${randomUUID()}`,
          blocks: [{ type: "text", text: `Founders only ${privateSecret}` }],
        }),
      }),
    );
    expect(privPost.status).toBe(201);

    const sharedPost = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${humanJwt}`,
          "x-nech-workspace-id": wsAId,
        },
        body: JSON.stringify({
          conversationId: convAId,
          idempotencyKey: `b06-shared-${randomUUID()}`,
          blocks: [{ type: "text", text: `Shared update ${sharedTerm}` }],
          mentionParticipantIds: Array.from({ length: 51 }, () => partAGuestId),
        }),
      }),
    );
    expect(sharedPost.status).toBe(201);
    const sharedBody: unknown = await sharedPost.json();
    expect(
      isRecord(sharedBody) &&
        typeof sharedBody.id === "string" &&
        Array.isArray(sharedBody.mentionParticipantIds) &&
        sharedBody.mentionParticipantIds.length === 1 &&
        sharedBody.mentionParticipantIds[0] === partAGuestId,
    ).toBe(true);
    if (!isRecord(sharedBody) || typeof sharedBody.id !== "string") return;
    const sharedMsgId = sharedBody.id;

    const staleEdit = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${humanJwt}`,
          "x-nech-workspace-id": wsAId,
        },
        body: JSON.stringify({
          conversationId: convAId,
          messageId: sharedMsgId,
          blocks: [{ type: "text", text: "Stale attempt" }],
          expectedRevision: 5,
        }),
      }),
    );
    expect(staleEdit.status).toBe(409);

    const guestEditAlice = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${guestToken}`,
          "x-nech-workspace-id": wsAId,
        },
        body: JSON.stringify({
          conversationId: convAId,
          messageId: sharedMsgId,
          blocks: [{ type: "text", text: "Guest cannot edit Alice" }],
        }),
      }),
    );
    expect(guestEditAlice.status).toBe(403);

    const guestSearchPrivate = await app.fetch(
      new Request(
        `http://localhost/v1/messages/search?query=${encodeURIComponent(privateSecret)}&limit=5`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${guestToken}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(guestSearchPrivate.status).toBe(200);
    const guestPrivateJson: unknown = await guestSearchPrivate.json();
    expect(
      isRecord(guestPrivateJson) &&
        Array.isArray(guestPrivateJson.hits) &&
        guestPrivateJson.hits.length === 0,
    ).toBe(true);

    const guestSearchShared = await app.fetch(
      new Request(
        `http://localhost/v1/messages/search?query=${encodeURIComponent(sharedTerm)}&limit=5`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${guestToken}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(guestSearchShared.status).toBe(200);
    const guestSharedJson: unknown = await guestSearchShared.json();
    expect(
      isRecord(guestSharedJson) &&
        Array.isArray(guestSharedJson.hits) &&
        guestSharedJson.hits.length === 1,
    ).toBe(true);

    const senderMatchSearch = await app.fetch(
      new Request(
        `http://localhost/v1/messages/search?query=${encodeURIComponent(sharedTerm)}&senderParticipantId=${encodeURIComponent(partAHumanId)}`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${guestToken}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(senderMatchSearch.status).toBe(200);
    const senderMatchJson: unknown = await senderMatchSearch.json();
    expect(
      isRecord(senderMatchJson) &&
        Array.isArray(senderMatchJson.hits) &&
        senderMatchJson.hits.length === 1,
    ).toBe(true);

    const senderOtherSearch = await app.fetch(
      new Request(
        `http://localhost/v1/messages/search?query=${encodeURIComponent(sharedTerm)}&senderParticipantId=${encodeURIComponent(partAGuestId)}`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${guestToken}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(senderOtherSearch.status).toBe(200);
    const senderOtherJson: unknown = await senderOtherSearch.json();
    expect(
      isRecord(senderOtherJson) &&
        Array.isArray(senderOtherJson.hits) &&
        senderOtherJson.hits.length === 0,
    ).toBe(true);

    const maxBoundQuery = `${"🚀".repeat(10)}${"z".repeat(246)}`;
    const maxBoundRes = await app.fetch(
      new Request(
        `http://localhost/v1/messages/search?query=${encodeURIComponent(maxBoundQuery)}`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${humanJwt}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(maxBoundRes.status).toBe(200);

    const overBoundQuery = `${"🚀".repeat(10)}${"z".repeat(247)}`;
    const overBoundRes = await app.fetch(
      new Request(
        `http://localhost/v1/messages/search?query=${encodeURIComponent(overBoundQuery)}`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${humanJwt}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(overBoundRes.status).toBe(400);

    const dupSearchParam = await app.fetch(
      new Request(
        `http://localhost/v1/messages/search?query=${sharedTerm}&query=other`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${humanJwt}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(dupSearchParam.status).toBe(400);

    const deleteWithBody = await app.fetch(
      new Request(
        `http://localhost/v1/messages?conversationId=${convAId}&messageId=${sharedMsgId}`,
        {
          method: "DELETE",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${humanJwt}`,
            "x-nech-workspace-id": wsAId,
          },
          body: JSON.stringify({ messageId: sharedMsgId }),
        },
      ),
    );
    expect(deleteWithBody.status).toBe(400);

    const sendOnlySearchDenied = await app.fetch(
      new Request(
        `http://localhost/v1/messages/search?query=${encodeURIComponent(sharedTerm)}`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${sendOnlyToken}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(sendOnlySearchDenied.status).toBe(403);

    const sendOnlyReadDenied = await app.fetch(
      new Request("http://localhost/v1/conversations/read", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${sendOnlyToken}`,
          "x-nech-workspace-id": wsAId,
        },
        body: JSON.stringify({ conversationId: convAId }),
      }),
    );
    expect(sendOnlyReadDenied.status).toBe(403);

    const readOnlyDeleteDenied = await app.fetch(
      new Request(
        `http://localhost/v1/messages?conversationId=${convAId}&messageId=${sharedMsgId}`,
        {
          method: "DELETE",
          headers: {
            authorization: `Bearer ${readOnlyToken}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(readOnlyDeleteDenied.status).toBe(403);
  });

  test("OpenAPI 3.1 and MCP published schemas contain no unresolved $ref and enforce int64 cursor ceilings", async () => {
    const openApiRes = await app.fetch(
      new Request("http://localhost/openapi.json"),
    );
    expect(openApiRes.status).toBe(200);
    const openApiDoc: unknown = await openApiRes.json();
    const serializedOpenApi = JSON.stringify(openApiDoc);
    expect(serializedOpenApi).not.toContain('"$defs"');
    const componentSchemas =
      isRecord(openApiDoc) &&
      isRecord(openApiDoc.components) &&
      isRecord(openApiDoc.components.schemas)
        ? openApiDoc.components.schemas
        : {};
    const unresolvedRefs: string[] = [];
    const seenRefs = new Set<string>();
    const visitRefs = (node: unknown): void => {
      if (Array.isArray(node)) {
        for (const item of node) visitRefs(item);
        return;
      }
      if (!isRecord(node)) return;
      if (typeof node.$ref === "string") {
        seenRefs.add(node.$ref);
        if (
          !node.$ref.startsWith("#/components/schemas/") ||
          !Object.hasOwn(
            componentSchemas,
            node.$ref.slice("#/components/schemas/".length),
          )
        ) {
          unresolvedRefs.push(node.$ref);
        }
      }
      for (const value of Object.values(node)) {
        visitRefs(value);
      }
    };
    visitRefs(openApiDoc);
    expect(unresolvedRefs).toEqual([]);
    expect(seenRefs.has("#/components/schemas/ApiError")).toBe(true);
    expect(
      seenRefs.has("#/components/schemas/MemoryVersionConflictError"),
    ).toBe(true);

    expect(isRecord(openApiDoc) && isRecord(openApiDoc.paths)).toBe(true);
    if (!isRecord(openApiDoc) || !isRecord(openApiDoc.paths)) return;
    const threadPath = openApiDoc.paths["/v1/messages/thread"];
    expect(isRecord(threadPath) && isRecord(threadPath.get)).toBe(true);
    if (!isRecord(threadPath) || !isRecord(threadPath.get)) return;
    const params = threadPath.get.parameters;
    expect(Array.isArray(params)).toBe(true);
    if (!Array.isArray(params)) return;
    const afterSeqParam = params.find(
      (p) => isRecord(p) && p.name === "afterSequence",
    );
    expect(isRecord(afterSeqParam) && isRecord(afterSeqParam.schema)).toBe(
      true,
    );
    if (!isRecord(afterSeqParam) || !isRecord(afterSeqParam.schema)) return;
    const openApiPattern = afterSeqParam.schema.pattern;
    expect(typeof openApiPattern).toBe("string");
    if (typeof openApiPattern !== "string") return;
    const openApiRe = new RegExp(openApiPattern);
    expect(openApiRe.test("0")).toBe(true);
    expect(openApiRe.test("9223372036854775807")).toBe(true);
    expect(openApiRe.test("9223372036854775808")).toBe(false);

    const mcpClient = new Client({
      name: "nech-schema-audit-client",
      version: "0.1.0",
    });
    const mcpTransport = new StreamableHTTPClientTransport(
      new URL("http://localhost/mcp"),
      {
        requestInit: {
          headers: {
            authorization: `Bearer ${agentToken}`,
            "x-nech-workspace-id": wsAId,
          },
        },
        fetch: async (input, init) =>
          app.fetch(new Request(String(input), init)),
      },
    );
    await mcpClient.connect(mcpTransport);
    try {
      const { tools } = await mcpClient.listTools();
      expect(JSON.stringify(tools)).not.toContain('"$ref"');
      expect(JSON.stringify(tools)).not.toContain('"$defs"');

      const threadTool = tools.find(
        (tool) => tool.name === "messages_list_thread",
      );
      const readTool = tools.find(
        (tool) => tool.name === "conversations_mark_read",
      );
      expect(threadTool).toBeDefined();
      expect(readTool).toBeDefined();
      if (threadTool === undefined || readTool === undefined) return;

      const threadProps = threadTool.inputSchema.properties;
      const readProps = readTool.inputSchema.properties;
      expect(isRecord(threadProps) && isRecord(readProps)).toBe(true);
      if (!isRecord(threadProps) || !isRecord(readProps)) return;

      const mcpAfterSeq = threadProps.afterSequence;
      const mcpLastRead = readProps.lastReadSequence;
      expect(isRecord(mcpAfterSeq) && isRecord(mcpLastRead)).toBe(true);
      if (!isRecord(mcpAfterSeq) || !isRecord(mcpLastRead)) return;
      expect(typeof mcpAfterSeq.pattern).toBe("string");
      expect(typeof mcpLastRead.pattern).toBe("string");
      if (
        typeof mcpAfterSeq.pattern !== "string" ||
        typeof mcpLastRead.pattern !== "string"
      ) {
        return;
      }

      const afterRe = new RegExp(mcpAfterSeq.pattern);
      const lastReadRe = new RegExp(mcpLastRead.pattern);
      expect(afterRe.test("9223372036854775807")).toBe(true);
      expect(afterRe.test("9223372036854775808")).toBe(false);
      expect(lastReadRe.test("9223372036854775807")).toBe(true);
      expect(lastReadRe.test("9223372036854775808")).toBe(false);
    } finally {
      await mcpClient.close();
    }
  });

  test("[control:workspace-rename-door] PATCH /v1/workspace enforces owner auth, naming policy, conflicts, and writability locks", async () => {
    const ownerHeaders = {
      "content-type": "application/json",
      authorization: `Bearer ${humanJwt}`,
      "x-nech-workspace-id": wsAId,
    };
    const originalSlug = `b03-door-a-${wsAId.slice(0, 8)}`;
    const wsBSlug = `b03-door-b-${wsBId.slice(0, 8)}`;
    const renamedSlug = `door-alex-${wsAId.slice(0, 8)}`;

    const renamedRes = await app.fetch(
      new Request("http://localhost/v1/workspace", {
        method: "PATCH",
        headers: ownerHeaders,
        body: JSON.stringify({ slug: renamedSlug, name: "Alex" }),
      }),
    );
    expect(renamedRes.status).toBe(200);
    expect(await renamedRes.json()).toEqual({
      workspaceId: wsAId,
      workspaceSlug: renamedSlug,
      workspaceName: "Alex",
      unchanged: false,
    });

    const unchangedRes = await app.fetch(
      new Request("http://localhost/v1/workspace", {
        method: "PATCH",
        headers: ownerHeaders,
        body: JSON.stringify({ slug: renamedSlug, name: "Alex" }),
      }),
    );
    expect(unchangedRes.status).toBe(200);
    expect(await unchangedRes.json()).toEqual({
      workspaceId: wsAId,
      workspaceSlug: renamedSlug,
      workspaceName: "Alex",
      unchanged: true,
    });

    const emptyRes = await app.fetch(
      new Request("http://localhost/v1/workspace", {
        method: "PATCH",
        headers: ownerHeaders,
        body: JSON.stringify({}),
      }),
    );
    expect(emptyRes.status).toBe(400);

    const blockedSlugRes = await app.fetch(
      new Request("http://localhost/v1/workspace", {
        method: "PATCH",
        headers: ownerHeaders,
        body: JSON.stringify({ slug: "slack" }),
      }),
    );
    expect(blockedSlugRes.status).toBe(400);

    const blockedNameRes = await app.fetch(
      new Request("http://localhost/v1/workspace", {
        method: "PATCH",
        headers: ownerHeaders,
        body: JSON.stringify({ name: "Google" }),
      }),
    );
    expect(blockedNameRes.status).toBe(400);

    const conflictRes = await app.fetch(
      new Request("http://localhost/v1/workspace", {
        method: "PATCH",
        headers: ownerHeaders,
        body: JSON.stringify({ slug: wsBSlug }),
      }),
    );
    expect(conflictRes.status).toBe(409);

    const memberRes = await app.fetch(
      new Request("http://localhost/v1/workspace", {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${memberHumanJwt}`,
          "x-nech-workspace-id": wsAId,
        },
        body: JSON.stringify({ name: "Member Attempt" }),
      }),
    );
    expect(memberRes.status).toBe(403);

    const agentRes = await app.fetch(
      new Request("http://localhost/v1/workspace", {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${agentToken}`,
          "x-nech-workspace-id": wsAId,
        },
        body: JSON.stringify({ name: "Agent Attempt" }),
      }),
    );
    expect(agentRes.status).toBe(403);

    await admin`update public.billing_subscriptions set plan='personal', status='trialing', trial_ends_at=now() - interval '1 second' where workspace_id=${wsAId}::uuid`;
    try {
      const billingLockedRes = await app.fetch(
        new Request("http://localhost/v1/workspace", {
          method: "PATCH",
          headers: ownerHeaders,
          body: JSON.stringify({ name: "While Billing Locked" }),
        }),
      );
      expect(billingLockedRes.status).toBe(402);
    } finally {
      await admin`update public.billing_subscriptions set plan='beta', status='beta_active', trial_ends_at=null where workspace_id=${wsAId}::uuid`;
    }

    const scheduleDeleteRes = await app.fetch(
      new Request("http://localhost/v1/workspace/deletion", {
        method: "POST",
        headers: ownerHeaders,
        body: JSON.stringify({}),
      }),
    );
    expect(scheduleDeleteRes.status).toBe(201);
    try {
      const deletionLockedRes = await app.fetch(
        new Request("http://localhost/v1/workspace", {
          method: "PATCH",
          headers: ownerHeaders,
          body: JSON.stringify({ name: "While Deleting" }),
        }),
      );
      expect(deletionLockedRes.status).toBe(402);
    } finally {
      const cancelDeleteRes = await app.fetch(
        new Request("http://localhost/v1/workspace/deletion", {
          method: "DELETE",
          headers: ownerHeaders,
        }),
      );
      expect(cancelDeleteRes.status).toBe(200);
    }

    const restoreRes = await app.fetch(
      new Request("http://localhost/v1/workspace", {
        method: "PATCH",
        headers: ownerHeaders,
        body: JSON.stringify({ slug: originalSlug, name: "Door Workspace A" }),
      }),
    );
    expect(restoreRes.status).toBe(200);
  });
});
