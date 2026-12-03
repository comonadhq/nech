import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  authenticateBearerToken,
  hashBearerToken,
  parseConversationId,
  parseIdempotencyKey,
  parseWorkspaceId,
} from "@nech/auth";
import {
  appendMessage,
  createPgCredentialLookupStore,
  createRlsDb,
  type RlsDb,
} from "@nech/db";
import { Cause, Exit } from "effect";
import postgres from "postgres";
import triggerConfig from "../trigger.config";
import {
  createWorkerRuntime,
  deliverMessageTask,
  executeDeliveryJob,
  type WorkerProcessRuntime,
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

describe("apps/worker Trigger.dev Node 22 worker and WorkerPrincipal isolation", () => {
  const admin = postgres(ADMIN_URL, { max: 2, prepare: false });
  const wsAId = randomUUID();
  const wsBId = randomUUID();
  const partAId = randomUUID();
  const partBId = randomUUID();
  const connAId = randomUUID();
  const credAId = randomUUID();
  const convAId = randomUUID();
  const agentToken = `nech_worker_test_agent_${randomUUID()}`;

  let apiDb: RlsDb;
  let workerDb: RlsDb;
  let workerRuntime: WorkerProcessRuntime;
  let outboxAId: string;
  let messageAId: string;

  beforeAll(async () => {
    apiDb = createRlsDb({ connectionString: RUNTIME_URL, max: 4 });
    workerDb = createRlsDb({ connectionString: WORKER_RUNTIME_URL, max: 4 });
    workerRuntime = createWorkerRuntime(workerDb);

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsAId}::uuid, ${`worker-a-${wsAId.slice(0, 8)}`}, 'Worker Workspace A'),
      (${wsBId}::uuid, ${`worker-b-${wsBId.slice(0, 8)}`}, 'Worker Workspace B')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${partAId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'Agent A'),
      (${partBId}::uuid, ${wsBId}::uuid, 'human', 'owner', ${randomUUID()}::uuid, 'Bob')`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values
      (${connAId}::uuid, ${wsAId}::uuid, ${partAId}::uuid, 'mcp', 'chatgpt')`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values
      (${credAId}::uuid, ${wsAId}::uuid, ${partAId}::uuid, ${connAId}::uuid, 'machine', ${hashBearerToken(agentToken)}, array['messages:send', 'messages:read'])`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${convAId}::uuid, ${wsAId}::uuid, 'public_channel')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsAId}::uuid, ${convAId}::uuid, ${partAId}::uuid, 'member')`;

    const wsA = parseWorkspaceId(wsAId);
    const convA = parseConversationId(convAId);
    const key = parseIdempotencyKey(`worker-seed-${randomUUID()}`);
    if (!wsA.ok || !convA.ok || !key.ok) {
      throw new Error("failed to parse worker seed identifiers");
    }
    const auth = await authenticateBearerToken(
      createPgCredentialLookupStore(apiDb),
      agentToken,
      wsA.value,
    );
    if (!auth.ok) throw new Error(auth.error.reason);

    const appended = await appendMessage(apiDb, auth.value, {
      conversationId: convA.value,
      idempotencyKey: key.value,
      blocks: [{ type: "text", text: "Queued for Node 22 worker" }],
    });
    if (!appended.ok || appended.value.outboxId === undefined) {
      throw new Error("failed to seed outbox message for worker test");
    }
    outboxAId = appended.value.outboxId;
    messageAId = appended.value.id;
  });

  afterAll(async () => {
    await workerRuntime.dispose();
    await workerDb.close();
    await apiDb.close();
    await admin.end({ timeout: 5 });
  });

  test("pins Trigger.dev v4 config to runtime node-22 and registers deliver-message task", () => {
    expect(triggerConfig.runtime).toBe("node-22");
    expect(deliverMessageTask.id).toBe("deliver-message");
  });

  test("[control:worker-authority-scope] valid IDs-only DeliveryJob loads 1 scoped row while forged Workspace ID, excess secret fields, and API DB login fail closed", async () => {
    const validExit = await workerRuntime.runDeliveryJob({
      workspaceId: wsAId,
      outboxId: outboxAId,
    });
    expect(Exit.isSuccess(validExit)).toBe(true);
    if (Exit.isSuccess(validExit)) {
      expect(validExit.value).toEqual({
        workspaceId: wsAId,
        outboxId: outboxAId,
        messageId: messageAId,
        conversationId: convAId,
        sequence: "1",
        status: "pending",
      });
    }

    const forgedWsExit = await workerRuntime.runDeliveryJob({
      workspaceId: wsBId,
      outboxId: outboxAId,
    });
    expect(Exit.isFailure(forgedWsExit)).toBe(true);
    if (Exit.isFailure(forgedWsExit)) {
      const failure = Cause.findFail(forgedWsExit.cause);
      expect(failure._tag).toBe("Success");
      if (failure._tag === "Success") {
        expect(failure.success.error._tag).toBe("Forbidden");
      }
    }

    const missingOutboxExit = await workerRuntime.runDeliveryJob({
      workspaceId: wsAId,
      outboxId: randomUUID(),
    });
    expect(Exit.isFailure(missingOutboxExit)).toBe(true);
    if (Exit.isFailure(missingOutboxExit)) {
      const failure = Cause.findFail(missingOutboxExit.cause);
      expect(failure._tag).toBe("Success");
      if (failure._tag === "Success") {
        expect(failure.success.error._tag).toBe("Forbidden");
      }
    }

    const secretSentinel = "whsec_sentinel_worker_payload_555";
    const excessPayloadExit = await workerRuntime.runDeliveryJob({
      workspaceId: wsAId,
      outboxId: outboxAId,
      secretToken: secretSentinel,
      body: "never pass raw message bodies in DeliveryJob",
    });
    expect(Exit.isFailure(excessPayloadExit)).toBe(true);
    if (Exit.isFailure(excessPayloadExit)) {
      const failure = Cause.findFail(excessPayloadExit.cause);
      expect(failure._tag).toBe("Success");
      if (failure._tag === "Success") {
        expect(failure.success.error._tag).toBe("InvalidInput");
        expect(failure.success.error.reason).not.toContain(secretSentinel);
      }
    }

    const wrongLoginRuntime = createWorkerRuntime(apiDb);
    try {
      const wrongLoginExit = await wrongLoginRuntime.run(
        executeDeliveryJob({
          workspaceId: wsAId,
          outboxId: outboxAId,
        }),
      );
      expect(Exit.isFailure(wrongLoginExit)).toBe(true);
      if (Exit.isFailure(wrongLoginExit)) {
        const failure = Cause.findFail(wrongLoginExit.cause);
        expect(failure._tag).toBe("Success");
        if (failure._tag === "Success") {
          expect(failure.success.error._tag).toBe("StorageUnavailable");
        }
      }
    } finally {
      await wrongLoginRuntime.dispose();
    }
  });

  test("[control:worker-authority-scope] worker delivery executes cleanly under Node runtime with zero Bun dependencies", async () => {
    const workDir = mkdtempSync(join(tmpdir(), "nech-worker-node-"));
    try {
      const deliveryPath = resolve(import.meta.dir, "..", "src", "delivery.ts");
      const bundle = await Bun.build({
        entrypoints: [deliveryPath],
        outdir: join(workDir, "out"),
        target: "node",
        format: "esm",
      });
      expect(bundle.success).toBe(true);

      const runnerScript = join(workDir, "out", "run-node.mjs");
      writeFileSync(
        runnerScript,
        [
          'import { createWorkerDb, createWorkerRuntime } from "./delivery.js";',
          "const db = createWorkerDb(process.env.WORKER_DATABASE_URL, 2);",
          "const rt = createWorkerRuntime(db);",
          "try {",
          "  const valid = await rt.runDeliveryJob({ workspaceId: process.env.TEST_WS_A, outboxId: process.env.TEST_OUTBOX_A });",
          "  const forged = await rt.runDeliveryJob({ workspaceId: process.env.TEST_WS_B, outboxId: process.env.TEST_OUTBOX_A });",
          '  console.log(JSON.stringify({ nodeVersion: process.versions.node, validOk: valid._tag === "Success", forgedOk: forged._tag === "Success", messageId: valid._tag === "Success" ? valid.value.messageId : null }));',
          "} finally {",
          "  await rt.dispose();",
          "  await db.close();",
          "}",
        ].join("\n"),
        "utf8",
      );

      const proc = Bun.spawnSync(["node", runnerScript], {
        env: {
          ...process.env,
          WORKER_DATABASE_URL: WORKER_RUNTIME_URL,
          TEST_WS_A: wsAId,
          TEST_WS_B: wsBId,
          TEST_OUTBOX_A: outboxAId,
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      expect(proc.exitCode).toBe(0);
      const parsed: unknown = JSON.parse(proc.stdout.toString().trim());
      expect(parsed).toMatchObject({
        validOk: true,
        forgedOk: false,
        messageId: messageAId,
      });
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });
});
