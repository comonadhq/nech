import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { generateParticipantToken } from "@nech/auth";
import { verifyRealtimeAccess } from "@nech/db";
import { field, record, type ConnectFixture } from "./b17-connect-routes.test";
import {
  inbox,
  member,
  pointer,
  stream,
  withMcp,
  type Fixture,
} from "./b18-mcp-sessions.test";

export async function governanceAgent(f: ConnectFixture) {
  const participant = randomUUID(),
    connection = randomUUID(),
    token = generateParticipantToken();
  await f.admin`insert into public.participants(id,workspace_id,kind,role,display_name) values(${participant},${f.ws},'agent','member','Publisher')`;
  await f.admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values(${f.ws},${f.channel},${participant},'member')`;
  await f.admin`insert into public.connections(id,workspace_id,participant_id,transport,provider) values(${connection},${f.ws},${participant},'mcp','chatgpt')`;
  await f.admin`insert into private.credentials(id,workspace_id,participant_id,connection_id,principal_kind,token_hash,scopes)
    values(${randomUUID()},${f.ws},${participant},${connection},'machine',${token.tokenHash},array['messages:read','messages:send','requests:read','requests:write','approvals:read','approvals:write'])`;
  return { participant, token: token.rawToken };
}

async function streamTicket(f: Fixture, user: string) {
  const issued = await f.request("/v1/realtime/tickets", user, "POST", {});
  return field(await issued.json(), "ticket");
}

export async function openGovernanceStream(
  f: Fixture,
  token: string,
  scoped = false,
) {
  const path =
    "/v1/realtime/events" + (scoped ? "?conversationId=" + f.channel : "");
  const reader = stream(
    await f.app.request(path, {
      headers: {
        authorization: "Bearer " + token,
        "x-nech-workspace-id": f.ws,
      },
    }),
  );
  return {
    cancel: () => reader.cancel(),
    async next() {
      const chunk = await reader.read();
      if (chunk.done) throw Error("closed event stream");
      return new TextDecoder()
        .decode(chunk.value)
        .trim()
        .split("\n\n")
        .map((frame) => {
          const [name, data] = frame.split("\n");
          return {
            event: name?.slice(7),
            data: record(JSON.parse(data?.slice(6) ?? "")),
          };
        });
    },
  };
}

async function changes(f: Fixture) {
  const bot = await governanceAgent(f);
  async function create(path: string, input: object) {
    const res = await f.request(path, bot.token, "POST", {
      conversationId: f.channel,
      idempotencyKey: randomUUID(),
      ...input,
    });
    expect(res.status).toBe(201);
    return record(await res.json());
  }
  const request = await create("/v1/requests", {
    assigneeParticipantId: f.owner,
    title: "Review",
    body: "Check the draft",
  });
  const q = field(request.request, "id");
  async function approval(requestId?: string) {
    return field(
      await create("/v1/approvals", {
        action: "publish",
        parameters: {},
        reason: "Review",
        consequences: "Publish the draft",
        requiredApproverParticipantId: f.owner,
        requestId,
      }),
      "approvalId",
    );
  }
  const old = await approval();
  const late = await f.join();
  const linked = await approval(q);
  const current = await approval();
  const common = { workspaceId: f.ws, conversationId: f.channel };
  const update = (approvalId: string) => ({
    event: "approval.updated",
    data: { ...common, approvalId },
  });
  const conversation = {
    event: "policy.updated",
    data: { ...common, scope: "conversation" },
  };
  const workspace = {
    event: "policy.updated",
    data: { workspaceId: f.ws, scope: "workspace" },
  };
  const own = (participantId: string) => ({
    event: "policy.updated",
    data: { workspaceId: f.ws, scope: "participant", participantId },
  });
  function notify() {
    for (const v of [old, linked, current])
      f.notify({ t: "approval.updated", v });
    f.notify({ t: "policy.updated", s: "r", q });
    f.notify({ t: "policy.updated", s: "c" });
    f.inject({ t: "policy.updated", w: f.ws, s: "w" });
    for (const p of [bot.participant, late.participant])
      f.inject({ t: "policy.updated", w: f.ws, s: "p", p });
  }
  return {
    bot,
    late,
    old,
    linked,
    current,
    q,
    update,
    conversation,
    workspace,
    own,
    notify,
  };
}

const connected = { event: "resync", data: { reason: "connected" } };

test("[control:b19-realtime-gate] SSE limits governance frames to the audience and keeps request IDs private", () =>
  withMcp(async (f) => {
    const full = await f.join();
    const noApprovals = await f.join({
      scopes: ["messages:read", "requests:read"],
    });
    const noRequests = await f.join({
      scopes: ["messages:read", "approvals:read"],
    });
    const former = await member(f);
    await former.remove();
    const {
      bot,
      late,
      old,
      linked,
      current,
      update,
      conversation,
      workspace,
      own,
      notify,
    } = await changes(f);

    const all = [
      update(old),
      update(linked),
      update(current),
      conversation,
      conversation,
    ];
    expect(await f.broker.start()).toEqual({ ok: true, value: undefined });
    const readers = [];
    for (const [token, scoped, expected] of [
      [await streamTicket(f, f.human), false, [...all, workspace]],
      [bot.token, false, [...all, workspace, own(bot.participant)]],
      [bot.token, true, all],
      [full.token, false, all],
      [
        late.token,
        false,
        [update(current), conversation, own(late.participant)],
      ],
      [late.token, true, [update(current), conversation]],
      [noApprovals.token, false, [conversation, conversation]],
      [noRequests.token, false, [update(old), update(current), conversation]],
      [await streamTicket(f, former.token), false, [workspace]],
    ] as const) {
      const reader = await openGovernanceStream(f, token, scoped);
      expect(await reader.next()).toMatchObject([{ event: "ready" }]);
      expect(await reader.next()).toEqual([connected]);
      readers.push({ reader, expected });
    }
    notify();
    for (const { reader, expected } of readers) {
      expect(await reader.next()).toEqual([...expected]);
      await reader.cancel();
    }
  }));

test("the next pull rechecks queued approval origins, linked anchors, request policies and live scopes", () =>
  withMcp(async (f) => {
    const { old, linked, current, q, update, conversation, notify } =
      await changes(f);
    const roots =
      await f.admin`select id from public.messages where workspace_id=${f.ws} and kind in ('request','approval_request') order by sequence`;
    const history = await f.join({
      historyMode: "selected",
      selectedRootMessageIds: roots.map((row) => field(row, "id")),
    });
    const scopes = await f.join({ historyMode: "authorised" });
    const former = await member(f);
    const ticket = await streamTicket(f, former.token);
    f.broker.setListenerReadyForTest(true);
    const queued = new Map<string, readonly string[]>();
    f.hooks.verify = async (...args) => {
      const access = await verifyRealtimeAccess(...args);
      if (access.ok && args[3]) {
        queued.set(args[1].participantId, [
          ...access.value.visible.approvalIds,
          ...access.value.visible.requestIds,
        ]);
      }
      return access;
    };
    for (const [token, participant, change] of [
      [history.token, history.participant, "history"],
      [scopes.token, scopes.participant, "scopes"],
      [ticket, former.participant, "membership"],
    ] as const) {
      const reader = await openGovernanceStream(f, token);
      const checked = f.sent();
      notify();
      await checked;
      expect(queued.get(participant)).toEqual(
        change === "membership"
          ? [old, linked, current]
          : [old, linked, current, q],
      );
      if (change === "history") {
        const removed =
          await f.admin`delete from private.contact_history_selections s using public.messages m
          where s.workspace_id=${f.ws} and s.participant_id=${participant} and s.root_message_id=m.id
          and (m.approval_id=${old} or m.request_id=${q}) returning s.root_message_id`;
        expect(removed).toHaveLength(2);
      } else if (change === "scopes") {
        await f.admin`update private.credentials set scopes=array['messages:read'] where contact_id=${scopes.id}`;
      } else {
        await former.remove();
      }
      expect(await reader.next()).toMatchObject([{ event: "ready" }]);
      const expected =
        change === "history"
          ? [update(current), conversation]
          : change === "scopes"
            ? [conversation]
            : [
                {
                  event: "policy.updated",
                  data: { workspaceId: f.ws, scope: "workspace" },
                },
              ];
      expect(await reader.next()).toEqual([connected, ...expected]);
      await reader.cancel();
    }
  }));

test("[control:pending-message-live] the live event of a waiting message goes only to the person who decides", () =>
  withMcp(async (f) => {
    const colleague = await member(f);
    f.broker.setListenerReadyForTest(true);
    const open = async (token: string) => {
      const sse = await openGovernanceStream(f, await streamTicket(f, token));
      expect(await sse.next()).toMatchObject([{ event: "ready" }]);
      expect(await sse.next()).toEqual([connected]);
      return sse;
    };
    const person = await open(f.human);
    const other = await open(colleague.token);
    f.notify({ t: "pending_message.updated", p: f.owner, c: undefined });
    expect(await person.next()).toEqual([
      {
        event: "pending_message.updated",
        data: { workspaceId: f.ws, participantId: f.owner },
      },
    ]);
    f.notify({ t: "conversation.updated" });
    expect(await other.next()).toMatchObject([
      { event: "conversation.updated" },
    ]);
    await person.cancel();
    await other.cancel();
  }));

test("GET /mcp ignores both governance events between two inbox notifications", () =>
  withMcp(async (f) => {
    const { notify } = await changes(f);
    f.broker.setListenerReadyForTest(true);
    const sse = await openGovernanceStream(f, await streamTicket(f, f.human));
    expect(await sse.next()).toMatchObject([{ event: "ready" }]);
    expect(await sse.next()).toEqual([connected]);
    const session = await f.open();
    await f.subscribe(session, [f.feed, inbox]);
    const reader = stream(await f.get(session));
    const cursor = () => f.notify({ t: "read_cursor.updated", p: f.owner });
    cursor();
    await pointer(reader, 1, inbox);
    expect(await sse.next()).toMatchObject([{ event: "read_cursor.updated" }]);
    const checks = f.hooks.checks;
    notify();
    expect((await sse.next()).map((frame) => frame.event)).toEqual([
      "approval.updated",
      "approval.updated",
      "approval.updated",
      "policy.updated",
      "policy.updated",
      "policy.updated",
    ]);
    expect(f.hooks.checks - checks).toBe(1);
    await sse.cancel();
    cursor();
    await pointer(reader, 2, inbox);
    await reader.cancel();
  }));

test("a stream that loses messages:read cannot drain any queued policy scope", () =>
  withMcp(async (f) => {
    const bot = await governanceAgent(f);
    f.broker.setListenerReadyForTest(true);
    const reader = await openGovernanceStream(f, bot.token);
    const checked = f.sent();
    f.inject({ t: "policy.updated", w: f.ws, s: "w" });
    f.inject({ t: "policy.updated", w: f.ws, s: "p", p: bot.participant });
    f.notify({ t: "policy.updated", s: "c" });
    await checked;
    await f.admin`update private.credentials set scopes=array['approvals:read'] where workspace_id=${f.ws} and participant_id=${bot.participant}`;
    expect(await reader.next()).toMatchObject([{ event: "ready" }]);
    expect(await reader.next()).toEqual([
      { event: "revoked", data: { reason: "revoked" } },
    ]);
    await reader.cancel();
  }));
