import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { hashBearerToken } from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  type RlsDb,
} from "@nech/db";
import {
  createProcessRuntime,
  createRlsProcessLayer,
  type NechProcessRuntime,
} from "@nech/runtime";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import postgres from "postgres";
import {
  createApiApp,
  createJoseJwtVerifier,
  runDoorParitySuite,
  type DoorParityFixture,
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
  const agentToken = `nech_door_agent_${randomUUID()}`;
  const readOnlyToken = `nech_door_ro_${randomUUID()}`;

  let runtimeDb: RlsDb;
  let processRuntime: NechProcessRuntime;
  let humanJwt: string;
  let app: ReturnType<typeof createApiApp>;

  beforeAll(async () => {
    runtimeDb = createRlsDb({ connectionString: RUNTIME_URL, max: 6 });
    processRuntime = createProcessRuntime(createRlsProcessLayer(runtimeDb));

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

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsAId}::uuid, ${`b03-door-a-${wsAId.slice(0, 8)}`}, 'Door Workspace A'),
      (${wsBId}::uuid, ${`b03-door-b-${wsBId.slice(0, 8)}`}, 'Door Workspace B')`;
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

    const jwtVerifier = createJoseJwtVerifier({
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

  test("[control:parity-doors] [control:secret-redaction-doors] tRPC, REST /v1, OpenAPI, and stateless /mcp agree on valid, replay, invalid, forbidden, unauthorized, and sentinel fixtures", async () => {
    const fixture: DoorParityFixture = {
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
        "whsec_sentinel_door_999111",
        "nech_sentinel_bearer_888222",
      ],
    };

    const report = await runDoorParitySuite(app, fixture);
    expect(report.ok).toBe(true);
    expect(report.leakedSentinels).toEqual([]);
    expect(report.openApiHasSendPath).toBe(true);
    expect(report.mcpListsSendTool).toBe(true);
    expect(report.cases.every((item) => item.matched)).toBe(true);
    expect(report.cases.length).toBeGreaterThanOrEqual(7);
  });
});
