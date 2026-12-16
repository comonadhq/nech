import { randomUUID } from "node:crypto";
import { expect, test } from "bun:test";
import { inspectIdleConnection, type RlsDb } from "@nech/db";
import { createApprovalSweepRuntime, createWorkerDb } from "@nech/runtime";
import {
  fixture,
  must,
} from "../../../packages/db/tests/b17-schema-counts.test";
import { WORKER_RUNTIME_URL } from "../../../packages/db/tests/test-env";
import {
  APPROVAL_SWEEP_TASK_MAX_DURATION_SECONDS,
  createConfiguredApprovalSweepRuntime,
  sweepExpiredApprovalsTask,
} from "../src/approvals";

const parameterHash =
  "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a";

test("[control:b19-approval-sweep] secret-free sweep paginates due approvals, skips busy rows, expires live states, and clears all 16 claims", () =>
  fixture(async (f) => {
    expect(sweepExpiredApprovalsTask.id).toBe("sweep-expired-approvals");
    expect(APPROVAL_SWEEP_TASK_MAX_DURATION_SECONDS).toBe(60);

    let ticks = 0;
    const configured = createConfiguredApprovalSweepRuntime(
      { WORKER_DATABASE_URL: WORKER_RUNTIME_URL },
      { nowMs: () => (ticks += 45000) },
    );
    try {
      expect(await configured.runtime.runApprovalSweep()).toEqual({
        ok: true,
        value: {
          scanned: 0,
          stoppedBy: "deadline",
          expired: 0,
          notDue: 0,
          busy: 0,
          missing: 0,
          failed: 0,
        },
      });
    } finally {
      await configured.close();
    }

    const { principal } = await f.joinContact();
    const ids = {
      duePending: randomUUID(),
      dueClarify: randomUUID(),
      dueApproved: randomUUID(),
      dueBusy: randomUUID(),
      futurePending: randomUUID(),
      dueDeclined: randomUUID(),
    };

    const insertRow = async (
      id: string,
      status: string,
      offsetSeconds: number,
      terminal: boolean,
    ) => {
      await f.admin`insert into public.approvals(
        id, workspace_id, conversation_id, requester_participant_id, required_approver_participant_id,
        action, parameters, parameters_sha256, reason, consequences, status,
        create_idempotency_key, create_payload_hash, created_at, expires_at, terminal_at
      ) values (
        ${id}, ${f.ws}, ${f.conv}, ${principal.participantId}, ${f.owner},
        'publish', '{}'::jsonb, ${parameterHash}, 'Review', 'Publish', ${status},
        ${randomUUID()}, ${parameterHash}, now() - interval '1 hour',
        now() + make_interval(secs => ${offsetSeconds}),
        ${terminal ? new Date() : null}
      )`;
    };

    await insertRow(ids.duePending, "pending", -120, false);
    await insertRow(ids.dueBusy, "pending", -90, false);
    await insertRow(ids.dueClarify, "clarification_requested", -60, false);
    await insertRow(ids.dueApproved, "approved", -30, false);
    await insertRow(ids.futurePending, "pending", 3600, false);
    await insertRow(ids.dueDeclined, "declined", -150, true);

    const workerDb: RlsDb = createWorkerDb(WORKER_RUNTIME_URL, 2);
    const runtime = createApprovalSweepRuntime(workerDb, { pageSize: 2 });
    try {
      const firstRun = await f.admin.begin(async (tx) => {
        await tx`select id from public.approvals where id = ${ids.dueBusy} for no key update`;
        return must(await runtime.runApprovalSweep());
      });
      expect(firstRun.expired).toBeGreaterThanOrEqual(3);
      expect(firstRun.busy).toBeGreaterThanOrEqual(1);
      expect(firstRun.failed).toBe(0);

      const midStatuses = new Map(
        (
          await f.admin<{ id: string; status: string }[]>`
            select id, status from public.approvals where workspace_id = ${f.ws}
          `
        ).map((row) => [row.id, row.status]),
      );
      expect(midStatuses.get(ids.duePending)).toBe("expired");
      expect(midStatuses.get(ids.dueClarify)).toBe("expired");
      expect(midStatuses.get(ids.dueApproved)).toBe("expired");
      expect(midStatuses.get(ids.dueBusy)).toBe("pending");
      expect(midStatuses.get(ids.futurePending)).toBe("pending");
      expect(midStatuses.get(ids.dueDeclined)).toBe("declined");

      const secondRun = must(await runtime.runApprovalSweep());
      expect(secondRun.expired).toBeGreaterThanOrEqual(1);
      expect(secondRun.failed).toBe(0);

      const finalRows = await f.admin<
        { id: string; status: string; has_terminal: boolean }[]
      >`select id, status, terminal_at is not null as has_terminal from public.approvals where workspace_id = ${f.ws}`;
      const finalMap = new Map(finalRows.map((row) => [row.id, row]));
      expect(finalMap.get(ids.dueBusy)).toEqual({
        id: ids.dueBusy,
        status: "expired",
        has_terminal: true,
      });
      expect(finalMap.get(ids.futurePending)?.status).toBe("pending");
      expect(finalMap.get(ids.dueDeclined)?.status).toBe("declined");

      const idle = must(await inspectIdleConnection(workerDb));
      expect(Object.keys(idle.claims)).toHaveLength(16);
      expect(Object.values(idle.claims)).toEqual(Array(16).fill(null));
      expect(idle.claims.approvalId).toBeNull();
    } finally {
      await runtime.dispose();
      await workerDb.close();
    }
  }));
