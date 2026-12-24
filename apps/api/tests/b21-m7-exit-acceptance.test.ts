import { describe, test, expect } from "bun:test";
import { randomUUID } from "node:crypto";
import { authenticateAdapterSender, parseAdapterId } from "@nech/auth";
import { createPgAdapterLookupStore } from "@nech/db";
import { signOutboundWebhook } from "@nech/protocols";
import {
  createWorkerRuntime,
  createHeldWakeReleaseRuntime,
  deliverToStoredDestination,
  type DeliveryEnqueueNotification,
} from "@nech/runtime";
import { runCli } from "../../../packages/sdk/cli/src/cli";
import {
  emailFixture,
  must,
} from "../../../packages/db/tests/b17-schema-counts.test";
import { signHumanTestJwt } from "../../../packages/db/tests/test-env";
import {
  newestNoticeOf,
  noticeQueue,
} from "../../../packages/runtime/tests/notices";
import {
  decideApproval,
  listApprovals,
  getEffectivePolicy,
} from "../../app/src/lib/api-client";
import { createAppRouter, listProjectedDoors } from "../src/router";
import { extractApiErrorSpec } from "../src/errors";
import {
  withAgentApi,
  json,
  startReceiver,
  webhookUrl,
} from "./b17-acceptance.test";
import { field, record } from "./b17-connect-routes.test";
import { governanceAgent } from "./b19-realtime.test";
import { adapterApp, provision } from "./b20-adapter-doors.test";
describe("[control:b21-m7-exit-acceptance] M7 exit", () => {
  test("web and CLI agree and an agent consumes a human decision once", () =>
    withAgentApi({}, async (api, f) => {
      const agent = await governanceAgent(f);
      const binding = { action: "publish", parameters: { edition: 7 } };
      const created = await json(
        await api.request("/v1/approvals", agent.token, "POST", {
          ...binding,
          conversationId: f.channel,
          requiredApproverParticipantId: f.owner,
          reason: "Review",
          consequences: "Public release",
          idempotencyKey: randomUUID(),
        }),
        201,
      );
      const approvalId = field(created, "approvalId");
      const previous = process.env.NECH_API_URL;
      process.env.NECH_API_URL = api.origin;
      try {
        const call = {
          ctx: { accessToken: f.human, workspaceId: f.ws },
          signal: new AbortController().signal,
        };
        const decision = await decideApproval({
          ...call,
          input: {
            approvalId,
            decision: "approve",
            idempotencyKey: randomUUID(),
          },
        });
        expect(decision).toMatchObject({
          ok: true,
          data: { approvalId, status: "approved" },
        });
        async function cli(...args: string[]) {
          let output = "",
            error = "";
          const exit = await runCli(
            [...args, "--json"],
            {
              NECH_API_URL: api.origin,
              NECH_WORKSPACE_ID: f.ws,
              NECH_TOKEN: f.human,
            },
            {
              stdin: async () => "",
              stdout: (s) => {
                output += s;
              },
              stderr: (s) => {
                error += s;
              },
            },
          );
          expect(exit, error).toBe(0);
          return record(JSON.parse(output));
        }
        const approvals = await listApprovals({ ...call, input: {} });
        expect(approvals).toMatchObject({
          ok: true,
          data: { items: [{ approvalId }] },
        });
        expect<unknown>(approvals).toEqual({
          ok: true,
          status: 200,
          data: await cli("approvals", "list"),
        });
        const policy = await getEffectivePolicy({
          ...call,
          input: { conversationId: f.channel },
        });
        expect<unknown>(policy).toEqual({
          ok: true,
          status: 200,
          data: await cli("policies", "effective", "--conversation", f.channel),
        });
        const consume = () =>
          api.request("/v1/approvals/consume", agent.token, "POST", {
            ...binding,
            approvalId,
            idempotencyKey: randomUUID(),
          });
        expect(await json(await consume())).toEqual({
          approvalId,
          status: "consumed",
        });
        expect(await json(await consume(), 409)).toEqual({
          error: { code: "APPROVAL_STALE", message: "consumed" },
        });
      } finally {
        if (previous === undefined) delete process.env.NECH_API_URL;
        else process.env.NECH_API_URL = previous;
      }
    }));
  test("a bound human can list available adapters only in web mode", () =>
    emailFixture(async (f) => {
      const { app, runtime } = adapterApp(f);
      try {
        const { adapterId } = await provision(f, "email", runtime);
        const email = "ada@example.org";
        must(
          await runtime.runBindMyEmailAdapter(f.human, { adapterId, email }),
        );
        const web = await app.request("/v1/me/adapters", {
          headers: {
            authorization: "Bearer " + signHumanTestJwt(f.user, 3600, email),
            "x-nech-workspace-id": f.ws,
          },
        });
        expect(await json(web)).toMatchObject({ adapters: [{ adapterId }] });
        const principal = must(
          await authenticateAdapterSender(
            createPgAdapterLookupStore(f.db),
            must(parseAdapterId(adapterId)),
            { kind: "email", email },
          ),
        );
        const door = listProjectedDoors(createAppRouter()).find(
          (d) => d.procedurePath === "adapters.listAvailable",
        );
        if (!door) throw Error("Missing adapters.listAvailable");
        expect(
          await door
            .invoke({ auth: { authenticated: true, principal }, runtime }, {})
            .catch(extractApiErrorSpec),
        ).toMatchObject({ httpStatus: 403, code: "FORBIDDEN" });
      } finally {
        await runtime.dispose();
      }
    }));
  function message(conversationId: string, extra: object = {}) {
    return {
      conversationId,
      idempotencyKey: randomUUID(),
      blocks: [{ type: "text", text: "Review the draft" }],
      ...extra,
    };
  }

  test("release-held-wakes sends one pointer after unpausing the channel", async () => {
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
            const target = { scope: "channel", conversationId };
            await post("policies", {
              target,
              rules: { paused: true },
              expectedVersion: 0,
            });
            const latest = await mention();
            await deliver([await posted.next()], latest.id, 0);
            expect(await sweep()).toEqual([]);
            expect(await held()).toMatchObject([
              {
                connectionId,
                conversationId,
                holdReason: "paused",
                latestMessageId: latest.id,
              },
            ]);
            await post("policies", {
              target,
              rules: { paused: false },
              expectedVersion: 1,
            });
            const { body, outboxId } = await deliver(
              await sweep(),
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
            const afterRelease = await mention();
            await deliver([await posted.next()], afterRelease.id, 1);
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
});
