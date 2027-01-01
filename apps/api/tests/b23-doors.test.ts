import { expect, test } from "bun:test";
import { authenticateAdapterSender, parseAdapterId } from "@nech/auth";
import {
  createPgAdapterLookupStore,
  createPgCredentialLookupStore,
} from "@nech/db";
import {
  createMemoryArtefactObjectStore,
  createProcessRuntime,
  createRlsProcessLayer,
} from "@nech/runtime";
import {
  fixture,
  first,
  must,
  emailFixture,
  type Fixture,
} from "../../../packages/db/tests/b17-schema-counts.test";
import {
  signHumanTestJwt,
  createTestHumanJwtVerifier,
} from "../../../packages/db/tests/test-env";
import { adapterApp, provision } from "./b20-adapter-doors.test";
import { createAppRouter, listProjectedDoors } from "../src/router";
import { extractApiErrorSpec } from "../src/errors";
import { createApiApp, createApiServerFromEnv } from "../src/main";

export function complianceApi(f: Fixture) {
  const storage = createMemoryArtefactObjectStore();
  const runtime = createProcessRuntime(
    createRlsProcessLayer(f.db, { artefactObjectStore: storage }),
  );
  const app = createApiApp({
    runtime,
    lookupStore: createPgCredentialLookupStore(f.db),
    jwtVerifier: createTestHumanJwtVerifier(),
  });
  const request = (
    path: string,
    method = "GET",
    body?: unknown,
    user: string = f.user,
  ) =>
    app.request(path, {
      method,
      headers: {
        authorization: "Bearer " + signHumanTestJwt(user),
        "X-Nech-Workspace-Id": f.ws,
        "Content-Type": "application/json",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return { runtime, app, request, storage };
}
export async function lockWorkspace(f: Fixture) {
  await f.admin`update public.billing_subscriptions set plan='personal',status='trialing',trial_ends_at=now()-interval '1 second' where workspace_id=${f.ws}`;
}
test("[control:b23-audit-doors] locked admins can page audit events and change retention within plan bounds", () =>
  fixture(async (f) => {
    const api = complianceApi(f);
    try {
      await lockWorkspace(f);
      expect((await api.request("/v1/retention")).status).toBe(200);
      expect(
        (
          await api.request("/v1/retention", "PATCH", {
            revokedBlobRetentionDays: 1,
          })
        ).status,
      ).toBe(400);
      for (const days of [20, 21])
        expect(
          (
            await api.request("/v1/retention", "PATCH", {
              revokedBlobRetentionDays: days,
            })
          ).status,
        ).toBe(200);
      const row = first(
        await f.admin`select id,event_type from public.audit_events where workspace_id=${f.ws} order by occurred_at desc,id desc limit 1`,
      );
      expect((await api.request("/v1/audit/" + row.id)).status).toBe(200);
      const list = await api.request(
        "/v1/audit?limit=1&eventType=" + row.event_type,
      );
      const body = await list.json();
      expect(
        body.events.map((item: { auditEventId: string }) => item.auditEventId),
      ).toEqual([row.id]);
      const next = await api.request(
        "/v1/audit?limit=1&eventType=" +
          row.event_type +
          "&afterId=" +
          row.id +
          "&afterOccurredAt=" +
          encodeURIComponent(body.nextCursor.occurredAt),
      );
      expect((await next.json()).events[0].auditEventId).not.toBe(row.id);
      expect((await api.request("/v1/audit?limit=201")).status).toBe(400);
      await f.admin`update public.participants set role='member' where id=${f.owner}`;
      expect((await api.request("/v1/audit")).status).toBe(403);
      expect((await api.request("/v1/retention")).status).toBe(403);
    } finally {
      await api.runtime.dispose();
    }
  }));

test("[control:b23-redact-door] redact a correlated message once under lock and deny adapter sessions", () =>
  emailFixture(async (f) => {
    const api = complianceApi(f);
    const { runtime } = adapterApp(f);
    try {
      const adapter = await provision(f, "email", runtime);
      must(
        await runtime.runBindMyEmailAdapter(f.human, {
          adapterId: adapter.adapterId,
          email: "ada@example.org",
        }),
      );
      const actor = must(
        await authenticateAdapterSender(
          createPgAdapterLookupStore(f.db),
          must(parseAdapterId(adapter.adapterId)),
          { kind: "email", email: "ada@example.org" },
        ),
      );
      const contact = await f.joinContact();
      const msg = first(
        await f.tenant(
          (tx) =>
            tx<
              { message_id: string }[]
            >`select message_id from private.create_request_in_tx(${f.conv},${f.owner},'Review','Content','{}',false,3600,null,null,'review')`,
          contact.principal,
        ),
      );
      const plain = await f.post();
      await lockWorkspace(f);
      for (const door of listProjectedDoors(createAppRouter()).filter((d) =>
        ["audit.list", "messages.redactCorrelated"].includes(d.procedurePath),
      )) {
        const status = await door
          .invoke(
            { auth: { authenticated: true, principal: actor }, runtime },
            door.procedurePath === "audit.list"
              ? {}
              : { messageId: msg.message_id, reason: "other" },
          )
          .then(
            () => 200,
            (e) => extractApiErrorSpec(e).httpStatus,
          );
        expect(status).toBe(403);
      }
      const path = "/v1/messages/" + msg.message_id + "/redact";
      for (const replay of [false, true]) {
        const res = await api.request(path, "POST", {
          reason: "legal_request",
        });
        expect(res.status).toBe(200);
        expect((await res.json()).alreadyRedacted).toBe(replay);
      }
      const feed = await api.request("/v1/messages?conversationId=" + f.conv);
      expect(feed.status).toBe(200);
      const messages = await feed.json();
      expect(messages.messages).toContainEqual(
        expect.objectContaining({
          id: msg.message_id,
          status: "redacted",
          blocks: [
            { type: "redacted", reason: "correlated_redaction" },
            expect.objectContaining({ type: "request_ref" }),
          ],
        }),
      );

      expect(
        (
          await api.request("/v1/messages/" + plain.id + "/redact", "POST", {
            reason: "other",
          })
        ).status,
      ).toBe(409);
      await f.admin`update public.participants set role='member' where id=${f.owner}`;
      expect(
        (await api.request(path, "POST", { reason: "other" })).status,
      ).toBe(403);
    } finally {
      await runtime.dispose();
      await api.runtime.dispose();
    }
  }));

test("[control:b23-deletion-doors] only the owner schedules deletion and cancellation restores writes", () =>
  fixture(async (f) => {
    const api = complianceApi(f);
    try {
      const path = "/v1/workspace/deletion";
      const write = () =>
        api.request("/v1/messages", "POST", {
          conversationId: f.conv,
          idempotencyKey: crypto.randomUUID(),
          blocks: [{ type: "text", text: "hello" }],
        });
      await f.admin`update public.participants set role='admin' where id=${f.owner}`;
      expect((await api.request(path, "POST", {})).status).toBe(403);
      expect((await api.request(path, "DELETE")).status).toBe(403);
      await f.admin`update public.participants set role='owner' where id=${f.owner}`;
      expect((await api.request(path, "POST", {})).status).toBe(201);
      expect((await api.request(path, "POST", {})).status).toBe(409);
      const blocked = await write();
      expect(blocked.status).toBe(402);
      expect(await blocked.text()).toContain("deletion_scheduled");
      expect((await api.request(path, "DELETE")).status).toBe(200);
      expect((await write()).status).toBe(201);
      await lockWorkspace(f);
      expect((await api.request(path, "POST", {})).status).toBe(201);
      expect((await api.request(path, "DELETE")).status).toBe(200);
    } finally {
      await api.runtime.dispose();
    }
  }));

test("API startup rejects an out-of-region origin before connecting to the database", () => {
  expect(() =>
    createApiServerFromEnv({
      NECH_RESIDENCY_ENFORCE: "true",
      NECH_STORAGE_URL: "https://us-west-1.supabase.co",
    }),
  ).toThrow("NECH_STORAGE_URL: region_outside_allow_list");
});
