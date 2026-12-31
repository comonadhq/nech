import type { ScheduleMessage } from "@nech/domain";
import { expect, test } from "bun:test";
import {
  deleteMessageInTx,
  scheduleMessageInTx,
  cancelScheduledMessageInTx,
  listScheduledMessagesInTx,
  withRlsTransaction,
  changeThreadPreferenceInTx,
  pollInbox,
} from "@nech/db";
import type { ConversationId, MessageId, ParticipantId } from "@nech/auth";
import { fixture, must, type Fixture } from "./b17-schema-counts.test";
import {
  office,
  ask,
  key,
  say,
  idOf,
  onlyWaiting,
  type Somebody,
} from "./pending-messages-fixture";
const schedule = (
  f: Fixture,
  who: Somebody,
  conversationId: ConversationId,
  thread?: MessageId,
  mentions: ParticipantId[] = [],
) => {
  const input = {
    _tag: "SendMessage" as const,
    conversationId,
    idempotencyKey: key(),
    blocks: [{ type: "text" as const, text: "Check the order." }],
    receivedAt: new Date().toISOString(),
    sendAt: new Date(Date.now() + 3600000).toISOString(),
    ...(thread
      ? { threadRootMessageId: thread, broadcastToChannel: true }
      : {}),
    mentionParticipantIds: mentions,
  };
  return () =>
    withRlsTransaction(f.db, who.principal, (tx) =>
      scheduleMessageInTx(tx, input),
    );
};
const list = async (f: Fixture, who: Somebody) =>
  must(
    await withRlsTransaction(f.db, who.principal, (tx) =>
      listScheduledMessagesInTx(tx, { status: "all" }),
    ),
  ).items;
const cancel = (f: Fixture, who: Somebody, scheduledMessageId: string) =>
  withRlsTransaction(f.db, who.principal, (tx) =>
    cancelScheduledMessageInTx(tx, { scheduledMessageId }),
  );
const due = (f: Fixture, id: string) =>
  f.admin`update public.scheduled_messages set send_at=now() where id=${id}`;
const processDue = (f: Fixture, id: string) =>
  f.worker(
    "",
    (tx) => tx`select * from private.process_scheduled_message_in_tx(${id})`,
  );
test("[control:schedule-deadline] only new keys need time left before delivery", () =>
  fixture(async (f) => {
    const { alice, chat } = await office(f);
    const room = await chat(alice);
    const now = Date.now();
    const input = {
      _tag: "SendMessage" as const,
      conversationId: room,
      blocks: [{ type: "text" as const, text: "Confirm the order." }],
      idempotencyKey: key(),
      sendAt: new Date(now + 60000).toISOString(),
    };
    const post = (elapsed: number, changes: Partial<ScheduleMessage> = {}) =>
      withRlsTransaction(f.db, alice.principal, (tx) =>
        scheduleMessageInTx(tx, {
          ...input,
          receivedAt: new Date(now + elapsed).toISOString(),
          ...changes,
        }),
      );
    const receipt = must(await post(0));
    expect(must(await post(12000))).toEqual({ ...receipt, replayed: true });
    expect(
      await post(12000, { conversationId: await chat(alice) }),
    ).toMatchObject({ ok: false, error: { _tag: "Conflict" } });
    must(await cancel(f, alice, receipt.scheduledMessageId));
    expect(must(await post(61000))).toEqual({
      ...receipt,
      replayed: true,
      status: "cancelled",
    });
    for (const delay of [49999, 2592000001]) {
      const sendAt = new Date(now + delay).toISOString();
      expect(await post(0, { idempotencyKey: key(), sendAt })).toMatchObject({
        ok: false,
        error: { _tag: "InvalidInput" },
      });
    }
    expect(await list(f, alice)).toHaveLength(1);
    for (const delay of [50000, 2592000000]) {
      const sendAt = new Date(now + delay).toISOString();
      expect(
        must(await post(0, { idempotencyKey: key(), sendAt })).replayed,
      ).toBe(false);
    }
  }));

test("[control:schedule-private] the sender and present Agent Owner can cancel, guests and colleagues cannot", () =>
  fixture(async (f) => {
    const { alice, ai, person, guest, chat } = await office(f);
    const bob = await person(),
      agent = await ai(bob),
      room = await chat(alice, agent, bob),
      visitor = await guest(room);
    expect((await schedule(f, visitor, room)()).ok).toBe(false);
    const post = schedule(f, agent, room);
    const { scheduledMessageId: id } = must(await post());
    expect(must(await post())).toMatchObject({
      scheduledMessageId: id,
      replayed: true,
    });
    for (const reader of [visitor, alice]) {
      expect(await list(f, reader)).toEqual([]);
      expect((await cancel(f, reader, id)).ok).toBe(false);
    }
    expect(await list(f, agent)).toEqual(await list(f, bob));
    expect((await list(f, bob))[0]?.status).toBe("pending");
    must(await cancel(f, bob, id));
    must(await cancel(f, agent, id));
    expect((await list(f, bob))[0]?.status).toBe("cancelled");
  }));
test("[control:schedule-send] only one reply wakes the thread and reaches the outbox", () =>
  fixture(async (f) => {
    const { alice, person, chat } = await office(f);
    const bob = await person(),
      room = await chat(alice, bob);
    const root = await idOf(say(f, alice, room));
    must(
      await withRlsTransaction(f.db, bob.principal, (tx) =>
        changeThreadPreferenceInTx(tx, {
          action: "snooze",
          threadRootMessageId: root,
          until: new Date(Date.now() + 3600000).toISOString(),
        }),
      ),
    );
    const id = must(
      await schedule(f, alice, room, root, [bob.id])(),
    ).scheduledMessageId;
    await processDue(f, id);
    expect((await list(f, alice))[0]?.status).toBe("pending");
    await due(f, id);
    await Promise.all([processDue(f, id), processDue(f, id)]);
    const item = (await list(f, alice))[0];
    if (item?.status !== "sent") throw Error("reply was not sent");
    expect((await cancel(f, alice, id)).ok).toBe(false);
    expect(
      Array.from(
        await f.admin`select m.id from public.messages m join public.outbox_events e on e.message_id=m.id join public.message_mentions mm on mm.message_id=m.id where m.thread_root_message_id=${root} and m.broadcast_to_channel and mm.mentioned_participant_id=${bob.id}`,
      ),
    ).toEqual([{ id: item.sentMessageId }]);
    expect(
      must(
        await pollInbox(f.db, bob.principal, {
          afterCursor: 0n,
          limit: 10,
          unreadOnly: false,
        }),
      ).items.map((i) => String(i.message.id)),
    ).toContain(item.sentMessageId);
  }));
test("[control:schedule-held] an AI reply to a guest still waits in Needs you", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const agent = await ai(alice),
      room = await chat(alice, agent);
    const visitor = await guest(room);
    const root = await idOf(say(f, visitor, room));
    const id = must(await schedule(f, agent, room, root)()).scheduledMessageId;
    await due(f, id);
    await processDue(f, id);
    expect((await list(f, alice))[0]).toMatchObject({
      status: "held",
      heldPendingAnswerId: (await onlyWaiting(f, alice)).id,
    });
    expect(
      await f.admin`select id from public.messages where thread_root_message_id=${root}`,
    ).toHaveLength(0);
  }));

for (const reason of [
  "sender_revoked",
  "scope_revoked",
  "connection_revoked",
  "membership_ended",
  "conversation_archived",
  "invalid_mentions",
  "thread_deleted",
  "workspace_locked",
] as const) {
  test(`[control:schedule-authority] ${reason} stops a post without a message`, () =>
    fixture(async (f) => {
      const { alice, person, ai, chat, leave } = await office(f);
      const agent = await ai(alice),
        bob = await person(),
        room = await chat(alice, agent, bob);
      const root = await idOf(say(f, alice, room));
      const id = must(
        await schedule(f, agent, room, root, [bob.id])(),
      ).scheduledMessageId;
      switch (reason) {
        case "sender_revoked":
          await f.admin`update public.participants set revoked_at=now() where id=${agent.id}`;
          break;
        case "scope_revoked":
          await f.admin`update private.credentials set scopes=array['messages:read'] where participant_id=${agent.id}`;
          break;
        case "connection_revoked":
          await f.admin`update public.connections set status='revoked',revoked_at=now() where participant_id=${agent.id}`;
          break;
        case "membership_ended":
          await leave(agent);
          break;
        case "invalid_mentions":
          await leave(bob);
          break;
        case "thread_deleted":
          must(
            await withRlsTransaction(f.db, alice.principal, (tx) =>
              deleteMessageInTx(tx, alice.principal, {
                conversationId: room,
                messageId: root,
              }),
            ),
          );
          break;
        case "conversation_archived":
          await f.admin`update public.conversations set archived_at=now() where id=${room}`;
          break;
        case "workspace_locked":
          await f.admin`update public.billing_subscriptions set plan='personal',status='trialing',trial_ends_at=now()-interval '1 second' where workspace_id=${f.ws}`;
          break;
      }
      await due(f, id);
      await processDue(f, id);
      expect(
        Array.from(
          await f.admin`select status,failure_reason from public.scheduled_messages where id=${id}`,
        ),
      ).toEqual([{ status: "failed", failure_reason: reason }]);
      expect(
        await f.admin`select id from public.messages where thread_root_message_id=${root}`,
      ).toHaveLength(0);
    }));
}

test("[control:schedule-race] cancellation and sweep choose one outcome", () =>
  fixture(async (f) => {
    const { alice, chat } = await office(f);
    const room = await chat(alice);
    const id = must(await schedule(f, alice, room)()).scheduledMessageId;
    await due(f, id);
    const [cancelled] = await Promise.all([
      cancel(f, alice, id),
      processDue(f, id),
    ]);
    await processDue(f, id);
    expect((await list(f, alice))[0]?.status).toBe(
      cancelled.ok ? "cancelled" : "sent",
    );
    expect(
      await f.admin`select id from public.messages where conversation_id=${room}`,
    ).toHaveLength(cancelled.ok ? 0 : 1);
  }));
test("[control:schedule-cap] concurrent schedules cannot take the last place twice", () =>
  fixture(async (f) => {
    const { alice, chat } = await office(f);
    const room = await chat(alice);
    await f.admin`insert into public.scheduled_messages(workspace_id,conversation_id,sender_participant_id,blocks,send_at,idempotency_key,payload_hash)
 select ${f.ws},${room},${alice.id},'[{"type":"text","text":"Check"}]',now()+interval '1 hour',i::text,repeat('a',64) from generate_series(1,49)i`;
    const results = await Promise.all([
      schedule(f, alice, room)(),
      schedule(f, alice, room)(),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await list(f, alice)).toHaveLength(50);
  }));

test("[control:schedule-owner] an admin and another member cannot read or cancel after an AI changes hands", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await office(f);
    const bob = await person(),
      other = await person(),
      admin = await person(),
      agent = await ai(alice);
    await f.admin`update public.participants set role='admin' where id=${admin.id}`;
    const room = await chat(alice, bob, admin, other, agent);
    const id = must(await schedule(f, agent, room)()).scheduledMessageId;
    expect(await list(f, alice)).toHaveLength(1);
    await f.admin`update public.participants set owner_participant_id=${bob.id} where id=${agent.id}`;
    for (const who of [alice, admin, other]) {
      expect(await list(f, who)).toEqual([]);
      expect((await cancel(f, who, id)).ok).toBe(false);
    }
    expect(await list(f, bob)).toHaveLength(1);
    must(await cancel(f, bob, id));
  }));

test("[control:schedule-rotation] a fresh OAuth grant on the original connection survives access token rotation", () =>
  fixture(async (f) => {
    const { alice, ai, chat } = await office(f);
    const agent = await ai(alice),
      room = await chat(alice, agent);
    const id = must(await schedule(f, agent, room)()).scheduledMessageId;
    await f.admin`update private.credentials set expires_at=now()-interval '1 second' where participant_id=${agent.id}`;
    await f.admin`insert into private.credentials(workspace_id,participant_id,connection_id,principal_kind,token_prefix,oauth_resource,token_hash,scopes,expires_at)
 select workspace_id,participant_id,id,'machine','nech_mcp_','https://example.org/mcp',replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-',''),array['messages:send','messages:read'],now()+interval '1 hour'
 from public.connections where participant_id=${agent.id}`;
    await due(f, id);
    await processDue(f, id);
    expect((await list(f, alice))[0]?.status).toBe("sent");
  }));

test("[control:schedule-company] a reply to another owner's knowledge request needs a decision", () =>
  fixture(async (f) => {
    const { alice, ai, person, chat } = await office(f);
    const agent = await ai(alice),
      bob = await person(),
      other = await ai(bob),
      room = await chat(alice, agent, bob, other);
    const { originMessageId: root } = await ask(f, other, agent, room);
    if (!root) throw new Error("missing question");
    const id = must(
      await schedule(f, agent, room, root, [other.id])(),
    ).scheduledMessageId;
    await due(f, id);
    await processDue(f, id);
    expect((await list(f, alice))[0]?.status).toBe("held");
    expect(
      await f.admin`select id from public.messages where thread_root_message_id=${root}`,
    ).toHaveLength(0);
  }));

test("[control:schedule-new-guest] a guest who writes after scheduling changes the decision", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const agent = await ai(alice),
      room = await chat(alice, agent);
    const id = must(await schedule(f, agent, room)()).scheduledMessageId;
    const visitor = await guest(room);
    await idOf(say(f, visitor, room));
    await due(f, id);
    await processDue(f, id);
    expect((await list(f, alice))[0]).toMatchObject({
      status: "held",
      heldPendingAnswerId: (await onlyWaiting(f, alice)).id,
    });
    expect(
      await f.admin`select id from public.messages where sender_participant_id=${agent.id}`,
    ).toHaveLength(0);
  }));

test("[control:schedule-workspace-cap] a full workspace stops another sender until one pending post is cancelled", () =>
  fixture(async (f) => {
    const { alice, chat, person } = await office(f);
    const authors = await Promise.all(
      Array.from({ length: 5 }, () => person()),
    );
    const room = await chat(alice, ...authors);
    const [first] =
      await f.admin`insert into public.scheduled_messages(workspace_id,conversation_id,sender_participant_id,blocks,send_at,idempotency_key,payload_hash)
 select ${f.ws},${room},author,'[{"type":"text","text":"Check"}]',now()+interval '1 hour',i::text,repeat('b',64)
 from unnest(${authors.map((a) => a.id)}::uuid[]) author cross join generate_series(1,50)i returning id,sender_participant_id`;
    const sender = authors.find((a) => a.id === first?.sender_participant_id);
    if (!sender || !first) throw Error("Missing scheduled post");
    const post = schedule(f, alice, room);
    expect(await post()).toMatchObject({
      ok: false,
      error: { _tag: "Conflict" },
    });
    must(await cancel(f, sender, first.id));
    expect(must(await post()).status).toBe("pending");
  }));

test("[control:schedule-guest-role] membership with a guest role cannot schedule or deliver a pending message", () =>
  fixture(async (f) => {
    const { alice, chat, person } = await office(f);
    const bob = await person(),
      room = await chat(alice, bob);
    const id = must(await schedule(f, bob, room)()).scheduledMessageId;
    await f.admin`update public.conversation_members set role='guest' where participant_id=${bob.id} and conversation_id=${room}`;
    expect(await schedule(f, bob, room)()).toMatchObject({
      ok: false,
      error: { _tag: "Forbidden" },
    });
    await due(f, id);
    await processDue(f, id);
    expect((await list(f, bob))[0]).toMatchObject({
      status: "failed",
      failureReason: "membership_ended",
    });
  }));
