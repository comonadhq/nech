import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  authorizeWorkerOutbox,
  hashBearerToken,
  parseConversationId,
  parseIdempotencyKey,
  parseWorkspaceId,
} from "@nech/auth";
import postgres from "postgres";
import {
  appendMessage,
  createPgCredentialLookupStore,
  createRlsDb,
  loadOutboxForWorker,
  messages,
  parseOptionalDate,
  withRlsTransaction,
  type RlsDb,
} from "../src";
import {
  ADMIN_URL,
  RUNTIME_URL,
  WORKER_RUNTIME_URL,
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "./test-env";

describe("packages/db RLS transaction adapter and atomic appendMessage", () => {
  const admin = postgres(ADMIN_URL, { max: 2, prepare: false });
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
  const agentToken = `nech_live_test_agent_${randomUUID()}`;
  let runtimeDb: RlsDb;
  let workerDb: RlsDb;

  beforeAll(async () => {
    runtimeDb = createRlsDb({ connectionString: RUNTIME_URL, max: 4 });
    workerDb = createRlsDb({ connectionString: WORKER_RUNTIME_URL, max: 2 });

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsAId}::uuid, ${`step3-a-${wsAId.slice(0, 8)}`}, 'Workspace A'),
      (${wsBId}::uuid, ${`step3-b-${wsBId.slice(0, 8)}`}, 'Workspace B')`;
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
    await runtimeDb.close();
    await workerDb.close();
    await admin.end({ timeout: 5 });
  });

  test("writes Message, Inbox, Outbox, and Audit Event atomically and supports authorized replay and worker load", async () => {
    const wsA = parseWorkspaceId(wsAId);
    const convA = parseConversationId(convAId);
    const key1 = parseIdempotencyKey("step3-atomic-key-1");
    expect(wsA.ok && convA.ok && key1.ok).toBe(true);
    if (!wsA.ok || !convA.ok || !key1.ok) return;

    const store = createPgCredentialLookupStore(runtimeDb);
    const auth = await authenticateBearerToken(store, agentToken, wsA.value);
    expect(auth.ok).toBe(true);
    if (!auth.ok) return;

    const appended = await appendMessage(runtimeDb, auth.value, {
      conversationId: convA.value,
      idempotencyKey: key1.value,
      blocks: [{ type: "text", text: "Hello from Agent A" }],
    });
    expect(appended.ok).toBe(true);
    if (!appended.ok) return;

    expect(appended.value.sequence).toBe(1n);
    expect(appended.value.inboxCount).toBe(1);
    expect(appended.value.replayed).toBe(false);
    expect(appended.value.outboxId).toBeDefined();

    const [msgCount] = await admin<{ count: string }[]>`
      select count(*)::text as count from public.messages where id = ${appended.value.id}::uuid`;
    const [inboxCount] = await admin<{ count: string }[]>`
      select count(*)::text as count from public.inbox_items where message_id = ${appended.value.id}::uuid`;
    const [outboxCount] = await admin<{ count: string }[]>`
      select count(*)::text as count from public.outbox_events where message_id = ${appended.value.id}::uuid`;
    const [auditCount] = await admin<{ count: string }[]>`
      select count(*)::text as count from public.audit_events where entity_id = ${appended.value.id}::uuid and event_type = 'message.appended'`;

    expect(msgCount?.count).toBe("1");
    expect(inboxCount?.count).toBe("1");
    expect(outboxCount?.count).toBe("1");
    expect(auditCount?.count).toBe("1");

    const replay = await appendMessage(runtimeDb, auth.value, {
      conversationId: convA.value,
      idempotencyKey: key1.value,
      blocks: [{ type: "text", text: "Hello from Agent A" }],
    });
    expect(replay.ok).toBe(true);
    if (replay.ok) {
      expect(replay.value.replayed).toBe(true);
      expect(replay.value.id).toBe(appended.value.id);
      expect(replay.value.sequence).toBe(1n);
    }

    const conflict = await appendMessage(runtimeDb, auth.value, {
      conversationId: convA.value,
      idempotencyKey: key1.value,
      blocks: [{ type: "text", text: "Mutated payload" }],
    });
    expect(conflict).toEqual({
      ok: false,
      error: {
        _tag: "IdempotencyConflict",
        reason: "idempotency key reused with different payload",
      },
    });

    if (appended.value.outboxId !== undefined) {
      const workerStore = createPgCredentialLookupStore(workerDb);
      const worker = await authorizeWorkerOutbox(
        workerStore,
        wsA.value,
        appended.value.outboxId,
      );
      expect(worker.ok).toBe(true);
      if (worker.ok) {
        const loaded = await loadOutboxForWorker(workerDb, worker.value);
        expect(loaded).toEqual({
          ok: true,
          value: {
            outboxId: appended.value.outboxId,
            messageId: appended.value.id,
            conversationId: convA.value,
            sequence: 1n,
            status: "pending",
          },
        });
      }
    }
  });

  test("rejects cross-workspace write attempts, spread-forged principals, and corrupt timestamps", async () => {
    const wsA = parseWorkspaceId(wsAId);
    const wsB = parseWorkspaceId(wsBId);
    const convB = parseConversationId(convBId);
    const key = parseIdempotencyKey("cross-ws-attempt");
    expect(wsA.ok && wsB.ok && convB.ok && key.ok).toBe(true);
    if (!wsA.ok || !wsB.ok || !convB.ok || !key.ok) return;

    const store = createPgCredentialLookupStore(runtimeDb);
    const verifier = createTestHumanJwtVerifier();
    const humanA = await authenticateHumanJwt(
      verifier,
      store,
      signHumanTestJwt(userAId),
      wsA.value,
    );
    expect(humanA.ok).toBe(true);
    if (!humanA.ok) return;

    const denied = await appendMessage(runtimeDb, humanA.value, {
      conversationId: convB.value,
      idempotencyKey: key.value,
      blocks: [{ type: "text", text: "Cross-tenant attempt" }],
    });
    expect(denied).toEqual({
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "participant is not an active conversation member",
      },
    });

    const forgedSpread = { ...humanA.value, workspaceId: wsB.value };
    const forgedOutcome = await withRlsTransaction<string, never>(
      runtimeDb,
      forgedSpread,
      async () => ({ ok: true, value: "unreachable" }),
    );
    expect(forgedOutcome).toEqual({
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "unverified principal rejected at database boundary",
      },
    });

    expect(parseOptionalDate(null)).toEqual({ ok: true, value: null });
    expect(parseOptionalDate("not-a-timestamp").ok).toBe(false);
    expect(parseOptionalDate(undefined).ok).toBe(false);
    expect(parseOptionalDate(12345).ok).toBe(false);
  });

  test("allows send-only credentials to append and replay without granting message reads", async () => {
    const sendOnlyPartId = randomUUID();
    const sendOnlyContactId = randomUUID();
    const sendOnlyCredId = randomUUID();
    const sendOnlyToken = `nech_send_only_${randomUUID()}`;

    await admin`insert into public.participants (id, workspace_id, kind, role, display_name) values
      (${sendOnlyPartId}::uuid, ${wsAId}::uuid, 'external_contact', 'contact', 'Send Only Guest')`;
    await admin`insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes) values
      (${sendOnlyContactId}::uuid, ${wsAId}::uuid, ${sendOnlyPartId}::uuid, 'sendonly@external.test', array['messages:send'])`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, contact_id, principal_kind, token_hash, scopes) values
      (${sendOnlyCredId}::uuid, ${wsAId}::uuid, ${sendOnlyPartId}::uuid, ${sendOnlyContactId}::uuid, 'external-contact', ${hashBearerToken(sendOnlyToken)}, array['messages:send'])`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence) values
      (${wsAId}::uuid, ${convAId}::uuid, ${sendOnlyPartId}::uuid, 'guest', 'authorised', 0)`;

    const wsA = parseWorkspaceId(wsAId);
    const convA = parseConversationId(convAId);
    const key = parseIdempotencyKey("send-only-append-key");
    expect(wsA.ok && convA.ok && key.ok).toBe(true);
    if (!wsA.ok || !convA.ok || !key.ok) return;

    const store = createPgCredentialLookupStore(runtimeDb);
    const sendOnlyAuth = await authenticateBearerToken(
      store,
      sendOnlyToken,
      wsA.value,
    );
    expect(sendOnlyAuth.ok).toBe(true);
    if (!sendOnlyAuth.ok) return;

    const appended = await appendMessage(runtimeDb, sendOnlyAuth.value, {
      conversationId: convA.value,
      idempotencyKey: key.value,
      blocks: [{ type: "text", text: "Send-only external message" }],
    });
    expect(appended.ok).toBe(true);
    if (!appended.ok) return;
    expect(appended.value.replayed).toBe(false);
    expect(appended.value.outboxId).toBeDefined();

    const replay = await appendMessage(runtimeDb, sendOnlyAuth.value, {
      conversationId: convA.value,
      idempotencyKey: key.value,
      blocks: [{ type: "text", text: "Send-only external message" }],
    });
    expect(replay.ok).toBe(true);
    if (replay.ok) {
      expect(replay.value.replayed).toBe(true);
      expect(replay.value.id).toBe(appended.value.id);
      expect(replay.value.sequence).toBe(appended.value.sequence);
    }

    const conflict = await appendMessage(runtimeDb, sendOnlyAuth.value, {
      conversationId: convA.value,
      idempotencyKey: key.value,
      blocks: [{ type: "text", text: "Changed send-only payload" }],
    });
    expect(conflict).toEqual({
      ok: false,
      error: {
        _tag: "IdempotencyConflict",
        reason: "idempotency key reused with different payload",
      },
    });

    const visibleMessages = await withRlsTransaction<number, never>(
      runtimeDb,
      sendOnlyAuth.value,
      async (tx) => {
        const rows = await tx.select({ id: messages.id }).from(messages);
        return { ok: true, value: rows.length };
      },
    );
    expect(visibleMessages).toEqual({ ok: true, value: 0 });
  });
});
