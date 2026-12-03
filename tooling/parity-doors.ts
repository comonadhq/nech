import { randomUUID } from "node:crypto";
import {
  createApiApp,
  createJoseJwtVerifier,
  runDoorParitySuite,
} from "@nech/api";
import { hashBearerToken } from "@nech/auth";
import { createPgCredentialLookupStore, createRlsDb } from "@nech/db";
import { createProcessRuntime, createRlsProcessLayer } from "@nech/runtime";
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
  const runtime = createProcessRuntime(createRlsProcessLayer(runtimeDb));

  const wsAId = randomUUID();
  const wsBId = randomUUID();
  const userAId = randomUUID();
  const partAHumanId = randomUUID();
  const partAAgentId = randomUUID();
  const partAReadOnlyId = randomUUID();
  const partBHumanId = randomUUID();
  const connAAgentId = randomUUID();
  const connAReadOnlyId = randomUUID();
  const credAAgentId = randomUUID();
  const credAReadOnlyId = randomUUID();
  const convAId = randomUUID();
  const convBId = randomUUID();
  const agentToken = `nech_parity_agent_${randomUUID()}`;
  const readOnlyToken = `nech_parity_ro_${randomUUID()}`;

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

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsAId}::uuid, ${`parity-a-${wsAId.slice(0, 8)}`}, 'Parity Workspace A'),
      (${wsBId}::uuid, ${`parity-b-${wsBId.slice(0, 8)}`}, 'Parity Workspace B')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${partAHumanId}::uuid, ${wsAId}::uuid, 'human', 'owner', ${userAId}::uuid, 'Alice'),
      (${partAAgentId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'Agent A'),
      (${partAReadOnlyId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'ReadOnly A'),
      (${partBHumanId}::uuid, ${wsBId}::uuid, 'human', 'owner', ${randomUUID()}::uuid, 'Bob')`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values
      (${connAAgentId}::uuid, ${wsAId}::uuid, ${partAAgentId}::uuid, 'mcp', 'chatgpt'),
      (${connAReadOnlyId}::uuid, ${wsAId}::uuid, ${partAReadOnlyId}::uuid, 'mcp', 'grok')`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values
      (${credAAgentId}::uuid, ${wsAId}::uuid, ${partAAgentId}::uuid, ${connAAgentId}::uuid, 'machine', ${hashBearerToken(agentToken)}, array['messages:send', 'messages:read']),
      (${credAReadOnlyId}::uuid, ${wsAId}::uuid, ${partAReadOnlyId}::uuid, ${connAReadOnlyId}::uuid, 'machine', ${hashBearerToken(readOnlyToken)}, array['messages:read'])`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${convAId}::uuid, ${wsAId}::uuid, 'public_channel'),
      (${convBId}::uuid, ${wsBId}::uuid, 'public_channel')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsAId}::uuid, ${convAId}::uuid, ${partAHumanId}::uuid, 'owner'),
      (${wsAId}::uuid, ${convAId}::uuid, ${partAAgentId}::uuid, 'member'),
      (${wsAId}::uuid, ${convAId}::uuid, ${partAReadOnlyId}::uuid, 'member'),
      (${wsBId}::uuid, ${convBId}::uuid, ${partBHumanId}::uuid, 'owner')`;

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

    const report = await runDoorParitySuite(app, {
      workspaceId: wsAId,
      otherWorkspaceId: wsBId,
      conversationId: convAId,
      otherConversationId: convBId,
      humanJwt,
      agentToken,
      readOnlyToken,
      sentinels: [
        agentToken,
        readOnlyToken,
        humanJwt,
        "whsec_sentinel_cli_999111",
        "nech_sentinel_cli_888222",
      ],
    });

    for (const item of report.cases) {
      console.log(
        `${item.matched ? "PASS" : "FAIL"} door-parity:${item.name} (${item.detail})`,
      );
    }

    if (!report.ok) {
      console.error(
        `FAIL parity:doors (openApi=${String(report.openApiHasSendPath)}, mcpTools=${String(report.mcpListsSendTool)}, leakedSentinels=${report.leakedSentinels.length})`,
      );
      return 1;
    }

    console.log(
      `PASS parity:doors (${report.cases.length} cases across tRPC, REST /v1, and /mcp; OpenAPI 3.1=true; leakedSentinels=0).`,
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
