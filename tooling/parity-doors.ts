import { createSecretCipher } from "@nech/auth";
import { randomUUID } from "node:crypto";
import {
  createApiApp,
  createAppRouter,
  listProjectedDoors,
  createJoseJwtVerifier,
  runDoorParitySuite,
} from "@nech/api";
import { hashBearerToken } from "@nech/auth";
import { createPgCredentialLookupStore, createRlsDb } from "@nech/db";
import {
  createMemoryArtefactObjectStore,
  createProcessRuntime,
  createRlsProcessLayer,
} from "@nech/runtime";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import postgres from "postgres";

const ADMIN_URL =
  process.env.NECH_TEST_ADMIN_DB_URL ??
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres";
const RUNTIME_URL =
  process.env.NECH_TEST_RUNTIME_DB_URL ??
  "postgresql://nech_runtime:nech_local_runtime@127.0.0.1:55322/postgres";
const ISSUER = "http://127.0.0.1:55321/auth/v1";
const AUDIENCE = "authenticated";

async function main(): Promise<number> {
  const admin = postgres(ADMIN_URL, { max: 2, prepare: false });
  const runtimeDb = createRlsDb({ connectionString: RUNTIME_URL, max: 6 });
  const runtime = createProcessRuntime(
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

  const wsAId = randomUUID();
  const wsBId = randomUUID();
  const userAId = randomUUID();
  const userMemberId = randomUUID();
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
  const partBHumanId = randomUUID();
  const partBAssigneeId = randomUUID();
  const connAAgentId = randomUUID();
  const connAPreB11AgentId = randomUUID();
  const connAReadOnlyId = randomUUID();
  const connASendOnlyId = randomUUID();
  const connAMemWriteOnlyId = randomUUID();
  const connAMemTwoScopeId = randomUUID();
  const connARevokedAgentId = randomUUID();
  const contactAGuestId = randomUUID();
  const credAAgentId = randomUUID();
  const credAPreB11AgentId = randomUUID();
  const credAReadOnlyId = randomUUID();
  const credASendOnlyId = randomUUID();
  const credAMemWriteOnlyId = randomUUID();
  const credAMemTwoScopeId = randomUUID();
  const credAGuestId = randomUUID();
  const credARevokedAgentId = randomUUID();
  const convAId = randomUUID();
  const convAPrivateId = randomUUID();
  const convBId = randomUUID();
  const agentToken = `nech_parity_agent_${randomUUID()}`;
  const preB11AgentToken = `nech_parity_preb11_${randomUUID()}`;
  const readOnlyToken = `nech_parity_ro_${randomUUID()}`;
  const sendOnlyToken = `nech_parity_so_${randomUUID()}`;
  const memoryWriteOnlyToken = `nech_parity_mwo_${randomUUID()}`;
  const memoryTwoScopeToken = `nech_parity_m2s_${randomUUID()}`;
  const externalContactToken = `nech_parity_guest_${randomUUID()}`;
  const revokedAgentToken = `nech_parity_revoked_${randomUUID()}`;

  try {
    const { publicKey, privateKey } = await generateKeyPair("ES256");
    const jwk = await exportJWK(publicKey);
    jwk.kid = "nech-parity-es256";

    const humanJwt = await new SignJWT({ role: "authenticated" })
      .setProtectedHeader({ alg: "ES256", kid: "nech-parity-es256" })
      .setSubject(userAId)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setExpirationTime("1h")
      .sign(privateKey);

    const memberHumanJwt = await new SignJWT({ role: "authenticated" })
      .setProtectedHeader({ alg: "ES256", kid: "nech-parity-es256" })
      .setSubject(userMemberId)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setExpirationTime("1h")
      .sign(privateKey);

    const revokedHumanJwt = await new SignJWT({ role: "authenticated" })
      .setProtectedHeader({ alg: "ES256", kid: "nech-parity-es256" })
      .setSubject(userRevokedId)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setExpirationTime("1h")
      .sign(privateKey);

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsAId}::uuid, ${`parity-a-${wsAId.slice(0, 8)}`}, 'Parity Workspace A'),
      (${wsBId}::uuid, ${`parity-b-${wsBId.slice(0, 8)}`}, 'Parity Workspace B')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${partAHumanId}::uuid, ${wsAId}::uuid, 'human', 'owner', ${userAId}::uuid, 'Alice'),
      (${partAMemberId}::uuid, ${wsAId}::uuid, 'human', 'member', ${userMemberId}::uuid, 'Eve Member'),
      (${partAAgentId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'Agent A'),
      (${partAPreB11AgentId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'PreB11 Agent A'),
      (${partAReadOnlyId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'ReadOnly A'),
      (${partASendOnlyId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'SendOnly A'),
      (${partAMemWriteOnlyId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'MemWriteOnly A'),
      (${partAMemTwoScopeId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'MemTwoScope A'),
      (${partAGuestId}::uuid, ${wsAId}::uuid, 'external_contact', 'contact', null, 'Guest A'),
      (${partARevokedHumanId}::uuid, ${wsAId}::uuid, 'human', 'member', ${userRevokedId}::uuid, 'Revoked Human A'),
      (${partARevokedAgentId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'Revoked Agent A'),
      (${partBHumanId}::uuid, ${wsBId}::uuid, 'human', 'owner', ${randomUUID()}::uuid, 'Bob'),
      (${partBAssigneeId}::uuid, ${wsBId}::uuid, 'agent', 'member', null, 'Bob Agent')`;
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
      (${contactAGuestId}::uuid, ${wsAId}::uuid, ${partAGuestId}::uuid, 'parity-guest@external.test', array['messages:read'])`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values
      (${credAAgentId}::uuid, ${wsAId}::uuid, ${partAAgentId}::uuid, ${connAAgentId}::uuid, 'machine', ${hashBearerToken(agentToken)}, array['messages:send', 'messages:read', 'requests:read', 'requests:write', 'artefacts:read', 'artefacts:write', 'handoffs:read', 'handoffs:write', 'knowledge:read', 'knowledge:write', 'memory:read', 'memory:write','approvals:read','approvals:write']),
      (${credAPreB11AgentId}::uuid, ${wsAId}::uuid, ${partAPreB11AgentId}::uuid, ${connAPreB11AgentId}::uuid, 'machine', ${hashBearerToken(preB11AgentToken)}, array['messages:send', 'messages:read']),
      (${credAReadOnlyId}::uuid, ${wsAId}::uuid, ${partAReadOnlyId}::uuid, ${connAReadOnlyId}::uuid, 'machine', ${hashBearerToken(readOnlyToken)}, array['messages:read']),
      (${credASendOnlyId}::uuid, ${wsAId}::uuid, ${partASendOnlyId}::uuid, ${connASendOnlyId}::uuid, 'machine', ${hashBearerToken(sendOnlyToken)}, array['messages:send']),
      (${credAMemWriteOnlyId}::uuid, ${wsAId}::uuid, ${partAMemWriteOnlyId}::uuid, ${connAMemWriteOnlyId}::uuid, 'machine', ${hashBearerToken(memoryWriteOnlyToken)}, array['memory:write']),
      (${credAMemTwoScopeId}::uuid, ${wsAId}::uuid, ${partAMemTwoScopeId}::uuid, ${connAMemTwoScopeId}::uuid, 'machine', ${hashBearerToken(memoryTwoScopeToken)}, array['memory:read', 'memory:write'])`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes, revoked_at) values
      (${credAGuestId}::uuid, ${wsAId}::uuid, ${partAGuestId}::uuid, null, ${contactAGuestId}::uuid, 'external-contact', ${hashBearerToken(externalContactToken)}, array['messages:read'], null),
      (${credARevokedAgentId}::uuid, ${wsAId}::uuid, ${partARevokedAgentId}::uuid, ${connARevokedAgentId}::uuid, null, 'machine', ${hashBearerToken(revokedAgentToken)}, array['messages:read'], now())`;
    await admin`update public.participants set revoked_at = now() where id = ${partARevokedHumanId}::uuid`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${convAId}::uuid, ${wsAId}::uuid, 'public_channel'),
      (${convAPrivateId}::uuid, ${wsAId}::uuid, 'private_channel'),
      (${convBId}::uuid, ${wsBId}::uuid, 'public_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values
      (${convAId}::uuid, ${wsAId}::uuid, 'general', 'General', 'Main team channel'),
      (${convAPrivateId}::uuid, ${wsAId}::uuid, 'founders', 'Founders', 'Private leadership channel'),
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
      (${wsBId}::uuid, ${convBId}::uuid, ${partBHumanId}::uuid, 'owner', 'authorised', 0),
      (${wsBId}::uuid, ${convBId}::uuid, ${partBAssigneeId}::uuid, 'member', 'authorised', 0)`;
    await admin`insert into private.answer_permissions (workspace_id, agent_participant_id, audience, conversation_id, guest_participant_id, granted_by_participant_id) values
      (${wsAId}::uuid, ${partAAgentId}::uuid, 'guest', ${convAId}::uuid, ${partAGuestId}::uuid, ${partAHumanId}::uuid)`;

    const otherWorkspaceRequestId = randomUUID();
    const otherWorkspaceArtefactId = randomUUID();
    const otherWorkspaceHandoffId = randomUUID();
    await admin`insert into public.requests (
      id, workspace_id, conversation_id, requester_participant_id, assignee_participant_id,
      title, body, input, status, awaiting, requires_review, expires_at, correlation_id,
      create_idempotency_key, create_payload_hash
    ) values (
      ${otherWorkspaceRequestId}::uuid, ${wsBId}::uuid, ${convBId}::uuid,
      ${partBHumanId}::uuid, ${partBAssigneeId}::uuid,
      'Foreign Workspace Request', 'Must return 404 REQUEST_UNAVAILABLE across all doors',
      '{}'::jsonb, 'requested', null, false, now() + interval '1 hour', ${randomUUID()}::uuid,
      ${`parity-other-${randomUUID()}`}, '0000000000000000000000000000000000000000000000000000000000000000'
    )`;
    await admin`insert into public.artefacts (
      id, workspace_id, conversation_id, created_by_participant_id, title, latest_version_number
    ) values (
      ${otherWorkspaceArtefactId}::uuid, ${wsBId}::uuid, ${convBId}::uuid,
      ${partBHumanId}::uuid, 'Foreign Workspace Artefact', 0
    )`;
    await admin`insert into public.handoffs (
      id, workspace_id, conversation_id, sender_participant_id, recipient_participant_id,
      status, title, objective, summary, expected_result, idempotency_key, payload_hash
    ) values (
      ${otherWorkspaceHandoffId}::uuid, ${wsBId}::uuid, ${convBId}::uuid,
      ${partBHumanId}::uuid, ${partBAssigneeId}::uuid,
      'open', 'Foreign Workspace Handoff', 'Foreign objective', 'Foreign summary', 'Foreign expected',
      ${`parity-other-ho-${randomUUID()}`}, '0000000000000000000000000000000000000000000000000000000000000000'
    )`;

    const app = createApiApp({
      runtime,
      lookupStore: createPgCredentialLookupStore(runtimeDb),
      jwtVerifier: createJoseJwtVerifier({
        mode: "jwks",
        jwks: { keys: [jwk] },
        issuer: ISSUER,
        audience: AUDIENCE,
      }),
    });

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
          title: "Parity expired request",
          body: "Backdated to verify 409 REQUEST_EXPIRED parity",
          idempotencyKey: `parity-exp-seed-${randomUUID()}`,
        }),
      }),
    );
    const expSeedBody: unknown = await expSeedRes.json();
    const expiredRequestId =
      typeof expSeedBody === "object" &&
      expSeedBody !== null &&
      "request" in expSeedBody &&
      typeof expSeedBody.request === "object" &&
      expSeedBody.request !== null &&
      "id" in expSeedBody.request &&
      typeof expSeedBody.request.id === "string"
        ? expSeedBody.request.id
        : undefined;
    if (expiredRequestId === undefined) {
      throw new Error("failed to seed expired parity request");
    }
    await admin`
      update public.requests
         set expires_at = created_at + interval '1 microsecond'
       where id = ${expiredRequestId}::uuid`;

    const report = await runDoorParitySuite(app, {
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
      preB11AgentToken,
      approvalApproverId: partAHumanId,
      requestAssigneeParticipantId: partAAgentId,
      otherWorkspaceRequestId,
      otherWorkspaceArtefactId,
      otherWorkspaceHandoffId,
      expiredRequestId,
      readOnlyToken,
      sendOnlyToken,
      memoryWriteOnlyToken,
      memoryTwoScopeToken,
      externalContactToken,
      revokedHumanJwt,
      revokedAgentToken,
      channelSlug: "general",
      privateChannelSlug: "founders",
      unprefixedSentinel: "whsec_sentinel_cli_999111",
      invalidBearerSentinel: "nech_sentinel_cli_888222",
      sentinels: [
        agentToken,
        preB11AgentToken,
        readOnlyToken,
        sendOnlyToken,
        memoryWriteOnlyToken,
        memoryTwoScopeToken,
        externalContactToken,
        revokedAgentToken,
        humanJwt,
        memberHumanJwt,
        revokedHumanJwt,
      ],
    });

    for (const item of report.cases) {
      console.log(
        `${item.matched ? "PASS" : "FAIL"} door-parity:${item.name} (${item.detail})`,
      );
    }

    const doors = listProjectedDoors(createAppRouter());
    const toolCount = doors.filter((d) => "mcp" in d.meta).length;
    if (
      !report.ok ||
      doors.length !== 166 ||
      toolCount !== 92 ||
      report.cases.length !== 152
    ) {
      console.error(
        `FAIL parity:doors (openApi=${String(report.openApiHasSendPath)}, b17=${String(report.openApiHasB17Paths)}, doors=${doors.length}, tools=${toolCount}, cases=${report.cases.length}, mcpTools=${String(report.mcpListsSendTool)}, leakedSentinels=${report.leakedSentinels.length})`,
      );
      return 1;
    }

    console.log(
      `PASS parity:doors (${doors.length} doors, ${toolCount} MCP tools, ${report.cases.length} cases across tRPC, REST /v1, and /mcp; OpenAPI 3.1=true; leakedSentinels=0).`,
    );
    return 0;
  } finally {
    await runtime.dispose();
    await runtimeDb.close();
    await admin.end({ timeout: 5 });
  }
}

if (import.meta.main) {
  process.exit(await main());
}
