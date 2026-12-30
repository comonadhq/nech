import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  createRealtimeListener,
  verifyRealtimeAccess,
  type RealtimeObjectIds,
} from "@nech/db";
import { RUNTIME_URL } from "../../../packages/db/tests/test-env";
import {
  withConnect,
  field,
  record,
  type ConnectFixture,
} from "./b17-connect-routes.test";

async function open(f: ConnectFixture, token: string) {
  const response = await f.request(
    "/v1/realtime/events?conversationId=" + f.channel,
    token,
  );
  expect(response.status).toBe(200);
  const reader = response.body?.getReader();
  if (!reader) throw new Error("expected event stream");
  return async (): Promise<readonly Record<string, unknown>[]> => {
    const chunk = await reader.read();
    if (chunk.done) return [];
    return new TextDecoder()
      .decode(chunk.value)
      .trim()
      .split("\n\n")
      .map((frame) => {
        const [event, data] = frame.split("\n");
        if (!event || !data) throw new Error("missing event or data");
        return { event: event.slice(7), ...record(JSON.parse(data.slice(6))) };
      });
  };
}
function notify(f: ConnectFixture, event: Record<string, unknown>) {
  f.realtimeBroker.injectNotification(
    JSON.stringify({ w: f.ws, c: f.channel, ...event }),
  );
}
type Contact = Awaited<ReturnType<ConnectFixture["join"]>>;
function authChanged(f: ConnectFixture, c: Contact) {
  f.realtimeBroker.injectNotification(
    JSON.stringify({ t: "auth.contact", w: f.ws, p: c.participant, k: c.id }),
  );
}
async function post(f: ConnectFixture, artefactVersionIds: string[] = []) {
  const response = await f.request("/v1/messages", f.human, "POST", {
    conversationId: f.channel,
    idempotencyKey: randomUUID(),
    blocks: [{ type: "text", text: "Document" }],
    artefactVersionIds,
  });
  expect(response.status).toBe(201);
  const message = record(await response.json());
  return { m: field(message, "id"), s: field(message, "sequence") };
}
async function evidence(f: ConnectFixture, source: string) {
  const id = randomUUID(),
    versionId = randomUUID();
  await f.admin`insert into public.artefacts(id,workspace_id,conversation_id,created_by_participant_id,title,latest_version_number,source_message_id) values (${id},${f.ws},${f.channel},${f.owner},'Evidence',1,${source})`;
  await f.admin`insert into public.artefact_versions(id,workspace_id,conversation_id,artefact_id,version_number,uploaded_by_participant_id,filename,declared_mime_type,detected_mime_type,size_bytes,sha256,storage_bucket,storage_object_key,scan_status,scanned_at,idempotency_key,payload_hash)
 values (${versionId},${f.ws},${f.channel},${id},1,${f.owner},'proof.md','text/markdown','text/markdown',128,repeat('a',64),'artefacts',${[f.ws, id, versionId].join("/")},'clean',now(),${randomUUID()},repeat('b',64))`;
  return { id, versionId };
}

test("[control:b17-realtime-window] only visible messages and anchored objects produce contact frames", () =>
  withConnect(async (f) => {
    const recipient = await f.join();
    async function bundle() {
      const message = await post(f);
      const art = await evidence(f, message.m);
      async function create(
        path: string,
        body: Record<string, unknown>,
        key: string,
      ) {
        const response = await f.request(path, f.human, "POST", {
          conversationId: f.channel,
          idempotencyKey: randomUUID(),
          ...body,
        });
        expect(response.status).toBe(201);
        return field(record(await response.json())[key], "id");
      }
      const request = await create(
        "/v1/requests",
        {
          assigneeParticipantId: recipient.participant,
          title: "Review",
          body: "Please review",
        },
        "request",
      );
      const handoff = await create(
        "/v1/handoffs",
        {
          recipientParticipantId: recipient.participant,
          title: "Review",
          summary: "Order",
          objective: "Check",
          expectedResult: "Reply",
        },
        "handoff",
      );
      const knowledge = await create(
        "/v1/knowledge/requests",
        {
          recipientParticipantId: recipient.participant,
          question: "How?",
          purpose: "Review",
        },
        "request",
      );
      return { message, art, request, handoff, knowledge };
    }
    const past = await bundle(),
      contact = await f.join(),
      current = await bundle();
    const next = await open(f, contact.token);
    expect(await next()).toMatchObject([{ event: "ready" }]);
    expect(await next()).toEqual([{ event: "resync", reason: "connected" }]);
    for (const item of [past, current]) {
      for (const t of ["message.created", "message.updated", "message.deleted"])
        notify(f, { t, ...item.message });
      notify(f, { t: "request.updated", q: item.request });
      notify(f, { t: "artefact.updated", a: item.art.id });
      notify(f, { t: "handoff.updated", h: item.handoff });
      notify(f, { t: "knowledge_request.updated", k: item.knowledge });
      notify(f, { t: "memory.updated", s: "c", m: randomUUID() });
    }
    const common = { workspaceId: f.ws, conversationId: f.channel };
    expect(await next()).toEqual([
      ...["message.created", "message.updated", "message.deleted"].map(
        (event) => ({
          ...common,
          event,
          messageId: current.message.m,
          sequence: current.message.s,
        }),
      ),
      { ...common, event: "request.updated", requestId: current.request },
      { ...common, event: "artefact.updated", artefactId: current.art.id },
      { ...common, event: "handoff.updated", handoffId: current.handoff },
      {
        ...common,
        event: "knowledge_request.updated",
        knowledgeRequestId: current.knowledge,
      },
    ]);
  }));

test("[control:b17-realtime-status] block, revoke, scope loss and expiry end contact streams", () =>
  withConnect(async (f) => {
    for (const change of ["block", "revoke", "scope", "expiry"]) {
      const contact = await f.join({ credentialTtlSeconds: 86400 });
      if (change === "expiry")
        f.clock.ms = Date.parse(field(contact, "expiresAt")) - 10000;
      const next = await open(f, contact.token);
      expect(await next()).toMatchObject([{ event: "ready" }]);
      expect(await next()).toMatchObject([{ event: "resync" }]);
      if (change === "block")
        expect(
          (
            await f.request("/v1/contacts/block", f.human, "POST", {
              contactId: contact.id,
            })
          ).status,
        ).toBe(200);
      if (change === "revoke")
        expect(
          (
            await f.request(
              "/v1/contacts?contactId=" + contact.id,
              f.human,
              "DELETE",
            )
          ).status,
        ).toBe(200);
      if (change === "scope")
        await f.admin`update private.credentials set scopes=array['messages:send'] where contact_id=${contact.id}`;
      if (change === "expiry") f.clock.ms += 10000;
      authChanged(f, contact);
      expect(await next(), change).toEqual([
        {
          event: "revoked",
          reason: change === "expiry" ? "expired" : "revoked",
        },
      ]);
      expect(await next()).toEqual([]);
    }
  }));

test("[control:b17-realtime-concurrency] a single resume check filters queued artefacts and fresh messages together", async () => {
  const queued = Promise.withResolvers<void>();
  const checks: RealtimeObjectIds[] = [];
  await withConnect(
    async (f) => {
      const past = await post(f);
      const art = await evidence(f, past.m);
      const contact = await f.join();
      const ref = await post(f, [art.versionId]);
      const live = await post(f);
      const next = await open(f, contact.token);
      notify(f, { t: "artefact.updated", a: art.id });
      notify(f, { t: "message.updated", ...ref });
      await queued.promise;
      const deleted = await f.request(
        "/v1/messages?conversationId=" + f.channel + "&messageId=" + ref.m,
        f.human,
        "DELETE",
      );
      expect(deleted.status).toBe(200);
      expect(
        await f.admin`select message_id from private.message_artefact_refs where artefact_id=${art.id}`,
      ).toHaveLength(0);
      notify(f, { t: "message.deleted", ...past });
      notify(f, { t: "message.created", ...live });
      expect(await next()).toMatchObject([{ event: "ready" }]);
      const common = { workspaceId: f.ws, conversationId: f.channel };
      expect(await next()).toEqual([
        { event: "resync", reason: "connected" },
        {
          ...common,
          event: "message.updated",
          messageId: ref.m,
          sequence: ref.s,
        },
        {
          ...common,
          event: "message.created",
          messageId: live.m,
          sequence: live.s,
        },
      ]);
      expect(checks).toHaveLength(2);
      expect(checks[1]?.artefactIds.map(String)).toEqual([art.id]);
      expect(checks[1]?.messageIds.map(String).sort()).toEqual(
        [ref.m, past.m, live.m].sort(),
      );
    },
    async (db, p, conversations, ids) => {
      const result = await verifyRealtimeAccess(db, p, conversations, ids);
      if (ids) {
        checks.push(ids);
        if (checks.length === 1) {
          expect(result.ok && result.value.visible.artefactIds).toHaveLength(1);
          queued.resolve();
        }
      }
      return result;
    },
  );
});

for (const change of ["unblock", "revoke", "expiry"]) {
  test(
    "paused contact verification discards stale access after " + change,
    async () => {
      const queued = Promise.withResolvers<void>();
      const paused = Promise.withResolvers<void>(),
        resume = Promise.withResolvers<void>();
      let calls = 0;
      await withConnect(
        async (f) => {
          const contact = await f.join({ credentialTtlSeconds: 86400 });
          const message = await post(f);
          if (change === "expiry")
            f.clock.ms = Date.parse(field(contact, "expiresAt")) - 10000;
          const next = await open(f, contact.token);
          notify(f, { t: "message.created", ...message });
          await queued.promise;
          notify(f, { t: "message.updated", ...message });
          await paused.promise;
          try {
            if (change === "expiry") {
              f.clock.ms += 10000;
            } else {
              expect(
                (
                  await f.request("/v1/contacts/block", f.human, "POST", {
                    contactId: contact.id,
                  })
                ).status,
              ).toBe(200);
              authChanged(f, contact);
              const response =
                change === "revoke"
                  ? await f.request(
                      "/v1/contacts?contactId=" + contact.id,
                      f.human,
                      "DELETE",
                    )
                  : await f.request("/v1/contacts/unblock", f.human, "POST", {
                      contactId: contact.id,
                    });
              expect(response.status).toBe(200);
              authChanged(f, contact);
            }
            expect(await next()).toMatchObject([{ event: "ready" }]);
          } finally {
            resume.resolve();
          }
          if (change === "unblock") {
            expect(await next()).toEqual([
              { event: "resync", reason: "connected" },
              {
                event: "message.created",
                workspaceId: f.ws,
                conversationId: f.channel,
                messageId: message.m,
                sequence: message.s,
              },
              {
                event: "message.updated",
                workspaceId: f.ws,
                conversationId: f.channel,
                messageId: message.m,
                sequence: message.s,
              },
            ]);
          } else {
            expect(await next()).toEqual([
              {
                event: "revoked",
                reason: change === "expiry" ? "expired" : "revoked",
              },
            ]);
            expect(await next()).toEqual([]);
          }
          expect(calls).toBe(change === "expiry" ? 3 : 4);
        },
        async (...args) => {
          const result = await verifyRealtimeAccess(...args);
          calls += 1;
          if (calls === 2) queued.resolve();
          if (calls === 3) {
            paused.resolve();
            await resume.promise;
          }
          return result;
        },
      );
    },
  );
}

test("live triggers notify status-only contact changes and include the message sequence on edits and deletes", () =>
  withConnect(async (f) => {
    const c = await f.join({ requireApproval: true }),
      message = await post(f);
    const events: Record<string, unknown>[] = [];
    const marker = Promise.withResolvers<void>();
    const listener = await createRealtimeListener({
      connectionString: RUNTIME_URL,
      onNotification(raw) {
        const event = record(JSON.parse(raw));
        if (event.w !== f.ws) return;
        events.push(event);
        if (event.t === "message.created") marker.resolve();
      },
    });
    if (!listener.ok) throw new Error(listener.error.reason);
    try {
      const changed =
        await f.admin`update public.contacts set status='active' where id=${c.id} and status='pending_approval' returning id`;
      expect(changed.map((row) => row.id)).toEqual([c.id]);
      const target = { conversationId: f.channel, messageId: message.m };
      const edit = await f.request("/v1/messages", f.human, "PATCH", {
        ...target,
        blocks: [{ type: "text", text: "Revised" }],
      });
      expect(edit.status).toBe(200);
      const remove = await f.request(
        "/v1/messages?" + new URLSearchParams(target),
        f.human,
        "DELETE",
      );
      expect(remove.status).toBe(200);
      const last = await post(f);
      await marker.promise;
      expect(events).toEqual([
        { t: "auth.contact", w: f.ws, p: c.participant, k: c.id },
        { t: "message.updated", w: f.ws, c: f.channel, ...message },
        { t: "message.deleted", w: f.ws, c: f.channel, ...message },
        { t: "message.created", w: f.ws, c: f.channel, ...last },
      ]);
    } finally {
      await listener.value.close();
    }
  }));
