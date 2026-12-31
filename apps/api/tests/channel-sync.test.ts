import { test, expect } from "bun:test";
import { randomUUID, createHmac } from "node:crypto";
import { createWorkerDb } from "@nech/runtime";
import { channelSyncWorker } from "../../worker/src/channel-sync";
import {
  fixture,
  must,
} from "../../../packages/db/tests/b17-schema-counts.test";
import { office } from "../../../packages/db/tests/pending-messages-fixture";
import {
  signHumanTestJwt,
  WORKER_RUNTIME_URL,
} from "../../../packages/db/tests/test-env";
import { adapterApp } from "./b20-adapter-doors.test";

test("[control:sync-doors] sandbox posts wait for a person, internal posts and signed inbound messages stay inside", () =>
  fixture(async (f) => {
    const { app, runtime, secretCipher } = adapterApp(f);
    const db = createWorkerDb(WORKER_RUNTIME_URL);
    try {
      const o = await office(f),
        bot = await o.ai(o.alice);
      if (bot.principal.kind !== "machine") throw Error("expected agent");
      const conversationId = await o.chat(o.alice, bot);
      const owner = signHumanTestJwt(f.user);
      const path = "/v1/channel-syncs";
      const request = (
        token: string,
        url: string,
        body?: unknown,
        method = body ? "POST" : "GET",
      ) =>
        app.request(url, {
          method,
          headers: {
            authorization: "Bearer " + token,
            "X-Nech-Workspace-Id": f.ws,
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
        });
      const config = {
        conversationId,
        provider: "slack",
        targetRef: "C12345678",
        displayName: "Sales",
      };
      const create = await request(owner, path, config);
      expect(create.status).toBe(201);
      const { id: syncId } = await create.json();
      const secret = "only-for-checking-credentials";
      const cred = path + "/" + syncId + "/credentials";
      for (const credentialKind of ["api_token", "webhook_secret"]) {
        const set = await request(owner, cred, { credentialKind, secret });
        expect(set.status).toBe(200);
        expect(await set.json()).toEqual({ id: syncId });
      }
      const mint = await request(owner, "/v1/connection-credentials/sandbox", {
        connectionId: bot.principal.connectionId,
        allowedConversationIds: [conversationId],
        scopes: ["messages:read", "messages:send"],
        label: "Sandbox",
      });
      expect(mint.status).toBe(201);
      const { token } = await mint.json();
      const list = await request(token, path);
      expect(await list.json()).toEqual({
        items: [
          {
            ...config,
            id: syncId,
            team: false,
            aiSyncMode: "hold",
            status: "active",
            direction: "two_way",
          },
        ],
      });
      for (const res of [
        await request(token, path, config),
        await request(token, cred, { credentialKind: "api_token", secret }),
        await request(
          token,
          path + "/" + syncId,
          { aiSyncMode: "auto" },
          "PATCH",
        ),
      ])
        expect(res.status).toBe(403);
      const send = async (syncExternal?: boolean) => {
        const res = await request(token, "/v1/messages", {
          conversationId,
          blocks: [{ type: "text", text: "An invoice" }],
          idempotencyKey: randomUUID(),
          syncExternal,
        });
        expect(res.status).toBe(201);
        const message = await res.json();
        expect(message.syncExternal).toBe(syncExternal ?? true);
        return message.id;
      };
      await send(false);
      const deliveries = async () => {
        const res = await request(owner, path + "/deliveries?syncId=" + syncId);
        expect(res.status).toBe(200);
        return (await res.json()).items;
      };
      expect(await deliveries()).toHaveLength(0);
      const messageId = await send();
      const [held] = await deliveries();
      expect(held).toMatchObject({ status: "awaiting_approval", messageId });
      let calls = 0;
      const worker = channelSyncWorker(
        db,
        secretCipher,
        async (origin, req) => {
          calls++;
          expect(origin).toBe("https://slack.com");
          expect(req.headers?.Authorization).toBe("Bearer " + secret);
          expect(String(req.body)).toContain("An invoice");
          return {
            status: 200,
            body: Buffer.from('{"ok":true,"ts":"123.456"}'),
            headers: {},
          };
        },
      );
      const job = { workspaceId: f.ws, deliveryId: held.id };
      expect(
        (await worker.due()).some((j) => j.deliveryId === held.id),
      ).toBeFalse();
      await worker.run(job);
      expect(calls).toBe(0);
      const decide = (id: string, action: string, who = owner) =>
        request(who, path + "/deliveries/" + id + "/" + action, {});
      for (const op of ["approve", "reject"])
        expect((await decide(held.id, op, token)).status).toBe(403);
      expect((await decide(held.id, "approve")).status).toBe(200);
      expect(
        (await worker.due()).some((j) => j.deliveryId === held.id),
      ).toBeTrue();
      await Promise.all([worker.run(job), worker.run(job)]);
      expect(calls).toBe(1);
      expect((await deliveries())[0]).toMatchObject({
        status: "sent",
        providerMessageId: "123.456",
      });
      await send();
      const [reject] = await deliveries();
      for (let i = 0; i < 2; i++)
        expect((await decide(reject.id, "reject")).status).toBe(200);
      await worker.run({ ...job, deliveryId: reject.id });
      expect(calls).toBe(1);
      expect((await deliveries())[0].status).toBe("skipped");
      const raw = JSON.stringify({
        type: "event_callback",
        event_id: "evt",
        event: {
          type: "message",
          channel: config.targetRef,
          text: "Confirmed",
          ts: "123.457",
          thread_ts: "123.456",
        },
      });
      const ts = String(Math.floor(Date.now() / 1000));
      const inbound = (key: string, body = raw) =>
        app.request(path + "/" + syncId + "/webhook", {
          method: "POST",
          body,
          headers: {
            "X-Slack-Request-Timestamp": ts,
            "X-Slack-Signature":
              "v0=" +
              createHmac("sha256", key)
                .update("v0:" + ts + ":" + body)
                .digest("hex"),
          },
        });
      expect((await inbound("wrong")).status).toBe(401);
      const challenge = await inbound(
        secret,
        JSON.stringify({ type: "url_verification", challenge: "verify-me" }),
      );
      expect(challenge.status).toBe(200);
      expect(await challenge.json()).toEqual({ challenge: "verify-me" });
      await f.admin`update public.conversations set archived_at=now() where id=${conversationId}`;
      expect((await inbound(secret)).status).toBe(409);
      expect(
        await f.admin`select from public.messages where external_sync_id=${syncId}`,
      ).toHaveLength(0);
      expect(
        await f.admin`select from private.channel_sync_replays where sync_id=${syncId}`,
      ).toHaveLength(0);
      await f.admin`update public.conversations set archived_at=null where id=${conversationId}`;
      for (let i = 0; i < 2; i++)
        expect((await inbound(secret)).status).toBe(200);
      const inboundRows =
        await f.admin`select sync_external,thread_root_message_id,sender_participant_id from public.messages where external_sync_id=${syncId}`;
      expect([...inboundRows]).toEqual([
        {
          sync_external: false,
          thread_root_message_id: messageId,
          sender_participant_id: syncId,
        },
      ]);
      expect(await deliveries()).toHaveLength(2);
      await f.tenant(
        (tx) => tx`select * from private.request_workspace_deletion_in_tx()`,
      );
      await f.admin`update public.workspaces set deletion_scheduled_at=now()-interval '8 days',deletion_due_at=now()-interval '1 day' where id=${f.ws}`;
      await f.worker(
        "",
        (tx) =>
          tx`select * from private.mark_workspace_storage_purged_in_tx(${f.ws})`,
      );
      await f.worker(
        "",
        (tx) =>
          tx`select * from private.finalize_workspace_deletion_in_tx(${f.ws})`,
      );
      for (const name of [
        "public.channel_syncs",
        "public.channel_sync_thread_links",
        "public.channel_sync_deliveries",
        "private.channel_sync_replays",
        "private.channel_sync_credentials",
      ])
        expect(
          await f.admin`select from ${f.admin(name)} where workspace_id=${f.ws}`,
        ).toHaveLength(0);
    } finally {
      await db.close();
      await runtime.dispose();
    }
  }));

test("[control:sync-linear] only a signed issue in the team can start a link for comments with no team data", () =>
  fixture(async (f) => {
    const { app, runtime } = adapterApp(f);
    try {
      const secret = "local-only-test-secret";
      const created = await runtime.runChannelSyncCreate(f.human, {
        conversationId: f.conv,
        provider: "linear",
        team: true,
        targetRef: "PAY",
        displayName: "Accounts",
      });
      if (!created.ok) throw Error("missing sync");
      const syncId = created.value.id;
      expect(
        (
          await runtime.runChannelSyncSetCredentials(f.human, {
            syncId,
            credentialKind: "webhook_secret",
            secret,
          })
        ).ok,
      ).toBeTrue();
      const event = async (
        type: string,
        data: object,
        delivery = randomUUID(),
      ) => {
        const raw = JSON.stringify({ type, action: "create", data });
        const res = await app.request(
          "/v1/channel-syncs/" + syncId + "/webhook",
          {
            method: "POST",
            body: raw,
            headers: {
              "Linear-Signature": createHmac("sha256", secret)
                .update(raw)
                .digest("hex"),
              "Linear-Delivery": delivery,
            },
          },
        );
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ ok: true });
      };
      const issueId = randomUUID();
      const comment = { id: randomUUID(), issueId, body: "Can you help?" };
      await event("Comment", comment);
      await event("Issue", {
        id: randomUUID(),
        identifier: "OTHER-1",
        title: "Unrelated",
      });
      expect(
        await f.admin`select from public.messages where external_sync_id=${syncId}`,
      ).toHaveLength(0);
      await event("Issue", {
        id: issueId,
        identifier: "PAY-1",
        title: "Invoice",
      });
      const delivery = randomUUID();
      await event("Comment", comment, delivery);
      await event("Comment", comment, delivery);
      await event("Comment", comment);
      await event("Comment", {
        id: randomUUID(),
        issueId,
        body: "Sent from Nech [nech-sync:" + randomUUID() + "]",
      });
      const rows =
        await f.admin`select id,thread_root_message_id,sync_external from public.messages where external_sync_id=${syncId} order by sequence`;
      expect(rows).toHaveLength(2);
      expect(
        await f.admin`select from private.channel_sync_replays where sync_id=${syncId}`,
      ).toHaveLength(2);
      expect(rows[1]).toMatchObject({
        thread_root_message_id: rows[0]?.id,
        sync_external: false,
      });
      expect(
        await f.admin`select from public.channel_sync_deliveries where sync_id=${syncId}`,
      ).toHaveLength(0);
    } finally {
      await runtime.dispose();
    }
  }));

test("GitHub receives HTTP 200 for a signed issue", () =>
  fixture(async (f) => {
    const { app, runtime } = adapterApp(f);
    try {
      const secret = "local-only-test-secret";
      const targetRef = "owner/invoices";
      const { id: syncId } = must(
        await runtime.runChannelSyncCreate(f.human, {
          conversationId: f.conv,
          provider: "github",
          targetRef,
          displayName: "Accounts",
        }),
      );
      must(
        await runtime.runChannelSyncSetCredentials(f.human, {
          syncId,
          credentialKind: "webhook_secret",
          secret,
        }),
      );
      const body = JSON.stringify({
        repository: { full_name: targetRef },
        issue: { number: 1, title: "Invoice" },
        action: "opened",
      });
      const res = await app.request(
        "/v1/channel-syncs/" + syncId + "/webhook",
        {
          method: "POST",
          body,
          headers: {
            "X-GitHub-Delivery": randomUUID(),
            "X-GitHub-Event": "issues",
            "X-Hub-Signature-256":
              "sha256=" +
              createHmac("sha256", secret).update(body).digest("hex"),
          },
        },
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
      expect(
        await f.admin`select from public.messages where external_sync_id=${syncId}`,
      ).toHaveLength(1);
    } finally {
      await runtime.dispose();
    }
  }));
