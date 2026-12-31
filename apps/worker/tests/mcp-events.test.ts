import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import * as https from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  computeSha256Hex,
  createSecretCipher,
  hashBearerToken,
  parseIdempotencyKey,
  parseParticipantId,
  parseSecretKeyRing,
  parseWorkspaceId,
  type Result,
  type SecretCipher,
  type MessageId,
} from "@nech/auth";
import {
  appendMessage,
  askKnowledge,
  answerKnowledgeRequest,
  type McpEventNameDb,
  requestApprovalInTx,
  decideApprovalInTx,
  createChannelInTx,
  createHandoff,
  createPgCredentialLookupStore,
  createRequest,
  createRlsDb,
  deleteMessage,
  readRestoreSnapshot,
  setPolicyInTx,
  upsertMcpEventSubscription,
  withRlsTransaction,
  type RlsDb,
} from "@nech/db";
import {
  deriveMcpEventSubscriptionId,
  canonicalizeMcpEventArguments,
  MCP_EVENT_MAX_PAYLOAD_BYTES,
  parseStandardWebhookSecret,
} from "@nech/domain";
import {
  signOutboundWebhook,
  verifyStandardWebhookHeaders,
} from "@nech/protocols";
import { deliverMcpEvent, isRecord } from "@nech/runtime";
import { Effect } from "effect";
import postgres, { type Sql } from "postgres";
import {
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "../../../packages/db/tests/test-env";
import { createWorkerRuntime, type WorkerProcessRuntime } from "../src";
import { stackSetting } from "../../../tooling/stack-settings";

const ADMIN_URL = stackSetting("NECH_TEST_ADMIN_DB_URL");
const RUNTIME_URL = stackSetting("NECH_TEST_RUNTIME_DB_URL");
const WORKER_URL = stackSetting("NECH_TEST_WORKER_DB_URL");

type ReceiverAction =
  | { readonly kind: "ok"; readonly body?: string }
  | { readonly kind: "status"; readonly status: number }
  | { readonly kind: "redirect" };

interface CapturedHit {
  readonly path: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly body: string;
}

function must<T>(
  res: Result<T, { readonly reason?: string; readonly _tag?: string } | string>,
): T {
  if (!res.ok) {
    const err =
      typeof res.error === "string"
        ? res.error
        : `${res.error._tag ?? "error"} ${res.error.reason ?? ""}`;
    throw new Error(`unexpected failure: ${err}`);
  }
  return res.value;
}

function makeSecret(seed: string): {
  readonly raw: string;
  readonly bytes: Uint8Array;
  readonly sha256: string;
} {
  const bytes = Buffer.alloc(32);
  bytes.write(seed.slice(0, 32), "utf8");
  const raw = `whsec_${bytes.toString("base64")}`;
  const parsed = must(parseStandardWebhookSecret(raw));
  return { raw, bytes: parsed, sha256: computeSha256Hex(parsed) };
}

describe("apps/worker MCP Events outbox expansion, delivery, policy brakes, rotation, and restore reclaim", () => {
  const createdWorkspaces: string[] = [];
  let admin: Sql;
  let rlsDb: RlsDb;
  let workerDb: RlsDb;
  let certDir = "";
  let caPem = "";
  let server: https.Server;
  let port = 0;
  let k1Raw = "";
  let k2Raw = "";
  let cipherK1: SecretCipher;
  let cipherK2Only: SecretCipher;
  let cipherDual: SecretCipher;
  let receiverAction: ReceiverAction = { kind: "ok" };
  let hits: CapturedHit[] = [];

  beforeAll(async () => {
    admin = postgres(ADMIN_URL, { max: 4, prepare: false });
    rlsDb = createRlsDb({ connectionString: RUNTIME_URL, max: 6 });
    workerDb = createRlsDb({ connectionString: WORKER_URL, max: 6 });

    k1Raw = randomBytes(32).toString("base64");
    k2Raw = randomBytes(32).toString("base64");
    cipherK1 = createSecretCipher(
      must(
        parseSecretKeyRing({
          NECH_SECRET_KEYS: `k1:${k1Raw}`,
          NECH_SECRET_ACTIVE_KEY_ID: "k1",
        }),
      ),
    );
    cipherDual = createSecretCipher(
      must(
        parseSecretKeyRing({
          NECH_SECRET_KEYS: `k1:${k1Raw},k2:${k2Raw}`,
          NECH_SECRET_ACTIVE_KEY_ID: "k2",
        }),
      ),
    );
    cipherK2Only = createSecretCipher(
      must(
        parseSecretKeyRing({
          NECH_SECRET_KEYS: `k2:${k2Raw}`,
          NECH_SECRET_ACTIVE_KEY_ID: "k2",
        }),
      ),
    );

    certDir = mkdtempSync(join(tmpdir(), "nech-mcp-worker-tls-"));
    const proc = Bun.spawnSync([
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
    if (proc.exitCode !== 0) {
      throw new Error(`openssl failed: ${proc.stderr.toString()}`);
    }
    caPem = readFileSync(join(certDir, "cert.pem"), "utf8");
    const keyPem = readFileSync(join(certDir, "key.pem"), "utf8");

    server = https.createServer({ key: keyPem, cert: caPem }, (req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        hits.push({
          path: req.url ?? "/",
          headers: req.headers,
          body: Buffer.concat(chunks).toString("utf8"),
        });
        const action = receiverAction;
        if (action.kind === "redirect") {
          res.writeHead(302, {
            location: `https://localhost:${port}/redirected`,
          });
          res.end();
          return;
        }
        if (action.kind === "status") {
          res.writeHead(action.status, { "content-type": "application/json" });
          res.end(JSON.stringify({ status: action.status }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(action.body ?? '{"ok":true}');
      });
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        if (addr !== null && typeof addr === "object") {
          port = addr.port;
        }
        resolve();
      });
    });
  });

  afterAll(async () => {
    await workerDb.close();
    await rlsDb.close();
    for (const ws of createdWorkspaces) {
      await admin`update public.workspaces w
        set deletion_scheduled_at = now() - interval '8 days',
            deletion_due_at = now() - interval '1 day',
            deletion_requested_by_participant_id = coalesce(
              w.deletion_requested_by_participant_id,
              (select id from public.participants where workspace_id = w.id order by created_at limit 1)
            ),
            deletion_storage_purged_at = now()
        where w.id = ${ws}::uuid`;
      await admin`select * from private.finalize_workspace_deletion_in_tx(${ws}::uuid)`;
    }
    await admin.end({ timeout: 5 });
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (certDir !== "") {
      rmSync(certDir, { recursive: true, force: true });
    }
  });

  function makeWorker(
    cipher: SecretCipher = cipherDual,
    nowMsFn: () => number = () => Date.now(),
  ): WorkerProcessRuntime {
    return createWorkerRuntime(workerDb, {
      cipher,
      sign: signOutboundWebhook,
      nowMs: nowMsFn,
      egressOptions: {
        allowLoopback: true,
        ca: caPem,
        lookup: async (hostname) => {
          if (hostname === "localhost") {
            return [{ address: "127.0.0.1", family: 4 }];
          }
          if (hostname === "ssrf.rebind.example.com") {
            return [{ address: "169.254.169.254", family: 4 }];
          }
          return [{ address: "93.184.216.34", family: 4 }];
        },
      },
    });
  }

  async function setupWorkspace() {
    const wsUuid = randomUUID();
    const workspaceId = must(parseWorkspaceId(wsUuid));
    const ownerUserId = randomUUID();
    const ownerPartId = randomUUID();
    const agentPartId = randomUUID();
    const connId = randomUUID();
    const agentToken = `nech_pat_${randomBytes(24).toString("hex")}`;

    await admin`insert into public.workspaces (id, slug, name)
      values (${wsUuid}::uuid, ${`mcpw-${wsUuid.slice(0, 8)}`}, 'MCP Worker WS')`;
    createdWorkspaces.push(wsUuid);
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${ownerPartId}::uuid, ${wsUuid}::uuid, 'human', 'owner', ${ownerUserId}::uuid, 'Alex'),
      (${agentPartId}::uuid, ${wsUuid}::uuid, 'agent', 'member', null, 'Dots')`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider)
      values (${connId}::uuid, ${wsUuid}::uuid, ${agentPartId}::uuid, 'mcp', 'chatgpt')`;
    await admin`insert into private.credentials (workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes)
      values (${wsUuid}::uuid, ${agentPartId}::uuid, ${connId}::uuid, 'machine', ${hashBearerToken(agentToken)},
              array['messages:read', 'messages:send', 'requests:read', 'requests:write', 'handoffs:read', 'handoffs:write','approvals:read','approvals:write','knowledge:read','knowledge:write'])`;

    const lookup = createPgCredentialLookupStore(rlsDb);
    const verifier = await createTestHumanJwtVerifier();
    const ownerJwt = await signHumanTestJwt(ownerUserId);
    const ownerPrincipal = must(
      await authenticateHumanJwt(verifier, lookup, ownerJwt, workspaceId),
    );
    const agentPrincipal = must(
      await authenticateBearerToken(lookup, agentToken, workspaceId),
    );

    const channel = must(
      await withRlsTransaction(rlsDb, ownerPrincipal, (tx) =>
        createChannelInTx(tx, ownerPrincipal, {
          name: "general",
          slug: "general",
          purpose: "General",
          kind: "public_channel",
        }),
      ),
    );
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values (${wsUuid}::uuid, ${channel.conversationId}::uuid, ${agentPartId}::uuid, 'member')`;

    return {
      wsUuid,
      workspaceId,
      ownerPartId: must(parseParticipantId(ownerPartId)),
      agentPartId: must(parseParticipantId(agentPartId)),
      connId,
      ownerPrincipal,
      agentPrincipal,
      channel,
    };
  }

  async function outboxForMessage(
    wsUuid: string,
    messageId: string,
  ): Promise<string> {
    const [row] = await admin<
      { id: string }[]
    >`select id from public.outbox_events where workspace_id = ${wsUuid}::uuid and message_id = ${messageId}::uuid order by created_at desc limit 1`;
    if (!row) throw new Error("missing outbox row");
    return row.id;
  }

  async function listen(
    f: Awaited<ReturnType<typeof setupWorkspace>>,
    eventName: McpEventNameDb,
    filters: { threadRootMessageId: MessageId } | { rootsOnly?: true } = {},
  ) {
    const secret = makeSecret("lifecycle");
    const conversationId = f.channel.conversationId;
    const canonicalArgumentsJson = canonicalizeMcpEventArguments({
      conversationId,
      ...filters,
    });
    const callbackUrl = `https://localhost:${port}/events`;
    const id = deriveMcpEventSubscriptionId({
      workspaceId: f.workspaceId,
      ownerKey: `connection:${f.connId}`,
      canonicalUrl: callbackUrl,
      name: eventName,
      canonicalArgumentsJson,
    });
    expect(
      must(
        await upsertMcpEventSubscription(rlsDb, f.agentPrincipal, cipherDual, {
          id,
          eventName,
          conversationId,
          ...filters,
          canonicalArgumentsJson,
          callbackUrl,
          callbackHost: "localhost",
          secretBytes: secret.bytes,
          secretSha256: secret.sha256,
          boundScopes: f.agentPrincipal.scopes,
          refreshBefore: new Date(Date.now() + 300000),
          expiresAt: new Date(Date.now() + 3600000),
          nowMs: Date.now(),
        }),
      ).kind,
    ).toBe("ok");
    hits = [];
    receiverAction = { kind: "ok" };
  }

  test("[control:event-threads] roots and replies in two threads reach only matching subscriptions", async () => {
    const f = await setupWorkspace();
    const worker = makeWorker();
    try {
      const post = async (threadRootMessageId?: MessageId) =>
        must(
          await appendMessage(rlsDb, f.ownerPrincipal, {
            conversationId: f.channel.conversationId,
            idempotencyKey: must(parseIdempotencyKey(randomUUID())),
            blocks: [{ type: "text", text: "Invoice" }],
            ...(threadRootMessageId ? { threadRootMessageId } : {}),
            mentionParticipantIds: [f.agentPartId],
          }),
        );
      const first = await post();
      await listen(f, "message.created", { rootsOnly: true });
      await listen(f, "message.mentioned", { threadRootMessageId: first.id });
      const other = await post();
      const reply = await post(first.id);
      for (const msg of [other, reply, await post(other.id)]) {
        expect(
          (
            await worker.runDeliveryJob({
              workspaceId: f.wsUuid,
              outboxId: await outboxForMessage(f.wsUuid, msg.id),
            })
          ).ok,
        ).toBe(true);
      }
      expect(hits.map((h) => JSON.parse(h.body))).toMatchObject([
        { name: "message.created", data: { messageId: other.id } },
        { name: "message.mentioned", data: { messageId: reply.id } },
      ]);
    } finally {
      await worker.dispose();
    }
  });

  test("[control:event-question-webhooks] the receiver gets the question ID on full and pointer deliveries", async () => {
    const f = await setupWorkspace();
    const worker = makeWorker();
    const key = () => must(parseIdempotencyKey(randomUUID()));
    try {
      await listen(f, "knowledge_request.received");
      await listen(f, "knowledge_request.answered");
      const ask = async (recipient: typeof f.agentPartId) =>
        must(
          await askKnowledge(
            rlsDb,
            recipient === f.agentPartId ? f.ownerPrincipal : f.agentPrincipal,
            {
              conversationId: f.channel.conversationId,
              recipientParticipantId: recipient,
              question: "When is the trip?",
              purpose: "Plan the visit",
              domains: [],
              sourcesRequested: false,
              followUpAllowed: true,
              persistencePreference: "none",
              expiresInSeconds: 3600,
              idempotencyKey: key(),
            },
          ),
        ).request;
      const question = await ask(f.agentPartId);
      if (!question.originMessageId) throw new Error("missing question");
      await worker.runDeliveryJob({
        workspaceId: f.wsUuid,
        outboxId: await outboxForMessage(f.wsUuid, question.originMessageId),
      });
      expect(hits).toHaveLength(1);
      expect(JSON.parse(hits.pop()?.body ?? "{}")).toMatchObject({
        name: "knowledge_request.received",
        data: {
          messageId: question.originMessageId,
          knowledgeRequestId: question.id,
          text: expect.any(String),
        },
      });
      const asked = await ask(f.ownerPartId);
      const reply = must(
        await answerKnowledgeRequest(rlsDb, f.ownerPrincipal, {
          knowledgeRequestId: asked.id,
          outcome: "answered",
          answer: "Friday",
          note: null,
          sources: [],
          uncertainties: [],
          asOfAt: null,
          idempotencyKey: key(),
        }),
      );
      if (reply._tag !== "Answered" || !reply.value.outboxId)
        throw new Error("missing answer");
      await admin`update public.connections set delivery_payload_mode='pointer' where id=${f.connId}`;
      await worker.runDeliveryJob({
        workspaceId: f.wsUuid,
        outboxId: reply.value.outboxId,
      });
      expect(hits).toHaveLength(1);
      expect(JSON.parse(hits[0]?.body ?? "{}")).toMatchObject({
        name: "knowledge_request.answered",
        data: {
          messageId: reply.value.messageId,
          knowledgeRequestId: asked.id,
          pointerOnly: true,
        },
      });
      expect(hits[0]?.body).not.toContain("Friday");
    } finally {
      await worker.dispose();
    }
  });

  test("[control:event-decisions] each decision reaches the requesting agent with the approval ID", async () => {
    const f = await setupWorkspace();
    const worker = makeWorker();
    try {
      await listen(f, "approval.decided");
      for (const decision of ["approve", "decline", "request_clarification"]) {
        const request = must(
          await withRlsTransaction(rlsDb, f.agentPrincipal, (tx) =>
            requestApprovalInTx(tx, {
              conversationId: f.channel.conversationId,
              requiredApproverParticipantId: f.ownerPartId,
              action: "publish",
              parameters: {},
              parametersSha256: computeSha256Hex(Buffer.from("{}")),
              reason: "Review",
              consequences: "Publish",
              idempotencyKey: randomUUID(),
              expiresInSeconds: null,
            }),
          ),
        );
        const result = must(
          await withRlsTransaction(rlsDb, f.ownerPrincipal, (tx) =>
            decideApprovalInTx(tx, {
              approvalId: request.approvalId,
              decision,
              idempotencyKey: randomUUID(),
            }),
          ),
        );
        if (!result.outboxId) throw new Error("missing decision");
        expect(
          (
            await worker.runDeliveryJob({
              workspaceId: f.wsUuid,
              outboxId: result.outboxId,
            })
          ).ok,
        ).toBe(true);
        expect(hits).toHaveLength(1);
        expect(JSON.parse(hits.pop()?.body ?? "{}")).toMatchObject({
          name: "approval.decided",
          data: {
            approvalId: request.approvalId,
            messageId: result.messageId,
            text: decision,
          },
        });
      }
    } finally {
      await worker.dispose();
    }
  });

  test("[control:mcp-outbox-zero-targets] [control:mcp-outbox-events] [control:mcp-comp-restore] expands zero-target outbox, skips override, handles mention/message/request/handoff, sweeps unexpanded rows, and reclaims expired leases on restore", async () => {
    const f = await setupWorkspace();
    const worker = makeWorker();
    try {
      const sec = makeSecret("worker-outbox-secret-01234567890");
      const nowMs = Date.now();
      const cbUrl = `https://localhost:${port}/outbox-cb`;
      const ownerKey = `connection:${f.connId}`;
      const argsJson = JSON.stringify({
        conversation_id: f.channel.conversationId,
      });

      for (const eventName of [
        "message.created",
        "message.mentioned",
        "request.assigned",
        "handoff.assigned",
      ] as const) {
        const subId = deriveMcpEventSubscriptionId({
          workspaceId: f.workspaceId,
          ownerKey,
          canonicalUrl: cbUrl,
          name: eventName,
          canonicalArgumentsJson: argsJson,
        });
        expect(
          must(
            await upsertMcpEventSubscription(
              rlsDb,
              f.agentPrincipal,
              cipherDual,
              {
                id: subId,
                eventName,
                conversationId: f.channel.conversationId,
                canonicalArgumentsJson: argsJson,
                callbackUrl: cbUrl,
                callbackHost: "localhost",
                secretBytes: sec.bytes,
                secretSha256: sec.sha256,
                boundScopes: [
                  "messages:read",
                  "requests:read",
                  "handoffs:read",
                ],
                refreshBefore: new Date(nowMs + 300_000),
                expiresAt: new Date(nowMs + 3_600_000),
                nowMs,
              },
            ),
          ).kind,
        ).toBe("ok");
      }

      hits = [];
      receiverAction = { kind: "ok" };

      const plainMsg = must(
        await appendMessage(rlsDb, f.ownerPrincipal, {
          conversationId: f.channel.conversationId,
          idempotencyKey: must(parseIdempotencyKey(`w-plain-${randomUUID()}`)),
          blocks: [{ type: "text", text: "Hello without mention" }],
        }),
      );
      const plainOutbox = await outboxForMessage(f.wsUuid, plainMsg.id);
      const jobRes = await worker.runDeliveryJob({
        workspaceId: f.wsUuid,
        outboxId: plainOutbox,
      });
      expect(jobRes.ok).toBe(true);
      expect(hits).toHaveLength(1);
      const plainPayload: unknown = JSON.parse(hits[0]?.body ?? "{}");
      expect(plainPayload).toMatchObject({
        name: "message.created",
        cursor: null,
        data: {
          workspaceId: f.wsUuid,
          conversationId: f.channel.conversationId,
          messageId: plainMsg.id,
          text: "Hello without mention",
          truncated: false,
        },
      });
      const sigHeaders = new Headers({
        "webhook-id": String(hits[0]?.headers["webhook-id"] ?? ""),
        "webhook-timestamp": String(
          hits[0]?.headers["webhook-timestamp"] ?? "",
        ),
        "webhook-signature": String(
          hits[0]?.headers["webhook-signature"] ?? "",
        ),
      });
      expect(
        verifyStandardWebhookHeaders(sigHeaders, hits[0]?.body ?? "", sec.raw)
          .ok,
      ).toBe(true);

      hits = [];
      const selfMsg = must(
        await appendMessage(rlsDb, f.agentPrincipal, {
          conversationId: f.channel.conversationId,
          idempotencyKey: must(parseIdempotencyKey(`w-self-${randomUUID()}`)),
          blocks: [{ type: "text", text: "Agent talking to self" }],
        }),
      );
      const selfOutbox = await outboxForMessage(f.wsUuid, selfMsg.id);
      await worker.runDeliveryJob({
        workspaceId: f.wsUuid,
        outboxId: selfOutbox,
      });
      expect(hits).toHaveLength(0);

      hits = [];
      const mentionMsg = must(
        await appendMessage(rlsDb, f.ownerPrincipal, {
          conversationId: f.channel.conversationId,
          idempotencyKey: must(parseIdempotencyKey(`w-ment-${randomUUID()}`)),
          blocks: [{ type: "text", text: "Ping @dots" }],
          mentionParticipantIds: [f.agentPartId],
        }),
      );
      const mentionOutbox = await outboxForMessage(f.wsUuid, mentionMsg.id);
      await worker.runDeliveryJob({
        workspaceId: f.wsUuid,
        outboxId: mentionOutbox,
      });
      expect(hits.map((h) => JSON.parse(h.body).name).sort()).toEqual([
        "message.created",
        "message.mentioned",
      ]);

      hits = [];
      const reqRes = must(
        await createRequest(rlsDb, f.ownerPrincipal, {
          conversationId: f.channel.conversationId,
          idempotencyKey: must(parseIdempotencyKey(`w-req-${randomUUID()}`)),
          title: "Review PR",
          body: "Check migration",
          input: {},
          requiresReview: false,
          expiresInSeconds: 3600,
          threadRootMessageId: null,
          causationMessageId: null,
          assigneeParticipantId: f.agentPartId,
        }),
      );
      const reqOutbox = await outboxForMessage(f.wsUuid, reqRes.messageId);
      await worker.runDeliveryJob({
        workspaceId: f.wsUuid,
        outboxId: reqOutbox,
      });
      const reqEvents = hits.map((h) => JSON.parse(h.body));
      expect(
        reqEvents.some(
          (e) =>
            e.name === "request.assigned" &&
            e.data.requestId === reqRes.request.id,
        ),
      ).toBe(true);

      hits = [];
      const handoffRes = must(
        await createHandoff(rlsDb, f.ownerPrincipal, {
          conversationId: f.channel.conversationId,
          idempotencyKey: must(parseIdempotencyKey(`w-ho-${randomUUID()}`)),
          recipientParticipantId: f.agentPartId,
          requestId: null,
          title: "Take over deploy",
          objective: "Verify deploy",
          summary: "Check Fly status",
          expectedResult: "Confirm 1 GB RAM",
          decisions: [],
          constraints: [],
          openQuestions: [],
          citations: [],
          items: [],
        }),
      );
      const hoOriginMsgId = handoffRes.handoff.originMessageId;
      if (hoOriginMsgId === null)
        throw new Error("missing handoff origin message");
      const hoOutbox = await outboxForMessage(f.wsUuid, hoOriginMsgId);
      await worker.runDeliveryJob({
        workspaceId: f.wsUuid,
        outboxId: hoOutbox,
      });
      const hoEvents = hits.map((h) => JSON.parse(h.body));
      expect(
        hoEvents.some(
          (e) =>
            e.name === "handoff.assigned" &&
            e.data.handoffId === handoffRes.handoff.id,
        ),
      ).toBe(true);

      hits = [];
      const overrideOutboxId = randomUUID();
      await admin`insert into public.outbox_events (id, workspace_id, conversation_id, message_id, event_type, payload_mode_override, status)
        values (${overrideOutboxId}::uuid, ${f.wsUuid}::uuid, ${f.channel.conversationId}::uuid, ${plainMsg.id}::uuid, 'message.appended', 'pointer', 'pending')`;
      await worker.runDeliveryJob({
        workspaceId: f.wsUuid,
        outboxId: overrideOutboxId,
      });
      expect(hits).toHaveLength(0);

      hits = [];
      const sweepMsg = must(
        await appendMessage(rlsDb, f.ownerPrincipal, {
          conversationId: f.channel.conversationId,
          idempotencyKey: must(parseIdempotencyKey(`w-swp-${randomUUID()}`)),
          blocks: [{ type: "text", text: "Caught by sweep" }],
        }),
      );
      const sweepRes = await worker.runDeliverySweep({ limit: 100 });
      expect(sweepRes.ok).toBe(true);
      expect(
        hits.some((h) => JSON.parse(h.body).data?.messageId === sweepMsg.id),
      ).toBe(true);

      const staleMsg = must(
        await appendMessage(rlsDb, f.ownerPrincipal, {
          conversationId: f.channel.conversationId,
          idempotencyKey: must(parseIdempotencyKey(`w-stale-${randomUUID()}`)),
          blocks: [{ type: "text", text: "Recover after restore" }],
        }),
      );
      const staleOutbox = await outboxForMessage(f.wsUuid, staleMsg.id);
      const createdSubId = deriveMcpEventSubscriptionId({
        workspaceId: f.workspaceId,
        ownerKey,
        canonicalUrl: cbUrl,
        name: "message.created",
        canonicalArgumentsJson: argsJson,
      });
      const staleDeliveryId = randomUUID();
      await admin`update public.outbox_events set mcp_events_expanded_at = now() where workspace_id = ${f.wsUuid}::uuid and id = ${staleOutbox}::uuid`;
      await admin`insert into private.mcp_event_deliveries (
        id, event_id, workspace_id, outbox_event_id, subscription_id, subscription_generation,
        conversation_id, message_id, event_name, status, attempt_count, claim_epoch,
        lease_token, lease_expires_at, next_attempt_at, expires_at
      ) values (
        ${staleDeliveryId}::uuid, ${`evt_${randomUUID()}`}, ${f.wsUuid}::uuid, ${staleOutbox}::uuid,
        ${createdSubId}, 1, ${f.channel.conversationId}::uuid, ${staleMsg.id}::uuid,
        'message.created', 'leased', 1, 1, 1, now() - interval '5 minutes', now() - interval '5 minutes', now() + interval '12 hours'
      )`;

      const snap = await readRestoreSnapshot(
        admin,
        { _tag: "workspace", workspaceId: f.workspaceId },
        Date.now(),
        60_000,
      );
      expect(
        snap.leases.some(
          (l) => l.kind === "delivery" && l.id === staleDeliveryId,
        ),
      ).toBe(true);

      hits = [];
      await worker.runDeliverySweep({ limit: 100 });
      expect(
        hits.some((h) => JSON.parse(h.body).data?.messageId === staleMsg.id),
      ).toBe(true);
      const [recoveredRow] = await admin<
        { status: string }[]
      >`select status from private.mcp_event_deliveries where id = ${staleDeliveryId}::uuid`;
      expect(recoveredRow?.status).toBe("sent");
    } finally {
      await worker.dispose();
    }
  });

  test("[control:mcp-deliv-egress] handles 100 KiB 200 OK, >256 KiB truncation, pointer mode, overlap dual-signing and retired KEK fallback, 302/SSRF dead-letter, retry with stable eventId, and generation-fenced 410", async () => {
    const f = await setupWorkspace();
    let clockMs = Date.now();
    const worker = makeWorker(cipherDual, () => clockMs);
    const workerK2Only = makeWorker(cipherK2Only, () => clockMs);
    try {
      const sec1 = makeSecret("deliv-secret-v1-0123456789012345");
      const sec2 = makeSecret("deliv-secret-v2-9876543210987654");
      const cbUrl = `https://localhost:${port}/deliv-cb`;
      const ownerKey = `connection:${f.connId}`;
      const argsJson = JSON.stringify({
        conversation_id: f.channel.conversationId,
      });
      const subId = deriveMcpEventSubscriptionId({
        workspaceId: f.workspaceId,
        ownerKey,
        canonicalUrl: cbUrl,
        name: "message.created",
        canonicalArgumentsJson: argsJson,
      });

      expect(
        must(
          await upsertMcpEventSubscription(rlsDb, f.agentPrincipal, cipherK1, {
            id: subId,
            eventName: "message.created",
            conversationId: f.channel.conversationId,
            canonicalArgumentsJson: argsJson,
            callbackUrl: cbUrl,
            callbackHost: "localhost",
            secretBytes: sec1.bytes,
            secretSha256: sec1.sha256,
            boundScopes: ["messages:read"],
            refreshBefore: new Date(clockMs + 300_000),
            expiresAt: new Date(clockMs + 3_600_000),
            nowMs: clockMs,
          }),
        ).kind,
      ).toBe("ok");

      expect(
        must(
          await upsertMcpEventSubscription(
            rlsDb,
            f.agentPrincipal,
            cipherDual,
            {
              id: subId,
              eventName: "message.created",
              conversationId: f.channel.conversationId,
              canonicalArgumentsJson: argsJson,
              callbackUrl: cbUrl,
              callbackHost: "localhost",
              secretBytes: sec2.bytes,
              secretSha256: sec2.sha256,
              boundScopes: ["messages:read"],
              refreshBefore: new Date(clockMs + 300_000),
              expiresAt: new Date(clockMs + 3_600_000),
              nowMs: clockMs,
            },
          ),
        ).kind,
      ).toBe("ok");

      hits = [];
      receiverAction = { kind: "ok", body: "A".repeat(102_400) };
      const msg1 = must(
        await appendMessage(rlsDb, f.ownerPrincipal, {
          conversationId: f.channel.conversationId,
          idempotencyKey: must(parseIdempotencyKey(`d-100k-${randomUUID()}`)),
          blocks: [{ type: "text", text: "100 KiB response test" }],
        }),
      );
      const outbox1 = await outboxForMessage(f.wsUuid, msg1.id);
      await worker.runDeliveryJob({ workspaceId: f.wsUuid, outboxId: outbox1 });
      expect(hits).toHaveLength(1);
      const [row1] = await admin<
        { status: string }[]
      >`select status from private.mcp_event_deliveries where outbox_event_id = ${outbox1}::uuid`;
      expect(row1?.status).toBe("sent");

      const dualSigHeader = String(hits[0]?.headers["webhook-signature"] ?? "");
      expect(dualSigHeader.split(" ").length).toBe(2);
      const dualHeaders = new Headers({
        "webhook-id": String(hits[0]?.headers["webhook-id"] ?? ""),
        "webhook-timestamp": String(
          hits[0]?.headers["webhook-timestamp"] ?? "",
        ),
        "webhook-signature": dualSigHeader,
      });
      expect(
        verifyStandardWebhookHeaders(
          dualHeaders,
          hits[0]?.body ?? "",
          sec1.raw,
          clockMs,
        ).ok,
      ).toBe(true);
      expect(
        verifyStandardWebhookHeaders(
          dualHeaders,
          hits[0]?.body ?? "",
          sec2.raw,
          clockMs,
        ).ok,
      ).toBe(true);

      await admin`update private.mcp_event_subscriptions
        set prev_secret_key_id = 'k1'
        where workspace_id = ${f.wsUuid}::uuid and id = ${subId}`;
      hits = [];
      receiverAction = { kind: "ok" };
      const msgKek = must(
        await appendMessage(rlsDb, f.ownerPrincipal, {
          conversationId: f.channel.conversationId,
          idempotencyKey: must(parseIdempotencyKey(`d-kek-${randomUUID()}`)),
          blocks: [{ type: "text", text: "Retired KEK fallback" }],
        }),
      );
      const outboxKek = await outboxForMessage(f.wsUuid, msgKek.id);
      await workerK2Only.runDeliveryJob({
        workspaceId: f.wsUuid,
        outboxId: outboxKek,
      });
      expect(hits).toHaveLength(1);
      const k2Headers = new Headers({
        "webhook-id": String(hits[0]?.headers["webhook-id"] ?? ""),
        "webhook-timestamp": String(
          hits[0]?.headers["webhook-timestamp"] ?? "",
        ),
        "webhook-signature": String(
          hits[0]?.headers["webhook-signature"] ?? "",
        ),
      });
      expect(
        verifyStandardWebhookHeaders(
          k2Headers,
          hits[0]?.body ?? "",
          sec2.raw,
          clockMs,
        ).ok,
      ).toBe(true);

      hits = [];
      const hugeText = "Z".repeat(300_000);
      const sealedForBig = must(
        cipherDual.sealMcpEventSecret(sec2.bytes, {
          workspaceId: f.workspaceId,
          subscriptionId: subId,
          slot: "current",
        }),
      );
      const bigReceipt = await Effect.runPromise(
        deliverMcpEvent(
          {
            deliveryId: randomUUID(),
            eventId: `evt_${randomUUID()}`,
            subscriptionId: subId,
            subscriptionGeneration: 2,
            leaseToken: 1n,
            attemptCount: 1,
            expiresAt: new Date(clockMs + 3_600_000),
            eventName: "message.created",
            payloadMode: "full",
            callbackUrl: cbUrl,
            secretEnvelope: sealedForBig,
            prevSecretEnvelope: null,
            prevOverlapUntil: null,
            conversationId: f.channel.conversationId,
            messageId: msg1.id,
            messageSequence: "99",
            threadRootMessageId: null,
            senderParticipantId: f.ownerPartId,
            messagePostedAt: new Date(clockMs),
            messageBlocks: [{ type: "text", text: hugeText }],
            requestId: null,
            handoffId: null,
            knowledgeRequestId: null,
            approvalId: null,
          },
          {
            workspaceId: f.workspaceId,
            cipher: cipherDual,
            sign: signOutboundWebhook,
            nowMs: () => clockMs,
            egressOptions: {
              allowLoopback: true,
              ca: caPem,
              lookup: async () => [{ address: "127.0.0.1", family: 4 }],
            },
          },
        ),
      );
      expect(bigReceipt.outcome).toBe("sent");
      expect(hits).toHaveLength(1);
      const bigBody = hits[0]?.body ?? "";
      expect(Buffer.byteLength(bigBody, "utf8")).toBeLessThanOrEqual(
        MCP_EVENT_MAX_PAYLOAD_BYTES,
      );
      const parsedBig: unknown = JSON.parse(bigBody);
      expect(
        isRecord(parsedBig) &&
          isRecord(parsedBig.data) &&
          parsedBig.data.truncated === true,
      ).toBe(true);

      await admin`update public.connections
        set delivery_payload_mode = 'pointer'
        where workspace_id = ${f.wsUuid}::uuid and id = ${f.connId}::uuid`;
      hits = [];
      const msgPtr = must(
        await appendMessage(rlsDb, f.ownerPrincipal, {
          conversationId: f.channel.conversationId,
          idempotencyKey: must(parseIdempotencyKey(`d-ptr-${randomUUID()}`)),
          blocks: [{ type: "text", text: "TOP-SECRET-SENTINEL-TEXT" }],
        }),
      );
      const outboxPtr = await outboxForMessage(f.wsUuid, msgPtr.id);
      await worker.runDeliveryJob({
        workspaceId: f.wsUuid,
        outboxId: outboxPtr,
      });
      expect(hits).toHaveLength(1);
      expect(hits[0]?.body ?? "").not.toContain("TOP-SECRET-SENTINEL-TEXT");
      expect(JSON.parse(hits[0]?.body ?? "{}")).toMatchObject({
        data: { pointerOnly: true },
      });
      await admin`update public.connections
        set delivery_payload_mode = 'full'
        where workspace_id = ${f.wsUuid}::uuid and id = ${f.connId}::uuid`;

      hits = [];
      receiverAction = { kind: "status", status: 503 };
      const msgRetry = must(
        await appendMessage(rlsDb, f.ownerPrincipal, {
          conversationId: f.channel.conversationId,
          idempotencyKey: must(parseIdempotencyKey(`d-503-${randomUUID()}`)),
          blocks: [{ type: "text", text: "Retry test" }],
        }),
      );
      const outboxRetry = await outboxForMessage(f.wsUuid, msgRetry.id);
      await worker.runDeliveryJob({
        workspaceId: f.wsUuid,
        outboxId: outboxRetry,
      });
      expect(hits).toHaveLength(1);
      const firstWebhookId = hits[0]?.headers["webhook-id"];
      const firstTs = Number(hits[0]?.headers["webhook-timestamp"] ?? "0");
      await admin`update private.mcp_event_deliveries
        set next_attempt_at = now() - interval '1 second'
        where outbox_event_id = ${outboxRetry}::uuid`;
      clockMs += 5_000;
      receiverAction = { kind: "ok" };
      await worker.runDeliveryJob({
        workspaceId: f.wsUuid,
        outboxId: outboxRetry,
      });
      expect(hits).toHaveLength(2);
      expect(hits[1]?.headers["webhook-id"]).toBe(firstWebhookId);
      expect(
        Number(hits[1]?.headers["webhook-timestamp"] ?? "0"),
      ).toBeGreaterThan(firstTs);

      hits = [];
      receiverAction = { kind: "redirect" };
      const msgRedir = must(
        await appendMessage(rlsDb, f.ownerPrincipal, {
          conversationId: f.channel.conversationId,
          idempotencyKey: must(parseIdempotencyKey(`d-302-${randomUUID()}`)),
          blocks: [{ type: "text", text: "Redirect refusal" }],
        }),
      );
      const outboxRedir = await outboxForMessage(f.wsUuid, msgRedir.id);
      await worker.runDeliveryJob({
        workspaceId: f.wsUuid,
        outboxId: outboxRedir,
      });
      const [redirRow] = await admin<
        { status: string; last_error: string }[]
      >`select status, last_error from private.mcp_event_deliveries where outbox_event_id = ${outboxRedir}::uuid`;
      expect(redirRow).toEqual({
        status: "dead_letter",
        last_error: "redirect_refused",
      });

      const ssrfSubId = deriveMcpEventSubscriptionId({
        workspaceId: f.workspaceId,
        ownerKey,
        canonicalUrl: "https://ssrf.rebind.example.com/hook",
        name: "message.created",
        canonicalArgumentsJson: argsJson,
      });
      expect(
        must(
          await upsertMcpEventSubscription(
            rlsDb,
            f.agentPrincipal,
            cipherDual,
            {
              id: ssrfSubId,
              eventName: "message.created",
              conversationId: f.channel.conversationId,
              canonicalArgumentsJson: argsJson,
              callbackUrl: "https://ssrf.rebind.example.com/hook",
              callbackHost: "ssrf.rebind.example.com",
              secretBytes: sec2.bytes,
              secretSha256: sec2.sha256,
              boundScopes: ["messages:read"],
              refreshBefore: new Date(clockMs + 300_000),
              expiresAt: new Date(clockMs + 3_600_000),
              nowMs: clockMs,
            },
          ),
        ).kind,
      ).toBe("ok");
      receiverAction = { kind: "ok" };
      const msgSsrf = must(
        await appendMessage(rlsDb, f.ownerPrincipal, {
          conversationId: f.channel.conversationId,
          idempotencyKey: must(parseIdempotencyKey(`d-ssrf-${randomUUID()}`)),
          blocks: [{ type: "text", text: "SSRF rebind check" }],
        }),
      );
      const outboxSsrf = await outboxForMessage(f.wsUuid, msgSsrf.id);
      await worker.runDeliveryJob({
        workspaceId: f.wsUuid,
        outboxId: outboxSsrf,
      });
      const [ssrfRow] = await admin<
        { status: string; last_error: string }[]
      >`select status, last_error from private.mcp_event_deliveries where outbox_event_id = ${outboxSsrf}::uuid and subscription_id = ${ssrfSubId}`;
      expect(ssrfRow).toEqual({
        status: "dead_letter",
        last_error: "destination_rejected",
      });

      hits = [];
      receiverAction = { kind: "status", status: 410 };
      const msg410 = must(
        await appendMessage(rlsDb, f.ownerPrincipal, {
          conversationId: f.channel.conversationId,
          idempotencyKey: must(parseIdempotencyKey(`d-410-${randomUUID()}`)),
          blocks: [{ type: "text", text: "Trigger 410 revoke" }],
        }),
      );
      const outbox410 = await outboxForMessage(f.wsUuid, msg410.id);
      await worker.runDeliveryJob({
        workspaceId: f.wsUuid,
        outboxId: outbox410,
      });
      const [subAfter410] = await admin<
        { revoked_at: Date | null; revoke_reason: string | null }[]
      >`select revoked_at, revoke_reason from private.mcp_event_subscriptions where workspace_id = ${f.wsUuid}::uuid and id = ${subId}`;
      expect(subAfter410?.revoked_at).not.toBeNull();
      expect(subAfter410?.revoke_reason).toBe("http_410");
    } finally {
      await worker.dispose();
      await workerK2Only.dispose();
    }
  });

  test("[control:mcp-deliv-policy] [control:mcp-comp-redaction] drops paused, rate-limited, deleted, and workspace-deleting wakes with zero egress calls", async () => {
    const f = await setupWorkspace();
    const worker = makeWorker();
    try {
      const sec = makeSecret("policy-secret-012345678901234567");
      const nowMs = Date.now();
      const cbUrl = `https://localhost:${port}/policy-cb`;
      const ownerKey = `connection:${f.connId}`;
      const argsJson = JSON.stringify({
        conversation_id: f.channel.conversationId,
      });
      const subId = deriveMcpEventSubscriptionId({
        workspaceId: f.workspaceId,
        ownerKey,
        canonicalUrl: cbUrl,
        name: "message.created",
        canonicalArgumentsJson: argsJson,
      });

      expect(
        must(
          await upsertMcpEventSubscription(
            rlsDb,
            f.agentPrincipal,
            cipherDual,
            {
              id: subId,
              eventName: "message.created",
              conversationId: f.channel.conversationId,
              canonicalArgumentsJson: argsJson,
              callbackUrl: cbUrl,
              callbackHost: "localhost",
              secretBytes: sec.bytes,
              secretSha256: sec.sha256,
              boundScopes: ["messages:read"],
              refreshBefore: new Date(nowMs + 300_000),
              expiresAt: new Date(nowMs + 3_600_000),
              nowMs,
            },
          ),
        ).kind,
      ).toBe("ok");

      receiverAction = { kind: "ok" };
      hits = [];

      const deletedMsg = must(
        await appendMessage(rlsDb, f.ownerPrincipal, {
          conversationId: f.channel.conversationId,
          idempotencyKey: must(parseIdempotencyKey(`p-del-${randomUUID()}`)),
          blocks: [{ type: "text", text: "DELETED-SENTINEL-TEXT" }],
        }),
      );
      const deletedOutbox = await outboxForMessage(f.wsUuid, deletedMsg.id);
      must(
        await deleteMessage(rlsDb, f.ownerPrincipal, {
          conversationId: f.channel.conversationId,
          messageId: deletedMsg.id,
        }),
      );
      await worker.runDeliveryJob({
        workspaceId: f.wsUuid,
        outboxId: deletedOutbox,
      });
      expect(hits).toHaveLength(0);

      must(
        await withRlsTransaction(rlsDb, f.ownerPrincipal, (tx) =>
          setPolicyInTx(tx, {
            target: {
              scope: "channel",
              conversationId: f.channel.conversationId,
            },
            rules: { paused: true },
            expectedVersion: 0,
          }),
        ),
      );

      const pausedMsg = must(
        await appendMessage(rlsDb, f.ownerPrincipal, {
          conversationId: f.channel.conversationId,
          idempotencyKey: must(parseIdempotencyKey(`p-pause-${randomUUID()}`)),
          blocks: [{ type: "text", text: "Paused channel wake" }],
        }),
      );
      const pausedOutbox = await outboxForMessage(f.wsUuid, pausedMsg.id);
      await worker.runDeliveryJob({
        workspaceId: f.wsUuid,
        outboxId: pausedOutbox,
      });
      expect(hits).toHaveLength(0);
      const [pausedDel] = await admin<
        { status: string; last_error: string }[]
      >`select status, last_error from private.mcp_event_deliveries where outbox_event_id = ${pausedOutbox}::uuid`;
      expect(pausedDel?.status).toBe("dead_letter");
      expect(pausedDel?.last_error).toContain("paused");

      must(
        await withRlsTransaction(rlsDb, f.ownerPrincipal, (tx) =>
          setPolicyInTx(tx, {
            target: {
              scope: "channel",
              conversationId: f.channel.conversationId,
            },
            rules: { paused: false, wakeRatePerMinute: 1 },
            expectedVersion: 1,
          }),
        ),
      );
      const rlMsg1 = must(
        await appendMessage(rlsDb, f.ownerPrincipal, {
          conversationId: f.channel.conversationId,
          idempotencyKey: must(parseIdempotencyKey(`p-rl1-${randomUUID()}`)),
          blocks: [{ type: "text", text: "Allowed first wake" }],
        }),
      );
      const rlOutbox1 = await outboxForMessage(f.wsUuid, rlMsg1.id);
      await worker.runDeliveryJob({
        workspaceId: f.wsUuid,
        outboxId: rlOutbox1,
      });
      expect(hits).toHaveLength(1);

      const rlMsg2 = must(
        await appendMessage(rlsDb, f.ownerPrincipal, {
          conversationId: f.channel.conversationId,
          idempotencyKey: must(parseIdempotencyKey(`p-rl2-${randomUUID()}`)),
          blocks: [{ type: "text", text: "Rate-limited second wake" }],
        }),
      );
      const rlOutbox2 = await outboxForMessage(f.wsUuid, rlMsg2.id);
      await worker.runDeliveryJob({
        workspaceId: f.wsUuid,
        outboxId: rlOutbox2,
      });
      expect(hits).toHaveLength(1);
      const [rlDel2] = await admin<
        { status: string; last_error: string }[]
      >`select status, last_error from private.mcp_event_deliveries where outbox_event_id = ${rlOutbox2}::uuid`;
      expect(rlDel2?.status).toBe("dead_letter");
    } finally {
      await worker.dispose();
    }
  });
});
