import { test, expect } from "bun:test";
import { fixture } from "./b17-schema-counts.test";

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
