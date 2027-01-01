import { withAgentApi, startReceiver, webhookUrl } from "./b17-acceptance.test";
import {
  createWorkerRuntime,
  deliverToStoredDestination,
  type DeliveryEnqueueNotification,
} from "@nech/runtime";
import { signOutboundWebhook } from "@nech/protocols";
import { generateParticipantToken } from "@nech/auth";
import {
  signHumanTestJwt,
  WORKER_RUNTIME_URL,
} from "../../../packages/db/tests/test-env";
import {
  newestNoticeOf,
  noticeQueue,
} from "../../../packages/runtime/tests/notices";
import postgres from "postgres";
import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  field,
  record,
  withConnect,
  type ConnectFixture,
} from "./b17-connect-routes.test";
import { createAppRouter } from "../src/router";
import { listProjectedDoors } from "../src/router";

async function body(response: Response, status = 200) {
  const data = record(await response.json());
  expect(response.status, JSON.stringify(data)).toBe(status);
  return data;
}
async function policy(
  f: ConnectFixture,
  target: object,
  rules: object,
  expectedVersion = 0,
  actor = f.human,
  status = 200,
) {
  return body(
    await f.request("/v1/policies", actor, "POST", {
      target,
      rules,
      expectedVersion,
    }),
    status,
  );
}
test("[control:b19-policy-doors] versions and authority follow the target and only effective rules reach MCP", () =>
  withConnect(async (f) => {
    const channel = { scope: "channel", conversationId: f.channel };
    const created = await policy(f, channel, { wakeMode: "all_messages" });
    expect(created).toMatchObject({ version: 1, target: channel });
    expect(await policy(f, channel, {}, 0, f.human, 409)).toMatchObject({
      error: { code: "CONFLICT" },
    });
    const workspace = await policy(
      f,
      { scope: "workspace" },
      { maxHopDepth: 2 },
    );
    await policy(
      f,
      { scope: "participant", participantId: f.owner },
      { paused: true },
    );
    expect(
      await body(
        await f.request("/v1/policies/effective?conversationId=" + f.channel),
      ),
    ).toMatchObject({
      rules: { wakeMode: "all_messages", maxHopDepth: 2, paused: true },
      versions: {
        [field(workspace, "policyId")]: 1,
        [field(created, "policyId")]: 1,
      },
    });
    expect((await body(await f.request("/v1/policies"))).items).toHaveLength(3);
    const bot = await agent(f);
    const user = randomUUID(),
      manager = randomUUID(),
      jwt = signHumanTestJwt(user);
    await f.admin`insert into public.participants(id,workspace_id,kind,role,user_id,display_name) values(${manager},${f.ws},'human','member',${user},'Channel manager')`;
    await f.admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values(${f.ws},${f.channel},${manager},'owner')`;
    expect(
      await policy(f, channel, { wakeMode: "manual" }, 1, jwt),
    ).toMatchObject({ version: 2 });
    const request = await createRequest(f, jwt, bot.id);
    const target = { scope: "request", requestId: request.id };
    expect(await policy(f, target, { maxHopDepth: 1 }, 0, jwt)).toMatchObject({
      version: 1,
    });
    expect(
      await body(
        await f.request(
          "/v1/policies/effective?conversationId=" +
            f.channel +
            "&requestId=" +
            request.id,
          bot.token,
        ),
      ),
    ).toMatchObject({ rules: { maxHopDepth: 1, wakeMode: "manual" } });
    for (const denied of [
      { scope: "workspace" },
      { scope: "participant", participantId: bot.id },
    ]) {
      expect(await policy(f, denied, {}, 0, jwt, 403)).toMatchObject({
        error: { code: "FORBIDDEN" },
      });
    }
    for (const participantIds of [[bot.id], [bot.id, f.owner]]) {
      const dm = await body(
        await f.request("/v1/direct-messages", jwt, "POST", { participantIds }),
      );
      const req = await createRequest(
        f,
        jwt,
        bot.id,
        undefined,
        field(dm, "conversationId"),
      );
      const dmTarget = { scope: "request", requestId: req.id };
      expect(await policy(f, dmTarget, {}, 0, jwt, 403)).toMatchObject({
        error: { code: "FORBIDDEN" },
      });
      expect(await policy(f, dmTarget, { paused: true })).toMatchObject({
        version: 1,
      });
    }
    expect(await body(await f.request("/v1/deliveries/held", jwt))).toEqual({
      items: [],
      nextCursor: null,
    });
    expect(
      await body(
        await f.request(
          `/v1/deliveries/held?connectionId=${bot.connection}`,
          jwt,
        ),
        403,
      ),
    ).toMatchObject({ error: { code: "FORBIDDEN" } });
    expect(
      await body(
        await f.request("/v1/deliveries/release-held", jwt, "POST", {
          connectionId: bot.connection,
          conversationId: f.channel,
        }),
        403,
      ),
    ).toMatchObject({ error: { code: "FORBIDDEN" } });
    expect(
      await body(await f.request("/v1/policies", bot.token), 403),
    ).toMatchObject({ error: { code: "FORBIDDEN" } });
    expect(await policy(f, channel, {}, 2, bot.token, 403)).toMatchObject({
      error: { code: "FORBIDDEN" },
    });
    for (const invalid of [
      { maxHopDepth: 11 },
      { quietWindows: [{ startMinute: 1, endMinute: 1 }] },
      { wakeMode: "unexpected" },
      { blockedActions: ["Bad action"] },
    ]) {
      expect(await policy(f, channel, invalid, 2, f.human, 400)).toMatchObject({
        error: { code: "INVALID_INPUT" },
      });
    }
    const page = await body(await f.request("/v1/policies?limit=1"));
    expect(page.items).toHaveLength(1);
    const next = await body(
      await f.request(
        "/v1/policies?limit=1&cursor=" + field(page, "nextCursor"),
      ),
    );
    expect(next.items).toHaveLength(1);
    expect(next.items).not.toEqual(page.items);
    const doors = listProjectedDoors(createAppRouter()).filter(
      (d) =>
        d.procedurePath.startsWith("policies.") ||
        d.procedurePath.endsWith("Held"),
    );
    expect(doors).toHaveLength(5);
    expect(
      doors.filter((d) => "mcp" in d.meta).map((d) => d.procedurePath),
    ).toEqual(["policies.getEffective"]);
  }));

async function agent(f: ConnectFixture, webhook = false) {
  const id = randomUUID(),
    connection = randomUUID(),
    credential = randomUUID(),
    token = generateParticipantToken();
  await f.admin`insert into public.participants(id,workspace_id,kind,role,display_name) values(${id},${f.ws},'agent','member','Reviewer')`;
  await f.admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values(${f.ws},${f.channel},${id},'member')`;
  await f.admin`insert into public.connections(id,workspace_id,participant_id,transport,provider,status,destination_url)
 values(${connection},${f.ws},${id},'webhook','custom','active',${webhook ? "https://hooks.acme-agent.dev/events" : null})`;
  await f.admin`insert into private.credentials(id,workspace_id,participant_id,connection_id,principal_kind,token_hash,scopes)
 values(${credential},${f.ws},${id},${connection},'machine',${token.tokenHash},array['messages:read','messages:send','requests:read','requests:write','approvals:read','approvals:write'])`;
  return { id, connection, credential, token: token.rawToken };
}
function message(f: ConnectFixture, causationId?: string) {
  return {
    conversationId: f.channel,
    idempotencyKey: randomUUID(),
    blocks: [{ type: "text", text: "Review" }],
    causationId,
  };
}
async function send(
  f: ConnectFixture,
  token: string,
  cause?: string,
  status = 201,
) {
  return body(
    await f.request("/v1/messages", token, "POST", message(f, cause)),
    status,
  );
}
async function createRequest(
  f: ConnectFixture,
  token: string,
  assigneeParticipantId: string,
  causationMessageId?: string,
  conversationId: string = f.channel,
) {
  const result = await body(
    await f.request("/v1/requests", token, "POST", {
      conversationId,
      assigneeParticipantId,
      causationMessageId,
      title: "Review",
      body: "Check the evidence",
      idempotencyKey: randomUUID(),
    }),
    201,
  );
  return {
    id: field(result.request, "id"),
    message: field(result, "messageId"),
  };
}
function exceeded(message: string) {
  return { error: { code: "POLICY_BUDGET_EXCEEDED", message } };
}
test("[control:b19-burst] omitted cause spends one charge per new message and rejects number 31", () =>
  withConnect(async (f) => {
    const bot = await agent(f);
    for (let n = 0; n < 30; n++)
      expect((await send(f, bot.token)).replayed).toBe(false);
    expect(await send(f, bot.token, undefined, 409)).toEqual(
      exceeded("burst 31 is above the limit 30"),
    );
    expect(
      (
        await f.admin`select count(*)::int n from public.messages where workspace_id=${f.ws}`
      )[0],
    ).toEqual({ n: 30 });
  }));

async function targets(worker: postgres.Sql, f: ConnectFixture, id: string) {
  const [outbox] = await f.admin<
    { id: string }[]
  >`select id from public.outbox_events where workspace_id=${f.ws} and message_id=${id} and payload_mode_override is null`;
  if (!outbox) throw Error("missing outbox");
  return worker.begin(async (tx) => {
    await tx`select set_config('nech.workspace_id',${f.ws},true),set_config('nech.principal_kind','worker',true),set_config('nech.outbox_id',${outbox.id},true)`;
    await tx`set local role nech_worker`;
    const [result] =
      await tx`select outcome,target_count from private.expand_outbox_in_tx(${outbox.id})`;
    expect(result?.outcome).toBe("expanded");
    return result?.target_count;
  });
}

async function person(
  f: ConnectFixture,
  role: "admin" | "member",
  channelRole?: "owner" | "member",
) {
  const id = randomUUID(),
    user = randomUUID();
  await f.admin`insert into public.participants(id,workspace_id,kind,role,user_id,display_name) values(${id},${f.ws},'human',${role},${user},'Person')`;
  if (channelRole !== undefined)
    await f.admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values(${f.ws},${f.channel},${id},${channelRole})`;
  return { id, jwt: signHumanTestJwt(user) };
}
async function publicChannel(f: ConnectFixture) {
  const id = randomUUID();
  await f.admin`insert into public.conversations(id,workspace_id,kind) values(${id},${f.ws},'public_channel')`;
  await f.admin`insert into public.channels(conversation_id,workspace_id,slug,name) values(${id},${f.ws},${"open-" + id},'Open')`;
  return id;
}
async function storedPolicies(f: ConnectFixture) {
  const rows =
    await f.admin`select scope,version,wake_mode,paused,blocked_actions,updated_by_participant_id from public.policies where workspace_id=${f.ws} order by scope`;
  const [events] =
    await f.admin`select count(*)::int n from public.audit_events where workspace_id=${f.ws} and event_type='policy.updated'`;
  return { rows: [...rows], events: events?.n };
}
const channelRefusal = {
  error: {
    code: "FORBIDDEN",
    message:
      "Only a person who manages this Channel can change its Policy or the Policy of its Requests. Only an owner or admin of the Workspace can change each other Policy.",
  },
};

test("[control:policy-channel-owner] the owner of a private Channel decides its Policy and the Policy of its Requests", () =>
  withConnect(async (f) => {
    const worker = postgres(WORKER_RUNTIME_URL, { prepare: false });
    try {
      const keeper = await person(f, "member", "owner");
      const outside = await person(f, "admin");
      const inside = await person(f, "admin", "member");
      const bot = await agent(f, true);
      const channel = { scope: "channel", conversationId: f.channel };
      const request = await createRequest(f, keeper.jwt, bot.id);
      const work = { scope: "request", requestId: request.id };
      for (const admin of [outside, inside])
        for (const target of [channel, work])
          for (const version of [0, 7])
            expect(
              await policy(
                f,
                target,
                { wakeMode: "all_messages" },
                version,
                admin.jwt,
                403,
              ),
            ).toEqual(channelRefusal);
      expect(await storedPolicies(f)).toEqual({ rows: [], events: 0 });
      expect(
        await targets(worker, f, field(await send(f, keeper.jwt), "id")),
      ).toBe(0);

      const strict = {
        wakeMode: "manual",
        paused: true,
        blockedActions: ["publish"],
      };
      await policy(f, channel, strict, 0, keeper.jwt);
      await policy(f, work, strict, 0, keeper.jwt);
      const kept = await storedPolicies(f);
      expect(kept).toEqual({
        rows: ["channel", "request"].map((scope) => ({
          scope,
          version: 1,
          wake_mode: "manual",
          paused: true,
          blocked_actions: ["publish"],
          updated_by_participant_id: keeper.id,
        })),
        events: 2,
      });
      for (const admin of [outside, inside])
        for (const target of [channel, work])
          for (const version of [0, 1])
            expect(
              await policy(f, target, {}, version, admin.jwt, 403),
            ).toEqual(channelRefusal);
      expect(await storedPolicies(f)).toEqual(kept);

      await f.admin`update public.conversation_members set role='owner' where workspace_id=${f.ws} and conversation_id=${f.channel} and participant_id=${inside.id}`;
      expect(await policy(f, channel, {}, 1, inside.jwt)).toMatchObject({
        version: 2,
      });
      expect(await policy(f, work, {}, 1, inside.jwt)).toMatchObject({
        version: 2,
      });
    } finally {
      await worker.end();
    }
  }));

test("[control:policy-admin-scopes] an admin decides the Policy of a public Channel, of its Requests and of a Request in a direct Message", () =>
  withConnect(async (f) => {
    const admin = await person(f, "admin");
    const member = await person(f, "member", "member");
    const bot = await agent(f);
    const open = await publicChannel(f);
    await f.admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values(${f.ws},${open},${member.id},'member'),(${f.ws},${open},${bot.id},'member')`;
    const channel = { scope: "channel", conversationId: open };
    const request = await createRequest(f, member.jwt, bot.id, undefined, open);
    const direct = field(
      await body(
        await f.request("/v1/direct-messages", member.jwt, "POST", {
          participantIds: [bot.id],
        }),
      ),
      "conversationId",
    );
    const inDirect = await createRequest(
      f,
      member.jwt,
      bot.id,
      undefined,
      direct,
    );
    for (const target of [
      channel,
      { scope: "request", requestId: request.id },
      { scope: "request", requestId: inDirect.id },
      { scope: "participant", participantId: bot.id },
      { scope: "workspace" },
    ]) {
      expect(await policy(f, target, {}, 0, member.jwt, 403)).toMatchObject({
        error: { code: "FORBIDDEN" },
      });
      expect(
        await policy(f, target, { wakeMode: "all_messages" }, 0, admin.jwt),
      ).toMatchObject({ version: 1 });
      expect(await policy(f, target, {}, 1, admin.jwt)).toMatchObject({
        version: 2,
      });
    }
    for (const conversationId of [randomUUID(), direct])
      expect(
        await policy(
          f,
          { scope: "channel", conversationId },
          {},
          0,
          admin.jwt,
          404,
        ),
      ).toMatchObject({ error: { code: "CONVERSATION_UNAVAILABLE" } });
  }));

test("[control:policy-workspace-pause] an admin pauses the webhook wakes of the Workspace or of one agent, and the wake mode of the Workspace is their limit in each Channel", () =>
  withConnect(async (f) => {
    const worker = postgres(WORKER_RUNTIME_URL, { prepare: false });
    try {
      const keeper = await person(f, "member", "owner");
      const admin = await person(f, "admin");
      const bot = await agent(f, true);
      const channel = { scope: "channel", conversationId: f.channel };
      const workspace = { scope: "workspace" };
      const participant = { scope: "participant", participantId: bot.id };
      const deliveries = async (mentionParticipantIds: readonly string[]) => {
        const sent = await body(
          await f.request("/v1/messages", keeper.jwt, "POST", {
            ...message(f),
            mentionParticipantIds,
          }),
          201,
        );
        return targets(worker, f, field(sent, "id"));
      };
      const releaseHeld = async () =>
        expect(
          await body(
            await f.request("/v1/deliveries/release-held", admin.jwt, "POST", {
              connectionId: bot.connection,
              conversationId: f.channel,
            }),
          ),
        ).toMatchObject({ outcome: "released" });
      expect(await deliveries([bot.id])).toBe(1);
      await policy(f, workspace, { paused: true }, 0, admin.jwt);
      expect(await deliveries([bot.id])).toBe(0);
      await policy(f, workspace, {}, 1, admin.jwt);
      await releaseHeld();
      expect(await deliveries([bot.id])).toBe(1);
      await policy(f, participant, { paused: true }, 0, admin.jwt);
      expect(await deliveries([bot.id])).toBe(0);
      await policy(
        f,
        channel,
        { paused: false, wakeMode: "all_messages" },
        0,
        keeper.jwt,
      );
      expect(await deliveries([bot.id])).toBe(0);
      await policy(f, participant, {}, 1, admin.jwt);
      await releaseHeld();
      expect(await deliveries([])).toBe(1);
      await policy(
        f,
        workspace,
        { wakeMode: "mentions_and_requests" },
        2,
        admin.jwt,
      );
      expect(await deliveries([])).toBe(0);
      expect(await deliveries([bot.id])).toBe(1);
    } finally {
      await worker.end();
    }
  }));

test("[control:b19-hop-depth] automatic starts increment depth, transitions keep it and linked origins only tighten", () =>
  withConnect(async (f) => {
    const worker = postgres(WORKER_RUNTIME_URL, { prepare: false });
    try {
      const bot = await agent(f),
        peer = await agent(f);
      await agent(f, true);
      const depth = async (id: string) =>
        (
          await f.admin`select hop_depth,workflow_key from public.messages where id=${id}`
        )[0];
      let cause: string | undefined;
      let key: string | undefined;
      for (let hop = 1; hop <= 3; hop++) {
        cause = field(await send(f, bot.token, cause), "id");
        key ??= cause;
        expect(await depth(cause)).toEqual({
          hop_depth: hop,
          workflow_key: key,
        });
      }
      expect(await send(f, bot.token, cause, 409)).toEqual(
        exceeded("hop_depth 4 is above the limit 3"),
      );
      const reset = field(await send(f, f.human, cause), "id");
      expect(await depth(reset)).toEqual({ hop_depth: 0, workflow_key: reset });
      const reply = { ...message(f, reset), correlationId: reset };
      const sent = await body(
        await f.request("/v1/messages", bot.token, "POST", reply),
        201,
      );
      expect(await depth(field(sent, "id"))).toEqual({
        hop_depth: 1,
        workflow_key: reset,
      });
      expect(
        await body(
          await f.request("/v1/messages", bot.token, "POST", {
            ...reply,
            causationId: reset.toUpperCase(),
          }),
          201,
        ),
      ).toMatchObject({ id: sent.id, replayed: true });
      for (const changed of [
        { ...reply, causationId: undefined },
        { ...reply, correlationId: undefined },
      ]) {
        expect(
          await body(
            await f.request("/v1/messages", bot.token, "POST", changed),
            409,
          ),
        ).toMatchObject({ error: { code: "IDEMPOTENCY_CONFLICT" } });
      }
      await policy(f, { scope: "workspace" }, { maxWorkflowMessages: 100 });
      await policy(
        f,
        { scope: "channel", conversationId: f.channel },
        { wakeMode: "all_messages" },
      );
      const a = await createRequest(f, bot.token, peer.id);
      const requestRules = (
        requestId: string,
        maxHopDepth: number,
        wakeMode: string,
      ) =>
        policy(f, { scope: "request", requestId }, { maxHopDepth, wakeMode });
      await requestRules(a.id, 2, "manual");
      const b = await createRequest(f, bot.token, peer.id, a.message);
      await requestRules(b.id, 10, "all_messages");
      const checkBound = async (id: string) => {
        expect(await targets(worker, f, id)).toBe(0);
        expect(await send(f, bot.token, id, 409)).toEqual(
          exceeded("hop_depth 3 is above the limit 2"),
        );
      };
      await checkBound(b.message);
      await checkBound(field(await send(f, bot.token, a.message), "id"));
      let latest = b.message;
      for (let n = 0; n < 37; n++) {
        const action =
          n === 0 ? "accept" : n % 2 ? "ask-input" : "provide-input";
        const extra =
          n === 0
            ? {}
            : n % 2
              ? { question: "Which reference?" }
              : { answer: "The latest" };
        const result = await body(
          await f.request(
            "/v1/requests/" + action,
            n === 0 || n % 2 ? peer.token : bot.token,
            "POST",
            { requestId: b.id, idempotencyKey: randomUUID(), ...extra },
          ),
        );
        latest = field(result, "messageId");
        expect(await depth(latest)).toEqual({
          hop_depth: 2,
          workflow_key: a.id,
        });
      }
      await checkBound(latest);
      const [length] =
        await f.admin`with recursive chain as (select id,causation_id from public.messages where id=${latest} union all select m.id,m.causation_id from public.messages m join chain c on c.causation_id=m.id) select count(*)::int links from chain`;
      expect(length?.links).toBe(39);
      const approval = await f.admin.begin(async (tx) => {
        await tx`select set_config('nech.workspace_id',${f.ws},true),set_config('nech.principal_kind','machine',true),set_config('nech.participant_id',${bot.id},true),set_config('nech.credential_id',${bot.credential},true),set_config('nech.connection_id',${bot.connection},true)`;
        await tx`set local role nech_tenant`;
        const [row] =
          await tx`select outcome,message_id,approval_id from private.request_approval_in_tx(${f.channel},${f.owner},'publish','{}','44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a','Review','Publish',${randomUUID()},null,null,${b.id})`;
        expect(row?.outcome).toBe("ok");
        return {
          message: field(row, "message_id"),
          id: field(row, "approval_id"),
        };
      });
      expect(await depth(approval.message)).toEqual({
        hop_depth: 1,
        workflow_key: approval.id,
      });
      expect(await targets(worker, f, approval.message)).toBe(0);
      const c = await createRequest(f, bot.token, peer.id, approval.message);
      expect(await depth(c.message)).toEqual({
        hop_depth: 2,
        workflow_key: approval.id,
      });
      await checkBound(c.message);
      const d = await createRequest(f, bot.token, peer.id);
      await requestRules(d.id, 3, "all_messages");
      const child = field(await send(f, bot.token, d.message), "id");
      expect(await targets(worker, f, child)).toBe(1);
      expect(await depth(field(await send(f, bot.token, child), "id"))).toEqual(
        { hop_depth: 3, workflow_key: d.id },
      );
    } finally {
      await worker.end();
    }
  }));

test("[control:b19-held-admin] admin bypasses only time gates and delivers frozen pointers to both connection modes", async () => {
  const sink = await startReceiver();
  const session = postgres(WORKER_RUNTIME_URL, { prepare: false });
  try {
    const jobs = noticeQueue<DeliveryEnqueueNotification>();
    await withAgentApi(
      { deliveryNotifier: async (job) => jobs.push(job) },
      async (api, f) => {
        const worker = createWorkerRuntime(api.workerDb, {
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
        try {
          const connections: string[] = [];
          for (const deliveryPayloadMode of ["full", "pointer"]) {
            const conn = await body(
              await api.request("/v1/connections", f.human, "POST", {
                displayName: "Receiver " + deliveryPayloadMode,
                participantKind: "agent",
                deliveryPayloadMode,
                transport: "webhook",
                provider: "custom",
                destinationUrl: webhookUrl,
              }),
              201,
            );
            const connectionId = field(conn, "connectionId");
            expect(conn.payloadMode).toBe(deliveryPayloadMode);
            await f.admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values(${f.ws},${f.channel},${field(conn, "participantId")},'member')`;
            const secret = await api.request(
              "/v1/connection-signing-secrets",
              f.human,
              "POST",
              { connectionId, purpose: "outbound_sign" },
            );
            expect(secret.status).toBe(201);
            connections.push(connectionId);
          }
          const release = async (connectionId: string) =>
            body(
              await api.request(
                "/v1/deliveries/release-held",
                f.human,
                "POST",
                { connectionId, conversationId: f.channel },
              ),
            );
          const list = async () =>
            (await body(await api.request("/v1/deliveries/held", f.human)))
              .items;
          let version = 0;
          const set = (rules: object) =>
            policy(
              f,
              { scope: "channel", conversationId: f.channel },
              { wakeMode: "all_messages", ...rules },
              version++,
            );
          async function post() {
            const msg = await send(f, f.human);
            expect(await targets(session, f, field(msg, "id"))).toBe(0);
            return msg;
          }
          const now = new Date(),
            minute = now.getUTCHours() * 60 + now.getUTCMinutes();
          for (const [holdReason, rules] of [
            ["paused", { paused: true }],
            [
              "quiet",
              {
                quietWindows: [
                  {
                    startMinute: (minute + 1430) % 1440,
                    endMinute: (minute + 10) % 1440,
                  },
                ],
              },
            ],
            ["rate", { wakeRatePerMinute: 1 }],
          ] as const) {
            await set(rules);
            if (holdReason === "rate")
              await f.admin`insert into private.policy_buckets(workspace_id,bucket,subject_id,conversation_key,tat) select workspace_id,'wake',id,'00000000-0000-0000-0000-000000000000',now()+interval '1 minute' from public.connections where workspace_id=${f.ws}`;
            await post();
            const latest = await post();
            const held = await list();
            expect(held).toHaveLength(2);
            for (const connectionId of connections) {
              expect(held).toContainEqual(
                expect.objectContaining({
                  connectionId,
                  holdReason,
                  heldCount: 2,
                  latestMessageId: latest.id,
                }),
              );
              const result = await release(connectionId);
              expect(result.outcome).toBe("released");
              const outboxId = field(result, "outboxId");
              expect(await release(connectionId)).toEqual({
                outcome: "missing",
                outboxId: null,
              });
              expect<unknown>(await jobs.next()).toEqual({
                workspaceId: f.ws,
                outboxId,
                idempotencyKey: "outbox:" + outboxId,
              });
              const [delivery] =
                await f.admin`select id from public.deliveries where outbox_id=${outboxId} and connection_id=${connectionId}`;
              expect(
                await worker.runDeliveryJob({ workspaceId: f.ws, outboxId }),
              ).toMatchObject({ ok: true, value: { sent: 1 } });
              const wake = sink.wakes.shift();
              if (wake === undefined) throw Error("missing pointer wake");
              expect(JSON.parse(wake.body)).toEqual({
                event: "message.appended",
                workspaceId: f.ws,
                conversationId: f.channel,
                deliveryId: field(delivery, "id"),
                messageId: latest.id,
                sequence: latest.sequence,
                threadRootMessageId: null,
                postedAt: latest.postedAt,
              });
            }
            expect(await list()).toEqual([]);
          }
          await set({ paused: true });
          await post();
          const held = await list();
          expect(held).toHaveLength(2);
          for (const wakeMode of ["manual", "mentions_and_requests"]) {
            await set({ wakeMode });
            for (const connectionId of connections)
              expect(await release(connectionId)).toEqual({
                outcome: "held",
                outboxId: null,
              });
            expect(await list()).toEqual(held);
          }
          await set({});
          for (const connectionId of connections) {
            await f.admin`update public.connections set status='revoked',revoked_at=now() where id=${connectionId}`;
            expect(await release(connectionId)).toEqual({
              outcome: "dropped",
              outboxId: null,
            });
          }
          expect(await list()).toEqual([]);
          const afterRelease = await body(
            await api.request("/v1/messages", f.human, "POST", message(f)),
            201,
          );
          expect<unknown>(await jobs.next()).toEqual(
            await newestNoticeOf(f.admin, afterRelease.id),
          );
          expect(sink.wakes).toEqual([]);
        } finally {
          await worker.dispose();
        }
      },
    );
  } finally {
    await session.end();
    await sink.close();
  }
});
