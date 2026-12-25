import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authenticateHumanJwt,
  parseConversationId,
  parseIdempotencyKey,
  parseParticipantId,
  parseWorkspaceId,
  type HumanPrincipal,
} from "@nech/auth";
import {
  askKnowledge,
  createPgCredentialLookupStore,
  createRequest,
  createRlsDb,
  transitionRequest,
  type RlsDb,
} from "@nech/db";
import postgres from "postgres";
import {
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "../../../packages/db/tests/test-env";
import {
  createConfiguredKnowledgeSweepRuntime,
  createConfiguredRequestSweepRuntime,
  KNOWLEDGE_SWEEP_TASK_MAX_DURATION_SECONDS,
  parseWorkerDatabaseEnv,
  sweepExpiredKnowledgeRequestsTask,
} from "../src";

const ADMIN_URL =
  process.env.NECH_TEST_ADMIN_DB_URL ??
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres";
const RUNTIME_URL =
  process.env.NECH_TEST_RUNTIME_DB_URL ??
  "postgresql://nech_runtime:nech_local_runtime@127.0.0.1:55322/postgres";
const WORKER_RUNTIME_URL =
  process.env.NECH_TEST_WORKER_DB_URL ??
  "postgresql://nech_worker_runtime:nech_local_worker_runtime@127.0.0.1:55322/postgres";

function must<T>(
  result:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: string },
): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

describe("apps/worker B14 secret-free sweep-expired-knowledge-requests and pool lease sweep", () => {
  const admin = postgres(ADMIN_URL, {
    max: 4,
    prepare: false,
    onnotice: () => {},
  });
  const wsId = must(parseWorkspaceId(randomUUID()));
  const convId = must(parseConversationId(randomUUID()));
  const askerUserId = randomUUID();
  const recipientUserId = randomUUID();
  const askerPartId = must(parseParticipantId(randomUUID()));
  const recipientPartId = must(parseParticipantId(randomUUID()));
  const jwtVerifier = createTestHumanJwtVerifier();

  let apiDb: RlsDb;
  let asker: HumanPrincipal;
  let recipient: HumanPrincipal;

  beforeAll(async () => {
    apiDb = createRlsDb({ connectionString: RUNTIME_URL, max: 4 });
    const lookup = createPgCredentialLookupStore(apiDb);

    await admin`insert into public.workspaces (id, slug, name)
      values (${wsId}::uuid, ${`b14-w-${wsId.slice(0, 8)}`}, 'B14 Worker Sweep WS')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${askerPartId}::uuid, ${wsId}::uuid, 'human', 'owner', ${askerUserId}::uuid, 'Knowledge Asker'),
      (${recipientPartId}::uuid, ${wsId}::uuid, 'human', 'member', ${recipientUserId}::uuid, 'Knowledge Recipient')`;
    await admin`insert into public.conversations (id, workspace_id, kind)
      values (${convId}::uuid, ${wsId}::uuid, 'public_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name)
      values (${convId}::uuid, ${wsId}::uuid, 'general', 'General')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsId}::uuid, ${convId}::uuid, ${askerPartId}::uuid, 'owner'),
      (${wsId}::uuid, ${convId}::uuid, ${recipientPartId}::uuid, 'member')`;

    const askerAuth = await authenticateHumanJwt(
      jwtVerifier,
      lookup,
      await signHumanTestJwt(askerUserId),
      wsId,
    );
    if (!askerAuth.ok) throw new Error(askerAuth.error._tag);
    asker = askerAuth.value;

    const recipientAuth = await authenticateHumanJwt(
      jwtVerifier,
      lookup,
      await signHumanTestJwt(recipientUserId),
      wsId,
    );
    if (!recipientAuth.ok) throw new Error(recipientAuth.error._tag);
    recipient = recipientAuth.value;
  });

  afterAll(async () => {
    await apiDb.close();
    await admin.end({ timeout: 5 });
  });

  test("[control:b14-knowledge-expiry] starts secret-free without NECH_SECRET_KEYS, drains keyset pages, skips busy locked knowledge rows, and writes sweep audit metadata", async () => {
    expect(() => parseWorkerDatabaseEnv({})).toThrow("WORKER_DATABASE_URL");
    expect(sweepExpiredKnowledgeRequestsTask.id).toBe(
      "sweep-expired-knowledge-requests",
    );
    expect(KNOWLEDGE_SWEEP_TASK_MAX_DURATION_SECONDS).toBe(60);

    const targetIds: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const asked = await askKnowledge(apiDb, asker, {
        conversationId: convId,
        recipientParticipantId: recipientPartId,
        question: `Worker knowledge sweep item ${String(i)}`,
        purpose: "Verify sweep expiry",
        domains: ["ops"],
        sourcesRequested: false,
        followUpAllowed: true,
        persistencePreference: "none",
        expiresInSeconds: 120,
        idempotencyKey: must(
          parseIdempotencyKey(`wk-k-sweep-${String(i)}-${randomUUID()}`),
        ),
      });
      expect(asked.ok).toBe(true);
      if (!asked.ok) return;
      targetIds.push(asked.value.request.id);
      await admin.begin(async (tx) => {
        await tx`alter table public.knowledge_requests disable trigger knowledge_requests_guard_update`;
        try {
          await tx`
            update public.knowledge_requests
               set expires_at = created_at + (${String(i + 1)} || ' microseconds')::interval
             where id = ${asked.value.request.id}::uuid`;
        } finally {
          await tx`alter table public.knowledge_requests enable trigger knowledge_requests_guard_update`;
        }
      });
    }

    const busyId = targetIds[0] ?? "";
    const configured = createConfiguredKnowledgeSweepRuntime(
      { WORKER_DATABASE_URL: WORKER_RUNTIME_URL },
      { pageSize: 2, budgetMs: 45_000 },
    );

    const locker = postgres(ADMIN_URL, {
      max: 1,
      prepare: false,
      onnotice: () => {},
    });
    let releaseLock: () => void = () => {};
    const lockReleased = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    let lockHeld: () => void = () => {};
    const lockAcquired = new Promise<void>((resolve) => {
      lockHeld = resolve;
    });

    const lockTxPromise = locker.begin(async (tx) => {
      await tx`select id from public.knowledge_requests where id = ${busyId}::uuid for no key update`;
      lockHeld();
      await lockReleased;
    });

    const aiId = randomUUID();
    await admin`insert into public.participants (id, workspace_id, kind, role, display_name, owner_participant_id)
      values (${aiId}::uuid, ${wsId}::uuid, 'agent', 'member', 'Claude', ${askerPartId}::uuid)`;
    await admin`insert into private.pending_answers (workspace_id, conversation_id, agent_participant_id, outcome, answer, as_of_at, idempotency_key, payload_hash, answer_hash, reply_to_participant_id, reply_reason, expires_at)
      values (${wsId}::uuid, ${convId}::uuid, ${aiId}::uuid, 'answered', 'On 6 February.', now(), 'late', repeat('a', 64), repeat('b', 64), ${recipientPartId}::uuid, 'no_answer', now())`;

    try {
      await lockAcquired;

      const sweep1 = await configured.runtime.runKnowledgeSweep({
        pageSize: 2,
      });
      expect(sweep1.ok).toBe(true);
      if (!sweep1.ok) return;
      expect(sweep1.value.stoppedBy).toBe("drained");
      expect(sweep1.value.busy).toBeGreaterThanOrEqual(1);
      expect(sweep1.value.expired).toBeGreaterThanOrEqual(3);
      expect(sweep1.value.messagesEnded).toBeGreaterThanOrEqual(1);
      const ended = await admin`
        select status, answer from private.pending_answers where workspace_id = ${wsId}::uuid`;
      expect([...ended]).toEqual([{ status: "ended", answer: null }]);

      const duringRows = await admin<
        { readonly id: string; readonly status: string }[]
      >`
        select id, status
        from public.knowledge_requests
        where id = any(${targetIds}::uuid[])`;
      const byId = new Map(duringRows.map((r) => [r.id, r.status]));
      expect(byId.get(busyId)).toBe("open");
      for (const id of targetIds.slice(1)) {
        expect(byId.get(id)).toBe("expired");
      }

      releaseLock();
      await lockTxPromise;

      const sweep2 = await configured.runtime.runKnowledgeSweep({
        pageSize: 2,
      });
      expect(sweep2.ok).toBe(true);
      if (!sweep2.ok) return;
      expect(sweep2.value.expired).toBeGreaterThanOrEqual(1);

      const finalRow = await admin<
        { readonly status: string; readonly expiry_trigger: string | null }[]
      >`
        select status, expiry_trigger
        from public.knowledge_requests
        where id = ${busyId}::uuid`;
      expect(finalRow[0]).toEqual({
        status: "expired",
        expiry_trigger: "sweep",
      });

      const auditRows = await admin<
        {
          readonly actor_kind: string;
          readonly actor_participant_id: string | null;
          readonly trigger: string | null;
        }[]
      >`
        select actor_kind, actor_participant_id, metadata->>'trigger' as trigger
        from public.audit_events
        where workspace_id = ${wsId}::uuid
          and entity_id = ${busyId}::uuid
          and event_type = 'knowledge.expired'`;
      expect([...auditRows]).toEqual([
        {
          actor_kind: "system_worker",
          actor_participant_id: null,
          trigger: "sweep",
        },
      ]);
    } finally {
      releaseLock();
      await lockTxPromise.catch(() => undefined);
      await locker.end({ timeout: 5 });
      await configured.close();
    }
  });

  test("[control:b14-pool-lease-sweep] shared sweep-expired-requests releases due pool claim leases in Phase 2 back to requested with lease_expire transition and zero messages", async () => {
    const created = await createRequest(apiDb, asker, {
      conversationId: convId,
      assigneeParticipantId: null,
      claimable: true,
      requiredCapabilities: [],
      title: "Worker lease expiry pool item",
      body: "Claimed then lease expires before overall deadline",
      input: {},
      requiresReview: false,
      expiresInSeconds: 3600,
      threadRootMessageId: null,
      causationMessageId: null,
      idempotencyKey: must(parseIdempotencyKey(`wk-pool-${randomUUID()}`)),
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const claimed = await transitionRequest(apiDb, recipient, {
      requestId: created.value.request.id,
      action: "claim",
      idempotencyKey: must(parseIdempotencyKey(`wk-claim-${randomUUID()}`)),
      note: null,
      responseText: null,
      responseData: null,
      expiresInSeconds: null,
      leaseSeconds: 120,
    });
    expect(claimed.ok).toBe(true);
    if (!claimed.ok) return;

    await admin`
      update public.requests
         set claim_lease_expires_at = created_at + interval '1 microsecond'
       where id = ${created.value.request.id}::uuid`;

    const configured = createConfiguredRequestSweepRuntime(
      { WORKER_DATABASE_URL: WORKER_RUNTIME_URL },
      { pageSize: 10, budgetMs: 45_000 },
    );
    try {
      const result = await configured.runtime.runRequestSweep();
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.leaseReleased).toBeGreaterThanOrEqual(1);

      const reqRow = await admin<
        {
          readonly status: string;
          readonly assignee_participant_id: string | null;
          readonly claim_lease_token: number;
          readonly claim_lease_expires_at: Date | null;
        }[]
      >`
        select status, assignee_participant_id, claim_lease_token, claim_lease_expires_at
        from public.requests
        where id = ${created.value.request.id}::uuid`;
      expect(reqRow[0]).toEqual({
        status: "requested",
        assignee_participant_id: null,
        claim_lease_token: 1,
        claim_lease_expires_at: null,
      });

      const trRows = await admin<
        {
          readonly action: string;
          readonly expiry_trigger: string | null;
          readonly lease_token: number | null;
          readonly message_id: string | null;
        }[]
      >`
        select action, expiry_trigger, lease_token, message_id
        from public.request_transitions
        where request_id = ${created.value.request.id}::uuid
          and action = 'lease_expire'`;
      expect([...trRows]).toEqual([
        {
          action: "lease_expire",
          expiry_trigger: "sweep",
          lease_token: 1,
          message_id: null,
        },
      ]);
    } finally {
      await configured.close();
    }
  });
});
