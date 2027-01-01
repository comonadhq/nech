import { expect, test } from "bun:test";
import { type MessageId } from "@nech/auth";
import {
  appendOrHoldMessageInTx,
  deleteMessageInTx,
  listPendingMessagesInTx,
  withRlsTransaction,
} from "@nech/db";
import { fixture, must } from "./b17-schema-counts.test";
import {
  SECRET,
  key,
  type Somebody,
  office,
  say,
  fateOf,
  idOf,
  textsIn,
  ask,
  answer,
  onlyWaiting,
  decide,
  forget,
  edit,
  share,
  addFile,
} from "./pending-messages-fixture";

test("[control:pending-message-edit-approved] a message that the person approved keeps its text, also when the edit drops the mention", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await office(f);
    const bob = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, claude);
    const dana = await guest(room);
    const reply = () =>
      say(f, claude, room, { text: "Ask her.", mentions: [dana.id] });
    await idOf(say(f, bob, room, { text: "Good morning" }));
    expect(await fateOf(reply())).toBe("waits");
    expect(
      await decide(f, alice, await onlyWaiting(f, alice), { always: "chat" }),
    ).toBe("sent");
    const alone = await idOf(reply());
    await f.admin`update private.answer_permissions set ended_at = now(), ended_by_participant_id = ${alice.id} where workspace_id = ${f.ws}`;
    await idOf(say(f, bob, room, { text: "Thank you" }));
    const [approved] = await f.admin<{ readonly id: MessageId }[]>`
      select message_id as id from private.pending_answers where workspace_id = ${f.ws}`;
    if (approved === undefined) throw new Error("expected the message");
    for (const id of [approved.id, alone])
      for (const mentions of [[], [dana.id]])
        expect(await edit(f, claude, room, id, { mentions })).toContain(
          "Forbidden",
        );
    expect(await textsIn(f, room)).toBe(0);
    must(
      await withRlsTransaction(f.db, claude.principal, (tx) =>
        deleteMessageInTx(tx, claude.principal, {
          conversationId: room,
          messageId: alone,
        }),
      ),
    );
  }));

test("[control:pending-message-edit-thread] an edit in a thread where a guest wrote later cannot bring a new text", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    const root = await idOf(say(f, claude, room, { text: "Report" }));
    const reply = await idOf(
      say(f, claude, room, { text: "Details follow", thread: root }),
    );
    const dana = await guest(room, false, { historyMode: "authorised" });
    expect(await edit(f, claude, room, reply, { text: "Details" })).toBe(
      "edited",
    );
    await idOf(say(f, dana, room, { text: "When is she away?", thread: root }));
    expect(await edit(f, claude, room, reply)).toContain("Forbidden");
    expect(await edit(f, claude, room, root)).toContain("Forbidden");
    const main = await idOf(say(f, claude, room, { text: "Build green" }));
    await idOf(say(f, dana, room, { text: "And in February?" }));
    expect(await edit(f, claude, room, main)).toContain("Forbidden");
  }));

test("[control:pending-message-edit-root] a guest who has only this thread counts as a reader of its first message", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    await guest(room, true).then(async (erik) => {
      const topic = await idOf(
        say(f, claude, room, { text: "Topic", mentions: [erik.id] }),
      );
      expect(await edit(f, claude, room, topic, { text: "Topic 2" })).toBe(
        "edited",
      );
      await guest(room, false, {
        historyMode: "thread_only",
        pinnedThreadRootId: topic,
      });
      expect(await edit(f, claude, room, topic)).toContain("Forbidden");
    });
  }));

test("[control:pending-message-two-outsiders] a guest with a permission does not hide a colleague whose question got no answer", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest, leave } = await office(f);
    const bob = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, claude);
    const erik = await guest(room, true);
    const left = await guest(room, true);
    const old = await idOf(say(f, left, room, { text: "Goodbye" }));
    await leave(left);
    const question = await ask(f, bob, claude, room);
    await answer(f, claude, question.id, null);
    if (question.originMessageId === null) throw new Error("no question");
    const thread = question.originMessageId;
    for (const options of [
      { mentions: [bob.id] },
      { mentions: [bob.id, erik.id] },
      { thread, mentions: [erik.id] },
      { thread, cause: old },
    ]) {
      expect(await fateOf(say(f, claude, room, options))).toBe("waits");
      expect((await onlyWaiting(f, alice)).askerParticipantId).toBe(bob.id);
      await forget(f);
    }
  }));

test("[control:pending-message-next] the reason next sees a broadcast, skips the own words of the AI and ends with a yes", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await office(f);
    const bob = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, claude);
    const root = await idOf(say(f, claude, room, { text: "Report" }));
    const dana = await guest(room);
    const late = await idOf(say(f, dana, room, { text: "When is she away?" }));
    const broadcast = await withRlsTransaction(f.db, claude.principal, (tx) =>
      appendOrHoldMessageInTx(tx, claude.principal, {
        conversationId: room,
        idempotencyKey: key(),
        blocks: [{ type: "text", text: SECRET }],
        threadRootMessageId: root,
        broadcastToChannel: true,
      }),
    );
    expect(must(broadcast).waitsForPerson).toBe(true);
    await forget(f);
    await ask(f, claude, bob, room);
    must(await share(f, claude, room, null));
    expect(await fateOf(say(f, claude, room))).toBe("waits");
    expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
    expect(await fateOf(say(f, claude, room, { text: "Build green" }))).toBe(
      "sent",
    );
    const wrong = await idOf(say(f, dana, room, { text: "Wrong chat" }));
    for (const messageId of [wrong, late])
      must(
        await withRlsTransaction(f.db, dana.principal, (tx) =>
          deleteMessageInTx(tx, dana.principal, {
            conversationId: room,
            messageId,
          }),
        ),
      );
    expect(await fateOf(say(f, claude, room, { text: "Build 12" }))).toBe(
      "sent",
    );
  }));

test("[control:pending-message-next-far] many own questions of the AI after the words of a guest do not hide the guest", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const claude = await ai(alice);
    const codex = await ai(alice);
    const room = await chat(alice, claude, codex);
    const dana = await guest(room);
    await idOf(say(f, dana, room, { text: "When is she away?" }));
    for (let n = 0; n < 51; n += 1) {
      if (n % 25 === 0)
        await f.admin`delete from private.policy_buckets where workspace_id = ${f.ws}`;
      await ask(f, claude, codex, room);
    }
    expect(await fateOf(say(f, claude, room))).toBe("waits");
    expect((await onlyWaiting(f, alice)).reason).toBe("next");
  }));

test("[control:pending-message-next-other-ai] a question of a second AI after the words of a guest does not let the first AI write freely", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await office(f);
    const bob = await person();
    const claude = await ai(alice);
    const codex = await ai(alice);
    const room = await chat(alice, bob, claude, codex);
    const dana = await guest(room);
    await idOf(say(f, dana, room, { text: "When is she away?" }));
    await ask(f, codex, alice, room);
    expect(await fateOf(say(f, claude, room))).toBe("waits");
    expect((await onlyWaiting(f, alice)).reason).toBe("next");
    await forget(f);
    await ask(f, bob, codex, room);
    expect(await fateOf(say(f, claude, room, { text: "Build green" }))).toBe(
      "sent",
    );
  }));

test("[control:pending-message-refused-other-ai] a text that the person refused does not come back through their second AI", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await office(f);
    const bob = await person();
    const claude = await ai(alice);
    const codex = await ai(alice);
    const gemini = await ai(bob);
    const room = await chat(alice, bob, claude, codex, gemini);
    const dana = await guest(room);
    expect(await fateOf(say(f, claude, room, { mentions: [dana.id] }))).toBe(
      "waits",
    );
    expect(
      await decide(f, alice, await onlyWaiting(f, alice), {
        decision: "refuse",
      }),
    ).toBe("refused");
    expect(await fateOf(say(f, codex, room))).toBe("Forbidden");
    expect(await fateOf(say(f, gemini, room))).toBe("sent");
    expect(await fateOf(say(f, codex, room, { text: "Build green" }))).toBe(
      "sent",
    );
  }));

test("[control:pending-message-refused-words] a refused text gets the same clear words in an edit and in a link", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await office(f);
    const bob = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, claude);
    await f.admin`update public.conversation_members set role = 'owner' where conversation_id = ${room} and participant_id = ${claude.id}`;
    const report = await idOf(say(f, claude, room, { text: "Report" }));
    const dana = await guest(room);
    await fateOf(say(f, claude, room, { mentions: [dana.id] }));
    expect(
      await decide(f, alice, await onlyWaiting(f, alice), {
        decision: "refuse",
      }),
    ).toBe("refused");
    expect(await edit(f, claude, room, report)).toContain(
      "Forbidden: your person did not send this text",
    );
    const link = await share(f, claude, room, SECRET);
    expect(link.ok ? "ok" : link.error.reason).toContain(
      "your person did not send this text",
    );
  }));

test("[control:pending-message-gone] a yes sends nothing below a deleted message and mentions nobody who left", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest, leave } = await office(f);
    const bob = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, claude);
    const dana = await guest(room);
    const root = await idOf(say(f, dana, room, { text: "When is she away?" }));
    expect(
      await fateOf(say(f, claude, room, { mentions: [dana.id, bob.id] })),
    ).toBe("waits");
    const first = await onlyWaiting(f, alice);
    await leave(bob);
    expect(await decide(f, alice, first)).toBe("sent");
    const mentions = await f.admin`
      select mm.mentioned_participant_id as id from public.message_mentions mm
        join private.pending_answers pa on pa.message_id = mm.message_id where pa.id = ${first.id}`;
    expect([...mentions]).toEqual([{ id: dana.id }]);

    expect(await fateOf(say(f, claude, room, { thread: root }))).toBe("waits");
    must(
      await withRlsTransaction(f.db, dana.principal, (tx) =>
        deleteMessageInTx(tx, dana.principal, {
          conversationId: room,
          messageId: root,
        }),
      ),
    );
    const second = await onlyWaiting(f, alice);
    expect(second.blockedBy).toBe("thread_gone");
    expect(await decide(f, alice, second)).toBe("Conflict");
    expect(await decide(f, alice, second, { decision: "refuse" })).toBe(
      "refused",
    );
  }));

test("[control:pending-message-expired-guest] a guest whose access ended by its date holds nothing any more", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await office(f);
    const bob = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, claude);
    const dana = await guest(room);
    const root = await idOf(say(f, dana, room, { text: "When is she away?" }));
    expect(await fateOf(say(f, claude, room, { thread: root }))).toBe("waits");
    await f.admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update public.contacts set hard_expires_at = now() - interval '1 day' where participant_id = ${dana.id}`;
    });
    expect((await onlyWaiting(f, alice)).blockedBy).toBeNull();
    for (const options of [{ thread: root }, { mentions: [bob.id] }, {}])
      expect(
        await fateOf(say(f, claude, room, { ...options, text: "Report" })),
      ).toBe("sent");
  }));

test("[control:pending-message-places] each guest has their own place, and only the same message counts as a retry", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest, leave } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    const wrong = await addFile(f, claude, room);
    const right = await addFile(f, claude, room);
    const dana = await guest(room);
    const erik = await guest(room);
    const yes = (to: Somebody, file?: typeof wrong) =>
      fateOf(
        say(f, claude, room, {
          text: "Yes.",
          mentions: [to.id],
          ...(file === undefined ? {} : { files: [file.version] }),
        }),
      );
    const waiting = async () =>
      must(
        await withRlsTransaction(f.db, alice.principal, (tx) =>
          listPendingMessagesInTx(tx, 50),
        ),
      ).map((item) => [item.askerParticipantId, item.newerTextAt !== null]);
    expect(await yes(dana, wrong)).toBe("waits");
    expect(await yes(dana, wrong)).toBe("waits");
    expect(await waiting()).toEqual([[dana.id, false]]);
    expect(await yes(dana, right)).toBe("newer");
    expect(await waiting()).toEqual([[dana.id, true]]);
    await leave(dana);
    expect(await yes(erik)).toBe("waits");
    expect(await waiting()).toEqual([
      [dana.id, true],
      [erik.id, false],
    ]);
  }));

test("[control:pending-message-file-again] after a file is gone, the same words with a new file wait again", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    const first = await addFile(f, claude, room);
    const second = await addFile(f, claude, room);
    const dana = await guest(room);
    const send = ({ version }: typeof first) =>
      fateOf(say(f, claude, room, { mentions: [dana.id], files: [version] }));
    expect(await send(first)).toBe("waits");
    await first.remove();
    expect(
      await decide(f, alice, await onlyWaiting(f, alice), {
        decision: "refuse",
      }),
    ).toBe("refused");
    expect(await send(second)).toBe("waits");
  }));

test("[control:pending-message-own-declined] after I do not know to an own AI, a message below that question goes out", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const claude = await ai(alice);
    const codex = await ai(alice);
    const room = await chat(alice, claude, codex);
    await guest(room);
    const declined = await ask(f, codex, claude, room);
    await answer(f, claude, declined.id, null);
    const held = await ask(f, codex, claude, room);
    await answer(f, claude, held.id, SECRET);
    await answer(f, claude, held.id, null);
    const below = (thread: MessageId | null) => {
      if (thread === null) throw new Error("no question");
      return fateOf(say(f, claude, room, { text: "I looked again", thread }));
    };
    expect(await below(declined.originMessageId)).toBe("sent");
    expect(await below(held.originMessageId)).toBe("waits");
  }));

test("[control:guard-held-reply] a stale reply never reaches Needs you and the same key replays a held reply", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const writer = await ai(alice);
    const room = await chat(alice, writer);
    const visitor = await guest(room);
    const root = await idOf(say(f, visitor, room, { text: "Who is coming?" }));
    const latest = await idOf(
      say(f, visitor, room, { text: "And when?", thread: root }),
    );
    const idempotencyKey = key();
    const reply = (expectedLatestMessageId: MessageId) =>
      say(f, writer, room, {
        thread: root,
        idempotencyKey,
        expectedLatestMessageId,
      });
    expect(await fateOf(reply(root))).toBe("Conflict");
    expect(
      await f.admin`select id from private.pending_answers where workspace_id=${f.ws}`,
    ).toHaveLength(0);
    expect(await fateOf(reply(latest))).toBe("waits");
    await idOf(
      say(f, visitor, room, { text: "I have to leave soon.", thread: root }),
    );
    expect(await fateOf(reply(latest))).toBe("waits");
    expect(
      await f.admin`select id from private.pending_answers where workspace_id=${f.ws}`,
    ).toHaveLength(1);
  }));
