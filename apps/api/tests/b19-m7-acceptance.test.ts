import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { signOutboundWebhook } from "@nech/protocols";
import {
  createApprovalSweepRuntime,
  createWorkerDb,
  createHeldWakeReleaseRuntime,
  createWorkerRuntime,
  deliverToStoredDestination,
  type DeliveryEnqueueNotification,
} from "@nech/runtime";
import {
  json,
  startReceiver,
  webhookUrl,
  withAgentApi,
} from "./b17-acceptance.test";
import { field, record } from "./b17-connect-routes.test";
import { WORKER_RUNTIME_URL } from "../../../packages/db/tests/test-env";
import {
  newestNoticeOf,
  noticeQueue,
} from "../../../packages/runtime/tests/notices";
import { member, rpc, withMcp } from "./b18-mcp-sessions.test";
import { governanceAgent, openGovernanceStream } from "./b19-realtime.test";

function message(conversationId: string, extra: object = {}) {
  return {
    conversationId,
    idempotencyKey: randomUUID(),
    blocks: [{ type: "text", text: "Review the draft" }],
    ...extra,
  };
}

describe("[control:b19-m7-acceptance] M7 governance", () => {
  test("policy layers only tighten and the worker and admin each release one coalesced pointer", async () => {
    const sink = await startReceiver();
    const posted = noticeQueue<DeliveryEnqueueNotification>();
    try {
      await withAgentApi(
        { deliveryNotifier: async (job) => posted.push(job) },
        async (api, f) => {
          const { channel: conversationId, human, ws: workspaceId } = f;
          const delivery = createWorkerRuntime(api.workerDb, {
            cipher: api.cipher,
            sign: signOutboundWebhook,
            deliver: (_url, req, options) =>
              deliverToStoredDestination(
                "https://localhost:" + sink.loopback.port + "/nech",
                req,
                {
                  ...options,
                  ca: sink.loopback.ca,
                  allowLoopback: true,
                  lookup: async () => [{ address: "127.0.0.1", family: 4 }],
                },
              ),
          });
          const released: DeliveryEnqueueNotification[] = [];
          const release = createHeldWakeReleaseRuntime(api.workerDb, {
            deliveryNotifier: async (job) => {
              if (job.workspaceId === workspaceId) released.push(job);
            },
          });
          try {
            const post = async (path: string, input: object, status = 200) =>
              json(
                await api.request("/v1/" + path, human, "POST", input),
                status,
              );
            const agent = await post(
              "connections",
              {
                displayName: "Reviewer",
                participantKind: "agent",
                transport: "webhook",
                provider: "custom",
                destinationUrl: webhookUrl,
                deliveryPayloadMode: "full",
              },
              201,
            );
            const connectionId = field(agent, "connectionId"),
              participantId = field(agent, "participantId");
            await f.admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role)
          values(${workspaceId},${conversationId},${participantId},'member')`;
            await post(
              "connection-signing-secrets",
              { connectionId, purpose: "outbound_sign" },
              201,
            );
            const token = field(
              await post(
                "connection-credentials",
                { connectionId, scopes: ["messages:read", "requests:read"] },
                201,
              ),
              "rawToken",
            );
            async function deliver(
              jobs: readonly DeliveryEnqueueNotification[],
              messageId: unknown,
              sent: number,
            ) {
              const job = await newestNoticeOf(f.admin, messageId);
              expect<unknown>(jobs).toEqual([job]);
              const { outboxId } = job;
              expect(
                await delivery.runDeliveryJob({ workspaceId, outboxId }),
              ).toMatchObject({
                ok: true,
                value: {
                  targets: sent,
                  attempted: sent,
                  sent,
                  stoppedBy: "drained",
                },
              });
              expect(sink.wakes).toHaveLength(sent);
              return {
                outboxId,
                body: record(JSON.parse(sink.wakes.shift()?.body ?? "{}")),
              };
            }
            const mention = () =>
              post(
                "messages",
                message(conversationId, {
                  mentionParticipantIds: [participantId],
                }),
                201,
              );
            const untargeted = await post(
              "messages",
              message(conversationId),
              201,
            );
            await deliver([await posted.next()], untargeted.id, 0);
            const targeted = await mention();
            const targetedWake = await deliver(
              [await posted.next()],
              targeted.id,
              1,
            );
            expect(targetedWake.body).toMatchObject({
              type: "message.appended",
              data: {
                connectionId,
                message: { id: targeted.id, kind: "message" },
              },
            });
            const request = await post(
              "requests",
              {
                conversationId,
                assigneeParticipantId: participantId,
                title: "Review",
                body: "Check the draft",
                idempotencyKey: randomUUID(),
              },
              201,
            );
            const requestId = field(request.request, "id");
            const requestWake = await deliver(
              [await posted.next()],
              request.messageId,
              1,
            );
            expect(requestWake.body).toMatchObject({
              type: "message.appended",
              data: {
                connectionId,
                message: { id: request.messageId, kind: "request", requestId },
              },
            });
            const effective = async () =>
              json(
                await api.request(
                  "/v1/policies/effective?conversationId=" +
                    conversationId +
                    "&requestId=" +
                    requestId,
                  token,
                ),
              );
            expect(await effective()).toMatchObject({
              rules: {
                wakeMode: "mentions_and_requests",
                maxHopDepth: 3,
                maxWorkflowMessages: 20,
                burstPerMinute: 30,
              },
            });
            const participant = { scope: "participant", participantId };
            const set = (target: object, rules: object, expectedVersion = 0) =>
              post("policies", { target, rules, expectedVersion });
            await set(
              { scope: "workspace" },
              { maxHopDepth: 2, blockedActions: ["publish"] },
            );
            await set(
              { scope: "channel", conversationId },
              { maxHopDepth: 5, maxWorkflowMessages: 12 },
            );
            await set(participant, {
              maxWorkflowMessages: 30,
              burstPerMinute: 8,
            });
            await set(
              { scope: "request", requestId },
              {
                wakeMode: "all_messages",
                burstPerMinute: 15,
                maxApprovalTtlSeconds: 900,
              },
            );
            expect(await effective()).toMatchObject({
              rules: {
                wakeMode: "mentions_and_requests",
                maxHopDepth: 2,
                maxWorkflowMessages: 12,
                burstPerMinute: 8,
                maxApprovalTtlSeconds: 900,
                blockedActions: ["publish"],
              },
            });
            const held = async () =>
              (await json(await api.request("/v1/deliveries/held", human)))
                .items;
            const sweep = async () => {
              expect(await release.runHeldWakeRelease()).toMatchObject({
                ok: true,
                value: { stoppedBy: "drained", failed: 0 },
              });
              return released.splice(0);
            };
            let version = 1;
            for (const via of ["worker", "admin"]) {
              await set(participant, { paused: true }, version++);
              const older = await mention();
              await deliver([await posted.next()], older.id, 0);
              const latest = await mention();
              await deliver([await posted.next()], latest.id, 0);
              expect(await sweep()).toEqual([]);
              expect(await held()).toMatchObject([
                {
                  connectionId,
                  conversationId,
                  heldCount: 2,
                  holdReason: "paused",
                  latestMessageId: latest.id,
                  latestSequence: latest.sequence,
                },
              ]);
              let releaseJobs: DeliveryEnqueueNotification[];
              if (via === "worker") {
                await set(participant, { paused: false }, version++);
                releaseJobs = await sweep();
              } else {
                expect(
                  await post("deliveries/release-held", {
                    connectionId,
                    conversationId,
                  }),
                ).toMatchObject({ outcome: "released" });
                releaseJobs = [await posted.next()];
              }
              const { body, outboxId } = await deliver(
                releaseJobs,
                latest.id,
                1,
              );
              const [receipt] =
                await f.admin`select id from public.deliveries where outbox_id=${outboxId} and connection_id=${connectionId}`;
              expect(body).toEqual({
                event: "message.appended",
                workspaceId,
                conversationId,
                deliveryId: field(receipt, "id"),
                messageId: latest.id,
                sequence: latest.sequence,
                threadRootMessageId: null,
                postedAt: latest.postedAt,
              });
              expect(await held()).toEqual([]);
              expect(await sweep()).toEqual([]);
            }
            const afterRelease = await mention();
            await deliver([await posted.next()], afterRelease.id, 0);
          } finally {
            await release.dispose();
            await delivery.dispose();
          }
        },
      );
    } finally {
      await sink.close();
    }
  });

  test("human input resets depth, request transitions share one budget and root messages hit the burst cap", () =>
    withAgentApi({}, async (api, f) => {
      const sender = await governanceAgent(f),
        peer = await governanceAgent(f);
      const post = async (
        path: string,
        token: string,
        body: object,
        status: number,
      ) => json(await api.request("/v1/" + path, token, "POST", body), status);
      const send = (token: string, extra: object = {}, status = 201) =>
        post("messages", token, message(f.channel, extra), status);
      const breach = (message: string) => ({
        error: { code: "POLICY_BUDGET_EXCEEDED", message },
      });
      const depth = async (id: string) =>
        (
          await f.admin`select hop_depth,workflow_key from public.messages where id=${id}`
        )[0];
      const root = field(await send(sender.token), "id");
      let cause = root;
      for (const hop of [1, 2, 3]) {
        if (hop > 1)
          cause = field(await send(sender.token, { causationId: cause }), "id");
        expect(await depth(cause)).toEqual({
          hop_depth: hop,
          workflow_key: root,
        });
      }
      expect(await send(sender.token, { causationId: cause }, 409)).toEqual(
        breach("hop_depth 4 is above the limit 3"),
      );
      const reset = field(await send(f.human, { causationId: cause }), "id");
      expect(await depth(reset)).toEqual({ hop_depth: 0, workflow_key: reset });
      const reply = field(
        await send(sender.token, { causationId: reset, correlationId: reset }),
        "id",
      );
      expect(await depth(reply)).toEqual({ hop_depth: 1, workflow_key: reset });

      const created = await post(
        "requests",
        sender.token,
        {
          conversationId: f.channel,
          assigneeParticipantId: peer.participant,
          title: "Review",
          body: "Review the draft",
          idempotencyKey: randomUUID(),
        },
        201,
      );
      const requestId = field(created.request, "id");
      const transition = (
        action: string,
        actor: string,
        extra: object = {},
        status = 200,
      ) =>
        post(
          "requests/" + action,
          actor,
          { requestId, idempotencyKey: randomUUID(), ...extra },
          status,
        );
      await transition("accept", peer.token);
      const ask = (status = 200) =>
        transition(
          "ask-input",
          peer.token,
          { question: "Which version?" },
          status,
        );
      for (let round = 0; round < 9; round++) {
        await ask();
        await transition("provide-input", sender.token, {
          answer: "Draft " + round,
        });
      }
      const limit = breach("workflow_budget 21 is above the limit 20");
      expect(await ask(409)).toEqual(limit);
      expect(await send(peer.token, { correlationId: requestId }, 409)).toEqual(
        limit,
      );
      expect(
        (
          await f.admin`select count(*)::int as messages, max(hop_depth) as depth from public.messages where workspace_id=${f.ws} and workflow_key=${requestId}`
        )[0],
      ).toEqual({ messages: 20, depth: 1 });

      const burst = await governanceAgent(f);
      const startedAt = performance.now();
      let sent = 0;
      let refusal: Response | null = null;
      while (refusal === null && sent < 60) {
        const response = await api.request(
          "/v1/messages",
          burst.token,
          "POST",
          message(f.channel),
        );
        if (response.status === 201) sent += 1;
        else refusal = response;
      }
      const slotsThatCameBack = Math.ceil(
        (performance.now() - startedAt) / 2_000,
      );
      if (refusal === null) throw new Error("the burst cap refused nothing");
      expect(await json(refusal, 409)).toEqual(
        breach("burst 31 is above the limit 30"),
      );
      expect(sent).toBeGreaterThanOrEqual(30);
      expect(sent).toBeLessThanOrEqual(30 + slotsThatCameBack);
    }));

  test("a human decides an MCP approval once and the expiry worker closes an overdue approval", () =>
    withMcp(async (f) => {
      const bot = await governanceAgent(f),
        contact = await f.join(),
        other = await member(f);
      expect(await f.broker.start()).toEqual({ ok: true, value: undefined });
      const events = await openGovernanceStream(f, bot.token, true);
      expect(await events.next()).toMatchObject([{ event: "ready" }]);
      expect(await events.next()).toMatchObject([{ event: "resync" }]);
      const session = await f.open(bot.token);
      async function mcp(method: string, params: Record<string, unknown> = {}) {
        const response = await f.post(session, rpc(method, params), bot.token);
        return record((await json(response)).result);
      }
      const call = (name: string, input: object) =>
        mcp("tools/call", { name, arguments: input });
      const tools = (await mcp("tools/list")).tools;
      if (Array.isArray(tools) === false) throw Error("missing MCP tools");
      const names = tools.map((tool) => field(tool, "name"));
      expect(names).toContain("approvals_request");
      expect(names).toContain("approvals_consume");
      expect(names).not.toContain("approvals_decide");
      const binding = { action: "publish", parameters: { edition: 7 } };
      const pending = record(
        (
          await call("approvals_request", {
            ...binding,
            conversationId: f.channel,
            requiredApproverParticipantId: f.owner,
            reason: "Review draft",
            consequences: "Public release",
            idempotencyKey: randomUUID(),
          })
        ).structuredContent,
      );
      expect(pending.status).toBe("pending");
      const approvalId = field(pending, "approvalId");
      expect(await events.next()).toContainEqual({
        event: "approval.updated",
        data: { workspaceId: f.ws, conversationId: f.channel, approvalId },
      });
      await events.cancel();
      const decision = {
        approvalId,
        decision: "approve",
        idempotencyKey: randomUUID(),
      };
      const decide = (token: string) =>
        f.request("/v1/approvals/decide", token, "POST", decision);
      for (const token of [bot.token, contact.token, other.token]) {
        expect(await json(await decide(token), 403)).toMatchObject({
          error: { code: "FORBIDDEN" },
        });
      }
      expect(await json(await decide(f.human))).toMatchObject({
        approvalId,
        status: "approved",
      });
      const consume = { ...binding, approvalId, idempotencyKey: randomUUID() };
      expect(
        (await call("approvals_consume", consume)).structuredContent,
      ).toEqual({ approvalId, status: "consumed" });
      const stale = { error: { code: "APPROVAL_STALE", message: "consumed" } };
      expect(await call("approvals_consume", consume)).toMatchObject({
        isError: true,
        content: [{ type: "text", text: JSON.stringify(stale) }],
      });
      expect(
        await json(
          await f.request("/v1/approvals/consume", bot.token, "POST", consume),
          409,
        ),
      ).toEqual(stale);

      const overdue = randomUUID();
      await f.admin`insert into public.approvals(id,workspace_id,conversation_id,requester_participant_id,required_approver_participant_id,
      action,parameters,parameters_sha256,reason,consequences,status,create_idempotency_key,create_payload_hash,created_at,expires_at)
      select ${overdue},workspace_id,conversation_id,requester_participant_id,required_approver_participant_id,
      action,parameters,parameters_sha256,reason,consequences,'pending',${randomUUID()},create_payload_hash,now()-interval '1 hour',now()-interval '1 minute'
      from public.approvals where id=${approvalId}`;
      const status = async (id: string) =>
        (
          await json(
            await f.request("/v1/approvals/get?approvalId=" + id, bot.token),
          )
        ).status;
      expect(await status(overdue)).toBe("pending");
      const db = createWorkerDb(WORKER_RUNTIME_URL);
      const sweep = createApprovalSweepRuntime(db);
      try {
        expect(await sweep.runApprovalSweep()).toMatchObject({
          ok: true,
          value: { failed: 0, stoppedBy: "drained" },
        });
        expect(await status(overdue)).toBe("expired");
        expect(await status(approvalId)).toBe("consumed");
      } finally {
        await sweep.dispose();
        await db.close();
      }
    }));
});
