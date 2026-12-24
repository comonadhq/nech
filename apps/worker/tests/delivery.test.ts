import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as https from "node:https";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  createSecretCipher,
  hashBearerToken,
  parseConversationId,
  parseIdempotencyKey,
  parseParticipantId,
  parseSecretKeyRing,
  parseWorkspaceId,
  type HumanPrincipal,
  type SecretCipher,
} from "@nech/auth";
import {
  appendMessage,
  claimDelivery,
  completeDelivery,
  createConnection,
  createPgCredentialLookupStore,
  createRlsDb,
  deleteMessage,
  expandOutbox,
  setConnectionSecret,
  type RlsDb,
} from "@nech/db";
import { DELIVERY_TASK_MAX_DURATION_SECONDS } from "@nech/domain";
import {
  signOutboundWebhook,
  verifyStandardWebhookHeaders,
} from "@nech/protocols";
import {
  createProcessRuntime,
  createRlsProcessLayer,
  type DeliveryEnqueueNotification,
} from "@nech/runtime";
import postgres from "postgres";
import {
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "../../../packages/db/tests/test-env";
import {
  newestNoticeOf,
  noticeQueue,
} from "../../../packages/runtime/tests/notices";
import triggerConfig from "../trigger.config";
import {
  createConfiguredWorkerRuntime,
  createWorkerRuntime,
  deliverMessageTask,
  parseWorkerRuntimeEnv,
  sweepDeliveriesTask,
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

function must<T>(
  result:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: string },
): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

describe("apps/worker Trigger.dev Node 22 worker, fenced delivery drain, sweeper, and signing", () => {
  const admin = postgres(ADMIN_URL, { max: 4, prepare: false });
  const wsAId = must(parseWorkspaceId(randomUUID()));
  const wsBId = must(parseWorkspaceId(randomUUID()));
  const ownerUserId = randomUUID();
  const ownerPartId = must(parseParticipantId(randomUUID()));
  const partAId = randomUUID();
  const partBId = randomUUID();
  const connAId = randomUUID();
  const credAId = randomUUID();
  const convAId = must(parseConversationId(randomUUID()));
  const agentToken = `nech_worker_test_agent_${randomUUID()}`;
  const k1Base64 = randomBytes(32).toString("base64");
  const k2Base64 = randomBytes(32).toString("base64");
  const secretKeysEnv = `k1:${k1Base64},k2:${k2Base64}`;

  let cipher: SecretCipher;
  let apiDb: RlsDb;
  let workerDb: RlsDb;
  let workerRuntime: WorkerProcessRuntime;
  let owner: HumanPrincipal;
  let outboxAId: string;

  let certDir = "";
  let caPem = "";
  let tlsServer: https.Server;
  let tlsPort = 0;
  let receivedRequests: {
    readonly path: string;
    readonly headers: Readonly<Record<string, string | string[] | undefined>>;
    readonly body: string;
  }[] = [];
  let responsePlan: number[] = [];

  beforeAll(async () => {
    const ring = parseSecretKeyRing({
      NECH_SECRET_KEYS: secretKeysEnv,
      NECH_SECRET_ACTIVE_KEY_ID: "k1",
    });
    if (!ring.ok) throw new Error(ring.error.reason);
    cipher = createSecretCipher(ring.value);

    certDir = mkdtempSync(join(tmpdir(), "nech-worker-tls-"));
    const openssl = Bun.spawnSync([
      "openssl",
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-keyout",
      join(certDir, "key.pem"),
      "-out",
      join(certDir, "cert.pem"),
      "-days",
      "1",
      "-nodes",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=DNS:localhost,IP:127.0.0.1",
    ]);
    if (openssl.exitCode !== 0) {
      throw new Error(`openssl failed: ${openssl.stderr.toString()}`);
    }
    caPem = readFileSync(join(certDir, "cert.pem"), "utf8");
    const keyPem = readFileSync(join(certDir, "key.pem"), "utf8");

    tlsServer = https.createServer({ key: keyPem, cert: caPem }, (req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf8");
        receivedRequests.push({
          path: req.url ?? "/",
          headers: req.headers,
          body,
        });
        const status = responsePlan.shift() ?? 200;
        res.writeHead(status, { "content-type": "application/json" });
        res.end('{"received":true}');
      });
    });

    await new Promise<void>((resolveListen) => {
      tlsServer.listen(0, "127.0.0.1", () => {
        const addr = tlsServer.address();
        if (addr !== null && typeof addr === "object") {
          tlsPort = addr.port;
        }
        resolveListen();
      });
    });

    apiDb = createRlsDb({ connectionString: RUNTIME_URL, max: 4 });
    workerDb = createRlsDb({ connectionString: WORKER_RUNTIME_URL, max: 4 });
    workerRuntime = createWorkerRuntime(workerDb, {
      cipher,
      sign: signOutboundWebhook,
      egressOptions: {
        allowLoopback: true,
        ca: caPem,
        lookup: async () => [{ address: "127.0.0.1", family: 4 }],
      },
    });

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsAId}::uuid, ${`worker-a-${wsAId.slice(0, 8)}`}, 'Worker Workspace A'),
      (${wsBId}::uuid, ${`worker-b-${wsBId.slice(0, 8)}`}, 'Worker Workspace B')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${ownerPartId}::uuid, ${wsAId}::uuid, 'human', 'owner', ${ownerUserId}::uuid, 'Owner A'),
      (${partAId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'Agent A'),
      (${partBId}::uuid, ${wsBId}::uuid, 'human', 'owner', ${randomUUID()}::uuid, 'Bob')`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values
      (${connAId}::uuid, ${wsAId}::uuid, ${partAId}::uuid, 'mcp', 'chatgpt')`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values
      (${credAId}::uuid, ${wsAId}::uuid, ${partAId}::uuid, ${connAId}::uuid, 'machine', ${hashBearerToken(agentToken)}, array['messages:send', 'messages:read'])`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${convAId}::uuid, ${wsAId}::uuid, 'public_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name) values
      (${convAId}::uuid, ${wsAId}::uuid, 'worker-general', 'Worker General')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsAId}::uuid, ${convAId}::uuid, ${ownerPartId}::uuid, 'owner'),
      (${wsAId}::uuid, ${convAId}::uuid, ${partAId}::uuid, 'member')`;

    const lookupStore = createPgCredentialLookupStore(apiDb);
    const ownerAuth = await authenticateHumanJwt(
      createTestHumanJwtVerifier(),
      lookupStore,
      signHumanTestJwt(ownerUserId),
      wsAId,
    );
    if (!ownerAuth.ok) throw new Error(ownerAuth.error.reason);
    owner = ownerAuth.value;

    const key = must(parseIdempotencyKey(`worker-seed-${randomUUID()}`));
    const auth = await authenticateBearerToken(lookupStore, agentToken, wsAId);
    if (!auth.ok) throw new Error(auth.error.reason);

    const appended = await appendMessage(apiDb, auth.value, {
      conversationId: convAId,
      idempotencyKey: key,
      blocks: [{ type: "text", text: "Queued for Node 22 worker" }],
    });
    if (!appended.ok || appended.value.outboxId === undefined) {
      throw new Error("failed to seed outbox message for worker test");
    }
    outboxAId = appended.value.outboxId;
  });

  afterAll(async () => {
    await workerRuntime.dispose();
    await workerDb.close();
    await apiDb.close();
    await admin.end({ timeout: 5 });
    await new Promise<void>((resolveClose) =>
      tlsServer.close(() => resolveClose()),
    );
    if (certDir !== "") {
      rmSync(certDir, { recursive: true, force: true });
    }
  });

  test("[control:b09-worker-keyring] pins Trigger.dev v4 config to node-22, 60s maxDuration, tasks, and fail-closed env startup", () => {
    expect(triggerConfig.runtime).toBe("node-22");
    expect(triggerConfig.maxDuration).toBe(DELIVERY_TASK_MAX_DURATION_SECONDS);
    expect(deliverMessageTask.id).toBe("deliver-message");
    expect(sweepDeliveriesTask.id).toBe("sweep-deliveries");

    expect(() => parseWorkerRuntimeEnv({})).toThrow("WORKER_DATABASE_URL");
    expect(() =>
      parseWorkerRuntimeEnv({
        WORKER_DATABASE_URL: WORKER_RUNTIME_URL,
      }),
    ).toThrow("NECH_SECRET_KEYS");
    expect(() =>
      parseWorkerRuntimeEnv({
        WORKER_DATABASE_URL: WORKER_RUNTIME_URL,
        NECH_SECRET_KEYS: secretKeysEnv,
        NECH_SECRET_ACTIVE_KEY_ID: "missing",
      }),
    ).toThrow("not present in NECH_SECRET_KEYS");
    try {
      parseWorkerRuntimeEnv({
        WORKER_DATABASE_URL: WORKER_RUNTIME_URL,
        NECH_SECRET_KEYS: secretKeysEnv,
        NECH_SECRET_ACTIVE_KEY_ID: "missing",
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      expect(msg).not.toContain(k1Base64);
      expect(msg).not.toContain(k2Base64);
    }
    expect(() =>
      parseWorkerRuntimeEnv({
        WORKER_DATABASE_URL: WORKER_RUNTIME_URL,
        NECH_SECRET_KEYS: secretKeysEnv,
        NECH_SECRET_ACTIVE_KEY_ID: "k1",
        NECH_EGRESS_ALLOW_LOOPBACK: "1",
        NODE_ENV: "production",
      }),
    ).toThrow("permitted only when NODE_ENV=test");

    const parsed = parseWorkerRuntimeEnv({
      WORKER_DATABASE_URL: WORKER_RUNTIME_URL,
      NECH_SECRET_KEYS: secretKeysEnv,
      NECH_SECRET_ACTIVE_KEY_ID: "k1",
      NECH_EGRESS_ALLOW_LOOPBACK: "1",
      NODE_ENV: "test",
    });
    expect(parsed.egressPolicy.allowLoopback).toBe(true);
  });

  test("[control:worker-authority-scope] valid IDs-only DeliveryJob drains zero-target outbox while forged Workspace ID, excess secret fields, and API DB login fail closed", async () => {
    const valid = await workerRuntime.runDeliveryJob({
      workspaceId: wsAId,
      outboxId: outboxAId,
    });
    expect(valid).toEqual({
      ok: true,
      value: {
        workspaceId: wsAId,
        outboxId: outboxAId,
        targets: 0,
        attempted: 0,
        sent: 0,
        retrying: 0,
        deadLettered: 0,
        staleLease: 0,
        stoppedBy: "drained",
      },
    });

    const forgedWs = await workerRuntime.runDeliveryJob({
      workspaceId: wsBId,
      outboxId: outboxAId,
    });
    expect(forgedWs.ok).toBe(false);
    if (!forgedWs.ok) {
      expect(forgedWs.error._tag).toBe("Forbidden");
    }

    const missingOutbox = await workerRuntime.runDeliveryJob({
      workspaceId: wsAId,
      outboxId: randomUUID(),
    });
    expect(missingOutbox.ok).toBe(false);
    if (!missingOutbox.ok) {
      expect(missingOutbox.error._tag).toBe("Forbidden");
    }

    const secretSentinel = "whsec_sentinel_worker_payload_555";
    const excessPayload = await workerRuntime.runDeliveryJob({
      workspaceId: wsAId,
      outboxId: outboxAId,
      secretToken: secretSentinel,
      body: "never pass raw message bodies in DeliveryJob",
    });
    expect(excessPayload.ok).toBe(false);
    if (!excessPayload.ok) {
      expect(excessPayload.error._tag).toBe("InvalidInput");
      expect(excessPayload.error.reason).not.toContain(secretSentinel);
    }

    const wrongLoginRuntime = createWorkerRuntime(apiDb, {
      cipher,
      sign: signOutboundWebhook,
    });
    try {
      const wrongLogin = await wrongLoginRuntime.runDeliveryJob({
        workspaceId: wsAId,
        outboxId: outboxAId,
      });
      expect(wrongLogin.ok).toBe(false);
      if (!wrongLogin.ok) {
        expect(wrongLogin.error._tag).toBe("StorageUnavailable");
      }
    } finally {
      await wrongLoginRuntime.dispose();
    }
  });

  test("[control:outbox-recovery] [control:b09-outbound-signing-worker] [control:b09-payload-worker] [control:b09-sweep] [control:b09-worker-deadline] [control:b09-enqueue] delivers dual-signed TLS webhooks with bigint sequences, rebuilds tombstones on retry, recovers crashed leases via sweep, and notifies post-commit", async () => {
    receivedRequests = [];
    responsePlan = [];

    const liveConvId = must(parseConversationId(randomUUID()));
    await admin`
      insert into public.conversations (id, workspace_id, kind, last_sequence)
      values (${liveConvId}::uuid, ${wsAId}::uuid, 'public_channel', 9007199254740992)`;
    await admin`
      insert into public.channels (conversation_id, workspace_id, slug, name)
      values (${liveConvId}::uuid, ${wsAId}::uuid, 'live-tls', 'Live TLS')`;
    await admin`insert into public.policies (workspace_id, scope, conversation_id, updated_by_participant_id, wake_mode)
    values (${wsAId}, 'channel', ${liveConvId}, ${ownerPartId}, 'all_messages')`;
    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values (${wsAId}::uuid, ${liveConvId}::uuid, ${ownerPartId}::uuid, 'owner')`;

    const connRes = await createConnection(apiDb, owner, {
      participant: {
        mode: "create",
        displayName: "TLS Receiver Bot",
        participantKind: "agent",
      },
      transport: "webhook",
      provider: "chatgpt",
      destinationUrl: `https://localhost:${String(tlsPort)}/events`,
      destinationHost: "localhost",
    });
    if (!connRes.ok) throw new Error(connRes.error._tag);
    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values (${wsAId}::uuid, ${liveConvId}::uuid, ${connRes.value.participantId}::uuid, 'member')`;

    const sec1 = await setConnectionSecret(apiDb, owner, cipher, {
      connectionId: connRes.value.connectionId,
      purpose: "outbound_sign",
    });
    const sec2 = await setConnectionSecret(apiDb, owner, cipher, {
      connectionId: connRes.value.connectionId,
      purpose: "outbound_sign",
      overlapSeconds: 3600,
    });
    if (
      !sec1.ok ||
      !sec2.ok ||
      sec1.value.signingSecret === undefined ||
      sec2.value.signingSecret === undefined
    ) {
      throw new Error("failed to create dual outbound secrets");
    }

    const notices = noticeQueue<DeliveryEnqueueNotification>();
    const notifyErrors: string[] = [];
    const apiRuntime = createProcessRuntime(
      createRlsProcessLayer(apiDb, {
        secretCipher: cipher,
        egressPolicy: { allowLoopback: true, ca: caPem },
      }),
      {
        destinationPolicy: { allowLoopback: true },
        deliveryNotifier: async (notice) => notices.push(notice),
        onDeliveryNotifyError: (err) => notifyErrors.push(err),
      },
    );
    try {
      const sentPost = await apiRuntime.runPostMessage(owner, {
        conversationId: liveConvId,
        idempotencyKey: `tls-live-${randomUUID()}`,
        blocks: [{ type: "text", text: "Hello dual-signed TLS" }],
      });
      if (!sentPost.ok) throw new Error(sentPost.error._tag);
      const notice = await notices.next();
      expect<unknown>(notice).toEqual(
        await newestNoticeOf(admin, sentPost.value.id),
      );
      const notifiedOutbox = notice.outboxId;

      responsePlan = [200];
      const runRes = await workerRuntime.runDeliveryJob({
        workspaceId: wsAId,
        outboxId: notifiedOutbox,
      });
      expect(runRes).toEqual({
        ok: true,
        value: {
          workspaceId: wsAId,
          outboxId: notifiedOutbox,
          targets: 1,
          attempted: 1,
          sent: 1,
          retrying: 0,
          deadLettered: 0,
          staleLease: 0,
          stoppedBy: "drained",
        },
      });
      expect(receivedRequests.length).toBe(1);
      const req1 = receivedRequests[0];
      expect(req1).toBeDefined();
      if (req1 === undefined) return;
      expect(req1.body).toContain('"sequence":"9007199254740993"');
      const reqHeaders = new Headers({
        "webhook-id": String(req1.headers["webhook-id"] ?? ""),
        "webhook-timestamp": String(req1.headers["webhook-timestamp"] ?? ""),
        "webhook-signature": String(req1.headers["webhook-signature"] ?? ""),
      });
      expect(
        verifyStandardWebhookHeaders(
          reqHeaders,
          req1.body,
          sec2.value.signingSecret,
        ).ok,
      ).toBe(true);
      expect(
        verifyStandardWebhookHeaders(
          reqHeaders,
          req1.body,
          sec1.value.signingSecret,
        ).ok,
      ).toBe(true);

      const tombstonePost = await appendMessage(apiDb, owner, {
        conversationId: liveConvId,
        idempotencyKey: must(parseIdempotencyKey(`tomb-${randomUUID()}`)),
        blocks: [{ type: "text", text: "will be deleted before retry" }],
      });
      if (!tombstonePost.ok || tombstonePost.value.outboxId === undefined) {
        throw new Error("tombstone append failed");
      }
      const tombOutboxId = tombstonePost.value.outboxId;

      const tightDeadline = await workerRuntime.runDeliveryJob(
        { workspaceId: wsAId, outboxId: tombOutboxId },
        { deadlineMs: Date.now() - 1 },
      );
      expect(tightDeadline.ok).toBe(true);
      if (tightDeadline.ok) {
        expect(tightDeadline.value.stoppedBy).toBe("deadline");
      }

      responsePlan = [503];
      const retryRun = await workerRuntime.runDeliveryJob(
        { workspaceId: wsAId, outboxId: tombOutboxId },
        { deadlineMs: Date.now() + 5_000 },
      );
      expect(retryRun.ok).toBe(true);
      if (retryRun.ok) {
        expect(retryRun.value.retrying).toBe(1);
      }
      const firstWebhookId = String(
        receivedRequests[receivedRequests.length - 1]?.headers["webhook-id"] ??
          "",
      );

      await deleteMessage(apiDb, owner, {
        conversationId: liveConvId,
        messageId: tombstonePost.value.id,
      });

      const workerLookup = createPgCredentialLookupStore(workerDb);
      const crashAuth = await (
        await import("@nech/auth")
      ).authorizeWorkerOutbox(workerLookup, wsAId, tombOutboxId);
      if (!crashAuth.ok) throw new Error(crashAuth.error._tag);
      await admin`
        update public.deliveries
           set next_attempt_at = now() - interval '1 second'
         where workspace_id = ${wsAId}::uuid
           and outbox_id = ${tombOutboxId}::uuid`;
      await expandOutbox(workerDb, crashAuth.value, tombOutboxId);
      const crashedClaim = await claimDelivery(
        workerDb,
        crashAuth.value,
        tombOutboxId,
      );
      if (!crashedClaim.ok || crashedClaim.value.kind !== "claimed") {
        throw new Error("expected crashed claim");
      }
      const staleDeliveryId = crashedClaim.value.delivery.deliveryId;
      const staleLeaseToken = crashedClaim.value.delivery.leaseToken;

      await admin`
        update public.deliveries
           set lease_expires_at = now() - interval '10 years'
         where id = ${staleDeliveryId}::uuid`;

      responsePlan = [200];
      const sweep = await workerRuntime.runDeliverySweep({
        limit: 500,
        concurrency: 4,
      });
      expect(sweep.ok).toBe(true);
      if (sweep.ok) {
        expect(sweep.value.sent).toBeGreaterThanOrEqual(1);
      }

      const lastReq = receivedRequests[receivedRequests.length - 1];
      expect(String(lastReq?.headers["webhook-id"] ?? "")).toBe(firstWebhookId);
      expect(lastReq?.body).toContain('"status":"deleted"');
      expect(lastReq?.body).toContain('"blocks":[]');

      const lateStaleComplete = await completeDelivery(
        workerDb,
        crashAuth.value,
        {
          deliveryId: staleDeliveryId,
          leaseToken: staleLeaseToken,
          outcome: { verdict: "sent", httpStatus: 200 },
          startedAt: new Date(),
        },
      );
      expect(lateStaleComplete).toEqual({
        ok: true,
        value: { kind: "stale_lease" },
      });

      const secondPost = await apiRuntime.runPostMessage(owner, {
        conversationId: liveConvId,
        idempotencyKey: `tls-second-${randomUUID()}`,
        blocks: [{ type: "text", text: "One notice for each message" }],
      });
      if (!secondPost.ok) throw new Error(secondPost.error._tag);
      expect<unknown>(await notices.next()).toEqual(
        await newestNoticeOf(admin, secondPost.value.id),
      );
    } finally {
      await apiRuntime.dispose();
    }

    const notifierFailErrors = noticeQueue<string>();
    let failedNotices = 0;
    const failingNotifierRuntime = createProcessRuntime(
      createRlsProcessLayer(apiDb, {
        secretCipher: cipher,
        egressPolicy: { allowLoopback: true, ca: caPem },
      }),
      {
        destinationPolicy: { allowLoopback: true },
        deliveryNotifier: async () => {
          failedNotices += 1;
          throw new Error(
            `trigger unavailable ${failedNotices} whsec_should_be_redacted_123456`,
          );
        },
        onDeliveryNotifyError: (reason) => notifierFailErrors.push(reason),
      },
    );
    try {
      for (const attempt of [1, 2]) {
        const okDespiteNotifyFail = await failingNotifierRuntime.runPostMessage(
          owner,
          {
            conversationId: liveConvId,
            idempotencyKey: `notify-fail-${randomUUID()}`,
            blocks: [{ type: "text", text: "commits even if notifier fails" }],
          },
        );
        expect(okDespiteNotifyFail.ok).toBe(true);
        const notifyError = await notifierFailErrors.next();
        expect(notifyError).toContain(`trigger unavailable ${attempt}`);
        expect(notifyError).not.toContain("whsec_should_be_redacted_123456");
      }
    } finally {
      await failingNotifierRuntime.dispose();
    }
  });

  test("[control:worker-node-runtime] worker delivery bundle executes cleanly under Node 22 with zero Bun dependencies", async () => {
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
          'import { createConfiguredWorkerRuntime } from "./delivery.js";',
          "const handle = createConfiguredWorkerRuntime(process.env, { maxPoolSize: 2 });",
          "try {",
          "  const valid = await handle.runtime.runDeliveryJob({ workspaceId: process.env.TEST_WS_A, outboxId: process.env.TEST_OUTBOX_A });",
          "  const forged = await handle.runtime.runDeliveryJob({ workspaceId: process.env.TEST_WS_B, outboxId: process.env.TEST_OUTBOX_A });",
          "  console.log(JSON.stringify({ nodeVersion: process.versions.node, validOk: valid.ok, forgedOk: forged.ok, stoppedBy: valid.ok ? valid.value.stoppedBy : null }));",
          "} finally {",
          "  await handle.close();",
          "}",
        ].join("\n"),
        "utf8",
      );

      const configuredHandle = createConfiguredWorkerRuntime(
        {
          WORKER_DATABASE_URL: WORKER_RUNTIME_URL,
          NECH_SECRET_KEYS: secretKeysEnv,
          NECH_SECRET_ACTIVE_KEY_ID: "k1",
          NODE_ENV: "test",
        },
        { maxPoolSize: 1 },
      );
      await configuredHandle.close();

      const proc = Bun.spawnSync(["node", runnerScript], {
        env: {
          ...process.env,
          WORKER_DATABASE_URL: WORKER_RUNTIME_URL,
          NECH_SECRET_KEYS: secretKeysEnv,
          NECH_SECRET_ACTIVE_KEY_ID: "k1",
          NODE_ENV: "test",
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
        stoppedBy: "drained",
      });
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });
});
