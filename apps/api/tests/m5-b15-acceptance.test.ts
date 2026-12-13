import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { hashBearerToken, PARTICIPANT_SCOPES } from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  type RlsDb,
} from "@nech/db";
import {
  createProcessRuntime,
  createRlsProcessLayer,
  isRecord,
  type NechProcessRuntime,
} from "@nech/runtime";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import postgres from "postgres";
import { createApiApp, createJoseJwtVerifier } from "../src";

const ADMIN_URL =
  process.env.NECH_TEST_ADMIN_DB_URL ??
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres";
const RUNTIME_URL =
  process.env.NECH_TEST_RUNTIME_DB_URL ??
  "postgresql://nech_runtime:nech_local_runtime@127.0.0.1:55322/postgres";
const TEST_ISSUER = "http://127.0.0.1:55321/auth/v1";
const TEST_AUDIENCE = "authenticated";

describe("Milestone M5 B15 end-to-end acceptance: memory governance, extraction, search, handoff memories, and personal erasure", () => {
  const admin = postgres(ADMIN_URL, {
    max: 4,
    prepare: false,
    onnotice: () => {},
  });

  const wsId = randomUUID();
  const ownerUserId = randomUUID();
  const memberUserId = randomUUID();
  const ownerPartId = randomUUID();
  const memberPartId = randomUUID();
  const agentPartId = randomUUID();
  const agentConnId = randomUUID();
  const agentToken = `nech_pat_m5_b15_${randomBytes(14).toString("hex")}`;
  const mainConvId = randomUUID();
  const vaultConvId = randomUUID();

  let runtimeDb: RlsDb;
  let runtime: NechProcessRuntime;
  let app: ReturnType<typeof createApiApp>;
  let ownerJwt = "";
  let memberJwt = "";

  function headers(token: string): Record<string, string> {
    return {
      authorization: `Bearer ${token}`,
      "x-nech-workspace-id": wsId,
      "content-type": "application/json",
    };
  }

  beforeAll(async () => {
    const { publicKey, privateKey } = await generateKeyPair("ES256");
    const jwk = await exportJWK(publicKey);
    jwk.kid = "m5-b15-acc";
    const signJwt = (sub: string) =>
      new SignJWT({ role: "authenticated" })
        .setProtectedHeader({ alg: "ES256", kid: "m5-b15-acc" })
        .setSubject(sub)
        .setIssuer(TEST_ISSUER)
        .setAudience(TEST_AUDIENCE)
        .setExpirationTime("1h")
        .sign(privateKey);

    ownerJwt = await signJwt(ownerUserId);
    memberJwt = await signJwt(memberUserId);

    const jwtVerifier = createJoseJwtVerifier({
      mode: "jwks",
      issuer: TEST_ISSUER,
      audience: TEST_AUDIENCE,
      jwks: { keys: [jwk] },
    });

    await admin`
      insert into public.workspaces (id, slug, name)
      values (${wsId}::uuid, ${`b15-acc-${wsId.slice(0, 8)}`}, 'B15 Acceptance')
    `;
    await admin`
      insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
        (${ownerPartId}::uuid, ${wsId}::uuid, 'human', 'owner', ${ownerUserId}::uuid, 'Alice Owner'),
        (${memberPartId}::uuid, ${wsId}::uuid, 'human', 'member', ${memberUserId}::uuid, 'Bob Member'),
        (${agentPartId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Ops Agent')
    `;
    await admin`
      insert into public.connections (id, workspace_id, participant_id, transport, provider, destination_url)
      values (${agentConnId}::uuid, ${wsId}::uuid, ${agentPartId}::uuid, 'mcp', 'chatgpt', null)
    `;
    await admin`
      insert into private.credentials (
        id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes
      ) values (
        ${randomUUID()}::uuid, ${wsId}::uuid, ${agentPartId}::uuid, ${agentConnId}::uuid,
        null, 'machine', ${hashBearerToken(agentToken)}, ${[...PARTICIPANT_SCOPES]}::text[]
      )
    `;
    await admin`
      insert into public.conversations (id, workspace_id, kind, dm_pair_key) values
        (${mainConvId}::uuid, ${wsId}::uuid, 'public_channel', null),
        (${vaultConvId}::uuid, ${wsId}::uuid, 'private_channel', null)
    `;
    await admin`
      insert into public.channels (conversation_id, workspace_id, slug, name) values
        (${mainConvId}::uuid, ${wsId}::uuid, 'general', 'General'),
        (${vaultConvId}::uuid, ${wsId}::uuid, 'vault', 'Vault')
    `;
    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
        (${wsId}::uuid, ${mainConvId}::uuid, ${ownerPartId}::uuid, 'owner'),
        (${wsId}::uuid, ${mainConvId}::uuid, ${memberPartId}::uuid, 'member'),
        (${wsId}::uuid, ${mainConvId}::uuid, ${agentPartId}::uuid, 'member'),
        (${wsId}::uuid, ${vaultConvId}::uuid, ${ownerPartId}::uuid, 'owner'),
        (${wsId}::uuid, ${vaultConvId}::uuid, ${agentPartId}::uuid, 'member')
    `;

    runtimeDb = createRlsDb({ connectionString: RUNTIME_URL, max: 8 });
    const lookupStore = createPgCredentialLookupStore(runtimeDb);
    runtime = createProcessRuntime(createRlsProcessLayer(runtimeDb));
    app = createApiApp({
      runtime,
      lookupStore,
      jwtVerifier,
    });
  });

  afterAll(async () => {
    await runtime.dispose();
    await runtimeDb.close();
    await admin.end();
  });

  test("walks full M5 B15 persona journey: extract, confirm, dispute, resolve, search, handoff memories, and revocation erasure", async () => {
    const msgRes = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: mainConvId,
          idempotencyKey: `acc-msg-${randomUUID()}`,
          blocks: [
            {
              type: "text",
              text: "Decision: Use PostgreSQL 17 for the ledger\nAlways run nightly backups",
            },
          ],
        }),
      }),
    );
    expect(msgRes.status).toBe(201);
    const msgJson = await msgRes.json();
    if (!isRecord(msgJson)) return;
    const msgId = String(msgJson.id);

    const extKey = `acc-ext-${randomUUID()}`;
    const extRes = await app.fetch(
      new Request("http://localhost/v1/memories/extract", {
        method: "POST",
        headers: headers(agentToken),
        body: JSON.stringify({
          conversationId: mainConvId,
          scope: "conversation",
          messageIds: [msgId],
          idempotencyKey: extKey,
        }),
      }),
    );
    expect(extRes.status).toBe(201);
    const extBody = await extRes.json();
    expect(isRecord(extBody) && Array.isArray(extBody.records)).toBe(true);
    if (!isRecord(extBody) || !Array.isArray(extBody.records)) return;
    expect(extBody.records).toHaveLength(2);
    const firstRec = extBody.records[0];
    if (!isRecord(firstRec)) return;
    expect(firstRec.status).toBe("proposed");
    const decisionId = String(firstRec.id);

    const confirmRes = await app.fetch(
      new Request("http://localhost/v1/memories/confirm", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          memoryId: decisionId,
          expectedVersion: 1,
          expectedReplacedVersion: null,
          idempotencyKey: `acc-conf-${randomUUID()}`,
        }),
      }),
    );
    expect(confirmRes.status).toBe(200);

    const disputeRes = await app.fetch(
      new Request("http://localhost/v1/memories/dispute", {
        method: "POST",
        headers: headers(memberJwt),
        body: JSON.stringify({
          memoryId: decisionId,
          expectedVersion: 2,
          reason: "Confirm minor version pin",
          claim: "Should specify 17.12",
          idempotencyKey: `acc-disp-${randomUUID()}`,
        }),
      }),
    );
    expect(disputeRes.status).toBe(200);

    const resolveRes = await app.fetch(
      new Request("http://localhost/v1/memories/resolve", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          memoryId: decisionId,
          expectedVersion: 3,
          resolution: "updated",
          title: "Use PostgreSQL 17.12 for the ledger",
          note: "Pinned minor version",
          idempotencyKey: `acc-res-${randomUUID()}`,
        }),
      }),
    );
    expect(resolveRes.status).toBe(200);

    const searchRes = await app.fetch(
      new Request(
        `http://localhost/v1/memories/search?text=${encodeURIComponent("PostgreSQL ledger")}`,
        { method: "GET", headers: headers(agentToken) },
      ),
    );
    expect(searchRes.status).toBe(200);
    const searchBody = await searchRes.json();
    expect(
      isRecord(searchBody) &&
        Array.isArray(searchBody.hits) &&
        searchBody.hits.some(
          (h) =>
            isRecord(h) && isRecord(h.record) && h.record.id === decisionId,
        ),
    ).toBe(true);

    const vaultMemRes = await app.fetch(
      new Request("http://localhost/v1/memories", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          scope: "conversation",
          conversationId: vaultConvId,
          kind: "fact",
          requestedStatus: "active",
          title: "Vault-only secret note",
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
          sources: [],
          idempotencyKey: `acc-vault-${randomUUID()}`,
        }),
      }),
    );
    expect(vaultMemRes.status).toBe(201);
    const vaultMemBody = await vaultMemRes.json();
    if (!isRecord(vaultMemBody) || !isRecord(vaultMemBody.record)) return;
    const vaultMemId = String(vaultMemBody.record.id);

    const handoffRes = await app.fetch(
      new Request("http://localhost/v1/handoffs", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: mainConvId,
          recipientParticipantId: agentPartId,
          title: "Ledger migration handoff",
          objective: "Complete migration",
          summary: "Pinned active decisions",
          expectedResult: "Green checks",
          items: [
            {
              itemKind: "message",
              sourceConversationId: mainConvId,
              messageId: msgId,
            },
          ],
          memories: [
            { memoryId: decisionId, expectedVersion: 4, note: "Primary rule" },
            { memoryId: vaultMemId, expectedVersion: 1, note: "Vault context" },
          ],
          idempotencyKey: `acc-ho-${randomUUID()}`,
        }),
      }),
    );
    expect(handoffRes.status).toBe(201);
    const hoBody = await handoffRes.json();
    if (!isRecord(hoBody) || !isRecord(hoBody.handoff)) return;
    const handoffId = String(hoBody.handoff.id);

    const memberHandoffRes = await app.fetch(
      new Request(
        `http://localhost/v1/handoffs/detail?handoffId=${handoffId}`,
        { method: "GET", headers: headers(memberJwt) },
      ),
    );
    expect(memberHandoffRes.status).toBe(200);
    const memberHoBody = await memberHandoffRes.json();
    if (
      !isRecord(memberHoBody) ||
      !isRecord(memberHoBody.manifest) ||
      !Array.isArray(memberHoBody.manifest.memories)
    ) {
      throw new Error("expected manifest.memories");
    }
    expect(memberHoBody.manifest.memories).toHaveLength(2);
    expect(memberHoBody.manifest.memories[0]).toMatchObject({
      redacted: false,
      id: decisionId,
      version: 4,
    });
    expect(memberHoBody.manifest.memories[1]).toMatchObject({
      redacted: true,
      reason: "access_lost",
    });

    const memberPersRes = await app.fetch(
      new Request("http://localhost/v1/memories", {
        method: "POST",
        headers: headers(memberJwt),
        body: JSON.stringify({
          scope: "personal",
          kind: "preference",
          requestedStatus: "active",
          title: "Member private preference",
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
          sources: [],
          idempotencyKey: `acc-mp-${randomUUID()}`,
        }),
      }),
    );
    expect(memberPersRes.status).toBe(201);

    await admin`
      update public.participants
      set revoked_at = now()
      where workspace_id = ${wsId}::uuid and id = ${memberPartId}::uuid
    `;
    const remainingPers = await admin<{ readonly c: string }[]>`
      select count(*)::text as c
      from public.memory_records
      where workspace_id = ${wsId}::uuid
        and scope = 'personal'
        and owner_participant_id = ${memberPartId}::uuid
    `;
    expect(Number(remainingPers[0]?.c ?? "1")).toBe(0);
  });
});
