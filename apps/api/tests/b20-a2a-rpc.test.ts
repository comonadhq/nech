import { test, expect } from "bun:test";
import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import {
  authenticateHumanJwt,
  generateParticipantToken,
  authenticateAdapterSender,
  parseAdapterId,
  parseAdapterBindingId,
} from "@nech/auth";
import { createPgCredentialLookupStore } from "@nech/db";
import {
  createProcessRuntime,
  createRlsProcessLayer,
  isRecord,
} from "@nech/runtime";
import {
  fixture,
  must,
} from "../../../packages/db/tests/b17-schema-counts.test";
import {
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "../../../packages/db/tests/test-env";
import { mountA2aRoutes, allowsA2a } from "../src/a2a";

test("[control:b20-a2a-rpc] task state, history, cancellation and isolation follow the tenant doors", () =>
  fixture(async (f) => {
    const app = new Hono();
    const runtime = createProcessRuntime(createRlsProcessLayer(f.db));
    const lookupStore = createPgCredentialLookupStore(f.db),
      jwtVerifier = createTestHumanJwtVerifier();
    mountA2aRoutes(app, {
      runtime,
      lookupStore,
      jwtVerifier,
      publicApiOrigin: "https://api.example.org",
      trustProxy: true,
    });
    try {
      const user = randomUUID(),
        target = randomUUID();
      await f.admin`insert into public.participants(id,workspace_id,kind,role,user_id,display_name) values (${target},${f.ws},'human','member',${user},'Ben')`;
      await f.admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values (${f.ws},${f.conv},${target},'member')`;
      const assignee = must(
        await authenticateHumanJwt(
          jwtVerifier,
          lookupStore,
          signHumanTestJwt(user),
          f.ws,
        ),
      );
      const adapter = must(
        await authenticateAdapterSender(
          {
            async resolveAdapterSender() {
              return {
                ok: true,
                value: {
                  workspaceId: f.ws,
                  participantId: f.owner,
                  userId: f.user,
                  bindingId: must(parseAdapterBindingId(randomUUID())),
                },
              };
            },
            async lookupAdapterDeliveryForWorker() {
              return { ok: true, value: undefined };
            },
          },
          must(parseAdapterId(randomUUID())),
          { kind: "email", email: "ada@example.org" },
        ),
      );
      expect(allowsA2a(adapter)).toBe(false);
      expect(allowsA2a(f.human)).toBe(true);
      const post = (
        body: string,
        actor: string = f.user,
        workspace = f.ws,
        ip = "192.0.2.1",
      ) =>
        app.request("/a2a", {
          method: "POST",
          headers: {
            authorization:
              "Bearer " +
              (actor.startsWith("nech_") ? actor : signHumanTestJwt(actor)),
            "x-nech-workspace-id": workspace,
            "fly-client-ip": ip,
          },
          body,
        });
      async function rpc(
        method: string,
        params: object,
        actor: string = f.user,
        workspace = f.ws,
      ) {
        const res = await post(
          JSON.stringify({ jsonrpc: "2.0", id: 3, method, params }),
          actor,
          workspace,
        );
        expect(res.headers.get("cache-control")).toBe("no-store");
        const data: unknown = await res.json();
        if (!isRecord(data) || data.id !== 3 || data.jsonrpc !== "2.0")
          throw Error(JSON.stringify(data));
        return data.result ?? data.error;
      }
      const send = (extra: object, actor: string = f.user) =>
        rpc(
          "message/send",
          {
            message: {
              kind: "message",
              role: "user",
              messageId: randomUUID(),
              contextId: f.conv,
              parts: [{ kind: "text", text: "Check release" }],
              ...extra,
            },
          },
          actor,
        );
      expect(await send({ parts: [{ kind: "file" }] })).toMatchObject({
        code: -32005,
      });
      expect(await send({})).toMatchObject({
        kind: "message",
        contextId: f.conv,
      });
      const contact = await f.joinContact();
      expect(
        await rpc("agent/getAuthenticatedExtendedCard", {}, contact.token),
      ).toMatchObject({ skills: [{ id: "messages" }, { id: "requests" }] });
      const bot = randomUUID(),
        connection = randomUUID(),
        token = generateParticipantToken();
      await f.admin`insert into public.participants(id,workspace_id,kind,role,display_name) values(${bot},${f.ws},'agent','member','Reviewer')`;
      await f.admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values(${f.ws},${f.conv},${bot},'member')`;
      await f.admin`insert into public.connections(id,workspace_id,participant_id,transport,provider,status) values(${connection},${f.ws},${bot},'a2a','custom','active')`;
      await f.admin`insert into private.credentials(workspace_id,participant_id,connection_id,principal_kind,token_hash,scopes) values(${f.ws},${bot},${connection},'machine',${token.tokenHash},array['messages:send'])`;
      expect(
        await rpc("agent/getAuthenticatedExtendedCard", {}, token.rawToken),
      ).toMatchObject({ skills: [{ id: "messages" }] });
      for (let i = 0; i < 30; i++)
        expect(await send({}, token.rawToken)).toMatchObject({
          kind: "message",
        });
      expect(await send({}, token.rawToken)).toMatchObject({ code: -32004 });
      expect(
        Array.from(
          await f.admin`select count(*)::int as n from public.messages where sender_participant_id=${bot}`,
        ),
      ).toEqual([{ n: 30 }]);
      const metadata = {
        "nech.ai/targetParticipantId": target,
        "nech.ai/idempotencyKey": randomUUID(),
      };
      const created = await send({ metadata });
      expect(await send({ metadata })).toEqual(created);
      expect(created).toMatchObject({
        kind: "task",
        contextId: f.conv,
        status: { state: "submitted" },
      });
      if (!isRecord(created) || typeof created.id !== "string")
        throw Error("missing task");
      const id = created.id;
      await fixture(async (other) => {
        expect(
          await rpc("tasks/get", { id }, other.user, other.ws),
        ).toMatchObject({ code: -32001 });
      });
      for (const method of ["tasks/get", "tasks/cancel"])
        expect(await rpc(method, { id: randomUUID() })).toMatchObject({
          code: -32001,
        });
      expect(await rpc("tasks/cancel", { id }, user)).toMatchObject({
        code: -32002,
      });
      must(
        await runtime.runAcceptRequest(assignee, {
          requestId: id,
          idempotencyKey: randomUUID(),
        }),
      );
      must(
        await runtime.runAskRequestInput(assignee, {
          requestId: id,
          idempotencyKey: randomUUID(),
          question: "Which release?",
        }),
      );
      expect(await rpc("tasks/get", { id, historyLength: 0 })).toMatchObject({
        history: [],
        status: { state: "input-required" },
      });
      const input = {
        taskId: id,
        messageId: randomUUID(),
        metadata: { "nech.ai/idempotencyKey": randomUUID() },
      };
      const resumed = await send(input);
      const count = async () =>
        (
          await f.admin`select count(*)::int n from public.messages where conversation_id=${f.conv} and correlation_id=(select correlation_id from public.requests where id=${id})`
        )[0]?.n;
      const before = await count();
      expect(await send(input)).toEqual(resumed);
      expect(await count()).toBe(before);
      expect(
        await send({ ...input, parts: [{ kind: "text", text: "Different" }] }),
      ).toMatchObject({ code: -32602 });
      expect(await count()).toBe(before);
      expect(resumed).toMatchObject({
        id,
        status: { state: "working" },
      });
      expect(
        must(await runtime.runGetRequestStatus(f.human, { requestId: id }))
          .request.status,
      ).toBe("accepted");
      const contextMessage = {
        taskId: id,
        metadata: { "nech.ai/idempotencyKey": randomUUID() },
        parts: [{ kind: "text", text: "More context" }],
      };
      expect(await send(contextMessage)).toMatchObject({ id });
      expect(await count()).toBe(before + 1);
      for (let i = 0; i < 106; i++) await f.post();
      const history = await rpc("tasks/get", { id, historyLength: 100 });
      const expected =
        await f.admin`select id from public.messages where conversation_id=${f.conv} and correlation_id=(select correlation_id from public.requests where id=${id}) order by sequence`;
      if (!isRecord(history) || !Array.isArray(history.history))
        throw Error("Missing history");
      expect(
        history.history.map((m: unknown) => (isRecord(m) ? m.messageId : null)),
      ).toEqual(expected.map((row) => row.id));
      expect(JSON.stringify(history)).toContain("Which release?");
      expect(history.history).toContainEqual(
        expect.objectContaining({ role: "agent" }),
      );
      expect(await rpc("tasks/get", { id, historyLength: 1 })).toMatchObject({
        history: [
          { taskId: id, parts: [{ kind: "text", text: "More context" }] },
        ],
      });
      const reply = expected.at(-1)?.id;
      if (typeof reply !== "string") throw Error("Missing reply");
      await f.admin`update public.messages set blocks='[]',deleted_at=now(),deleted_by_participant_id=${f.owner} where id=${reply}`;
      const remaining = await rpc("tasks/get", { id, historyLength: 100 });
      if (!isRecord(remaining) || !Array.isArray(remaining.history))
        throw Error("Missing history");
      expect(
        remaining.history.map((m: unknown) =>
          isRecord(m) ? m.messageId : null,
        ),
      ).toEqual(expected.slice(0, -1).map((row) => row.id));
      expect(await rpc("tasks/cancel", { id })).toMatchObject({
        id,
        status: { state: "canceled" },
      });
      const afterCancel = await count();
      expect(await send(contextMessage)).toMatchObject({
        id,
        status: { state: "canceled" },
      });
      expect(await count()).toBe(afterCancel);
      expect(
        await send({
          ...contextMessage,
          parts: [{ kind: "text", text: "Changed context" }],
        }),
      ).toMatchObject({ code: -32602 });
      expect(await count()).toBe(afterCancel);
      expect(await rpc("tasks/cancel", { id })).toMatchObject({ code: -32002 });
      expect((await post("é".repeat(32769))).status).toBe(413);
      const card = JSON.stringify({
        id: 1,
        jsonrpc: "2.0",
        method: "agent/getAuthenticatedExtendedCard",
      });
      for (let i = 0; i < 61; i++)
        expect((await post(card, f.user, f.ws, "192.0.2.2")).status).toBe(
          i === 60 ? 429 : 200,
        );
    } finally {
      await runtime.dispose();
    }
  }));
import { ContactRateLimited } from "@nech/domain";
test("A2A preserves retry information", () =>
  fixture(async (f) => {
    const runtime = createProcessRuntime(createRlsProcessLayer(f.db));
    const store = createPgCredentialLookupStore(f.db);
    try {
      const results = [];
      for (const mode of ["limit", "offline", "runtime"]) {
        const app = new Hono();
        mountA2aRoutes(app, {
          publicApiOrigin: "https://api.example.org",
          jwtVerifier: createTestHumanJwtVerifier(),
          lookupStore: {
            ...store,
            async lookupHumanParticipant(user, ws) {
              if (mode === "limit")
                return {
                  ok: false,
                  error: { _tag: "RateLimited", retryAfterMs: 1100 },
                };
              if (mode === "offline")
                return {
                  ok: false,
                  error: { _tag: "AuthUnavailable", reason: "offline" },
                };
              return store.lookupHumanParticipant(user, ws);
            },
          },
          runtime: {
            ...runtime,
            async runPostMessage() {
              return {
                ok: false,
                error: new ContactRateLimited({ retryAfterMs: 1100 }),
              };
            },
          },
        });
        const res = await app.request("/a2a", {
          method: "POST",
          headers: {
            authorization: "Bearer " + signHumanTestJwt(f.user),
            "x-nech-workspace-id": f.ws,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 4,
            method: "message/send",
            params: {
              message: {
                kind: "message",
                role: "user",
                messageId: randomUUID(),
                contextId: f.conv,
                parts: [{ kind: "text", text: "hello" }],
              },
            },
          }),
        });
        const data: unknown = await res.json();
        results.push([
          res.status,
          res.headers.get("retry-after"),
          isRecord(data) && isRecord(data.error) ? data.error.code : null,
        ]);
      }
      expect(results).toEqual([
        [429, "2", -32600],
        [503, null, -32603],
        [200, null, -32004],
      ]);
    } finally {
      await runtime.dispose();
    }
  }));

test("Retrying an ordinary A2A task message after ask_input replays without resuming the task", () =>
  fixture(async (f) => {
    const app = new Hono();
    const runtime = createProcessRuntime(createRlsProcessLayer(f.db));
    const lookupStore = createPgCredentialLookupStore(f.db);
    const jwtVerifier = createTestHumanJwtVerifier();
    mountA2aRoutes(app, {
      runtime,
      lookupStore,
      jwtVerifier,
      publicApiOrigin: "https://api.example.org",
      trustProxy: true,
    });
    try {
      const { principal: assignee, participantId } = await f.joinContact();
      const post = (body: object) =>
        app.request("/a2a", {
          method: "POST",
          headers: {
            authorization: "Bearer " + signHumanTestJwt(f.user),
            "x-nech-workspace-id": f.ws,
          },
          body: JSON.stringify(body),
        });
      const rpc = async (method: string, params: object) => {
        const res = await post({ jsonrpc: "2.0", id: 1, method, params });
        expect(res.status).toBe(200);
        const data: unknown = await res.json();
        if (!isRecord(data)) throw Error("Invalid JSON-RPC payload");
        return "result" in data ? data.result : data.error;
      };
      const send = (message: object) =>
        rpc("message/send", {
          message: {
            kind: "message",
            role: "user",
            messageId: randomUUID(),
            parts: [{ kind: "text", text: "Deploy" }],
            ...message,
          },
        });
      const created = await send({
        contextId: f.conv,
        metadata: { "nech.ai/targetParticipantId": participantId },
      });
      if (!isRecord(created) || typeof created.id !== "string")
        throw Error("Missing created task");
      const taskId = created.id;
      must(
        await runtime.runAcceptRequest(assignee, {
          requestId: taskId,
          idempotencyKey: randomUUID(),
        }),
      );
      const ordinary = {
        taskId,
        metadata: { "nech.ai/idempotencyKey": randomUUID() },
        parts: [{ kind: "text", text: "Status ping" }],
      };
      expect(await send(ordinary)).toMatchObject({
        id: taskId,
        status: { state: "working" },
      });
      must(
        await runtime.runAskRequestInput(assignee, {
          requestId: taskId,
          idempotencyKey: randomUUID(),
          question: "Which environment?",
        }),
      );
      const counts = async () => {
        const [msg] =
          await f.admin`select count(*)::int n from public.messages where conversation_id=${f.conv} and correlation_id=(select correlation_id from public.requests where id=${taskId})`;
        const [outbox] =
          await f.admin`select count(*)::int n from public.outbox_events where conversation_id=${f.conv}`;
        const [req] =
          await f.admin`select status from public.requests where id=${taskId}`;
        return {
          messages: Number(msg?.n ?? 0),
          outbox: Number(outbox?.n ?? 0),
          status: String(req?.status ?? ""),
        };
      };
      const beforeRetry = await counts();
      expect(beforeRetry.status).toBe("needs_input");
      expect(
        await runtime.runHasIdempotentMessage(assignee, {
          conversationId: f.conv,
          idempotencyKey: ordinary.metadata["nech.ai/idempotencyKey"],
        }),
      ).toEqual({ ok: true, value: false });
      expect(
        await runtime.runHasIdempotentMessage(f.human, {
          conversationId: f.conv,
          idempotencyKey: ordinary.metadata["nech.ai/idempotencyKey"],
        }),
      ).toEqual({ ok: true, value: true });
      expect(await send(ordinary)).toMatchObject({
        id: taskId,
        status: { state: "input-required" },
      });
      expect(await counts()).toEqual(beforeRetry);
      expect(
        await send({
          ...ordinary,
          parts: [{ kind: "text", text: "Different retry text" }],
        }),
      ).toMatchObject({ code: -32602 });
      expect(await counts()).toEqual(beforeRetry);
      expect(
        await send({
          taskId,
          metadata: { "nech.ai/idempotencyKey": randomUUID() },
          parts: [{ kind: "text", text: "Production" }],
        }),
      ).toMatchObject({
        id: taskId,
        status: { state: "working" },
      });
      const afterAnswer = await counts();
      expect(afterAnswer.status).toBe("accepted");
      expect(afterAnswer.messages).toBe(beforeRetry.messages + 1);
    } finally {
      await runtime.dispose();
    }
  }));
