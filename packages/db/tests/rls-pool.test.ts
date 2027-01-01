import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  authorizeWorkerOutbox,
  hashBearerToken,
  parseConversationId,
  parseIdempotencyKey,
  parseOutboxId,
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
  inspectIdleConnection,
  inspectIsolation,
  loadOutboxForWorker,
  withRlsTransaction,
  type RlsDb,
} from "../src";
import { messages } from "../src/schema/workspaces";
import { ANON_KEY, REST_URL } from "./file-store-env";
import { SUPABASE_JWT_SECRET } from "./sign-in-env";
import {
  ADMIN_URL,
  RUNTIME_URL,
  SUPABASE_WORKDIR,
  WORKER_RUNTIME_URL,
  createTestHumanJwtVerifier,
  signHumanTestJwt,
  signTestJwt,
} from "./test-env";

const jwtVerifier = createTestHumanJwtVerifier();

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
  const rawRuntime = postgres(RUNTIME_URL, { max: 1, prepare: false });
  const rawWorkerRuntime = postgres(WORKER_RUNTIME_URL, {
    max: 1,
    prepare: false,
  });
  const wsAId = randomUUID();
  const wsBId = randomUUID();
  const userAId = randomUUID();
  const userBId = randomUUID();
  const partAHumanId = randomUUID();
  const partAAgentId = randomUUID();
  const partAGuestId = randomUUID();
  const partBHumanId = randomUUID();
  const connAAgentId = randomUUID();
  const contactAGuestId = randomUUID();
  const credAAgentId = randomUUID();
  const credAGuestId = randomUUID();
  const convAId = randomUUID();
  const convPoolWorkerId = randomUUID();
  const convBId = randomUUID();
  const agentToken = `nech_pool_agent_${randomUUID()}`;
  const guestToken = `nech_pool_guest_${randomUUID()}`;
  const migratedTemplateDb = `nech_tmpl_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  let migratedTemplateReady = false;
  let singleConnDb: RlsDb;
  let workerSingleConnDb: RlsDb;
  let concurrentDb: RlsDb;

  const migrationsDir = join(SUPABASE_WORKDIR, "supabase", "migrations");
  const baseMigrations = readdirSync(migrationsDir)
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => join(migrationsDir, name));
  function loadMigrations(url: string, files: readonly string[]) {
    const loadTemplate = Bun.spawnSync(
      [
        "psql",
        "-X",
        "-q",
        "-v",
        "ON_ERROR_STOP=1",
        url,
        "-c",
        "set client_min_messages = error",
        "-c",
        "set synchronous_commit = off",
        "-c",
        "create schema if not exists extensions",
        "-c",
        "begin",
        ...files.flatMap((file) => ["-f", file]),
        "-c",
        "commit",
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    expect(loadTemplate.exitCode, loadTemplate.stderr.toString()).toBe(0);
  }
  beforeAll(async () => {
    singleConnDb = createRlsDb({ connectionString: RUNTIME_URL, max: 1 });
    workerSingleConnDb = createRlsDb({
      connectionString: WORKER_RUNTIME_URL,
      max: 1,
    });
    concurrentDb = createRlsDb({ connectionString: RUNTIME_URL, max: 6 });

    await admin.unsafe(`create database ${migratedTemplateDb}`);
    migratedTemplateReady = true;
    const templateUrl = ADMIN_URL.replace(
      /\/postgres$/,
      `/${migratedTemplateDb}`,
    );
    loadMigrations(templateUrl, baseMigrations);

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsAId}::uuid, ${`pool-a-${wsAId.slice(0, 8)}`}, 'Pool WS A'),
      (${wsBId}::uuid, ${`pool-b-${wsBId.slice(0, 8)}`}, 'Pool WS B')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${partAHumanId}::uuid, ${wsAId}::uuid, 'human', 'owner', ${userAId}::uuid, 'Alice'),
      (${partAAgentId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'Agent A'),
      (${partAGuestId}::uuid, ${wsAId}::uuid, 'external_contact', 'contact', null, 'Guest A'),
      (${partBHumanId}::uuid, ${wsBId}::uuid, 'human', 'owner', ${userBId}::uuid, 'Bob')`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values
      (${connAAgentId}::uuid, ${wsAId}::uuid, ${partAAgentId}::uuid, 'mcp', 'chatgpt')`;
    await admin`insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes) values
      (${contactAGuestId}::uuid, ${wsAId}::uuid, ${partAGuestId}::uuid, 'pool-guest@external.test', array['messages:send', 'messages:read'])`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes) values
      (${credAAgentId}::uuid, ${wsAId}::uuid, ${partAAgentId}::uuid, ${connAAgentId}::uuid, null, 'machine', ${hashBearerToken(agentToken)}, array['messages:send', 'messages:read']),
      (${credAGuestId}::uuid, ${wsAId}::uuid, ${partAGuestId}::uuid, null, ${contactAGuestId}::uuid, 'external-contact', ${hashBearerToken(guestToken)}, array['messages:send', 'messages:read'])`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${convAId}::uuid, ${wsAId}::uuid, 'public_channel'),
      (${convPoolWorkerId}::uuid, ${wsAId}::uuid, 'public_channel'),
      (${convBId}::uuid, ${wsBId}::uuid, 'public_channel')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence) values
      (${wsAId}::uuid, ${convAId}::uuid, ${partAHumanId}::uuid, 'owner', 'authorised', 0),
      (${wsAId}::uuid, ${convAId}::uuid, ${partAAgentId}::uuid, 'member', 'authorised', 0),
      (${wsAId}::uuid, ${convPoolWorkerId}::uuid, ${partAHumanId}::uuid, 'owner', 'authorised', 0),
      (${wsAId}::uuid, ${convPoolWorkerId}::uuid, ${partAGuestId}::uuid, 'guest', 'authorised', 0),
      (${wsBId}::uuid, ${convBId}::uuid, ${partBHumanId}::uuid, 'owner', 'authorised', 0)`;
  });

  afterAll(async () => {
    await singleConnDb.close();
    await workerSingleConnDb.close();
    await concurrentDb.close();
    await rawRuntime.end({ timeout: 5 });
    await rawWorkerRuntime.end({ timeout: 5 });
    if (migratedTemplateReady) {
      await admin.unsafe(
        `drop database if exists ${migratedTemplateDb} with (force)`,
      );
    }
    await admin.end({ timeout: 5 });
  });

  test("[control:pooled-rls-isolation] reuses one pooled backend PID across human, machine, external-contact, and worker roles with zero leaks", async () => {
    const wsA = parseWorkspaceId(wsAId);
    const wsB = parseWorkspaceId(wsBId);
    const convWorkerA = parseConversationId(convPoolWorkerId);
    const convWorkerB = parseConversationId(convBId);
    const workerSeedKeyA = parseIdempotencyKey("pool-worker-seed-a");
    const workerSeedKeyB = parseIdempotencyKey("pool-worker-seed-b");
    expect(
      wsA.ok &&
        wsB.ok &&
        convWorkerA.ok &&
        convWorkerB.ok &&
        workerSeedKeyA.ok &&
        workerSeedKeyB.ok,
    ).toBe(true);
    if (
      !wsA.ok ||
      !wsB.ok ||
      !convWorkerA.ok ||
      !convWorkerB.ok ||
      !workerSeedKeyA.ok ||
      !workerSeedKeyB.ok
    ) {
      return;
    }

    const emptyClaims = {
      workspaceId: null,
      principalKind: null,
      participantId: null,
      userId: null,
      credentialId: null,
      connectionId: null,
      contactId: null,
      outboxId: null,
      requestId: null,
      artefactVersionId: null,
      handoffExportId: null,
      knowledgeRequestId: null,
      adapterDeliveryId: null,
      heldWakeId: null,
      approvalId: null,
      authMode: null,
    };
    const expectCleanIdle = async (
      dbHandle: RlsDb,
      expectedPid: number,
      expectedUser: string,
    ): Promise<void> => {
      const idle = await inspectIdleConnection(dbHandle);
      expect(idle).toEqual({
        ok: true,
        value: {
          backendPid: expectedPid,
          currentUser: expectedUser,
          claims: emptyClaims,
          unboundWorkspaceReadErrorCode: "42501",
        },
      });
    };

    const store = createPgCredentialLookupStore(singleConnDb);
    const alice = await authenticateHumanJwt(
      jwtVerifier,
      store,
      signHumanTestJwt(userAId),
      wsA.value,
    );
    const bob = await authenticateHumanJwt(
      jwtVerifier,
      store,
      signHumanTestJwt(userBId),
      wsB.value,
    );
    const agent = await authenticateBearerToken(store, agentToken, wsA.value);
    const guest = await authenticateBearerToken(store, guestToken, wsA.value);
    expect(alice.ok && bob.ok && agent.ok && guest.ok).toBe(true);
    if (!alice.ok || !bob.ok || !agent.ok || !guest.ok) return;

    const seededForWorkerA = await appendMessage(singleConnDb, guest.value, {
      conversationId: convWorkerA.value,
      idempotencyKey: workerSeedKeyA.value,
      blocks: [{ type: "text", text: "Seed A for pooled worker check" }],
    });
    const seededForWorkerB = await appendMessage(singleConnDb, bob.value, {
      conversationId: convWorkerB.value,
      idempotencyKey: workerSeedKeyB.value,
      blocks: [{ type: "text", text: "Seed B for pooled worker check" }],
    });
    expect(seededForWorkerA.ok && seededForWorkerB.ok).toBe(true);
    if (!seededForWorkerA.ok || !seededForWorkerB.ok) {
      return;
    }
    expect(seededForWorkerA.value.outboxId).toBeDefined();
    expect(seededForWorkerB.value.outboxId).toBeDefined();
    if (
      seededForWorkerA.value.outboxId === undefined ||
      seededForWorkerB.value.outboxId === undefined
    ) {
      return;
    }

    const workerStore = createPgCredentialLookupStore(workerSingleConnDb);
    const workerA = await authorizeWorkerOutbox(
      workerStore,
      wsA.value,
      seededForWorkerA.value.outboxId,
    );
    const workerB = await authorizeWorkerOutbox(
      workerStore,
      wsB.value,
      seededForWorkerB.value.outboxId,
    );
    expect(workerA.ok && workerB.ok).toBe(true);
    if (!workerA.ok || !workerB.ok) return;

    const probeA1 = await bindWorkspace(alice.value, singleConnDb);
    expect(probeA1.ok).toBe(true);
    if (!probeA1.ok) return;
    const sharedPid = probeA1.value.backendPid;
    expect(inspectIsolation(probeA1.value)).toEqual({
      isolated: true,
      workspaceId: wsA.value,
      backendPid: sharedPid,
    });
    expect(probeA1.value.visibleWorkspaceIds).toEqual([wsAId]);
    await expectCleanIdle(singleConnDb, sharedPid, "nech_runtime");

    const probeMachine = await bindWorkspace(agent.value, singleConnDb);
    expect(probeMachine.ok).toBe(true);
    if (!probeMachine.ok) return;
    expect(probeMachine.value.backendPid).toBe(sharedPid);
    expect(probeMachine.value.visibleWorkspaceIds).toEqual([wsAId]);
    await expectCleanIdle(singleConnDb, sharedPid, "nech_runtime");

    const probeGuest = await bindWorkspace(guest.value, singleConnDb);
    expect(probeGuest.ok).toBe(true);
    if (!probeGuest.ok) return;
    expect(probeGuest.value.backendPid).toBe(sharedPid);
    expect(probeGuest.value.visibleWorkspaceIds).toEqual([wsAId]);
    await expectCleanIdle(singleConnDb, sharedPid, "nech_runtime");

    const probeWorkerA = await bindWorkspace(workerA.value, workerSingleConnDb);
    expect(probeWorkerA.ok).toBe(true);
    if (!probeWorkerA.ok) return;
    const workerPid = probeWorkerA.value.backendPid;
    expect(probeWorkerA.value.role).toBe("nech_worker");
    expect(probeWorkerA.value.activePrincipal).toBe(true);
    expect(probeWorkerA.value.visibleWorkspaceIds).toEqual([wsAId]);
    expect(inspectIsolation(probeWorkerA.value)).toEqual({
      isolated: true,
      workspaceId: wsA.value,
      backendPid: workerPid,
    });
    await expectCleanIdle(workerSingleConnDb, workerPid, "nech_worker_runtime");

    const probeWorkerB = await bindWorkspace(workerB.value, workerSingleConnDb);
    expect(probeWorkerB.ok).toBe(true);
    if (!probeWorkerB.ok) return;
    expect(probeWorkerB.value.backendPid).toBe(workerPid);
    expect(probeWorkerB.value.role).toBe("nech_worker");
    expect(probeWorkerB.value.activePrincipal).toBe(true);
    expect(probeWorkerB.value.visibleWorkspaceIds).toEqual([wsBId]);
    expect(inspectIsolation(probeWorkerB.value)).toEqual({
      isolated: true,
      workspaceId: wsB.value,
      backendPid: workerPid,
    });
    await expectCleanIdle(workerSingleConnDb, workerPid, "nech_worker_runtime");

    const workerRolledBack = await withRlsTransaction<never, string>(
      workerSingleConnDb,
      workerA.value,
      async () => ({ ok: false, error: "forced-worker-rollback" }),
    );
    expect(workerRolledBack).toEqual({
      ok: false,
      error: "forced-worker-rollback",
    });
    await expectCleanIdle(workerSingleConnDb, workerPid, "nech_worker_runtime");

    const workerLoaded = await loadOutboxForWorker(
      workerSingleConnDb,
      workerA.value,
    );
    expect(workerLoaded.ok).toBe(true);
    if (workerLoaded.ok) {
      expect(workerLoaded.value.messageId).toBe(seededForWorkerA.value.id);
    }

    const probeB1 = await bindWorkspace(bob.value, singleConnDb);
    expect(probeB1.ok).toBe(true);
    if (!probeB1.ok) return;
    expect(probeB1.value.backendPid).toBe(sharedPid);
    expect(inspectIsolation(probeB1.value)).toEqual({
      isolated: true,
      workspaceId: wsB.value,
      backendPid: sharedPid,
    });
    expect(probeB1.value.visibleWorkspaceIds).toEqual([wsBId]);

    const rolledBack = await withRlsTransaction<never, string>(
      singleConnDb,
      alice.value,
      async () => ({ ok: false, error: "forced-rollback" }),
    );
    expect(rolledBack).toEqual({ ok: false, error: "forced-rollback" });
    await expectCleanIdle(singleConnDb, sharedPid, "nech_runtime");

    const forgedHandle = await withRlsTransaction<string, never>(
      { close: async () => {} },
      alice.value,
      async () => ({ ok: true, value: "unreachable" }),
    );
    expect(forgedHandle).toEqual({
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "unrecognized database handle rejected at boundary",
      },
    });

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

    const preparedCount = await withRlsTransaction<number, never>(
      singleConnDb,
      alice.value,
      async (tx) => {
        const rows = await tx.execute(
          sql`select count(*)::integer as count from pg_prepared_statements`,
        );
        const first = rows[0];
        const count =
          typeof first === "object" &&
          first !== null &&
          "count" in first &&
          typeof first.count === "number"
            ? first.count
            : -1;
        return { ok: true, value: count };
      },
    );
    expect(preparedCount).toEqual({ ok: true, value: 0 });
  });

  test("[control:unbound-db-entry] denies unbound nech_runtime reads and writes and exposed PostgREST anon and authenticated reads and writes", async () => {
    const unboundStatements = [
      "select * from public.workspaces limit 1",
      "select * from public.participants limit 1",
      "select * from public.messages limit 1",
      "select * from public.audit_events limit 1",
      "select * from private.credentials limit 1",
      `insert into public.workspaces (id, slug, name) values ('${randomUUID()}'::uuid, 'unbound-ws', 'Unbound')`,
      `update public.workspaces set name = 'Tampered' where id = '${wsAId}'::uuid`,
      `delete from public.workspaces where id = '${wsAId}'::uuid`,
      `insert into public.messages (workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks) values ('${wsAId}'::uuid, '${convAId}'::uuid, '${partAHumanId}'::uuid, 999, 'unbound-msg', 'h', '[]'::jsonb)`,
      `set role nech_worker`,
      `set role nech_audit_reader`,
      `set role nech_auth_helper`,
      `set role nech_audit_writer`,
      `select * from private.lookup_outbox_for_worker('${wsAId}'::uuid, '${randomUUID()}'::uuid)`,
    ];
    for (const statement of unboundStatements) {
      let code: string | undefined;
      try {
        await rawRuntime.unsafe(statement);
      } catch (error) {
        code = pgErrorCode(error);
      }
      expect(code).toBe("42501");
    }

    const unboundWorkerStatements = [
      "select * from public.workspaces limit 1",
      "select * from public.messages limit 1",
      "select * from public.outbox_events limit 1",
      "select * from public.deliveries limit 1",
      "select * from public.audit_events limit 1",
      "select * from private.credentials limit 1",
      `set role nech_tenant`,
      `set role nech_audit_reader`,
      `set role nech_auth_helper`,
      `set role nech_audit_writer`,
      `select * from private.lookup_credential('any_hash')`,
      `select * from private.lookup_human_participant('${userAId}'::uuid, '${wsAId}'::uuid)`,
      `select * from private.list_human_workspaces('${userAId}'::uuid)`,
    ];
    for (const statement of unboundWorkerStatements) {
      let code: string | undefined;
      try {
        await rawWorkerRuntime.unsafe(statement);
      } catch (error) {
        code = pgErrorCode(error);
      }
      expect(code).toBe("42501");
    }

    const wsA = parseWorkspaceId(wsAId);
    expect(wsA.ok).toBe(true);
    if (wsA.ok) {
      const apiStore = createPgCredentialLookupStore(singleConnDb);
      const aliceAuth = await authenticateHumanJwt(
        jwtVerifier,
        apiStore,
        signHumanTestJwt(userAId),
        wsA.value,
      );
      expect(aliceAuth.ok).toBe(true);
      if (aliceAuth.ok) {
        const tenantOnWorkerPool = await withRlsTransaction<string, never>(
          workerSingleConnDb,
          aliceAuth.value,
          async () => ({ ok: true, value: "unreachable" }),
        );
        expect(tenantOnWorkerPool.ok).toBe(false);
      }
    }

    const supabaseJwtSecret = SUPABASE_JWT_SECRET;
    const nowSec = Math.floor(Date.now() / 1000);
    const authenticatedJwt = signTestJwt(
      {
        iss: "supabase-demo",
        role: "authenticated",
        aud: "authenticated",
        sub: userAId,
        iat: nowSec,
        exp: nowSec + 3600,
      },
      supabaseJwtSecret,
    );

    const headerSets: readonly Readonly<Record<string, string>>[] = [
      { apikey: ANON_KEY, "content-type": "application/json" },
      {
        apikey: ANON_KEY,
        authorization: `Bearer ${authenticatedJwt}`,
        "content-type": "application/json",
      },
    ];

    const restProbes: readonly {
      readonly method: "GET" | "POST" | "PATCH" | "DELETE";
      readonly path: string;
      readonly body?: string;
    }[] = [
      { method: "GET", path: "/workspaces" },
      { method: "GET", path: "/messages" },
      { method: "GET", path: "/audit_events" },
      {
        method: "POST",
        path: "/workspaces",
        body: JSON.stringify({ slug: "rest-forged", name: "Rest Forged" }),
      },
      {
        method: "POST",
        path: "/messages",
        body: JSON.stringify({
          workspace_id: wsAId,
          conversation_id: convAId,
          sender_participant_id: partAHumanId,
          sequence: 998,
          idempotency_key: "rest-forged",
          payload_hash: "h",
          blocks: [],
        }),
      },
      {
        method: "PATCH",
        path: `/workspaces?id=eq.${wsAId}`,
        body: JSON.stringify({ name: "Rest Tampered" }),
      },
      {
        method: "DELETE",
        path: `/workspaces?id=eq.${wsAId}`,
      },
    ];

    for (const headers of headerSets) {
      for (const probe of restProbes) {
        const response = await fetch(`${REST_URL}${probe.path}`, {
          method: probe.method,
          headers,
          ...(probe.body !== undefined ? { body: probe.body } : {}),
        });
        expect([401, 403]).toContain(response.status);
        expect(await response.text()).toContain("42501");
      }
    }
  });

  test("[control:append-order-concurrency] orders concurrent appends and lets two senders share one idempotency key", async () => {
    const wsA = parseWorkspaceId(wsAId);
    const convA = parseConversationId(convAId);
    const sharedKey = parseIdempotencyKey("shared-key-between-senders");
    const aliceRetryKey = parseIdempotencyKey("alice-concurrent-retry");
    const agentKey1 = parseIdempotencyKey("agent-distinct-1");
    const agentKey2 = parseIdempotencyKey("agent-distinct-2");
    expect(
      wsA.ok &&
        convA.ok &&
        sharedKey.ok &&
        aliceRetryKey.ok &&
        agentKey1.ok &&
        agentKey2.ok,
    ).toBe(true);
    if (
      !wsA.ok ||
      !convA.ok ||
      !sharedKey.ok ||
      !aliceRetryKey.ok ||
      !agentKey1.ok ||
      !agentKey2.ok
    ) {
      return;
    }

    const store = createPgCredentialLookupStore(concurrentDb);
    const alice = await authenticateHumanJwt(
      jwtVerifier,
      store,
      signHumanTestJwt(userAId),
      wsA.value,
    );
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
    const auditConv = parseConversationId(auditConvId);
    const auditKey = parseIdempotencyKey("audit-immutability-seed");
    expect(wsA.ok && auditConv.ok && auditKey.ok).toBe(true);
    if (!wsA.ok || !auditConv.ok || !auditKey.ok) return;

    const store = createPgCredentialLookupStore(concurrentDb);
    const alice = await authenticateHumanJwt(
      jwtVerifier,
      store,
      signHumanTestJwt(userAId),
      wsA.value,
    );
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

    const workerStore = createPgCredentialLookupStore(workerSingleConnDb);
    const workerOutbox = await authorizeWorkerOutbox(
      workerStore,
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
      dbHandle: RlsDb,
      principal: Principal,
      statement: ReturnType<typeof sql>,
    ): Promise<void> => {
      const outcome = await withRlsTransaction<never, string>(
        dbHandle,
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

    for (const [dbHandle, principal] of [
      [concurrentDb, alice.value],
      [workerSingleConnDb, workerOutbox.value],
    ] as const) {
      for (const statement of statements) {
        await expectAuditDenied(dbHandle, principal, statement);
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
      (${raceCredExpiringId}::uuid, ${raceWsId}::uuid, ${raceAgentId}::uuid, ${raceConnId}::uuid, null, 'machine', ${hashBearerToken(tokenExpiring)}, array['messages:send', 'messages:read'], pg_catalog.clock_timestamp() + interval '10 seconds')`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${raceConvId}::uuid, ${raceWsId}::uuid, 'public_channel')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence) values
      (${raceWsId}::uuid, ${raceConvId}::uuid, ${raceHumanId}::uuid, 'owner', 'authorised', 0),
      (${raceWsId}::uuid, ${raceConvId}::uuid, ${raceAgentId}::uuid, 'member', 'authorised', 0),
      (${raceWsId}::uuid, ${raceConvId}::uuid, ${raceGuestId}::uuid, 'guest', 'authorised', 0),
      (${raceWsId}::uuid, ${raceConvId}::uuid, ${raceRevokedMemberId}::uuid, 'member', 'authorised', 0)`;

    const ws = parseWorkspaceId(raceWsId);
    const conv = parseConversationId(raceConvId);
    const keySeed = parseIdempotencyKey("race-seed-before-revoke");
    const key1 = parseIdempotencyKey("race-cred-loses");
    const key2 = parseIdempotencyKey("race-member-loses");
    const key3 = parseIdempotencyKey("race-write-first");
    const key4 = parseIdempotencyKey("race-after-revoke");
    const key5 = parseIdempotencyKey("race-contact-write-first");
    const key6 = parseIdempotencyKey("race-contact-after-revoke");
    const key7 = parseIdempotencyKey("race-expired-mid-tx");
    expect(
      ws.ok &&
        conv.ok &&
        keySeed.ok &&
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
      !conv.ok ||
      !keySeed.ok ||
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
    const human = await authenticateHumanJwt(
      jwtVerifier,
      store,
      signHumanTestJwt(raceUserId),
      ws.value,
    );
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

    const readVisibleMessageIds = async (
      principal: Principal,
    ): Promise<readonly string[]> => {
      const outcome = await withRlsTransaction<readonly string[], never>(
        concurrentDb,
        principal,
        async (tx) => {
          const rows = await tx.select({ id: messages.id }).from(messages);
          return { ok: true, value: rows.map((row) => row.id) };
        },
      );
      expect(outcome.ok).toBe(true);
      return outcome.ok ? outcome.value : [];
    };

    const seededRaceMessage = await appendMessage(concurrentDb, agent2.value, {
      conversationId: conv.value,
      idempotencyKey: keySeed.value,
      blocks: [{ type: "text", text: "Seeded message before revoke races" }],
    });
    expect(seededRaceMessage.ok).toBe(true);
    if (!seededRaceMessage.ok) return;

    expect(await readVisibleMessageIds(agent1.value)).toEqual([
      seededRaceMessage.value.id,
    ]);
    expect(await readVisibleMessageIds(human.value)).toEqual([
      seededRaceMessage.value.id,
    ]);
    expect(await readVisibleMessageIds(connAgent.value)).toEqual([
      seededRaceMessage.value.id,
    ]);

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
    expect(await waitForLockWaiter(admin, "append_message_in_tx")).toBe(true);
    releaseCredRevoke?.();
    await credRevokeDone;
    const credRaceResult = await credRacePending;
    expect(credRaceResult).toEqual({
      ok: false,
      error: { _tag: "Forbidden", reason: "credential revoked or expired" },
    });

    expect(await readVisibleMessageIds(agent1.value)).toEqual([]);
    expect(await readVisibleMessageIds(agent2.value)).toEqual([
      seededRaceMessage.value.id,
    ]);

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
    expect(await waitForLockWaiter(admin, "append_message_in_tx")).toBe(true);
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
    expect(await readVisibleMessageIds(human.value)).toEqual([]);
    expect(await readVisibleMessageIds(agent2.value)).toEqual([
      seededRaceMessage.value.id,
    ]);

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
      await admin`update private.credentials
        set expires_at = pg_catalog.clock_timestamp()
        where id = ${raceCredExpiringId}::uuid`;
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
      value: { before: 3, after: 0 },
    });
  });

  test("fresh migrations converge with zero live drift", async () => {
    const converged = await checkSchemaDrift({
      liveConnectionString: ADMIN_URL.replace(
        /\/postgres$/,
        `/${migratedTemplateDb}`,
      ),
    });
    expect(converged).toEqual({
      ok: true,
      value: { sqlTables: 84, drizzleTables: 52, liveChecked: true },
    });
  });

  describe("migration reapplication", () => {
    const tempDbName = `nech_reapply_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const tempUrl = ADMIN_URL.replace(/\/postgres$/, `/${tempDbName}`);
    const b20MigrationPath = join(
      migrationsDir,
      "20261218000100_b20_adapters.sql",
    );
    beforeAll(async () => {
      await admin.unsafe(`create database ${tempDbName}`);
      loadMigrations(
        tempUrl,
        baseMigrations.filter((file) => file < b20MigrationPath),
      );
    });
    afterAll(async () => {
      await admin.unsafe(`drop database if exists ${tempDbName} with (force)`);
    });
    test("[control:b15-drift-pins] B15, B17, B19, and B20 reapplications converge with zero live drift", async () => {
      const b15MigrationPath = join(
        migrationsDir,
        "20261215000100_b15_memory.sql",
      );
      const b17MigrationPath = join(
        migrationsDir,
        "20261216000100_b17_external_agent_connect.sql",
      );
      const b19MigrationPath = join(
        migrationsDir,
        "20261217000100_b19_governance_and_approvals.sql",
      );
      const billingPath = join(migrationsDir, "20261219000100_b22_billing.sql");
      const reapplyFiles = [
        b19MigrationPath,
        b15MigrationPath,
        b17MigrationPath,
        b19MigrationPath,
        b20MigrationPath,
        b20MigrationPath,
        billingPath,
        billingPath,
        join(migrationsDir, "20261220000100_b23_compliance.sql"),
        join(migrationsDir, "20261220000100_b23_compliance.sql"),
        join(migrationsDir, "20261221000100_mcp_events.sql"),
        join(migrationsDir, "20261221000100_mcp_events.sql"),
        join(migrationsDir, "20261222000100_agent_oversight.sql"),
        join(migrationsDir, "20261222000100_agent_oversight.sql"),
        join(
          migrationsDir,
          "20261223000100_member_multi_transport_and_agent_onboarding.sql",
        ),
        join(
          migrationsDir,
          "20261223000100_member_multi_transport_and_agent_onboarding.sql",
        ),
        join(migrationsDir, "20261224000100_shareable_webmcp_links.sql"),
        join(migrationsDir, "20261224000100_shareable_webmcp_links.sql"),
        join(migrationsDir, "20261225000100_agent_nicknames.sql"),
        join(migrationsDir, "20261225000100_agent_nicknames.sql"),
        join(migrationsDir, "20261226000100_mcp_connection_metadata.sql"),
        join(migrationsDir, "20261226000100_mcp_connection_metadata.sql"),
        join(
          migrationsDir,
          "20261226000200_mcp_connection_metadata_validate.sql",
        ),
        join(
          migrationsDir,
          "20261226000200_mcp_connection_metadata_validate.sql",
        ),
        join(migrationsDir, "20261227000100_oauth_cimd.sql"),
        join(migrationsDir, "20261227000100_oauth_cimd.sql"),
        join(migrationsDir, "20261227000200_oauth_cimd_validate.sql"),
        join(migrationsDir, "20261227000200_oauth_cimd_validate.sql"),
        join(migrationsDir, "20261228000100_workspace_identity.sql"),
        join(migrationsDir, "20261228000100_workspace_identity.sql"),
        join(migrationsDir, "20261229000100_message_sender_harness.sql"),
        join(migrationsDir, "20261229000100_message_sender_harness.sql"),
        join(
          migrationsDir,
          "20261229000200_message_sender_harness_validate.sql",
        ),
        join(
          migrationsDir,
          "20261229000200_message_sender_harness_validate.sql",
        ),
        join(
          migrationsDir,
          "20261230000100_chat_experience_and_connection_provider.sql",
        ),
        join(
          migrationsDir,
          "20261230000100_chat_experience_and_connection_provider.sql",
        ),
        join(migrationsDir, "20261231000100_client_approvals.sql"),
        join(migrationsDir, "20261231000100_client_approvals.sql"),
        join(migrationsDir, "20270101000100_agent_owner_access.sql"),
        join(migrationsDir, "20270101000100_agent_owner_access.sql"),
        join(migrationsDir, "20270102000100_owner_exports.sql"),
        join(migrationsDir, "20270102000100_owner_exports.sql"),
        join(migrationsDir, "20270103000100_agent_owner_change.sql"),
        join(migrationsDir, "20270103000100_agent_owner_change.sql"),
        join(migrationsDir, "20270104000100_channel_policy.sql"),
        join(migrationsDir, "20270104000100_channel_policy.sql"),
        join(migrationsDir, "20270105000100_guest_token_managers.sql"),
        join(migrationsDir, "20270105000100_guest_token_managers.sql"),
        join(migrationsDir, "20270106000100_event_subscription_access.sql"),
        join(migrationsDir, "20270106000100_event_subscription_access.sql"),
        join(migrationsDir, "20270107000100_adapter_account.sql"),
        join(migrationsDir, "20270107000100_adapter_account.sql"),
        join(migrationsDir, "20270108000100_message_read_rule.sql"),
        join(migrationsDir, "20270108000100_message_read_rule.sql"),
        join(migrationsDir, "20270109000100_message_read_one_call.sql"),
        join(migrationsDir, "20270109000100_message_read_one_call.sql"),
        join(migrationsDir, "20270110000100_agent_topics.sql"),
        join(migrationsDir, "20270110000100_agent_topics.sql"),
        join(migrationsDir, "20270111000100_temporary_objects.sql"),
        join(migrationsDir, "20270111000100_temporary_objects.sql"),
        join(migrationsDir, "20270112000100_work_read_rule_requests.sql"),
        join(migrationsDir, "20270112000100_work_read_rule_requests.sql"),
        join(
          migrationsDir,
          "20270112000200_work_read_rule_request_transitions.sql",
        ),
        join(
          migrationsDir,
          "20270112000200_work_read_rule_request_transitions.sql",
        ),
        join(migrationsDir, "20270112000300_work_read_rule_handoffs.sql"),
        join(migrationsDir, "20270112000300_work_read_rule_handoffs.sql"),
        join(migrationsDir, "20270115000100_artefact_picture_shape.sql"),
        join(migrationsDir, "20270115000100_artefact_picture_shape.sql"),
        join(
          migrationsDir,
          "20270115000200_artefact_picture_shape_validate.sql",
        ),
        join(
          migrationsDir,
          "20270115000200_artefact_picture_shape_validate.sql",
        ),
        join(migrationsDir, "20270115000300_conversation_read_rule.sql"),
        join(migrationsDir, "20270115000300_conversation_read_rule.sql"),
        join(migrationsDir, "20270115000400_channel_read_rule.sql"),
        join(migrationsDir, "20270115000400_channel_read_rule.sql"),
        join(migrationsDir, "20270115000500_conversation_member_read_rule.sql"),
        join(migrationsDir, "20270115000500_conversation_member_read_rule.sql"),
        join(migrationsDir, "20270116000100_pending_answers.sql"),
        join(migrationsDir, "20270116000100_pending_answers.sql"),
        join(migrationsDir, "20270117000100_pending_messages.sql"),
        join(migrationsDir, "20270117000100_pending_messages.sql"),
        join(migrationsDir, "20270117000200_held_texts.sql"),
        join(migrationsDir, "20270117000200_held_texts.sql"),
        join(migrationsDir, "20270117000300_message_files.sql"),
        join(migrationsDir, "20270117000300_message_files.sql"),
        join(migrationsDir, "20270118000100_kept_answers.sql"),
        join(migrationsDir, "20270118000100_kept_answers.sql"),
        join(migrationsDir, "20270118000200_kept_answers_validate.sql"),
        join(migrationsDir, "20270118000200_kept_answers_validate.sql"),
        join(migrationsDir, "20270118000300_guest_file_versions.sql"),
        join(migrationsDir, "20270118000300_guest_file_versions.sql"),
        join(migrationsDir, "20270118000350_held_files.sql"),
        join(migrationsDir, "20270118000350_held_files.sql"),
        join(migrationsDir, "20270118000400_reply_answers.sql"),
        join(migrationsDir, "20270118000400_reply_answers.sql"),
        ...["first", "again"].flatMap(() =>
          readdirSync(migrationsDir)
            .filter((file) => /_upload_addresses(_validate)?\.sql$/.test(file))
            .sort()
            .map((file) => join(migrationsDir, file)),
        ),
        join(migrationsDir, "20270118000450_held_message_extras.sql"),
        join(migrationsDir, "20270118000450_held_message_extras.sql"),
        join(migrationsDir, "20270118000500_text_after_question.sql"),
        join(migrationsDir, "20270118000500_text_after_question.sql"),
        join(migrationsDir, "20270127000100_app_uploads.sql"),
        join(migrationsDir, "20270127000100_app_uploads.sql"),
        join(migrationsDir, "20270128000100_guest_leaves.sql"),
        join(migrationsDir, "20270128000100_guest_leaves.sql"),
        join(migrationsDir, "20270129000100_redacted_facts.sql"),
        join(migrationsDir, "20270129000100_redacted_facts.sql"),
        join(migrationsDir, "20270130000100_card_of_two_questions.sql"),
        join(migrationsDir, "20270130000100_card_of_two_questions.sql"),
        join(migrationsDir, "20270131000100_memory_read_rule.sql"),
        join(migrationsDir, "20270131000100_memory_read_rule.sql"),
        join(migrationsDir, "20270131000200_question_read_rule.sql"),
        join(migrationsDir, "20270131000200_question_read_rule.sql"),
        join(migrationsDir, "20270131000300_answer_read_rule.sql"),
        join(migrationsDir, "20270131000300_answer_read_rule.sql"),
        join(migrationsDir, "20270131000400_facts_in_one_statement.sql"),
        join(migrationsDir, "20270131000400_facts_in_one_statement.sql"),
        join(migrationsDir, "20270201000100_mcp_event_filters.sql"),
        join(migrationsDir, "20270201000100_mcp_event_filters.sql"),
        join(migrationsDir, "20270201000200_mcp_event_filters_validate.sql"),
        join(migrationsDir, "20270201000200_mcp_event_filters_validate.sql"),
        join(migrationsDir, "20270202000100_message_reactions.sql"),
        join(migrationsDir, "20270202000100_message_reactions.sql"),
        join(migrationsDir, "20270203000100_thread_labels.sql"),
        join(migrationsDir, "20270203000100_thread_labels.sql"),
        join(migrationsDir, "20270204000100_request_dags.sql"),
        join(migrationsDir, "20270204000100_request_dags.sql"),
        join(migrationsDir, "20270204000200_request_dags_validate.sql"),
        join(migrationsDir, "20270204000200_request_dags_validate.sql"),
        join(migrationsDir, "20270205000100_thread_inbox_preferences.sql"),
        join(migrationsDir, "20270205000100_thread_inbox_preferences.sql"),
        join(migrationsDir, "20270206000100_scheduled_messages.sql"),
        join(migrationsDir, "20270206000100_scheduled_messages.sql"),
        join(migrationsDir, "20270207000100_sandbox_tokens.sql"),
        join(migrationsDir, "20270207000100_sandbox_tokens.sql"),
        join(migrationsDir, "20270207000200_sandbox_tokens_validate.sql"),
        join(migrationsDir, "20270207000200_sandbox_tokens_validate.sql"),
        join(migrationsDir, "20270208000100_structured_data_blocks.sql"),
        join(migrationsDir, "20270208000100_structured_data_blocks.sql"),
        join(
          migrationsDir,
          "20270208000200_structured_data_blocks_validate.sql",
        ),
        join(
          migrationsDir,
          "20270208000200_structured_data_blocks_validate.sql",
        ),
        join(migrationsDir, "20270209000100_channel_group_paths.sql"),
        join(migrationsDir, "20270209000100_channel_group_paths.sql"),
        join(migrationsDir, "20270209000200_channel_group_paths_validate.sql"),
        join(migrationsDir, "20270209000200_channel_group_paths_validate.sql"),
        join(migrationsDir, "20270210000100_channel_sync.sql"),
        join(migrationsDir, "20270210000100_channel_sync.sql"),
        join(migrationsDir, "20270210000200_channel_sync_validate.sql"),
        join(migrationsDir, "20270210000200_channel_sync_validate.sql"),
      ];
      const reapply = Bun.spawnSync(
        [
          "psql",
          "-X",
          "-q",
          "-v",
          "ON_ERROR_STOP=1",
          tempUrl,
          "-c",
          "set client_min_messages = error",
          ...reapplyFiles.flatMap((file) => [
            "-c",
            "begin",
            "-f",
            file,
            "-c",
            "commit",
          ]),
        ],
        { stdout: "pipe", stderr: "pipe" },
      );
      expect(reapply.exitCode, reapply.stderr.toString()).toBe(0);

      const afterReapply = await checkSchemaDrift({
        liveConnectionString: tempUrl,
      });
      expect(afterReapply).toEqual({
        ok: true,
        value: { sqlTables: 84, drizzleTables: 52, liveChecked: true },
      });
    });
  });

  test("[control:workspace-discovery-drift] detects live policy, grant, function, trigger, and constraint drift", async () => {
    const tempDbName = `nech_drift_${randomUUID().replace(/-/g, "").slice(0, 12)}`;

    await admin.unsafe(
      `create database ${tempDbName} template ${migratedTemplateDb}`,
    );
    await admin.unsafe(
      `revoke temporary on database ${tempDbName} from public`,
    );
    const tempUrl = ADMIN_URL.replace(/\/postgres$/, `/${tempDbName}`);
    const tempAdmin = postgres(tempUrl, {
      max: 1,
      prepare: false,
      onnotice: () => {},
    });

    try {
      await tempAdmin.unsafe(
        "alter policy messages_select_member on public.messages using (true)",
      );
      const weakenedPredicate = await checkSchemaDrift({
        liveConnectionString: tempUrl,
      });
      expect(weakenedPredicate.ok).toBe(false);
      if (!weakenedPredicate.ok) {
        expect(
          weakenedPredicate.error.some((msg) =>
            msg.includes("public.messages.messages_select_member USING"),
          ),
        ).toBe(true);
      }

      await tempAdmin.unsafe(
        "alter policy messages_select_member on public.messages using (private.is_conversation_member(workspace_id, conversation_id) and private.has_scope('messages:read'))",
      );
      await tempAdmin.unsafe(
        "create policy backdoor_messages_select on public.messages for select to nech_tenant using (true)",
      );
      const backdoorPolicy = await checkSchemaDrift({
        liveConnectionString: tempUrl,
      });
      expect(backdoorPolicy.ok).toBe(false);
      if (!backdoorPolicy.ok) {
        expect(backdoorPolicy.error).toContain(
          "unexpected live RLS policy public.messages.backdoor_messages_select",
        );
      }

      await tempAdmin.unsafe(
        "drop policy backdoor_messages_select on public.messages",
      );
      await tempAdmin.unsafe(
        "grant select on table public.messages to nech_auth_helper",
      );
      const widenedGrant = await checkSchemaDrift({
        liveConnectionString: tempUrl,
      });
      expect(widenedGrant.ok).toBe(false);
      if (!widenedGrant.ok) {
        expect(widenedGrant.error).toContain(
          "unexpected live table grant on public.messages for role nech_auth_helper action select",
        );
      }

      await tempAdmin.unsafe(
        "revoke select on table public.messages from nech_auth_helper; grant select (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, posted_at, deleted_at) on table public.messages to nech_auth_helper",
      );
      await tempAdmin.unsafe(
        "grant select (id) on table public.workspaces to nech_tenant",
      );
      const redundantColumnAcl = await checkSchemaDrift({
        liveConnectionString: tempUrl,
      });
      expect(redundantColumnAcl.ok).toBe(false);
      if (!redundantColumnAcl.ok) {
        expect(redundantColumnAcl.error).toContain(
          "unexpected live column grant on public.workspaces(id) for role nech_tenant action select",
        );
      }

      await tempAdmin.unsafe(
        "revoke select (id) on table public.workspaces from nech_tenant; grant select on table public.workspaces to nech_tenant",
      );
      await tempAdmin.unsafe(
        "grant truncate on table public.messages to nech_tenant",
      );
      const truncateGrantDrift = await checkSchemaDrift({
        liveConnectionString: tempUrl,
      });
      expect(truncateGrantDrift.ok).toBe(false);
      if (!truncateGrantDrift.ok) {
        expect(truncateGrantDrift.error).toContain(
          "unexpected live table grant on public.messages for role nech_tenant action truncate",
        );
      }

      await tempAdmin.unsafe(
        "revoke truncate on table public.messages from nech_tenant",
      );
      await tempAdmin.unsafe(
        "grant truncate on table public.messages to public",
      );
      const publicTruncateDrift = await checkSchemaDrift({
        liveConnectionString: tempUrl,
      });
      expect(publicTruncateDrift.ok).toBe(false);
      if (!publicTruncateDrift.ok) {
        expect(publicTruncateDrift.error).toContain(
          "unexpected live table grant on public.messages for role public action truncate",
        );
      }

      await tempAdmin.unsafe(
        "revoke truncate on table public.messages from public",
      );
      await tempAdmin.unsafe(
        "grant execute on function private.lookup_credential(text) to nech_tenant",
      );
      const execGrantDrift = await checkSchemaDrift({
        liveConnectionString: tempUrl,
      });
      expect(execGrantDrift.ok).toBe(false);
      if (!execGrantDrift.ok) {
        expect(execGrantDrift.error).toContain(
          "unexpected EXECUTE grant on live function private.lookup_credential(text) for role nech_tenant",
        );
      }

      await tempAdmin.unsafe(
        "revoke execute on function private.lookup_credential(text) from nech_tenant",
      );
      await tempAdmin.unsafe(
        "grant execute on function private.list_human_workspaces(uuid) to nech_tenant",
      );
      const listWorkspacesExecDrift = await checkSchemaDrift({
        liveConnectionString: tempUrl,
      });
      expect(listWorkspacesExecDrift.ok).toBe(false);
      if (!listWorkspacesExecDrift.ok) {
        expect(listWorkspacesExecDrift.error).toContain(
          "unexpected EXECUTE grant on live function private.list_human_workspaces(uuid) for role nech_tenant",
        );
      }

      await tempAdmin.unsafe(
        "revoke execute on function private.list_human_workspaces(uuid) from nech_tenant",
      );
      await tempAdmin.unsafe(
        "grant select on table public.workspaces to nech_auth_helper",
      );
      const widenedWorkspacesGrant = await checkSchemaDrift({
        liveConnectionString: tempUrl,
      });
      expect(widenedWorkspacesGrant.ok).toBe(false);
      if (!widenedWorkspacesGrant.ok) {
        expect(widenedWorkspacesGrant.error).toContain(
          "unexpected live table grant on public.workspaces for role nech_auth_helper action select",
        );
      }

      await tempAdmin.unsafe(
        "revoke select on table public.workspaces from nech_auth_helper; grant select (id, slug, name) on table public.workspaces to nech_auth_helper",
      );
      await tempAdmin.unsafe(
        "create or replace function private.is_active_principal() returns boolean language sql volatile security definer set search_path = '' as $$ select true $$",
      );
      const definerBodyDrift = await checkSchemaDrift({
        liveConnectionString: tempUrl,
      });
      expect(definerBodyDrift.ok).toBe(false);
      if (!definerBodyDrift.ok) {
        expect(definerBodyDrift.error).toContain(
          "live function private.is_active_principal() body drifted from declarative SQL",
        );
      }

      await tempAdmin.unsafe(
        "alter table public.audit_events disable trigger audit_events_prevent_mutation",
      );
      const disabledTriggerDrift = await checkSchemaDrift({
        liveConnectionString: tempUrl,
      });
      expect(disabledTriggerDrift.ok).toBe(false);
      if (!disabledTriggerDrift.ok) {
        expect(disabledTriggerDrift.error).toContain(
          "live trigger public.audit_events.audit_events_prevent_mutation is not enabled in origin mode (tgenabled=D)",
        );
      }

      await tempAdmin.unsafe(
        "alter table public.messages drop constraint messages_workspace_sender_idempotency_key",
      );
      const droppedUniqueConstraint = await checkSchemaDrift({
        liveConnectionString: tempUrl,
      });
      expect(droppedUniqueConstraint.ok).toBe(false);
      if (!droppedUniqueConstraint.ok) {
        expect(droppedUniqueConstraint.error).toContain(
          "live unique constraint on public.messages (workspace_id,conversation_id,sender_participant_id,idempotency_key) missing",
        );
      }

      await tempAdmin.unsafe(
        "drop index public.participants_workspace_human_user_key; create unique index participants_workspace_human_user_key on public.participants (workspace_id, user_id) where false;",
      );
      const weakenedPartialIndex = await checkSchemaDrift({
        liveConnectionString: tempUrl,
      });
      expect(weakenedPartialIndex.ok).toBe(false);
      if (!weakenedPartialIndex.ok) {
        expect(weakenedPartialIndex.error).toContain(
          "live unique index on public.participants participants_workspace_human_user_key(workspace_id,user_id) where kind = 'human' missing",
        );
      }
    } finally {
      await tempAdmin.end({ timeout: 5 });
      await admin.unsafe(`drop database if exists ${tempDbName} with (force)`);
    }
  });
});
