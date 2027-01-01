import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { generateExternalContactToken } from "@nech/auth";
import { API_ERROR_CODES } from "@nech/contracts";
import { signHumanTestJwt } from "../../../packages/db/tests/test-env";
import {
  createAppRouter,
  listProjectedDoors,
  isMcpProjectedMeta,
} from "../src/router";
import {
  field,
  record,
  withConnect,
  type ConnectFixture,
} from "./b17-connect-routes.test";

const knowledge = "/v1/knowledge/requests";
function tool(name: string, input: unknown = {}) {
  return {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: input },
  };
}
function surfaces(f: ConnectFixture, token: string, workspace: string = f.ws) {
  return [
    () => f.request("/v1/participants/me", token, "GET", undefined, workspace),
    () =>
      f.request(
        "/trpc/participants.me?input=%7B%7D",
        token,
        "GET",
        undefined,
        workspace,
      ),
    () => f.request("/mcp", token, "POST", tool("whoami"), workspace),
    () => f.request("/v1/realtime/events", token, "GET", undefined, workspace),
    () =>
      f.request(
        "/v1/artefacts/" + randomUUID() + "/download",
        token,
        "GET",
        undefined,
        workspace,
      ),
    () => f.request("/v1/artefacts/upload", token, "POST", {}, workspace),
  ];
}

test("[control:b17-auth-http] invalid credentials take precedence over status on every transport", () =>
  withConnect(async (f) => {
    const pending = await f.join({ requireApproval: true });
    const active = await f.join({ credentialTtlSeconds: 86400 });
    const expired = await f.join({ credentialTtlSeconds: 86400 });
    const revoked = await f.join();
    const invite = await f.invite();
    const who = await f.request("/v1/participants/me", active.token);
    expect(who.status).toBe(200);
    expect(active.expiresAt).toEqual(expect.any(String));
    expect(await who.json()).toMatchObject({
      principalKind: "external-contact",
      credentialExpiresAt: active.expiresAt,
    });
    expect(
      (
        await f.request("/v1/contacts/block", f.human, "POST", {
          contactId: active.id,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await f.request(
          "/v1/contacts?contactId=" + revoked.id,
          f.human,
          "DELETE",
        )
      ).status,
    ).toBe(200);
    async function check(
      token: string,
      status = 401,
      code = "UNAUTHENTICATED",
      workspace: string = f.ws,
    ) {
      for (const invoke of surfaces(f, token, workspace)) {
        const response = await invoke();
        expect(response.status).toBe(status);
        expect(await response.text()).toContain('"code":"' + code + '"');
      }
    }
    await check(generateExternalContactToken().rawToken);
    await check(invite.token);
    await check(revoked.token);
    await check(pending.token, 403, "CONTACT_PENDING_APPROVAL");
    await check(active.token, 403, "CONTACT_BLOCKED");
    await check(pending.token, 401, "UNAUTHENTICATED", randomUUID());
    await check(active.token, 401, "UNAUTHENTICATED", randomUUID());
    f.clock.ms = Math.max(
      Date.parse(field(active, "expiresAt")),
      Date.parse(field(expired, "expiresAt")),
    );
    const self = await f.request("/v1/contact", expired.token);
    expect(self.status).toBe(401);
    expect(self.headers.get("x-nech-server-time")).toBe(
      new Date(f.clock.ms).toISOString(),
    );
    await check(expired.token);
    await check(active.token);
  }));

test("[control:b17-rate-limit-http] charge one request before admin authorization and share the budget across transports", () =>
  withConnect(async (f) => {
    const { id, token } = await f.join();
    const adminCancel = () =>
      f.request("/v1/requests/admin-cancel", token, "POST", {
        requestId: randomUUID(),
        idempotencyKey: randomUUID(),
      });
    expect((await adminCancel()).status).toBe(403);
    const balances = () =>
      f.admin`select bucket,tat from private.contact_rate_limits where contact_id=${id} order by bucket`;
    expect([...(await balances())]).toEqual([
      { bucket: "request", tat: new Date(f.clock.ms + 1000) },
    ]);
    const reads = surfaces(f, token);
    for (let i = 1; i < 60; i++) {
      const read = reads[i % 3];
      if (!read) throw new Error("missing transport");
      expect((await read()).status).toBe(200);
    }
    for (const invoke of [...reads, adminCancel]) {
      const res = await invoke();
      expect(res.status).toBe(429);
      expect(await res.text()).toContain("RATE_LIMITED");
      expect(res.headers.get("Retry-After")).toBe("1");
    }
    expect([...(await balances())]).toEqual([
      { bucket: "request", tat: new Date(f.clock.ms + 60000) },
    ]);
    f.clock.ms += 1000;
    expect((await adminCancel()).status).toBe(403);
  }));

test("all eight contact posting commands keep their charges after failed commands and return HTTP 429 at message 31", () =>
  withConnect(async (f) => {
    const { token, id } = await f.join();
    const conversationId = f.channel,
      recipientParticipantId = f.owner;
    const body = {
      conversationId,
      blocks: [{ type: "text", text: "One message" }],
      idempotencyKey: randomUUID(),
    };
    const requestId = randomUUID(),
      knowledgeRequestId = randomUUID();
    const commands = [
      ["/v1/messages", body, 201],
      [
        "/v1/requests",
        {
          conversationId,
          assigneeParticipantId: f.owner,
          title: "Case",
          body: "Details",
          idempotencyKey: randomUUID(),
        },
        201,
      ],
      ["/v1/requests/accept", { requestId, idempotencyKey: randomUUID() }, 404],
      [
        "/v1/handoffs",
        {
          conversationId,
          recipientParticipantId,
          title: "Case",
          summary: "Summary",
          objective: "Goal",
          expectedResult: "Report",
          idempotencyKey: randomUUID(),
        },
        201,
      ],
      [
        "/v1/handoffs/accept",
        { handoffId: randomUUID(), idempotencyKey: randomUUID() },
        404,
      ],
      [
        knowledge,
        {
          conversationId,
          recipientParticipantId,
          question: "Where?",
          purpose: "Help",
          idempotencyKey: randomUUID(),
        },
        201,
      ],
      [
        knowledge + "/answer",
        {
          knowledgeRequestId,
          outcome: "unknown",
          idempotencyKey: randomUUID(),
        },
        404,
      ],
      [knowledge + "/cancel", { knowledgeRequestId }, 404],
    ] as const;
    for (const [path, input, status] of commands) {
      const res = await f.request(path, token, "POST", input);
      expect(res.status, path + " " + (await res.text())).toBe(status);
    }
    for (let i = commands.length; i < 30; i++) {
      expect(
        (await f.request("/v1/messages", token, "POST", body)).status,
      ).toBe(201);
    }
    for (const [path, input] of [
      ["/v1/messages", body],
      ["/trpc/messages.send", body],
      ["/mcp", tool("messages_send", body)],
    ] as const) {
      const response = await f.request(path, token, "POST", input);
      expect(response.status, path).toBe(429);
      expect(response.headers.get("Retry-After")).toBe("2");
      expect(await response.text()).toContain("RATE_LIMITED");
    }
    expect([
      ...(await f.admin`select bucket,tat from private.contact_rate_limits where contact_id=${id} order by bucket`),
    ]).toEqual([
      { bucket: "message", tat: new Date(f.clock.ms + 60000) },
      { bucket: "request", tat: new Date(f.clock.ms + 33000) },
    ]);
    f.clock.ms += 2000;
    expect((await f.request("/v1/messages", token, "POST", body)).status).toBe(
      201,
    );
  }));

test("[control:b17-knowledge-doors] contacts ask, answer, cancel and see only granted requests", () =>
  withConnect(async (f) => {
    async function ask(token: string, recipientParticipantId: string) {
      const response = await f.request(knowledge, token, "POST", {
        conversationId: f.channel,
        recipientParticipantId,
        question: "Where?",
        purpose: "Help",
        idempotencyKey: randomUUID(),
      });
      expect(response.status).toBe(201);
      return field(record(await response.json()).request, "id");
    }
    const other = await f.join({
      scopes: ["messages:read", "knowledge:write"],
    });
    const hidden = await ask(f.human, other.participant);
    const { token, participant } = await f.join();
    const incoming = await ask(f.human, participant);
    const list = await f.request(knowledge, token);
    expect(await list.json()).toMatchObject({
      requests: [{ id: incoming }],
      hasMore: false,
    });
    const detail = (id: string) =>
      knowledge + "/detail?knowledgeRequestId=" + id;
    expect((await f.request(detail(hidden), token)).status).toBe(404);
    expect((await f.request(detail(incoming), token)).status).toBe(200);
    expect(
      (
        await f.request(knowledge + "/answer", token, "POST", {
          knowledgeRequestId: incoming,
          outcome: "unknown",
          idempotencyKey: randomUUID(),
        })
      ).status,
    ).toBe(201);
    const own = await ask(token, f.owner);
    const cancelled = await f.request(knowledge + "/cancel", token, "POST", {
      knowledgeRequestId: own,
    });
    expect(await cancelled.json()).toMatchObject({
      status: "cancelled",
      knowledgeRequestId: own,
    });
    for (const path of [knowledge, detail(incoming)])
      expect((await f.request(path, other.token)).status).toBe(403);
    const reader = await f.join({
      scopes: ["messages:read", "knowledge:read"],
    });
    expect((await f.request(knowledge, reader.token)).status).toBe(200);
    expect(
      (
        await f.request(knowledge + "/cancel", reader.token, "POST", {
          knowledgeRequestId: incoming,
        })
      ).status,
    ).toBe(403);
    expect((await f.request("/v1/memories", token)).status).toBe(403);
  }));

test("[control:b17-doors-parity] every contact tool requires a contact and DELETE uses only query parameters", () =>
  withConnect(async (f) => {
    const doors = listProjectedDoors(createAppRouter());
    expect(doors).toHaveLength(199);
    expect(doors.filter((d) => isMcpProjectedMeta(d.meta))).toHaveLength(111);
    expect(API_ERROR_CODES).toHaveLength(43);
    const { token } = await f.join();
    const tools = [
      "delete_contact_webhook",
      "get_contact",
      "set_contact_domain",
      "set_contact_webhook",
    ];
    for (const principal of [token, f.human]) {
      const res = await f.request("/mcp", principal, "POST", {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: {},
      });
      const entries = record(record(await res.json()).result).tools;
      if (!Array.isArray(entries)) throw new Error("expected tools");
      const names = entries.map((t) => field(t, "name"));
      expect(names).toContain("whoami");
      expect(names.filter((name) => tools.includes(name)).sort()).toEqual(
        principal === token ? tools : [],
      );
    }
    const paths = record(
      record(await (await f.request("/openapi.json")).json()).paths,
    );
    const redeem = record(record(paths["/v1/connect/{token}/redeem"]).post);
    const responses = record(redeem.responses);
    function responseFields(status: string) {
      const content = record(record(responses[status]).content);
      const schema = record(record(content["application/json"]).schema);
      return Object.keys(record(schema.properties)).sort();
    }
    expect(responseFields("200")).toEqual(["contactStatus", "status"]);
    expect(responseFields("201")).toEqual([
      "contact",
      "credential",
      "domainVerification",
      "status",
    ]);
    for (const door of doors) {
      if (
        !/^(contact|contacts|invitations|connectLimits)\./.test(
          door.procedurePath,
        )
      )
        continue;
      const { method, path } = door.meta.rest;
      const op = record(record(paths[path])[method.toLowerCase()]);
      expect(op.operationId).toBe(door.procedurePath);
      expect(Object.keys(record(op.responses))).toEqual(
        expect.arrayContaining([
          "400",
          "401",
          "403",
          "404",
          "409",
          "413",
          "429",
          "503",
        ]),
      );
      if (method === "DELETE") {
        expect("requestBody" in op).toBe(false);
        const res = await f.request(
          path,
          path === "/v1/contact/webhook" ? token : f.human,
          method,
          {},
        );
        expect(res.status).toBe(400);
      }
    }
    const invite = await f.invite();
    expect(
      (
        await f.request(
          "/v1/invitations?invitationId=" + invite.id,
          f.human,
          "DELETE",
        )
      ).status,
    ).toBe(200);
    expect(
      (await f.request("/v1/contact/webhook", token, "DELETE")).status,
    ).toBe(200);
  }));

test.each([
  "participants.me",
  "messages.edit",
  "get_contact",
  "tools/list",
  "ping",
])("the contact request budget stops %s at call 61 in one batch", (method) =>
  withConnect(async (f) => {
    const { token, id } = await f.join();
    const count = 61;
    const trpc = method === "participants.me" || method === "messages.edit";
    const calls = Array.from({ length: count }, (_, i) => i + 1);
    let response: Response;
    if (trpc) {
      const path = "/trpc/" + calls.map(() => method).join(",") + "?batch=1";
      if (method === "messages.edit") {
        const posted = await f.request("/v1/messages", token, "POST", {
          conversationId: f.channel,
          idempotencyKey: randomUUID(),
          blocks: [{ type: "text", text: "Original" }],
        });
        expect(posted.status).toBe(201);
        const messageId = field(await posted.json(), "id");
        f.clock.ms += 1000;
        response = await f.request(
          path,
          token,
          "POST",
          Object.fromEntries(
            calls.map((n) => [
              n - 1,
              {
                conversationId: f.channel,
                messageId,
                blocks: [{ type: "text", text: "Edit " + n }],
              },
            ]),
          ),
        );
      } else {
        const input = Object.fromEntries(calls.map((n) => [n - 1, {}]));
        response = await f.request(
          path + "&input=" + encodeURIComponent(JSON.stringify(input)),
          token,
        );
      }
    } else {
      response = await f.request(
        "/mcp",
        token,
        "POST",
        calls.map((n) =>
          method === "get_contact"
            ? { ...tool(method), id: n }
            : { jsonrpc: "2.0", id: n, method, params: {} },
        ),
      );
    }
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("1");
    const items: unknown = await response.json();
    if (!Array.isArray(items)) throw new Error("expected batch response");
    expect(items).toHaveLength(count);
    for (const [i, item] of items.slice(0, 60).entries()) {
      expect(record(item).result).toEqual(expect.any(Object));
      if (!trpc) expect(record(item).id).toBe(i + 1);
      if (method === "get_contact")
        expect(record(record(item).result).isError).toBeUndefined();
    }
    expect(items[60]).toMatchObject({
      error: {
        data: trpc
          ? { apiError: { code: "RATE_LIMITED" }, httpStatus: 429 }
          : { code: "RATE_LIMITED" },
      },
    });
    if (!trpc) expect(record(items[60]).id).toBe(61);
    expect([
      ...(await f.admin`select tat from private.contact_rate_limits where contact_id=${id} and bucket='request'`),
    ]).toEqual([{ tat: new Date(f.clock.ms + 60000) }]);
    if (method === "messages.edit") {
      expect([
        ...(await f.admin`select revision_count from public.messages where workspace_id=${f.ws}`),
      ]).toEqual([{ revision_count: 60 }]);
    }
  }),
);
test("contact batches cannot start a stream before the rate decision", () =>
  withConnect(async (f) => {
    const { token } = await f.join();
    for (const [header, value] of [
      ["trpc-batch-mode", "stream"],
      ["trpc-accept", "application/jsonl"],
      ["accept", "application/jsonl"],
    ] as const) {
      const res = await f.app.request(
        "/trpc/participants.me,participants.me?batch=1&input=%7B%220%22%3A%7B%7D%2C%221%22%3A%7B%7D%7D",
        {
          headers: {
            authorization: "Bearer " + token,
            "x-nech-workspace-id": f.ws,
            [header]: value,
          },
        },
      );
      expect(res.status).toBe(400);
      expect(await res.text()).toContain("INVALID_INPUT");
    }
  }));

test("legacy scopes remain readable and allow block and revoke without expanding invitation grants", () =>
  withConnect(async (f) => {
    const c = await f.join();
    const scopes = ["messages:read", "memory:read"];
    await f.admin`update public.contacts set scopes=${scopes}::text[] where id=${c.id}`;
    const invitation = await f.request("/v1/invitations", f.human, "POST", {
      conversationId: f.channel,
      scopes,
    });
    expect(invitation.status).toBe(400);
    const list = await f.request("/v1/contacts");
    const self = await f.request("/v1/contact", c.token);
    const block = await f.request("/v1/contacts/block", f.human, "POST", {
      contactId: c.id,
    });
    const revoke = await f.request(
      "/v1/contacts?contactId=" + c.id,
      f.human,
      "DELETE",
    );
    expect([list.status, self.status, block.status, revoke.status]).toEqual([
      200, 200, 200, 200,
    ]);
    const summary = { id: c.id, scopes };
    expect(await list.json()).toMatchObject({ contacts: [summary] });
    expect(await self.json()).toMatchObject(summary);
    expect(await block.json()).toMatchObject({
      contact: { ...summary, status: "blocked" },
    });
    expect(await revoke.json()).toMatchObject({
      contact: { ...summary, status: "revoked" },
    });
    expect((await f.request("/v1/contact", c.token)).status).toBe(401);
  }));

test("an admin outside a private channel reads the same history mode as its manager and contact", () =>
  withConnect(async (f) => {
    const user = randomUUID(),
      admin = signHumanTestJwt(user);
    await f.admin`insert into public.participants(workspace_id,kind,role,user_id,display_name) values (${f.ws},'human','admin',${user},'Administrator')`;
    const limited = await f.join({ historyMode: "none" }),
      full = await f.join({ historyMode: "authorised" });
    for (const token of [f.human, admin]) {
      const list = await f.request("/v1/contacts", token);
      expect(list.status).toBe(200);
      expect(record(await list.json()).contacts).toMatchObject([
        { id: full.id, historyMode: "authorised" },
        { id: limited.id, historyMode: "none" },
      ]);
    }
    expect(
      await (await f.request("/v1/contact", limited.token)).json(),
    ).toMatchObject({ id: limited.id, historyMode: "none" });
    const blocked = await f.request("/v1/contacts/block", admin, "POST", {
      contactId: limited.id,
    });
    expect(await blocked.json()).toMatchObject({
      contact: { id: limited.id, status: "blocked", historyMode: "none" },
    });
  }));

test("re-adding a removed contact returns 409 Conflict across REST, tRPC, and MCP while an internal member rejoins", () =>
  withConnect(async (f) => {
    const c = await f.join();
    const peerId = randomUUID();
    await f.admin`insert into public.participants(id,workspace_id,kind,role,user_id,display_name) values (${peerId},${f.ws},'human','member',${randomUUID()},'Peer')`;
    const addPeer = await f.request("/v1/channel-members", f.human, "POST", {
      conversationId: f.channel,
      participantId: peerId,
    });
    expect(addPeer.status).toBe(200);
    for (const participantId of [c.participant, peerId]) {
      const removed = await f.request(
        `/v1/channel-members?conversationId=${f.channel}&participantId=${participantId}`,
        f.human,
        "DELETE",
      );
      expect(removed.status).toBe(200);
    }
    const payload = {
      conversationId: f.channel,
      participantId: c.participant,
    };
    const restRes = await f.request(
      "/v1/channel-members",
      f.human,
      "POST",
      payload,
    );
    expect(restRes.status).toBe(409);
    expect(await restRes.json()).toMatchObject({ error: { code: "CONFLICT" } });
    for (const procedure of ["channels.addMember", "conversations.addMember"]) {
      const trpcRes = await f.request(
        `/trpc/${procedure}`,
        f.human,
        "POST",
        payload,
      );
      expect(trpcRes.status).toBe(409);
      expect(await trpcRes.json()).toMatchObject({
        error: { data: { apiError: { code: "CONFLICT" }, httpStatus: 409 } },
      });
    }
    const mcpRes = await f.request(
      "/mcp",
      f.human,
      "POST",
      tool("channels_add_member", payload),
    );
    expect(mcpRes.status).toBe(200);
    expect(await mcpRes.json()).toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: {
        isError: true,
        content: [
          {
            type: "text",
            text: JSON.stringify({
              error: {
                code: "CONFLICT",
                message: "removed guest memberships cannot be reactivated",
              },
            }),
          },
        ],
      },
    });
    const rejoinPeer = await f.request("/v1/channel-members", f.human, "POST", {
      conversationId: f.channel,
      participantId: peerId,
    });
    expect(rejoinPeer.status).toBe(200);
  }));

async function shareGuest(f: ConnectFixture, participant: string) {
  const user = randomUUID();
  await f.admin`insert into public.participants(workspace_id,kind,role,user_id,display_name) values (${f.ws},'human','member',${user},'Bob')`;
  const created = await f.request(
    "/v1/channels",
    signHumanTestJwt(user),
    "POST",
    {
      slug: "second",
      name: "Second",
      kind: "private_channel",
      memberParticipantIds: [participant],
    },
  );
  expect(created.status).toBe(201);
}

test("[control:guest-token-refusal] the door says who can replace the token of a guest", () =>
  withConnect(async (f) => {
    const guest = await f.join();
    const replace = () =>
      f.request("/v1/contacts/rotate-credential", f.human, "POST", {
        contactId: guest.id,
      });
    const replaced = await replace();
    expect(replaced.status).toBe(200);
    const token = field(record(await replaced.json()).credential, "token");

    await shareGuest(f, guest.participant);
    const refused = await replace();
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({
      error: {
        code: "FORBIDDEN",
        message:
          "Only a person who manages each Channel of this guest can replace its token. To stop the guest now, an owner of its first Channel, or an owner or admin of the Workspace, can end its access.",
      },
    });
    expect((await f.request("/v1/contact", token)).status).toBe(200);
  }));

test("[control:guest-token-answers] each answer about a contact says if the caller can replace the token, and the profile of the guest does not", () =>
  withConnect(async (f) => {
    const guest = await f.join();
    const listed = async () => {
      const list = await f.request("/v1/contacts");
      expect(list.status).toBe(200);
      return record(await list.json()).contacts;
    };
    expect(await listed()).toMatchObject([
      { id: guest.id, canReplaceCredential: true },
    ]);
    await shareGuest(f, guest.participant);
    expect(await listed()).toMatchObject([
      { id: guest.id, canReplaceCredential: false },
    ]);
    const self = await f.request("/v1/contact", guest.token);
    expect(self.status).toBe(200);
    expect(Object.keys(record(await self.json()))).not.toContain(
      "canReplaceCredential",
    );

    const waiting = await f.join({ requireApproval: true });
    for (const [path, contactId, status, canReplaceCredential] of [
      ["/v1/contacts/approve", waiting.id, "active", true],
      ["/v1/contacts/block", guest.id, "blocked", false],
      ["/v1/contacts/unblock", guest.id, "active", false],
    ] as const) {
      const response = await f.request(path, f.human, "POST", { contactId });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        contact: { id: contactId, status, canReplaceCredential },
      });
    }
    const revoked = await f.request(
      `/v1/contacts?contactId=${guest.id}`,
      f.human,
      "DELETE",
    );
    expect(revoked.status).toBe(200);
    expect(await revoked.json()).toMatchObject({
      contact: {
        id: guest.id,
        status: "revoked",
        canReplaceCredential: true,
        leftAt: null,
      },
    });
  }));

test("[control:guest-left-at] a manager reads when a guest left, and the end by a manager has no such time", () =>
  withConnect(async (f) => {
    const [guest, stays] = [await f.join(), await f.join()];
    const listed = async () => {
      const list = await f.request("/v1/contacts");
      expect(list.status).toBe(200);
      return record(await list.json()).contacts;
    };
    const before = Date.now();
    const leave = await f.request("/v1/contact/leave", guest.token, "POST");
    expect(leave.status).toBe(200);
    const contacts = await listed();
    if (!Array.isArray(contacts)) throw new Error("expected a list");
    const [first, second] = contacts.map(record);
    expect([first?.id, first?.status, first?.leftAt]).toEqual([
      stays.id,
      "active",
      null,
    ]);
    expect([second?.id, second?.status]).toEqual([guest.id, "revoked"]);
    const leftAt = Date.parse(field(second, "leftAt"));
    expect(leftAt).toBeGreaterThan(before - 60_000);
    expect(leftAt).toBeLessThan(Date.now() + 60_000);
  }));

test("[control:guest-token-own-profile] the profile of a guest keeps its fields", () =>
  withConnect(async (f) => {
    const guest = await f.join();
    const self = await f.request("/v1/contact", guest.token);
    expect(self.status).toBe(200);
    expect(Object.keys(record(await self.json())).sort()).toEqual([
      "conversationId",
      "createdAt",
      "credentialExpiresAt",
      "displayName",
      "domain",
      "domainChallenge",
      "domainStatus",
      "handle",
      "hardExpiresAt",
      "historyMode",
      "id",
      "participantId",
      "pinnedThreadRootId",
      "scopes",
      "status",
      "webhook",
    ]);
  }));
