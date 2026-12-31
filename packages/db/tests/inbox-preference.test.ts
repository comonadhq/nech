import { expect, test } from "bun:test";
import {
  changeThreadPreferenceInTx,
  pollInbox,
  withRlsTransaction,
} from "@nech/db";
import { fixture, must } from "./b17-schema-counts.test";
import { office, say, idOf } from "./pending-messages-fixture";

test("[control:thread-mute] mentions pass through mute and posting restores following", () =>
  fixture(async (f) => {
    const { alice, person, chat } = await office(f);
    const bob = await person();
    const room = await chat(alice, bob);
    const thread = await idOf(say(f, alice, room, {}));
    const mute = () =>
      withRlsTransaction(f.db, bob.principal, (tx) =>
        changeThreadPreferenceInTx(tx, {
          action: "unfollow",
          threadRootMessageId: thread,
        }),
      );
    const read = async () =>
      must(
        await pollInbox(f.db, bob.principal, {
          limit: 50,
          afterCursor: 0n,
          unreadOnly: false,
        }),
      ).items.filter((i) => i.message.conversationId === room);
    const before = await read();
    for (let i = 0; i < 2; i++)
      expect(must(await mute()).following).toBe(false);
    expect((await read()).map((i) => i.inboxCursor)).toEqual(
      before.map((i) => i.inboxCursor),
    );
    await idOf(say(f, alice, room, { thread }));
    const mention = await idOf(
      say(f, alice, room, { thread, mentions: [bob.principal.participantId] }),
    );
    expect((await read()).map((i) => i.message.id)).toEqual([thread, mention]);
    await idOf(say(f, bob, room, { thread }));
    const next = await idOf(say(f, alice, room, { thread }));
    expect((await read()).at(-1)?.message.id).toBe(next);
  }));

test("[control:thread-private] changing my inbox is silent and my own reply keeps the snooze", () =>
  fixture(async (f) => {
    const { alice, person, chat } = await office(f);
    const bob = await person();
    const room = await chat(alice, bob);
    const root = await idOf(say(f, alice, room, {}));
    const reply = await idOf(say(f, alice, room, { thread: root }));
    const evidence = async () =>
      Array.from(
        await f.admin`select m.id, m.revision_count, m.edited_at, i.inbox_cursor,i.read_at,
   (select count(*) from public.outbox_events where conversation_id=${room}) events
   from public.messages m join public.inbox_items i on i.message_id=m.id
   where m.conversation_id=${room} order by i.inbox_cursor`,
      );
    const before = await evidence();
    expect(before.length).toBeGreaterThan(0);
    const until = new Date(Date.now() + 3600000).toISOString();
    const change = (action: "snooze" | "follow" | "unfollow" | "unsnooze") =>
      withRlsTransaction(f.db, bob.principal, (tx) =>
        changeThreadPreferenceInTx(
          tx,
          action === "snooze"
            ? { action, threadRootMessageId: root, until }
            : { action, threadRootMessageId: root },
        ),
      );
    for (const action of ["snooze", "unfollow", "follow"] as const) {
      expect(must(await change(action))).toEqual({
        following: action !== "unfollow",
        snoozedUntil: until,
      });
    }
    expect(await evidence()).toEqual(before);
    await idOf(say(f, bob, room, { thread: root }));
    const snoozed = async () =>
      must(
        await pollInbox(f.db, bob.principal, {
          afterCursor: 0n,
          limit: 10,
          unreadOnly: false,
          snoozedOnly: true,
        }),
      ).items.map((item) => item.message.id);
    expect(await snoozed()).toEqual([root, reply]);
    for (let i = 0; i < 2; i++)
      expect(must(await change("unsnooze")).snoozedUntil).toBeNull();
    expect(await snoozed()).toEqual([]);
  }));
