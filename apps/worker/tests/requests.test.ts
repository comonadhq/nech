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
  createPgCredentialLookupStore,
  createRequest,
  createRlsDb,
  type RlsDb,
} from "@nech/db";
import postgres from "postgres";
import {
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "../../../packages/db/tests/test-env";
import {
  createConfiguredRequestSweepRuntime,
  parseWorkerDatabaseEnv,
  REQUEST_SWEEP_TASK_MAX_DURATION_SECONDS,
  sweepExpiredRequestsTask,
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

describe("apps/worker B11 secret-free sweep-expired-requests runtime and task", () => {
  const admin = postgres(ADMIN_URL, {
    max: 4,
    prepare: false,
    onnotice: () => {},
  });
  const wsId = must(parseWorkspaceId(randomUUID()));
  const convId = must(parseConversationId(randomUUID()));
  const reqUserId = randomUUID();
  const reqPartId = must(parseParticipantId(randomUUID()));
  const assigneePartId = must(parseParticipantId(randomUUID()));
  const jwtVerifier = createTestHumanJwtVerifier();

  let apiDb: RlsDb;
  let requester: HumanPrincipal;

  beforeAll(async () => {
    apiDb = createRlsDb({ connectionString: RUNTIME_URL, max: 4 });
    const lookup = createPgCredentialLookupStore(apiDb);

    await admin`insert into public.workspaces (id, slug, name)
      values (${wsId}::uuid, ${`b11-w-${wsId.slice(0, 8)}`}, 'B11 Worker Sweep WS')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${reqPartId}::uuid, ${wsId}::uuid, 'human', 'owner', ${reqUserId}::uuid, 'Sweep Requester'),
      (${assigneePartId}::uuid, ${wsId}::uuid, 'human', 'member', ${randomUUID()}::uuid, 'Sweep Assignee')`;
    await admin`insert into public.conversations (id, workspace_id, kind)
      values (${convId}::uuid, ${wsId}::uuid, 'public_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name)
      values (${convId}::uuid, ${wsId}::uuid, 'general', 'General')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsId}::uuid, ${convId}::uuid, ${reqPartId}::uuid, 'owner'),
      (${wsId}::uuid, ${convId}::uuid, ${assigneePartId}::uuid, 'member')`;

    const auth = await authenticateHumanJwt(
      jwtVerifier,
      lookup,
      await signHumanTestJwt(reqUserId),
      wsId,
    );
    if (!auth.ok) throw new Error(auth.error._tag);
    requester = auth.value;
  });

  afterAll(async () => {
    await apiDb.close();
    await admin.end({ timeout: 5 });
  });

  test("[control:b11-sweep] starts secret-free without NECH_SECRET_KEYS, drains keyset pages, skips busy locked rows without starvation, and writes sweep audit metadata", async () => {
    expect(() => parseWorkerDatabaseEnv({})).toThrow("WORKER_DATABASE_URL");
    expect(
      parseWorkerDatabaseEnv({ WORKER_DATABASE_URL: WORKER_RUNTIME_URL }),
    ).toEqual({ workerDatabaseUrl: WORKER_RUNTIME_URL });
    expect(sweepExpiredRequestsTask.id).toBe("sweep-expired-requests");
    expect(REQUEST_SWEEP_TASK_MAX_DURATION_SECONDS).toBe(60);

    const targetIds: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const created = await createRequest(apiDb, requester, {
        conversationId: convId,
        assigneeParticipantId: assigneePartId,
        title: `Worker sweep item ${String(i)}`,
        body: "Due for worker sweep",
        input: {},
        requiresReview: false,
        expiresInSeconds: 120,
        threadRootMessageId: null,
        causationMessageId: null,
        idempotencyKey: must(
          parseIdempotencyKey(`wk-sweep-${String(i)}-${randomUUID()}`),
        ),
      });
      expect(created.ok).toBe(true);
      if (!created.ok) return;
      targetIds.push(created.value.request.id);
      await admin`
        update public.requests
           set expires_at = created_at + (${String(i + 1)} || ' microseconds')::interval
         where id = ${created.value.request.id}::uuid`;
    }

    const busyId = targetIds[0] ?? "";
    const configured = createConfiguredRequestSweepRuntime(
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
      await tx`select id from public.requests where id = ${busyId}::uuid for no key update`;
      lockHeld();
      await lockReleased;
    });

    try {
      await lockAcquired;

      const sweep1 = await configured.runtime.runRequestSweep({ pageSize: 2 });
      expect(sweep1.ok).toBe(true);
      if (!sweep1.ok) return;
      expect(sweep1.value.stoppedBy).toBe("drained");
      expect(sweep1.value.busy).toBeGreaterThanOrEqual(1);
      expect(sweep1.value.expired).toBeGreaterThanOrEqual(3);

      const statusesDuringLock = await admin<
        { readonly id: string; readonly status: string }[]
      >`
        select id, status
        from public.requests
        where id = any(${targetIds}::uuid[])`;
      const byId = new Map(statusesDuringLock.map((r) => [r.id, r.status]));
      expect(byId.get(busyId)).toBe("requested");
      for (const id of targetIds.slice(1)) {
        expect(byId.get(id)).toBe("expired");
      }

      releaseLock();
      await lockTxPromise;

      const sweep2 = await configured.runtime.runRequestSweep({ pageSize: 2 });
      expect(sweep2.ok).toBe(true);
      if (!sweep2.ok) return;
      expect(sweep2.value.expired).toBeGreaterThanOrEqual(1);

      const finalRow = await admin<{ readonly status: string }[]>`
        select status from public.requests where id = ${busyId}::uuid`;
      expect(finalRow[0]?.status).toBe("expired");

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
          and event_type = 'request.expired'`;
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
});
