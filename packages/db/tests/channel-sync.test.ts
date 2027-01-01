import { test, expect } from "bun:test";
import type postgres from "postgres";
import { first, fixture, hash } from "./b17-schema-counts.test";

import {
  office,
  idOf,
  say,
  decide,
  onlyWaiting,
  fateOf,
  type Somebody,
} from "./pending-messages-fixture";
import type { Fixture } from "./b17-schema-counts.test";
import { createRlsDb, deliverChannelSync } from "@nech/db";
import { createSecretCipher } from "@nech/auth";
import { WORKER_RUNTIME_URL } from "./test-env";

test("[control:sync-queue] each live post enters the queue only for an active outbound target", () =>
  fixture(async (f) => {
    const result = await f.tenant(
      async (tx) =>
        tx`select private.configure_channel_sync_in_tx('create',jsonb_build_object('conversationId',${f.conv}::text,'provider','slack','targetRef','C12345678','displayName','Sales')) as value`,
    );
    expect(result[0]?.value).toMatchObject({ outcome: "ok" });
    const post = await f.post();
    expect([
      ...(await f.admin`select status from public.channel_sync_deliveries where message_id=${post.id}`),
    ]).toMatchObject([{ status: "pending" }]);
  }));

function configure(f: Fixture, who: Somebody, op: string, input: object) {
  return f.tenant(
    async (tx) =>
      (
        await tx<
          { value: { outcome: string; id: string } }[]
        >`select private.configure_channel_sync_in_tx(${op},${JSON.stringify(input)}::text::jsonb) as value`
      )[0]?.value,
    who.principal,
  );
}

async function inboundWebhook(f: Fixture) {
  const { alice } = await office(f);
  const sync = await configure(f, alice, "create", {
    conversationId: f.conv,
    provider: "slack",
    targetRef: "C12345678",
    displayName: "Sales",
  });
  if (!sync?.id) throw Error("no sync");
  const { id: syncId } = sync;
  const keyId = crypto.randomUUID();
  const credentials = await configure(f, alice, "setCredentials", {
    syncId,
    sealed: [
      {
        id: keyId,
        kind: "webhook_secret",
        keyId: "test",
        iv: "00".repeat(12),
        ciphertext: "00".repeat(16),
        authTag: "00".repeat(16),
      },
    ],
  });
  expect(credentials?.outcome).toBe("ok");

  async function apply(tx: postgres.TransactionSql) {
    const event = first(
      await tx<
        { result: string }[]
      >`select private.apply_channel_sync_event(${syncId},${keyId},
        jsonb_build_object('eventId','event','digest',${hash()}::text,'thread','thread','text','From Slack')) as result`,
    );
    return event.result;
  }
  return { syncId, apply };
}

test("an archived channel rejects a webhook without recording a replay or a message", () =>
  fixture(async (f) => {
    const { syncId, apply } = await inboundWebhook(f);
    await f.admin`update public.conversations set archived_at=now() where id=${f.conv}`;
    const outcome = await f.runtime.begin(apply);
    const messages =
      await f.admin`select from public.messages where conversation_id=${f.conv}`;
    const replays =
      await f.admin`select from private.channel_sync_replays where sync_id=${syncId}`;
    expect([outcome, messages.length, replays.length]).toEqual([
      "conversation_archived",
      0,
      0,
    ]);
  }));

test("a queued delivery has no outbound payload after the channel is archived", () =>
  fixture(async (f) => {
    await inboundWebhook(f);
    const post = await f.post();
    const { id } = first(
      await f.admin<
        { id: string }[]
      >`select id from public.channel_sync_deliveries where message_id=${post.id}`,
    );
    const { token } = first(
      await f.workerDb<
        { token: string | null }[]
      >`select private.lease_channel_sync_delivery(${f.ws},${id}) as token`,
    );
    expect(token).toBeString();
    await f.admin`update public.conversations set archived_at=now() where id=${f.conv}`;
    const [delivery] =
      await f.workerDb`select private.read_channel_sync_delivery(${f.ws},${id},${token}) as payload`;
    expect(delivery).toEqual({ payload: null });
  }));

test("concurrent replies to an internal root lease only the first unlinked delivery", () =>
  fixture(async (f) => {
    const { alice } = await office(f);
    const sync = await configure(f, alice, "create", {
      conversationId: f.conv,
      provider: "github",
      targetRef: "owner/invoices",
      displayName: "Sales",
    });
    if (!sync?.id) throw Error("no sync");
    const root = await idOf(say(f, alice, f.conv, { syncExternal: false }));
    await f.post(root);
    await f.post(root);
    await f.post(root);
    const [earlier, later, last] = await f.admin<{ id: string }[]>`
      select d.id from public.channel_sync_deliveries d
      join public.messages m on m.id=d.message_id
      where d.sync_id=${sync.id} order by m.sequence`;
    if (!earlier || !later || !last) throw Error("missing replies");
    const lease = async (id: string) =>
      first(
        await f.workerDb<{ token: string | null }[]>`
        select private.lease_channel_sync_delivery(${f.ws},${id}) as token`,
      ).token;

    expect(await lease(last.id)).toBeNull();
    const [second, token] = await Promise.all([
      lease(later.id),
      lease(earlier.id),
    ]);
    expect(second).toBeNull();
    expect(token).toBeString();
    expect(await lease(later.id)).toBeNull();
    const [waiting] =
      await f.admin`select status,attempt from public.channel_sync_deliveries where id=${later.id}`;
    expect(waiting).toEqual({ status: "pending", attempt: 0 });
    await f.workerDb`select private.finish_channel_sync_delivery(${f.ws},${earlier.id},${token},'{"id":"101","thread":"42"}')`;
    const [next, concurrent] = await Promise.all([
      lease(later.id),
      lease(last.id),
    ]);
    expect(concurrent).toBeString();
    const [reply] =
      await f.workerDb`select private.read_channel_sync_delivery(${f.ws},${later.id},${next})->>'thread' as thread`;
    expect(reply).toEqual({ thread: "42" });
  }));

test("a channel post and an inbound webhook both commit when the post holds the conversation", () =>
  fixture(async (f) => {
    const { syncId, apply } = await inboundWebhook(f);
    const locked = Promise.withResolvers<void>();
    const post = f.admin.begin(async (tx) => {
      await tx`select id from public.conversations where workspace_id=${f.ws} and id=${f.conv} for no key update`;
      locked.resolve();
      const deadline = Date.now() + 2000;
      for (;;) {
        const [row] = await tx`select exists (
          select from pg_stat_activity where pg_backend_pid() = any(pg_blocking_pids(pid))
        ) as waiting`;
        if (row?.waiting) break;
        if (Date.now() >= deadline)
          throw Error("webhook did not wait for the post");
        await Bun.sleep(5);
      }
      await tx`select set_config('nech.workspace_id',${f.ws},true),set_config('nech.participant_id',${f.owner},true),
        set_config('nech.principal_kind','human',true),set_config('nech.user_id',${f.user},true)`;
      await tx`set local role nech_tenant`;
      const message = first(
        await tx<
          { outcome: string; message_id: string }[]
        >`select outcome,message_id from private.append_message_in_tx(
        ${f.conv},${crypto.randomUUID()},${hash()},'[{"type":"text","text":"From Nech"}]'::jsonb,
        null,false,null,null,null,null,'{}'::uuid[])`,
      );
      await tx`reset role`;
      const unlocked =
        await tx`select id from public.channel_syncs where id=${syncId} for update nowait`;
      expect(unlocked).toHaveLength(1);
      return message;
    });
    const webhook = locked.promise.then(() => f.runtime.begin(apply));
    const [message, inbound] = await Promise.all([post, webhook]);
    expect(message.outcome).toBe("ok");
    expect(inbound).toBe("posted");
    const deliveries =
      await f.admin`select message_id from public.channel_sync_deliveries where sync_id=${syncId}`;
    expect([...deliveries]).toEqual([{ message_id: message.message_id }]);
  }));

test("an inbound webhook permits delivery keys and blocks a sync disable until commit", () =>
  fixture(async (f) => {
    const { syncId, apply } = await inboundWebhook(f);
    await f.runtime.begin(async (tx) => {
      expect(await apply(tx)).toBe("posted");
      const keys =
        await f.admin`select id from public.channel_syncs where id=${syncId} for key share nowait`;
      expect(keys).toHaveLength(1);
      await expect(
        f.admin`select id from public.channel_syncs where id=${syncId} for no key update nowait`,
      ).rejects.toMatchObject({ code: "55P03" });
    });
  }));

test("[control:sync-policy] a member cannot change a sync or release another person's AI message", () =>
  fixture(async (f) => {
    const { alice, person, chat, ai, guest } = await office(f);
    const owner = await person(),
      other = await person(),
      bot = await ai(owner);
    const conversationId = await chat(alice, owner, other, bot);
    const config = {
      conversationId,
      provider: "github",
      targetRef: "owner/billing",
      displayName: "Billing",
    };
    const syncId = (await configure(f, alice, "create", config))?.id;
    if (!syncId) throw Error("no sync");
    const messageId = await idOf(say(f, bot, conversationId));
    const [d] =
      await f.admin`select id,status from public.channel_sync_deliveries where message_id=${messageId}`;
    expect(d?.status).toBe("awaiting_approval");
    const external = await guest(conversationId);
    for (const who of [other, external, bot]) {
      for (const [op, input] of [
        ["create", { ...config, targetRef: "owner/project" }],
        ["update", { syncId, status: "disabled" }],
        ["setCredentials", { syncId, sealed: [] }],
      ] as const)
        expect((await configure(f, who, op, input))?.outcome).toBe("forbidden");
      const [r] = await f.tenant(
        (tx) =>
          tx`select private.approve_channel_sync_delivery_in_tx(${d?.id})->>'outcome' as approve, private.reject_channel_sync_delivery_in_tx(${d?.id})->>'outcome' as reject`,
        who.principal,
      );
      expect(r).toEqual({ approve: "forbidden", reject: "forbidden" });
    }
    const [approval] = await f.tenant(
      (tx) =>
        tx`select private.approve_channel_sync_delivery_in_tx(${d?.id})->>'outcome' as result`,
      owner.principal,
    );
    expect(approval?.result).toBe("ok");
    for (const syncExternal of [false, true]) {
      const thread = await idOf(say(f, external, conversationId));
      expect(
        await fateOf(say(f, bot, conversationId, { thread, syncExternal })),
      ).toBe("waits");
      expect(await decide(f, owner, await onlyWaiting(f, owner))).toBe("sent");
      const [row] =
        await f.admin`select m.sync_external,d.status from public.messages m left join public.channel_sync_deliveries d on d.message_id=m.id where m.thread_root_message_id=${thread}`;
      expect(row).toEqual({
        sync_external: syncExternal,
        status: syncExternal ? "awaiting_approval" : null,
      });
    }
  }));
test("[control:sync-live] limits, skip, auto, deleted and redacted messages", () =>
  fixture(async (f) => {
    const { alice, chat, ai } = await office(f),
      bot = await ai(alice);
    const conversationId = await chat(alice, bot);
    const config = {
      conversationId,
      provider: "linear",
      targetRef: "PAY-1",
      displayName: "Sales",
    };
    const create = (targetRef: string) =>
      configure(f, alice, "create", { ...config, targetRef });
    const syncId = (await create("PAY-1"))?.id;
    expect((await create("PAY-1"))?.outcome).toBe("conflict");
    expect((await create("https://example.com"))?.outcome).toBe("invalid");
    const worker = createRlsDb({
      connectionString: WORKER_RUNTIME_URL,
      max: 1,
      knownParameterTypes: false,
    });
    const cipher = createSecretCipher({
      activeKeyId: "test",
      keys: new Map([["test", Buffer.alloc(32, 5)]]),
    });
    try {
      for (const mode of ["hold", "auto", "skip"]) {
        expect(
          (await configure(f, alice, "update", { syncId, aiSyncMode: mode }))
            ?.outcome,
        ).toBe("ok");
        for (const redact of [false, true]) {
          const mid = await idOf(say(f, bot, conversationId));
          const [d] =
            await f.admin`select id,status from public.channel_sync_deliveries where message_id=${mid}`;
          if (mode === "skip") {
            expect(d).toBeUndefined();
            continue;
          }
          expect(d?.status).toBe(
            mode === "hold" ? "awaiting_approval" : "pending",
          );
          if (redact)
            await f.admin`update public.messages set blocks='[{"type":"redacted","reason":"correlated_redaction"}]'::jsonb,redacted_at=now(),redacted_by_participant_id=${alice.id} where id=${mid}`;
          else
            await f.tenant(
              (tx) =>
                tx`select * from private.delete_message_in_tx(${conversationId},${mid})`,
            );
          const [result] = await f.tenant(
            (tx) =>
              tx`select private.approve_channel_sync_delivery_in_tx(${d?.id})->>'outcome' as outcome`,
          );
          expect(result?.outcome).toBe("conflict");
          let sent = false;
          await deliverChannelSync(
            worker,
            cipher,
            { workspaceId: f.ws, deliveryId: d?.id },
            async () => {
              sent = true;
              return { id: "never" };
            },
          );
          expect(sent).toBeFalse();
          const [end] =
            await f.admin`select status,dead_letter_reason from public.channel_sync_deliveries where id=${d?.id}`;
          expect(end).toEqual(
            mode === "hold"
              ? { status: "awaiting_approval", dead_letter_reason: null }
              : { status: "dead_letter", dead_letter_reason: "unavailable" },
          );
        }
      }
      const results = await Promise.all(
        Array.from({ length: 12 }, (_, i) => create("PAY-" + (i + 2))),
      );
      expect(results.filter((r) => r?.outcome === "ok")).toHaveLength(9);
      expect(
        (await configure(f, alice, "update", { syncId, status: "disabled" }))
          ?.outcome,
      ).toBe("ok");
      expect((await create("PAY-1"))?.outcome).toBe("ok");
    } finally {
      await worker.close();
    }
  }));
