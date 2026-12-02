import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  authenticateBearerToken,
  authenticateHumanUser,
  authorizeWorkerOutbox,
  hashBearerToken,
  parseConversationId,
  parseIdempotencyKey,
  parseOutboxId,
  parseUserId,
  parseWorkspaceId,
  type Principal,
} from "@nech/auth";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import { checkSchemaDrift } from "../../../tooling/schema-drift";
import {
  appendMessage,
  appendMessageInTx,
  bindWorkspace,
  createPgCredentialLookupStore,
  createRlsDb,
  inspectIsolation,
  withRlsTransaction,
  type RlsDb,
} from "../src";
import { messages } from "../src/schema/workspaces";

const ADMIN_URL =
  process.env.NECH_TEST_ADMIN_DB_URL ??
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres";
const RUNTIME_URL =
  process.env.NECH_TEST_RUNTIME_DB_URL ??
  "postgresql://nech_runtime:nech_local_runtime@127.0.0.1:55322/postgres";
const REST_URL =
  process.env.NECH_TEST_REST_URL ?? "http://127.0.0.1:55321/rest/v1";
const ANON_KEY =
  process.env.NECH_TEST_ANON_KEY ??
  "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH";
const REPO_ROOT = resolve(import.meta.dir, "..", "..", "..");

function pgErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  if ("code" in error && typeof error.code === "string") return error.code;
  if (
    "cause" in error &&
    typeof error.cause === "object" &&
    error.cause !== null &&
    "code" in error.cause &&
    typeof error.cause.code === "string"
  ) {
    return error.cause.code;
  }
  return undefined;
}

async function waitForLockWaiter(
  admin: postgres.Sql,
  marker: string,
): Promise<boolean> {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    const rows = await admin<{ pid: number }[]>`
      select pid
      from pg_stat_activity
      where wait_event_type = 'Lock'
        and query like ${`%${marker}%`}
        and pid <> pg_backend_pid()`;
    if (rows.length > 0) return true;
    await Bun.sleep(5);
  }
  return false;
}

describe("pooled RLS isolation, unbound entry, revoke races, append order, audit integrity, and migration resume", () => {
  const admin = postgres(ADMIN_URL, { max: 4, prepare: false });
  const wsAId = randomUUID();
  const wsBId = randomUUID();
  const userAId = randomUUID();
  const userBId = randomUUID();
  const partAHumanId = randomUUID();
  const partAAgentId = randomUUID();
  const partBHumanId = randomUUID();
  const connAAgentId = randomUUID();
  const credAAgentId = randomUUID();
  const convAId = randomUUID();
  const convBId = randomUUID();
  const agentToken = `nech_pool_agent_${randomUUID()}`;
  let singleConnDb: RlsDb;
  let concurrentDb: RlsDb;

  beforeAll(async () => {
    singleConnDb = createRlsDb({ connectionString: RUNTIME_URL, max: 1 });
    concurrentDb = createRlsDb({ connectionString: RUNTIME_URL, max: 6 });

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsAId}::uuid, ${`pool-a-${wsAId.slice(0, 8)}`}, 'Pool WS A'),
      (${wsBId}::uuid, ${`pool-b-${wsBId.slice(0, 8)}`}, 'Pool WS B')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${partAHumanId}::uuid, ${wsAId}::uuid, 'human', 'owner', ${userAId}::uuid, 'Alice'),
      (${partAAgentId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'Agent A'),
      (${partBHumanId}::uuid, ${wsBId}::uuid, 'human', 'owner', ${userBId}::uuid, 'Bob')`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values
      (${connAAgentId}::uuid, ${wsAId}::uuid, ${partAAgentId}::uuid, 'mcp', 'chatgpt')`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values
      (${credAAgentId}::uuid, ${wsAId}::uuid, ${partAAgentId}::uuid, ${connAAgentId}::uuid, 'machine', ${hashBearerToken(agentToken)}, array['messages:send', 'messages:read'])`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${convAId}::uuid, ${wsAId}::uuid, 'public_channel'),
      (${convBId}::uuid, ${wsBId}::uuid, 'public_channel')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsAId}::uuid, ${convAId}::uuid, ${partAHumanId}::uuid, 'owner'),
      (${wsAId}::uuid, ${convAId}::uuid, ${partAAgentId}::uuid, 'member'),
      (${wsBId}::uuid, ${convBId}::uuid, ${partBHumanId}::uuid, 'owner')`;
  });

  afterAll(async () => {
    await singleConnDb.close();
    await concurrentDb.close();
    await admin.end({ timeout: 5 });
  });

  test("[control:pooled-rls-isolation] reuses one pooled backend PID across commits and rollbacks with zero claim or workspace leaks", async () => {
    const wsA = parseWorkspaceId(wsAId);
    const wsB = parseWorkspaceId(wsBId);
    const userA = parseUserId(userAId);
    const userB = parseUserId(userBId);
    expect(wsA.ok && wsB.ok && userA.ok && userB.ok).toBe(true);
    if (!wsA.ok || !wsB.ok || !userA.ok || !userB.ok) return;

    const store = createPgCredentialLookupStore(singleConnDb);
    const alice = await authenticateHumanUser(store, userA.value, wsA.value);
    const bob = await authenticateHumanUser(store, userB.value, wsB.value);
    expect(alice.ok && bob.ok).toBe(true);
    if (!alice.ok || !bob.ok) return;

    const probeA1 = await bindWorkspace(alice.value, singleConnDb);
    expect(probeA1.ok).toBe(true);
    if (!probeA1.ok) return;
    expect(inspectIsolation(probeA1.value)).toEqual({
      isolated: true,
      workspaceId: wsA.value,
      backendPid: probeA1.value.backendPid,
    });
    expect(probeA1.value.visibleWorkspaceIds).toEqual([wsAId]);

    const probeB1 = await bindWorkspace(bob.value, singleConnDb);
    expect(probeB1.ok).toBe(true);
    if (!probeB1.ok) return;
    expect(probeB1.value.backendPid).toBe(probeA1.value.backendPid);
    expect(inspectIsolation(probeB1.value)).toEqual({
      isolated: true,
      workspaceId: wsB.value,
      backendPid: probeA1.value.backendPid,
    });
    expect(probeB1.value.visibleWorkspaceIds).toEqual([wsBId]);

    const rolledBack = await withRlsTransaction<never, string>(
      singleConnDb,
      alice.value,
      async () => ({ ok: false, error: "forced-rollback" }),
    );
    expect(rolledBack).toEqual({ ok: false, error: "forced-rollback" });

    let unboundCode: string | undefined;
    try {
      await singleConnDb.client`select id from public.workspaces`;
    } catch (error) {
      unboundCode = pgErrorCode(error);
    }
    expect(unboundCode).toBe("42501");

    const probeB2 = await bindWorkspace(bob.value, singleConnDb);
    expect(probeB2.ok).toBe(true);
    if (!probeB2.ok) return;
    expect(probeB2.value.backendPid).toBe(probeA1.value.backendPid);
    expect(inspectIsolation(probeB2.value)).toEqual({
      isolated: true,
      workspaceId: wsB.value,
      backendPid: probeA1.value.backendPid,
    });

    const concurrentProbes = await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        bindWorkspace(index % 2 === 0 ? alice.value : bob.value, concurrentDb),
      ),
    );
    for (const [index, probe] of concurrentProbes.entries()) {
      expect(probe.ok).toBe(true);
      if (!probe.ok) continue;
      const expectedWs = index % 2 === 0 ? wsA.value : wsB.value;
      expect(inspectIsolation(probe.value).isolated).toBe(true);
      expect(probe.value.visibleWorkspaceIds).toEqual([expectedWs]);
    }
  });

  test("[control:unbound-db-entry] denies unbound nech_runtime queries and exposed PostgREST endpoints", async () => {
    const tables = [
      "public.workspaces",
      "public.participants",
      "public.messages",
      "public.audit_events",
      "private.credentials",
    ];
    for (const table of tables) {
      let code: string | undefined;
      try {
        await singleConnDb.client.unsafe(`select * from ${table} limit 1`);
      } catch (error) {
        code = pgErrorCode(error);
      }
      expect(code).toBe("42501");
    }

    const restWorkspaces = await fetch(`${REST_URL}/workspaces`, {
      headers: { apikey: ANON_KEY },
    });
    expect(restWorkspaces.status).toBe(401);
    const restBody = await restWorkspaces.text();
    expect(restBody).toContain("42501");

    const restMessages = await fetch(`${REST_URL}/messages`, {
      headers: { apikey: ANON_KEY },
    });
    expect(restMessages.status).toBe(401);
    expect(await restMessages.text()).toContain("42501");
  });

  test("[control:append-order-concurrency] orders concurrent appends and lets two senders share one idempotency key", async () => {
    const wsA = parseWorkspaceId(wsAId);
    const userA = parseUserId(userAId);
    const convA = parseConversationId(convAId);
    const sharedKey = parseIdempotencyKey("shared-key-between-senders");
    const aliceRetryKey = parseIdempotencyKey("alice-concurrent-retry");
    const agentKey1 = parseIdempotencyKey("agent-distinct-1");
    const agentKey2 = parseIdempotencyKey("agent-distinct-2");
    expect(
      wsA.ok &&
        userA.ok &&
        convA.ok &&
        sharedKey.ok &&
        aliceRetryKey.ok &&
        agentKey1.ok &&
        agentKey2.ok,
    ).toBe(true);
    if (
      !wsA.ok ||
      !userA.ok ||
      !convA.ok ||
      !sharedKey.ok ||
      !aliceRetryKey.ok ||
      !agentKey1.ok ||
      !agentKey2.ok
    ) {
      return;
    }

    const store = createPgCredentialLookupStore(concurrentDb);
    const alice = await authenticateHumanUser(store, userA.value, wsA.value);
    const agent = await authenticateBearerToken(store, agentToken, wsA.value);
    expect(alice.ok && agent.ok).toBe(true);
    if (!alice.ok || !agent.ok) return;

    const results = await Promise.all([
      appendMessage(concurrentDb, alice.value, {
        conversationId: convA.value,
        idempotencyKey: sharedKey.value,
        blocks: [{ type: "text", text: "Alice shared key" }],
      }),
      appendMessage(concurrentDb, agent.value, {
        conversationId: convA.value,
        idempotencyKey: sharedKey.value,
        blocks: [{ type: "text", text: "Agent shared key" }],
      }),
      appendMessage(concurrentDb, alice.value, {
        conversationId: convA.value,
        idempotencyKey: aliceRetryKey.value,
        blocks: [{ type: "text", text: "Alice retry body" }],
      }),
      appendMessage(concurrentDb, alice.value, {
        conversationId: convA.value,
        idempotencyKey: aliceRetryKey.value,
        blocks: [{ type: "text", text: "Alice retry body" }],
      }),
      appendMessage(concurrentDb, agent.value, {
        conversationId: convA.value,
        idempotencyKey: agentKey1.value,
        blocks: [{ type: "text", text: "Agent distinct 1" }],
      }),
      appendMessage(concurrentDb, agent.value, {
        conversationId: convA.value,
        idempotencyKey: agentKey2.value,
        blocks: [{ type: "text", text: "Agent distinct 2" }],
      }),
    ]);

    for (const res of results) {
      expect(res.ok).toBe(true);
    }
    const aliceShared = results[0];
    const agentShared = results[1];
    const retry1 = results[2];
    const retry2 = results[3];
    if (!aliceShared?.ok || !agentShared?.ok || !retry1?.ok || !retry2?.ok) {
      return;
    }

    expect(aliceShared.value.replayed).toBe(false);
    expect(agentShared.value.replayed).toBe(false);
    expect(aliceShared.value.id).not.toBe(agentShared.value.id);
    expect(aliceShared.value.sequence).not.toBe(agentShared.value.sequence);

    expect(retry1.value.id).toBe(retry2.value.id);
    expect(retry1.value.sequence).toBe(retry2.value.sequence);
    expect([retry1.value.replayed, retry2.value.replayed].sort()).toEqual([
      false,
      true,
    ]);

    const persisted = await admin<{ id: string; sequence: string }[]>`
      select id, sequence::text as sequence
      from public.messages
      where workspace_id = ${wsAId}::uuid and conversation_id = ${convAId}::uuid
      order by sequence asc`;
    expect(persisted.map((row) => row.sequence)).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
    ]);

    const persistedIds = persisted.map((row) => row.id);
    const [auditRow] = await admin<{ count: string }[]>`
      select count(*)::text as count
      from public.audit_events
      where workspace_id = ${wsAId}::uuid
        and entity_id = any(${persistedIds}::uuid[])`;
    expect(auditRow?.count).toBe("5");
  });

  test("[control:audit-immutability] blocks tenant and worker direct audit_events access and privileged mutation", async () => {
    const auditConvId = randomUUID();
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${auditConvId}::uuid, ${wsAId}::uuid, 'public_channel')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsAId}::uuid, ${auditConvId}::uuid, ${partAHumanId}::uuid, 'owner')`;

    const wsA = parseWorkspaceId(wsAId);
    const userA = parseUserId(userAId);
    const auditConv = parseConversationId(auditConvId);
    const auditKey = parseIdempotencyKey("audit-immutability-seed");
    expect(wsA.ok && userA.ok && auditConv.ok && auditKey.ok).toBe(true);
    if (!wsA.ok || !userA.ok || !auditConv.ok || !auditKey.ok) return;

    const store = createPgCredentialLookupStore(concurrentDb);
    const alice = await authenticateHumanUser(store, userA.value, wsA.value);
    expect(alice.ok).toBe(true);
    if (!alice.ok) return;

    const seeded = await appendMessage(concurrentDb, alice.value, {
      conversationId: auditConv.value,
      idempotencyKey: auditKey.value,
      blocks: [{ type: "text", text: "Seed message for audit check" }],
    });
    expect(seeded.ok).toBe(true);
    if (!seeded.ok) return;

    const [outboxRow] = await admin<{ id: string }[]>`
      select id
      from public.outbox_events
      where workspace_id = ${wsAId}::uuid and message_id = ${seeded.value.id}::uuid
      limit 1`;
    expect(outboxRow).toBeDefined();
    if (outboxRow === undefined) return;

    const parsedOutbox = parseOutboxId(outboxRow.id);
    expect(parsedOutbox.ok).toBe(true);
    if (!parsedOutbox.ok) return;

    const workerOutbox = await authorizeWorkerOutbox(
      store,
      wsA.value,
      parsedOutbox.value,
    );
    expect(workerOutbox.ok).toBe(true);
    if (!workerOutbox.ok) return;

    const [auditRow] = await admin<{ id: string }[]>`
      select id
      from public.audit_events
      where workspace_id = ${wsAId}::uuid and entity_id = ${seeded.value.id}::uuid
      limit 1`;
    expect(auditRow).toBeDefined();
    if (auditRow === undefined) return;

    const expectAuditDenied = async (
      principal: Principal,
      statement: ReturnType<typeof sql>,
    ): Promise<void> => {
      const outcome = await withRlsTransaction<never, string>(
        concurrentDb,
        principal,
        async (tx) => {
          try {
            await tx.execute(statement);
            return { ok: false, error: "unexpected-success" };
          } catch (error) {
            return { ok: false, error: pgErrorCode(error) ?? "unknown" };
          }
        },
      );
      expect(outcome).toEqual({ ok: false, error: "42501" });
    };

    const statements = [
      sql`set local role nech_audit_reader`,
      sql`select id from public.audit_events limit 1`,
      sql`insert into public.audit_events (workspace_id, actor_participant_id, event_type, entity_type, entity_id)
        values (${wsAId}::uuid, ${partAHumanId}::uuid, 'forged', 'message', ${seeded.value.id}::uuid)`,
      sql`update public.audit_events set event_type = 'tampered' where id = ${auditRow.id}::uuid`,
      sql`delete from public.audit_events where id = ${auditRow.id}::uuid`,
    ];

    for (const principal of [alice.value, workerOutbox.value]) {
      for (const statement of statements) {
        await expectAuditDenied(principal, statement);
      }
    }

    let adminUpdateCode: string | undefined;
    try {
      await admin`update public.audit_events set event_type = 'tampered' where id = ${auditRow.id}::uuid`;
    } catch (error) {
      adminUpdateCode = pgErrorCode(error);
    }
    expect(adminUpdateCode).toBe("42501");

    let adminDeleteCode: string | undefined;
    try {
      await admin`delete from public.audit_events where id = ${auditRow.id}::uuid`;
    } catch (error) {
      adminDeleteCode = pgErrorCode(error);
    }
    expect(adminDeleteCode).toBe("42501");
  });

  test("[control:revoke-write-race] linearizes credential, contact, connection, expiry, and membership revocation against concurrent appendMessage", async () => {
    const raceWsId = randomUUID();
    const raceUserId = randomUUID();
    const raceHumanId = randomUUID();
    const raceAgentId = randomUUID();
    const raceGuestId = randomUUID();
    const raceRevokedMemberId = randomUUID();
    const raceConnId = randomUUID();
    const raceConnRevokedId = randomUUID();
    const raceContactId = randomUUID();
    const raceCred1Id = randomUUID();
    const raceCred2Id = randomUUID();
    const raceCredGuestId = randomUUID();
    const raceCredConnRevokedId = randomUUID();
    const raceCredExpiringId = randomUUID();
    const raceConvId = randomUUID();
    const token1 = `nech_race_tok1_${randomUUID()}`;
    const token2 = `nech_race_tok2_${randomUUID()}`;
    const tokenGuest = `nech_race_guest_${randomUUID()}`;
    const tokenConnRevoked = `nech_race_conn_${randomUUID()}`;
    const tokenExpiring = `nech_race_exp_${randomUUID()}`;

    await admin`insert into public.workspaces (id, slug, name) values
      (${raceWsId}::uuid, ${`race-${raceWsId.slice(0, 8)}`}, 'Race WS')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name, revoked_at) values
      (${raceHumanId}::uuid, ${raceWsId}::uuid, 'human', 'owner', ${raceUserId}::uuid, 'Race Human', null),
      (${raceAgentId}::uuid, ${raceWsId}::uuid, 'agent', 'member', null, 'Race Agent', null),
      (${raceGuestId}::uuid, ${raceWsId}::uuid, 'external_contact', 'contact', null, 'Race Guest', null),
      (${raceRevokedMemberId}::uuid, ${raceWsId}::uuid, 'agent', 'member', null, 'Revoked Member', now())`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider, status, revoked_at) values
      (${raceConnId}::uuid, ${raceWsId}::uuid, ${raceAgentId}::uuid, 'mcp', 'grok', 'active', null),
      (${raceConnRevokedId}::uuid, ${raceWsId}::uuid, ${raceAgentId}::uuid, 'mcp', 'chatgpt', 'active', null)`;
    await admin`insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes) values
      (${raceContactId}::uuid, ${raceWsId}::uuid, ${raceGuestId}::uuid, 'race-guest@external.test', array['messages:send', 'messages:read'])`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes, expires_at) values
      (${raceCred1Id}::uuid, ${raceWsId}::uuid, ${raceAgentId}::uuid, ${raceConnId}::uuid, null, 'machine', ${hashBearerToken(token1)}, array['messages:send', 'messages:read'], null),
      (${raceCred2Id}::uuid, ${raceWsId}::uuid, ${raceAgentId}::uuid, ${raceConnId}::uuid, null, 'machine', ${hashBearerToken(token2)}, array['messages:send', 'messages:read'], null),
      (${raceCredGuestId}::uuid, ${raceWsId}::uuid, ${raceGuestId}::uuid, null, ${raceContactId}::uuid, 'external-contact', ${hashBearerToken(tokenGuest)}, array['messages:send', 'messages:read'], null),
      (${raceCredConnRevokedId}::uuid, ${raceWsId}::uuid, ${raceAgentId}::uuid, ${raceConnRevokedId}::uuid, null, 'machine', ${hashBearerToken(tokenConnRevoked)}, array['messages:send', 'messages:read'], null),
      (${raceCredExpiringId}::uuid, ${raceWsId}::uuid, ${raceAgentId}::uuid, ${raceConnId}::uuid, null, 'machine', ${hashBearerToken(tokenExpiring)}, array['messages:send', 'messages:read'], pg_catalog.clock_timestamp() + interval '150 milliseconds')`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${raceConvId}::uuid, ${raceWsId}::uuid, 'public_channel')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${raceWsId}::uuid, ${raceConvId}::uuid, ${raceHumanId}::uuid, 'owner'),
      (${raceWsId}::uuid, ${raceConvId}::uuid, ${raceAgentId}::uuid, 'member'),
      (${raceWsId}::uuid, ${raceConvId}::uuid, ${raceGuestId}::uuid, 'guest'),
      (${raceWsId}::uuid, ${raceConvId}::uuid, ${raceRevokedMemberId}::uuid, 'member')`;

    const ws = parseWorkspaceId(raceWsId);
    const user = parseUserId(raceUserId);
    const conv = parseConversationId(raceConvId);
    const key1 = parseIdempotencyKey("race-cred-loses");
    const key2 = parseIdempotencyKey("race-member-loses");
    const key3 = parseIdempotencyKey("race-write-first");
    const key4 = parseIdempotencyKey("race-after-revoke");
    const key5 = parseIdempotencyKey("race-contact-write-first");
    const key6 = parseIdempotencyKey("race-contact-after-revoke");
    const key7 = parseIdempotencyKey("race-expired-mid-tx");
    expect(
      ws.ok &&
        user.ok &&
        conv.ok &&
        key1.ok &&
        key2.ok &&
        key3.ok &&
        key4.ok &&
        key5.ok &&
        key6.ok &&
        key7.ok,
    ).toBe(true);
    if (
      !ws.ok ||
      !user.ok ||
      !conv.ok ||
      !key1.ok ||
      !key2.ok ||
      !key3.ok ||
      !key4.ok ||
      !key5.ok ||
      !key6.ok ||
      !key7.ok
    ) {
      return;
    }

    const store = createPgCredentialLookupStore(concurrentDb);
    const agent1 = await authenticateBearerToken(store, token1, ws.value);
    const agent2 = await authenticateBearerToken(store, token2, ws.value);
    const guest = await authenticateBearerToken(store, tokenGuest, ws.value);
    const connAgent = await authenticateBearerToken(
      store,
      tokenConnRevoked,
      ws.value,
    );
    const expiringAgent = await authenticateBearerToken(
      store,
      tokenExpiring,
      ws.value,
    );
    const human = await authenticateHumanUser(store, user.value, ws.value);
    expect(
      agent1.ok &&
        agent2.ok &&
        guest.ok &&
        connAgent.ok &&
        expiringAgent.ok &&
        human.ok,
    ).toBe(true);
    if (
      !agent1.ok ||
      !agent2.ok ||
      !guest.ok ||
      !connAgent.ok ||
      !expiringAgent.ok ||
      !human.ok
    ) {
      return;
    }

    let releaseCredRevoke: (() => void) | undefined;
    let credRevokeLocked: (() => void) | undefined;
    const credRevokeReady = new Promise<void>((resolveReady) => {
      credRevokeLocked = resolveReady;
    });
    const credRevokeDone = admin.begin(async (tx) => {
      await tx`update private.credentials set revoked_at = now() where id = ${raceCred1Id}::uuid`;
      credRevokeLocked?.();
      await new Promise<void>((resolveRelease) => {
        releaseCredRevoke = resolveRelease;
      });
    });
    await credRevokeReady;
    const credRacePending = appendMessage(concurrentDb, agent1.value, {
      conversationId: conv.value,
      idempotencyKey: key1.value,
      blocks: [{ type: "text", text: "Must fail after credential revoke" }],
    });
    expect(await waitForLockWaiter(admin, "lock_active_credential")).toBe(true);
    releaseCredRevoke?.();
    await credRevokeDone;
    const credRaceResult = await credRacePending;
    expect(credRaceResult).toEqual({
      ok: false,
      error: { _tag: "Forbidden", reason: "credential revoked or expired" },
    });

    const revokedRead = await withRlsTransaction<number, never>(
      concurrentDb,
      agent1.value,
      async (tx) => {
        const rows = await tx.select({ id: messages.id }).from(messages);
        return { ok: true, value: rows.length };
      },
    );
    expect(revokedRead).toEqual({ ok: true, value: 0 });

    let releaseMemberRevoke: (() => void) | undefined;
    let memberRevokeLocked: (() => void) | undefined;
    const memberRevokeReady = new Promise<void>((resolveReady) => {
      memberRevokeLocked = resolveReady;
    });
    const memberRevokeDone = admin.begin(async (tx) => {
      await tx`update public.conversation_members set revoked_at = now()
        where workspace_id = ${raceWsId}::uuid
          and conversation_id = ${raceConvId}::uuid
          and participant_id = ${raceHumanId}::uuid`;
      memberRevokeLocked?.();
      await new Promise<void>((resolveRelease) => {
        releaseMemberRevoke = resolveRelease;
      });
    });
    await memberRevokeReady;
    const memberRacePending = appendMessage(concurrentDb, human.value, {
      conversationId: conv.value,
      idempotencyKey: key2.value,
      blocks: [{ type: "text", text: "Must fail after membership revoke" }],
    });
    expect(await waitForLockWaiter(admin, "lock_active_membership")).toBe(true);
    releaseMemberRevoke?.();
    await memberRevokeDone;
    const memberRaceResult = await memberRacePending;
    expect(memberRaceResult).toEqual({
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "participant is not an active conversation member",
      },
    });

    let credRevokeFinishedDuringWrite = false;
    let credRevokeTask: Promise<void> | undefined;
    const writeFirst = await withRlsTransaction(
      concurrentDb,
      agent2.value,
      async (tx) => {
        const appended = await appendMessageInTx(tx, agent2.value, {
          conversationId: conv.value,
          idempotencyKey: key3.value,
          blocks: [{ type: "text", text: "Write acquired FOR SHARE first" }],
        });
        if (!appended.ok) return appended;
        expect(appended.value.inboxCount).toBe(1);
        credRevokeTask = (async () => {
          await admin`update private.credentials set revoked_at = now() where id = ${raceCred2Id}::uuid`;
          credRevokeFinishedDuringWrite = true;
        })();
        expect(await waitForLockWaiter(admin, "private.credentials")).toBe(
          true,
        );
        expect(credRevokeFinishedDuringWrite).toBe(false);
        return appended;
      },
    );
    expect(writeFirst.ok).toBe(true);
    if (credRevokeTask !== undefined) await credRevokeTask;
    expect(credRevokeFinishedDuringWrite).toBe(true);

    const afterRevokeWrite = await appendMessage(concurrentDb, agent2.value, {
      conversationId: conv.value,
      idempotencyKey: key4.value,
      blocks: [{ type: "text", text: "Blocked after revoke finished" }],
    });
    expect(afterRevokeWrite).toEqual({
      ok: false,
      error: { _tag: "Forbidden", reason: "credential revoked or expired" },
    });

    let contactRevokeFinishedDuringWrite = false;
    let contactRevokeTask: Promise<void> | undefined;
    const contactWriteFirst = await withRlsTransaction(
      concurrentDb,
      guest.value,
      async (tx) => {
        const appended = await appendMessageInTx(tx, guest.value, {
          conversationId: conv.value,
          idempotencyKey: key5.value,
          blocks: [{ type: "text", text: "Guest acquired FOR SHARE first" }],
        });
        if (!appended.ok) return appended;
        contactRevokeTask = (async () => {
          await admin`update public.contacts set revoked_at = now() where id = ${raceContactId}::uuid`;
          contactRevokeFinishedDuringWrite = true;
        })();
        expect(await waitForLockWaiter(admin, "public.contacts")).toBe(true);
        expect(contactRevokeFinishedDuringWrite).toBe(false);
        return appended;
      },
    );
    expect(contactWriteFirst.ok).toBe(true);
    if (contactRevokeTask !== undefined) await contactRevokeTask;
    expect(contactRevokeFinishedDuringWrite).toBe(true);

    const afterContactRevoke = await appendMessage(concurrentDb, guest.value, {
      conversationId: conv.value,
      idempotencyKey: key6.value,
      blocks: [{ type: "text", text: "Blocked after contact revoke" }],
    });
    expect(afterContactRevoke).toEqual({
      ok: false,
      error: { _tag: "Forbidden", reason: "external contact revoked" },
    });

    await admin`update public.connections set status = 'revoked', revoked_at = now() where id = ${raceConnRevokedId}::uuid`;
    expect(
      await authenticateBearerToken(store, tokenConnRevoked, ws.value),
    ).toEqual({
      ok: false,
      error: { _tag: "Unauthenticated", reason: "credential not found" },
    });
    const revokedConnRead = await withRlsTransaction<number, never>(
      concurrentDb,
      connAgent.value,
      async (tx) => {
        const rows = await tx.select({ id: messages.id }).from(messages);
        return { ok: true, value: rows.length };
      },
    );
    expect(revokedConnRead).toEqual({ ok: true, value: 0 });

    const midTxExpiry = await withRlsTransaction<
      { readonly before: number; readonly after: number },
      string
    >(concurrentDb, expiringAgent.value, async (tx) => {
      const beforeRows = await tx.select({ id: messages.id }).from(messages);
      await Bun.sleep(190);
      const afterRows = await tx.select({ id: messages.id }).from(messages);
      const expiredAppend = await appendMessageInTx(tx, expiringAgent.value, {
        conversationId: conv.value,
        idempotencyKey: key7.value,
        blocks: [{ type: "text", text: "Must fail after wall-clock expiry" }],
      });
      if (expiredAppend.ok) {
        return { ok: false, error: "expired-append-succeeded" };
      }
      expect(expiredAppend.error).toEqual({
        _tag: "Forbidden",
        reason: "credential revoked or expired",
      });
      return {
        ok: true,
        value: { before: beforeRows.length, after: afterRows.length },
      };
    });
    expect(midTxExpiry).toEqual({
      ok: true,
      value: { before: 2, after: 0 },
    });
  });

  test("[control:migration-resume-converges] rolls back mid-migration failure and converges cleanly on resume", async () => {
    const tempDbName = `nech_resume_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const migrationSql = readFileSync(
      join(
        REPO_ROOT,
        "packages",
        "supabase",
        "supabase",
        "migrations",
        "20261202000100_m1_foundation.sql",
      ),
      "utf8",
    );

    await admin.unsafe(`create database ${tempDbName}`);
    const tempUrl = ADMIN_URL.replace(/\/postgres$/, `/${tempDbName}`);
    const tempAdmin = postgres(tempUrl, {
      max: 1,
      prepare: false,
      onnotice: () => {},
    });

    try {
      await tempAdmin.unsafe("create schema if not exists extensions");
      const splitIndex = migrationSql.indexOf(
        "create table if not exists public.messages",
      );
      expect(splitIndex).toBeGreaterThan(0);
      const failingMigration = `${migrationSql.slice(0, splitIndex)}\nselect 1 / 0;\n${migrationSql.slice(splitIndex)}`;

      let failedCode: string | undefined;
      try {
        await tempAdmin.begin(async (tx) => {
          await tx.unsafe(failingMigration);
        });
      } catch (error) {
        failedCode = pgErrorCode(error);
      }
      expect(failedCode).toBe("22012");

      const partialTables = await tempAdmin<{ count: string }[]>`
        select count(*)::text as count
        from pg_tables
        where schemaname = 'public'`;
      expect(partialTables[0]?.count).toBe("0");

      await tempAdmin.begin(async (tx) => {
        await tx.unsafe(migrationSql);
      });
      await tempAdmin.begin(async (tx) => {
        await tx.unsafe(migrationSql);
      });

      const converged = await checkSchemaDrift({
        liveConnectionString: tempUrl,
      });
      expect(converged).toEqual({
        ok: true,
        value: { sqlTables: 13, drizzleTables: 12, liveChecked: true },
      });
    } finally {
      await tempAdmin.end({ timeout: 5 });
      await admin.unsafe(`drop database if exists ${tempDbName} with (force)`);
    }
  });
});
