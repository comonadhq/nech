import { test, expect } from "bun:test";
import {
  requestApproval,
  decide,
} from "../../../packages/db/tests/b19-approvals-sql.test";
import { createHash, randomUUID } from "node:crypto";
import { TELEGRAM_REPLIES_OFF } from "@nech/contracts";
import { authorizeWorkerOutbox, parseOutboxId } from "@nech/auth";
import {
  consumeAdapterLinkCode,
  createPgCredentialLookupStore,
  expandAdapterOutbox,
} from "@nech/db";
import {
  buildResendEmailBody,
  buildSendMessageBody,
  replyTokenMac,
  callbackMac,
  buildReplyAddress,
  buildCallbackData,
} from "@nech/protocols";
import {
  adapterProviderResult,
  renderAdapterApproval,
  createWorkerDb,
  createAdapterDeliveryRuntime,
  createProcessRuntime,
  createRlsProcessLayer,
} from "@nech/runtime";
import {
  emailFixture as fixture,
  must,
  type Fixture,
} from "../../../packages/db/tests/b17-schema-counts.test";
import { WORKER_RUNTIME_URL } from "../../../packages/db/tests/test-env";
import {
  adapterApp,
  botToken,
  localTelegram,
  provision,
  receiver,
} from "../../api/tests/b20-adapter-doors.test";
async function setup(f: Fixture, kind: "email" | "telegram") {
  const { runtime, secretCipher } = adapterApp(f);
  try {
    const { adapterId } = await provision(f, kind, runtime);
    if (kind === "email")
      must(
        await runtime.runBindMyEmailAdapter(f.human, {
          adapterId,
          email: "ada@example.org",
        }),
      );
    else {
      const { code } = must(
        await runtime.runCreateMyAdapterLinkCode(f.human, { adapterId }),
      );
      expect(
        (
          await consumeAdapterLinkCode(
            f.db,
            adapterId,
            createHash("sha256").update(code).digest("hex"),
            33,
            33,
            "1",
          )
        ).outcome,
      ).toBe("ok");
    }
    const { principal } = await f.joinContact();
    await f.enableAllMessages();
    const db = createWorkerDb(WORKER_RUNTIME_URL, 2);
    const post = async (reply = true) => {
      const message = await f.post(
        reply ? (await f.post()).id : undefined,
        f.conv,
        [],
        principal,
      );
      const actor = must(
        await authorizeWorkerOutbox(
          createPgCredentialLookupStore(db),
          f.ws,
          must(parseOutboxId(message.outbox)),
        ),
      );
      const expand = async () => must(await expandAdapterOutbox(db, actor));
      return { expand, outbox: message.outbox };
    };
    return { post, db, secretCipher, adapterId };
  } finally {
    await runtime.dispose();
  }
}
test("[control:b20-adapter-fanout] expansion respects pause, quiet windows and a second expansion", () =>
  fixture(async (f) => {
    const { db, post } = await setup(f, "email");
    try {
      await f.admin`update public.policies set paused=true where workspace_id=${f.ws}`;
      expect(await (await post()).expand()).toEqual([]);
      const minute = Math.floor(Date.now() / 60000) % 1440;
      const end = (minute + 30) % 1440;
      await f.admin`update public.policies set paused=false,quiet_start_minute=${(minute + 1430) % 1440},quiet_end_minute=${end} where workspace_id=${f.ws}`;
      const job = await post();
      const ids = await job.expand();
      expect(ids).toHaveLength(1);
      expect(await job.expand()).toEqual([]);
      expect(
        (
          await f.admin`select (extract(epoch from next_attempt_at)::bigint/60)%1440 as minute from public.adapter_deliveries where workspace_id=${f.ws}`
        )[0]?.minute,
      ).toBe(String(end));
      await f.worker(job.outbox, async (tx) => {
        await tx`select * from private.expand_outbox_in_tx(${job.outbox})`;
      });
      expect(await job.expand()).toEqual([]);
    } finally {
      await f.admin`delete from public.adapters where workspace_id=${f.ws}`;
      await db.close();
    }
  }));
test("[control:adapter-notices-go-on] notices go out with the newest bot token while Telegram sends no replies", () =>
  fixture(async (f) => {
    const { db, post, secretCipher, adapterId } = await setup(f, "telegram");
    const provider = await receiver();
    provider.reply.body = JSON.stringify({
      ok: true,
      result: { message_id: 43 },
    });
    const runtime = createProcessRuntime(
      createRlsProcessLayer(f.db, {
        secretCipher,
        telegram: {
          providerSend: async (origin, request) =>
            request.path.endsWith("/setWebhook")
              ? { status: 400, headers: {}, body: Buffer.from("{}") }
              : localTelegram(origin, request),
        },
      }),
    );
    const worker = createAdapterDeliveryRuntime(db, {
      cipher: secretCipher,
      ca: provider.cert,
      telegramOriginOverride: provider.url,
      buildResendEmailBody,
      buildSendMessageBody,
      replyTokenMac,
      callbackMac,
      buildReplyAddress,
      buildCallbackData,
      enqueue: async () => {},
    });
    const send = async () => {
      const [adapterDeliveryId] = await (await post()).expand();
      if (!adapterDeliveryId) throw Error("No adapter delivery");
      const { status } = {
        status: null,
        ...(await worker.runAdapterDelivery({
          workspaceId: f.ws,
          adapterDeliveryId,
        })),
      };
      return [status, provider.requests.at(-1)?.path];
    };
    try {
      await f.admin`update private.adapter_credentials set revoked_at=now() where workspace_id=${f.ws} and purpose='telegram_secret_token'`;
      const [first, path] = await send();
      expect(first).toBe("sent");
      const token = botToken(/^\/bot(\d+):/.exec(path ?? "")?.[1]);
      expect(
        must(
          await runtime.runSetAdapterCredential(f.human, {
            adapterId,
            purpose: "telegram_bot_token",
            secret: token,
          }),
        ),
      ).toEqual({ outcome: TELEGRAM_REPLIES_OFF });
      provider.reply.body = JSON.stringify({
        ok: true,
        result: { message_id: 44 },
      });
      expect(await send()).toEqual(["sent", "/bot" + token + "/sendMessage"]);
    } finally {
      await f.admin`delete from public.adapters where workspace_id=${f.ws}`;
      await runtime.dispose();
      await provider.close();
      await db.close();
    }
  }));
test("[control:b20-adapter-lease] retries, expired leases, stale completion and terminal outcomes use provider receipts", async () => {
  for (const kind of ["email", "telegram"] as const)
    await fixture(async (f) => {
      const { db, post, secretCipher } = await setup(f, kind);
      const provider = await receiver();
      const queue: string[] = [];
      const options: Parameters<typeof createAdapterDeliveryRuntime>[1] = {
        cipher: secretCipher,
        jitter: () => 0.5,
        ca: provider.cert,
        resendOriginOverride: provider.url,
        telegramOriginOverride: provider.url,
        buildResendEmailBody,
        buildSendMessageBody,
        replyTokenMac,
        callbackMac,
        buildReplyAddress,
        buildCallbackData,
        enqueue: async (job) => {
          queue.push(job.adapterDeliveryId);
        },
      };
      const worker = createAdapterDeliveryRuntime(db, options);
      try {
        const makeJob = async () => {
          const [adapterDeliveryId] = await (await post()).expand();
          if (!adapterDeliveryId) throw Error("No adapter delivery");
          return { workspaceId: f.ws, adapterDeliveryId };
        };
        const job = await makeJob();
        const id = job.adapterDeliveryId;
        if (kind === "email") {
          const missingJob = await makeJob();
          await f.admin`update private.adapter_credentials set revoked_at=now() where workspace_id=${f.ws} and purpose='resend_api_key'`;
          expect(await worker.runAdapterDelivery(missingJob)).toEqual({
            outcome: "completed",
            status: "dead_letter",
          });
          expect(
            (
              await f.admin`select dead_letter_reason from public.adapter_deliveries where id=${missingJob.adapterDeliveryId}`
            )[0]?.dead_letter_reason,
          ).toBe("MISSING_SECRET");
          await f.admin`update private.adapter_credentials set revoked_at=null where workspace_id=${f.ws} and purpose='resend_api_key'`;
          const unreadableJob = await makeJob();
          const wrongCipher = createAdapterDeliveryRuntime(db, {
            ...options,
            cipher: {
              ...secretCipher,
              openAdapter: () => ({
                ok: false,
                error: {
                  _tag: "SecretOpenFailed",
                  keyId: "k1",
                  reason: "bad key",
                },
              }),
            },
          });
          expect(await wrongCipher.runAdapterDelivery(unreadableJob)).toEqual({
            outcome: "completed",
            status: "dead_letter",
          });
          expect(
            (
              await f.admin`select dead_letter_reason from public.adapter_deliveries where id=${unreadableJob.adapterDeliveryId}`
            )[0]?.dead_letter_reason,
          ).toBe("SECRET_UNREADABLE");
          expect(provider.requests).toHaveLength(0);
        }
        if (kind === "email") {
          provider.reply.status = 409;
          provider.reply.body = JSON.stringify({
            name: "concurrent_idempotent_requests",
          });
          expect(await worker.runAdapterDelivery(job)).toEqual({
            outcome: "completed",
            status: "pending",
          });
          expect(
            (
              await f.admin`select next_attempt_at-updated_at=interval '15 seconds' delayed from public.adapter_deliveries where id=${id}`
            )[0]?.delayed,
          ).toBe(true);
          expect(
            (
              await f.admin`select last_failure_code from public.adapter_deliveries where id=${id}`
            )[0]?.last_failure_code,
          ).toBe("HTTP_409");
          await f.admin`update public.adapter_deliveries set next_attempt_at=now() where id=${id}`;
          await worker.sweepAdapterDeliveries();
          expect(queue).toContain(id);
          queue.length = 0;
          await f.admin`update public.adapter_deliveries set status='leased',lease_expires_at=now()-interval '1 second',lease_token=2,attempt=2 where id=${id}`;
          await worker.sweepAdapterDeliveries();
          expect(queue).toContain(id);
        }
        provider.reply.status = 200;
        provider.reply.body = JSON.stringify(
          kind === "email"
            ? { id: "receipt" }
            : { ok: true, result: { message_id: 43 } },
        );
        expect(await worker.runAdapterDelivery(job)).toEqual({
          outcome: "completed",
          status: "sent",
        });
        expect(provider.requests.at(-1)?.key).toBe("adapter-delivery/" + id);
        expect(
          (
            await f.admin`select provider_message_id,provider_chat_id from public.adapter_deliveries where id=${id}`
          )[0],
        ).toEqual({
          provider_message_id: kind === "email" ? "receipt" : "43",
          provider_chat_id: kind === "email" ? null : "33",
        });
        const { principal } = await f.joinContact();
        const approvalJob = async (long = false) => {
          const a = await f.tenant(async (tx) => {
            if (!long) return requestApproval(tx, f, randomUUID());
            const [row] = await tx<
              { outcome: string; approval_id: string; outbox_id: string }[]
            >`select outcome,approval_id,outbox_id from private.request_approval_in_tx(${f.conv},${f.owner},'publish','{}',${createHash("sha256").update("{}").digest("hex")},repeat('r',2000),repeat('c',2000),${randomUUID()})`;
            if (!row) throw Error("Missing long approval");
            return row;
          }, principal);
          expect(a.outcome).toBe("ok");
          const actor = must(
            await authorizeWorkerOutbox(
              createPgCredentialLookupStore(db),
              f.ws,
              must(parseOutboxId(a.outbox_id)),
            ),
          );
          const [adapterDeliveryId] = must(
            await expandAdapterOutbox(db, actor),
          );
          if (!adapterDeliveryId) throw Error("No approval notice");
          return { a, job: { workspaceId: f.ws, adapterDeliveryId } };
        };
        const live = await approvalJob();
        provider.reply.body = JSON.stringify(
          kind === "email"
            ? { id: "approval" }
            : { ok: true, result: { message_id: 44 } },
        );
        expect(await worker.runAdapterDelivery(live.job)).toMatchObject({
          status: "sent",
        });
        const [details] =
          await f.admin`select action,consequences,reason,parameters_sha256,expires_at from public.approvals where id=${live.a.approval_id}`;
        if (!details) throw Error("Missing approval");
        const body = provider.bodies.at(-1);

        if (kind === "telegram") {
          const long = await approvalJob(true);
          provider.reply.body = JSON.stringify({
            ok: true,
            result: { message_id: 45 },
          });
          expect(await worker.runAdapterDelivery(long.job)).toMatchObject({
            status: "sent",
          });
          const sent: unknown = JSON.parse(provider.bodies.at(-1) ?? "null");
          if (
            typeof sent !== "object" ||
            sent === null ||
            !("text" in sent) ||
            typeof sent.text !== "string"
          )
            throw Error("Missing Telegram text");
          expect(Array.from(sent.text)).toHaveLength(4096);
          expect(sent.text).toMatch(
            /Consequences: c+\.\.\.\nReason: r+\.\.\.$/,
          );
        }
        const expired = await approvalJob();
        await f.admin`update public.approvals set status='expired',terminal_at=now(),updated_at=now() where id=${expired.a.approval_id}`;
        expect(await claimDelivery(f, expired.job.adapterDeliveryId)).toEqual({
          outcome: "dead_lettered",
          dead_letter_reason: "TTL_EXPIRED",
        });
        const staleJob = await approvalJob();
        expect(
          (await f.tenant((tx) => decide(tx, staleJob.a.approval_id))).outcome,
        ).toBe("ok");
        const count = provider.bodies.length;
        const result = await worker.runAdapterDelivery(staleJob.job);
        expect([
          result.outcome,
          provider.bodies.length - count,
          (
            await f.admin`select dead_letter_reason from public.adapter_deliveries where id=${staleJob.job.adapterDeliveryId}`
          )[0]?.dead_letter_reason,
        ]).toEqual(["dead_lettered", 0, "TARGET_REVOKED"]);
        for (const value of [
          details.action,
          details.consequences,
          details.reason,
          details.parameters_sha256,
          details.expires_at.toISOString(),
        ])
          expect(body).toContain(value);
        if (kind === "email") {
          const stale = await f.workerDb.begin(async (tx) => {
            await tx`select set_config('nech.workspace_id',${f.ws},true),set_config('nech.principal_kind','worker',true),set_config('nech.adapter_delivery_id',${id},true)`;
            await tx`set local role nech_worker`;
            return (
              await tx`select outcome from private.complete_adapter_delivery_in_tx(${id},2,'sent',null,200,null,now(),'stale',null)`
            )[0]?.outcome;
          });
          expect(stale).toBe("stale_lease");
          for (const code of [400, 503]) {
            const next = await makeJob();
            if (code === 503)
              await f.admin`update public.adapter_deliveries set attempt=7,lease_token=7 where id=${next.adapterDeliveryId}`;
            provider.reply.status = code;
            expect(await worker.runAdapterDelivery(next)).toEqual({
              outcome: "completed",
              status: "dead_letter",
            });
            expect(
              (
                await f.admin`select dead_letter_reason from public.adapter_deliveries where id=${next.adapterDeliveryId}`
              )[0]?.dead_letter_reason,
            ).toBe(code === 400 ? "HTTP_4XX" : "MAX_ATTEMPTS");
          }
        }
      } finally {
        await f.admin`delete from public.adapters where workspace_id=${f.ws}`;
        await provider.close();
        await db.close();
      }
    });
});
test("Expansion and claim follow adjacent quiet windows and respect a new pause", () =>
  fixture(async (f) => {
    const { db, post } = await setup(f, "email");
    try {
      const [early] = await (await post()).expand();
      const [paused] = await (await post()).expand();
      if (!early || !paused) throw Error("Missing delivery");
      const minute = Math.floor(Date.now() / 60000);
      const start = (minute - 10) % 1440,
        mid = (minute + 20) % 1440,
        end = (minute + 50) % 1440;
      await f.admin`insert into public.policies(workspace_id,scope,participant_id,updated_by_participant_id,quiet_start_minute,quiet_end_minute) values(${f.ws},'workspace',null,${f.owner},${start},${mid}),(${f.ws},'participant',${f.owner},${f.owner},${mid},${end})`;
      const [late] = await (await post()).expand();
      if (!late) throw Error("Missing deferred delivery");
      const claim = (id: string) => claimDelivery(f, id);
      const first = await claim(early);
      await f.admin`update public.policies set paused=true where workspace_id=${f.ws} and scope='workspace'`;
      const second = await claim(paused);
      const rows =
        await f.admin`select status,attempt,floor(extract(epoch from next_attempt_at)/60)::int as due from public.adapter_deliveries where id in (${early},${late}) order by next_attempt_at`;
      expect([first, second, [...rows]]).toEqual([
        { outcome: "none", dead_letter_reason: null },
        { outcome: "dead_lettered", dead_letter_reason: "TARGET_REVOKED" },
        [1, 2].map(() => ({ status: "pending", attempt: 0, due: minute + 50 })),
      ]);
    } finally {
      await f.admin`delete from public.adapters where workspace_id=${f.ws}`;
      await db.close();
    }
  }));

const claimDelivery = (f: Fixture, id: string) =>
  f.workerDb.begin(async (tx) => {
    await tx`select set_config('nech.workspace_id',${f.ws},true),set_config('nech.principal_kind','worker',true),set_config('nech.adapter_delivery_id',${id},true)`;
    await tx`set local role nech_worker`;
    return (
      await tx`select outcome,dead_letter_reason from private.claim_adapter_delivery_in_tx(${id})`
    )[0];
  });

test("Adapter expansion and deferred claims follow the effective wake mode", () =>
  fixture(async (f) => {
    const { db, post } = await setup(f, "email");
    try {
      const mode = (wake: string) =>
        f.admin`update public.policies set wake_mode=${wake} where workspace_id=${f.ws} and conversation_id=${f.conv}`;
      await mode("manual");
      expect(await (await post()).expand()).toEqual([]);
      await mode("mentions_and_requests");
      expect(await (await post(false)).expand()).toEqual([]);
      expect(await (await post()).expand()).toHaveLength(1);
      await mode("all_messages");
      const minute = Math.floor(Date.now() / 60000) % 1440;
      await f.admin`update public.policies set quiet_start_minute=${(minute + 1430) % 1440},quiet_end_minute=${(minute + 30) % 1440} where workspace_id=${f.ws}`;
      const [id] = await (await post(false)).expand();
      const [untargetedId] = await (await post(false)).expand();
      const [targetedId] = await (await post(true)).expand();
      if (!id || !untargetedId || !targetedId)
        throw Error("Missing deferred channel message");
      await mode("manual");
      await f.admin`update public.adapter_deliveries set next_attempt_at=now() where id=${id}`;
      expect(await claimDelivery(f, id)).toEqual({
        outcome: "dead_lettered",
        dead_letter_reason: "TARGET_REVOKED",
      });
      await mode("mentions_and_requests");
      await f.admin`update public.policies set quiet_start_minute=null,quiet_end_minute=null where workspace_id=${f.ws}`;
      await f.admin`update public.adapter_deliveries set next_attempt_at=now() where id in (${untargetedId},${targetedId})`;
      expect(await claimDelivery(f, untargetedId)).toEqual({
        outcome: "dead_lettered",
        dead_letter_reason: "TARGET_REVOKED",
      });
      expect(await claimDelivery(f, targetedId)).toEqual({
        outcome: "claimed",
        dead_letter_reason: null,
      });
    } finally {
      await f.admin`delete from public.adapters where workspace_id=${f.ws}`;
      await db.close();
    }
  }));

test("An email change stops expansion and cancels a queued notice", () =>
  fixture(async (f) => {
    const { db, post } = await setup(f, "email");
    try {
      const [id] = await (await post()).expand();
      if (!id) throw Error("Missing queued notice");
      await f.admin`update auth.users set email='new@example.org' where id=${f.user}`;
      expect([
        (await (await post()).expand()).length,
        await claimDelivery(f, id),
      ]).toEqual([
        0,
        { outcome: "dead_lettered", dead_letter_reason: "TARGET_REVOKED" },
      ]);
    } finally {
      await f.admin`delete from public.adapters where workspace_id=${f.ws}`;
      await db.close();
    }
  }));

test("Twelve adjacent quiet windows end at the first open minute", () =>
  fixture(async (f) => {
    const windows = Array.from({ length: 12 }, (_, i) => ({
      startMinute: i * 10,
      endMinute: (i + 1) * 10,
    }));
    const [row] =
      await f.admin`select private.adapter_next_open(${f.admin.json(windows)}::jsonb,'2026-01-01 00:00:00+00') as due`;
    expect(row?.due).toEqual(new Date("2026-01-01T02:00:00Z"));
  }));

test("Resend concurrent requests preserve HTTP 409 on retry", () => {
  expect(
    adapterProviderResult(
      {
        status: 409,
        headers: {},
        body: Buffer.from(
          JSON.stringify({ name: "concurrent_idempotent_requests" }),
        ),
      },
      1,
      null,
      () => 0,
    ),
  ).toEqual({
    verdict: "transient",
    failure: "HTTP_409",
    status: 409,
    delay: 15000,
  });
});

test("Telegram keeps all five approval fields when both descriptions contain 2500 code points", () => {
  const text = renderAdapterApproval(
    {
      action: "publish",
      parameterHash: "a".repeat(64),
      expiresAt: "2026-01-01T00:00:00Z",
      consequences: "🟠".repeat(2500),
      reason: "r".repeat(2500),
    },
    "telegram",
  );
  expect(Array.from(text)).toHaveLength(4096);
  expect(text).toMatch(
    /^Action: publish\nParameter Hash: a{64}\nExpiry: 2026-01-01T00:00:00Z\nConsequences: 🟠+\.\.\.\nReason: r+\.\.\.$/u,
  );
});

test("Adapter delivery sweep paginates past one hundred due deliveries", () =>
  fixture(async (f) => {
    const { db, secretCipher, adapterId } = await setup(f, "email");
    const queue: string[] = [];
    const worker = createAdapterDeliveryRuntime(db, {
      cipher: secretCipher,
      buildResendEmailBody,
      buildSendMessageBody,
      replyTokenMac,
      callbackMac,
      buildReplyAddress,
      buildCallbackData,
      enqueue: async (job) => {
        queue.push(job.adapterDeliveryId);
      },
    });
    try {
      const [binding] = await f.admin<
        { id: string }[]
      >`select id from public.adapter_bindings where workspace_id=${f.ws} and adapter_id=${adapterId} limit 1`;
      if (!binding) throw Error("Missing binding");
      const ids: string[] = [];
      for (let i = 0; i < 105; i++) {
        const msgId = randomUUID(),
          outboxId = randomUUID(),
          deliveryId = randomUUID();
        ids.push(deliveryId);
        await f.admin`insert into public.messages(id,workspace_id,conversation_id,sender_participant_id,sequence,idempotency_key,payload_hash,blocks)
          values(${msgId},${f.ws},${f.conv},${f.owner},${i + 100},${"sweep-msg-" + i},${"a".repeat(64)},'[{"type":"text","text":"due"}]')`;
        await f.admin`insert into public.outbox_events(id,workspace_id,event_type,conversation_id,message_id,status)
          values(${outboxId},${f.ws},'message.appended',${f.conv},${msgId},'dead_letter')`;
        await f.admin`insert into public.adapter_deliveries(id,workspace_id,adapter_id,binding_id,participant_id,conversation_id,message_id,outbox_id,purpose,next_attempt_at,expires_at)
          values(${deliveryId},${f.ws},${adapterId},${binding.id},${f.owner},${f.conv},${msgId},${outboxId},'message',now()-make_interval(secs => ${200 - i}),now()+interval '1 hour')`;
      }
      await worker.sweepAdapterDeliveries();
      for (const deliveryId of ids) expect(queue).toContain(deliveryId);
    } finally {
      await f.admin`delete from public.adapters where workspace_id=${f.ws}`;
      await db.close();
    }
  }));

test("Email delivery freezes its rendered request before the first attempt so retries stay byte-identical after edits", () =>
  fixture(async (f) => {
    const { db, secretCipher, adapterId } = await setup(f, "email");
    const seen = new Map<string, string>();
    const payloads: string[] = [];
    const worker = createAdapterDeliveryRuntime(db, {
      cipher: secretCipher,
      buildResendEmailBody,
      buildSendMessageBody,
      replyTokenMac,
      callbackMac,
      buildReplyAddress,
      buildCallbackData,
      enqueue: async () => {},
      providerSend: async (_origin, request) => {
        const key = request.headers?.["Idempotency-Key"] ?? "";
        const body =
          typeof request.body === "string"
            ? request.body
            : (request.body?.toString("utf8") ?? "");
        payloads.push(body);
        const prior = seen.get(key);
        if (prior === undefined) {
          seen.set(key, body);
          throw Error("lost response");
        }
        if (prior !== body)
          return {
            status: 409,
            headers: {},
            body: Buffer.from(
              JSON.stringify({ name: "invalid_idempotent_request" }),
            ),
          };
        return {
          status: 200,
          headers: {},
          body: Buffer.from(JSON.stringify({ id: "em_frozen_1" })),
        };
      },
    });
    try {
      const { principal } = await f.joinContact();
      const message = await f.post(undefined, f.conv, [], principal);
      const outbox = must(
        await authorizeWorkerOutbox(
          createPgCredentialLookupStore(db),
          f.ws,
          must(parseOutboxId(message.outbox)),
        ),
      );
      const [id] = must(await expandAdapterOutbox(db, outbox));
      if (!id) throw Error("Missing email delivery");
      const job = { workspaceId: f.ws, adapterDeliveryId: id };
      expect(await worker.runAdapterDelivery(job)).toEqual({
        outcome: "completed",
        status: "pending",
      });
      expect(
        (
          await f.admin<
            { frozen_email_body: string | null }[]
          >`select frozen_email_body from public.adapter_deliveries where id=${id}`
        )[0]?.frozen_email_body,
      ).toBe(payloads[0]);
      await expect(
        f.tenant(
          (tx) =>
            tx`select frozen_email_body from public.adapter_deliveries where id=${id}`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
      await f.tenant(
        (tx) =>
          tx`select outcome from private.edit_message_in_tx(${f.conv},${message.id},'[{"type":"text","text":"Edited body v2"}]',false,null,null)`,
        principal,
      );
      await f.admin`update public.adapters set email_from='updated@example.org',email_reply_domain='updated.example.org' where id=${adapterId}`;
      await f.admin`update public.adapter_deliveries set next_attempt_at=now() where id=${id}`;
      expect(await worker.runAdapterDelivery(job)).toEqual({
        outcome: "completed",
        status: "sent",
      });
      expect(payloads).toHaveLength(2);
      expect(payloads[1]).toBe(payloads[0]);
      expect(
        (
          await f.admin`select status,provider_message_id,frozen_email_body from public.adapter_deliveries where id=${id}`
        )[0],
      ).toEqual({
        status: "sent",
        provider_message_id: "em_frozen_1",
        frozen_email_body: null,
      });
    } finally {
      await f.admin`delete from public.adapters where workspace_id=${f.ws}`;
      await db.close();
    }
  }));

test("Large multi-block emails deliver bounded payloads and rejected freezes dead-letter as PAYLOAD_TOO_LARGE", () =>
  fixture(async (f) => {
    const { db, secretCipher } = await setup(f, "email");
    const sentBodies: string[] = [];
    const worker = createAdapterDeliveryRuntime(db, {
      cipher: secretCipher,
      buildResendEmailBody,
      buildSendMessageBody,
      replyTokenMac,
      callbackMac,
      buildReplyAddress,
      buildCallbackData,
      enqueue: async () => {},
      providerSend: async (_origin, request) => {
        sentBodies.push(
          typeof request.body === "string"
            ? request.body
            : (request.body?.toString("utf8") ?? ""),
        );
        return {
          status: 200,
          headers: {},
          body: Buffer.from(JSON.stringify({ id: "em_large_1" })),
        };
      },
    });
    const oversizedCalls: string[] = [];
    const oversizedWorker = createAdapterDeliveryRuntime(db, {
      cipher: secretCipher,
      buildResendEmailBody: () => JSON.stringify({ text: "x".repeat(530000) }),
      buildSendMessageBody,
      replyTokenMac,
      callbackMac,
      buildReplyAddress,
      buildCallbackData,
      enqueue: async () => {},
      providerSend: async (_origin, request) => {
        oversizedCalls.push(String(request.path));
        return {
          status: 200,
          headers: {},
          body: Buffer.from(JSON.stringify({ id: "em_never" })),
        };
      },
    });
    try {
      const { principal } = await f.joinContact();
      const blocks = JSON.stringify(
        Array.from({ length: 34 }, () => ({
          type: "text",
          text: "word ".repeat(3200),
        })),
      );
      const largeKey = randomUUID();
      const [largeRow] = await f.tenant<
        { outbox_id: string; outcome: string }[]
      >(
        (tx) =>
          tx`select outbox_id,outcome from private.append_message_in_tx(${f.conv},${largeKey},${createHash("sha256").update(largeKey).digest("hex")},${blocks}::text::jsonb,null,false,null,null,null,null,'{}'::uuid[])`,
        principal,
      );
      expect(largeRow?.outcome).toBe("ok");
      const largeOutbox = must(
        await authorizeWorkerOutbox(
          createPgCredentialLookupStore(db),
          f.ws,
          must(parseOutboxId(largeRow?.outbox_id ?? "")),
        ),
      );
      const [largeId] = must(await expandAdapterOutbox(db, largeOutbox));
      if (!largeId) throw Error("Missing large email delivery");
      expect(
        await worker.runAdapterDelivery({
          workspaceId: f.ws,
          adapterDeliveryId: largeId,
        }),
      ).toEqual({ outcome: "completed", status: "sent" });
      expect(sentBodies).toHaveLength(1);
      expect(Buffer.byteLength(sentBodies[0] ?? "")).toBeLessThanOrEqual(
        524288,
      );
      const parsedSent = JSON.parse(sentBodies[0] ?? "{}");
      expect(String(parsedSent.text).endsWith("...")).toBe(true);
      expect(
        (
          await f.admin`select status,attempt,provider_message_id,frozen_email_body from public.adapter_deliveries where id=${largeId}`
        )[0],
      ).toEqual({
        status: "sent",
        attempt: 1,
        provider_message_id: "em_large_1",
        frozen_email_body: null,
      });

      const small = await f.post(undefined, f.conv, [], principal);
      const smallOutbox = must(
        await authorizeWorkerOutbox(
          createPgCredentialLookupStore(db),
          f.ws,
          must(parseOutboxId(small.outbox)),
        ),
      );
      const [smallId] = must(await expandAdapterOutbox(db, smallOutbox));
      if (!smallId) throw Error("Missing oversized email delivery");
      expect(
        await oversizedWorker.runAdapterDelivery({
          workspaceId: f.ws,
          adapterDeliveryId: smallId,
        }),
      ).toEqual({ outcome: "completed", status: "dead_letter" });
      expect(oversizedCalls).toHaveLength(0);
      expect(
        (
          await f.admin`select status,attempt,last_failure_code,dead_letter_reason,frozen_email_body from public.adapter_deliveries where id=${smallId}`
        )[0],
      ).toEqual({
        status: "dead_letter",
        attempt: 1,
        last_failure_code: "PAYLOAD_TOO_LARGE",
        dead_letter_reason: "PAYLOAD_TOO_LARGE",
        frozen_email_body: null,
      });
    } finally {
      await f.admin`delete from public.adapters where workspace_id=${f.ws}`;
      await db.close();
    }
  }));
