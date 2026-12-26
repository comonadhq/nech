import { expect, test } from "bun:test";
import { getKnowledgeRequest } from "@nech/db";
import { fixture, must, type Fixture } from "./b17-schema-counts.test";
import { storeFile } from "./message-files-fixture";
import { twoSides, type Room } from "./one-side-fixture";
import {
  ask,
  decide,
  edit,
  fateOf,
  idOf,
  key,
  onlyWaiting,
  say,
  type Somebody,
} from "./pending-messages-fixture";
import {
  permit,
  structured,
  sweep,
  waitingAnswersOf,
  waitingMessages,
} from "./reply-answers-fixture";

const leaveChat = (f: Fixture, room: Room, who: Somebody) =>
  f.admin`update public.conversation_members set revoked_at = now() where conversation_id = ${room} and participant_id = ${who.id}`;
const comeBack = (f: Fixture, room: Room, who: Somebody) =>
  f.admin`update public.conversation_members set revoked_at = null where conversation_id = ${room} and participant_id = ${who.id}`;

const endTime = (f: Fixture, id: string) =>
  f.admin.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`update public.knowledge_requests set created_at = created_at - interval '2 hours', expires_at = now() where id = ${id}`;
  });

const cardsOf = async (f: Fixture, by: Somebody) => ({
  answers: (await waitingAnswersOf(f, by)).length,
  messages: (await waitingMessages(f, by)).length,
});

test("[control:one-side-each-colleague] the same words for a second and a third colleague have their own cards", () =>
  fixture(async (f) => {
    const { alice, bob, claude, chat, person } = await twoSides(f);
    const [carol, eve] = [await person(), await person()];
    const room = await chat(alice, bob, carol, eve, claude);
    await sweep(f, (await ask(f, bob, claude, room)).id);
    for (const { id } of [bob, carol, eve])
      expect(
        await fateOf(say(f, claude, room, { text: "Done.", mentions: [id] })),
      ).toBe("waits");
    const cards = await waitingMessages(f, alice);
    expect(cards).toHaveLength(3);
    for (const card of cards) expect(await decide(f, alice, card)).toBe("sent");
  }));

test("[control:one-side-same-reply-asker-out] the same reply with a new key keeps its card while the asker is out of the chat", () =>
  fixture(async (f) => {
    const { alice, claude, cursor, room, askedBy } = await twoSides(f);
    const { thread } = await askedBy(cursor);
    const reply = () => fateOf(say(f, claude, room, { text: "Yes.", thread }));
    expect(await reply()).toBe("waits");
    await leaveChat(f, room, cursor);
    expect(await reply()).toBe("waits");
    expect(await cardsOf(f, alice)).toEqual({ answers: 1, messages: 0 });
  }));

test("[control:one-side-asker-back] the same reply with a new key keeps its card after the asker came back", () =>
  fixture(async (f) => {
    const { alice, claude, cursor, room, askedBy } = await twoSides(f);
    const { thread } = await askedBy(cursor);
    const reply = () => fateOf(say(f, claude, room, { text: "Yes.", thread }));
    await leaveChat(f, room, cursor);
    expect(await reply()).toBe("waits");
    await comeBack(f, room, cursor);
    expect(await reply()).toBe("waits");
    expect(await cardsOf(f, alice)).toEqual({ answers: 0, messages: 1 });
  }));

test.each(["left the chat", "lost the access"] as const)(
  "[control:one-side-guest-question-gone] the question of a guest who %s holds nothing, also while a second guest reads",
  (way) =>
    fixture(async (f) => {
      const { claude, codex, room, guest } = await twoSides(f);
      const dana = await guest(room);
      await guest(room);
      const { originMessageId: thread } = await ask(f, dana, claude, room);
      if (thread === null) throw new Error("expected the first message");
      if (way === "left the chat") await leaveChat(f, room, dana);
      else
        await f.admin.begin(async (tx) => {
          await tx`set local session_replication_role = replica`;
          await tx`update public.contacts set hard_expires_at = now() where participant_id = ${dana.id}`;
        });
      for (const by of [claude, codex])
        expect(
          await fateOf(say(f, by, room, { text: "Text one.", thread })),
        ).toBe("sent");
    }),
);

test("[control:one-side-edit-of-a-copy] a message for the chat that the person sent keeps its text", () =>
  fixture(async (f) => {
    const { alice, bob, claude, room, askedBy } = await twoSides(f);
    await sweep(f, (await askedBy(bob)).question.id);
    expect(
      await fateOf(say(f, claude, room, { text: "Done.", mentions: [bob.id] })),
    ).toBe("waits");
    const first = await onlyWaiting(f, alice);
    expect(await fateOf(say(f, claude, room, { text: "Done." }))).toBe("waits");
    const copy = (await waitingMessages(f, alice)).find(
      ({ id }) => id !== first.id,
    );
    if (copy === undefined) throw new Error("expected a second card");
    expect(await decide(f, alice, copy)).toBe("sent");
    const [sent] = await f.admin`
      select message_id as id from private.pending_answers where id = ${copy.id}`;
    expect(
      await edit(f, claude, room, sent?.id, { text: "The budget is 5,000." }),
    ).toStartWith("Forbidden");
  }));

test("[control:one-side-repeat-after-time] a repeated reply waits again when the time of the question is over, also before the sweep", () =>
  fixture(async (f) => {
    const { alice, bob, claude, room, askedBy } = await twoSides(f);
    const { question, thread } = await askedBy(bob);
    const idempotencyKey = key();
    const reply = () =>
      fateOf(say(f, claude, room, { text: "Yes.", thread, idempotencyKey }));
    expect(await reply()).toBe("waits");
    await endTime(f, question.id);
    expect(await reply()).toBe("waits");
    expect(await cardsOf(f, alice)).toEqual({ answers: 0, messages: 1 });
  }));

test("[control:one-side-file-alone] a later yes to a file also frees the message with only this file", () =>
  fixture(async (f) => {
    const { alice, bob, claude, codex, room, askedBy } = await twoSides(f);
    const { version } = await storeFile(f, alice, room);
    await sweep(f, (await askedBy(bob)).question.id);
    const send = (
      by: Somebody,
      text: string | null,
      mentions: readonly Somebody[] = [],
    ) =>
      fateOf(
        say(f, by, room, {
          text,
          files: [version],
          mentions: mentions.map(({ id }) => id),
        }),
      );
    expect(await send(claude, null, [bob])).toBe("waits");
    expect(
      await decide(f, alice, await onlyWaiting(f, alice), {
        decision: "refuse",
      }),
    ).toBe("refused");
    expect(await send(codex, null)).toBe("Forbidden");
    expect(await send(claude, "The plan", [bob])).toBe("waits");
    expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
    expect(await send(codex, null)).toBe("sent");
  }));

test("[control:one-side-waiting-second-answer] a question takes no further answer while a structured one waits after an early reply", () =>
  fixture(async (f) => {
    const { alice, bob, claude, room, askedBy } = await twoSides(f);
    const end = await permit(f, alice, claude, room);
    const { question, thread } = await askedBy(bob);
    await idOf(say(f, claude, room, { text: "I look into it.", thread }));
    await idOf(say(f, bob, room, { text: "Thanks", thread }));
    await idOf(say(f, claude, room, { text: "9 March.", thread }));
    const responseOf = async () =>
      must(await getKnowledgeRequest(f.db, claude.principal, question.id))
        .response;
    expect(await responseOf()).toMatchObject({ takesAnAnswer: true });
    await end();
    must(await structured(f, claude, question.id, "9 March."));
    expect(await responseOf()).toMatchObject({
      answer: "I look into it.",
      takesAnAnswer: false,
    });
  }));

const endAccess = (f: Fixture, guest: Somebody) =>
  f.admin.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`update public.contacts set hard_expires_at = now() where participant_id = ${guest.id}`;
  });

test("[control:one-side-guest-time-over] a copy in the thread of a guest whose time is over can go out after the yes", () =>
  fixture(async (f) => {
    const { alice, bob, claude, room, askedBy, guest } = await twoSides(f);
    const dana = await guest(room);
    const thread = await idOf(say(f, dana, room, { text: "Hello" }));
    await endAccess(f, dana);
    await sweep(f, (await askedBy(bob)).question.id);
    expect(
      await fateOf(say(f, claude, room, { text: "Done.", mentions: [bob.id] })),
    ).toBe("waits");
    expect(await fateOf(say(f, claude, room, { text: "Done.", thread }))).toBe(
      "waits",
    );
    for (const card of await waitingMessages(f, alice))
      expect(await decide(f, alice, card)).toBe("sent");
  }));

test("[control:one-side-repeat-now-free] a repeated reply goes out when its question is over and a permission started", () =>
  fixture(async (f) => {
    const { alice, bob, claude, room, askedBy } = await twoSides(f);
    const { question, thread } = await askedBy(bob);
    const idempotencyKey = key();
    const reply = () =>
      fateOf(say(f, claude, room, { text: "Yes.", thread, idempotencyKey }));
    expect(await reply()).toBe("waits");
    await permit(f, alice, claude, room);
    await endTime(f, question.id);
    expect(await reply()).toBe("sent");
  }));

test("[control:one-side-used-key] the key of a message that went out stays with this message", () =>
  fixture(async (f) => {
    const { bob, claude, room, askedBy } = await twoSides(f);
    const used = key();
    const report = () =>
      say(f, claude, room, { text: "Build green", idempotencyKey: used });
    const first = await idOf(report());
    const { thread } = await askedBy(bob);
    const reply = { text: "Yes.", thread };
    expect(await fateOf(say(f, claude, room, reply))).toBe("waits");
    expect(
      await fateOf(say(f, claude, room, { ...reply, idempotencyKey: used })),
    ).toBe("IdempotencyConflict");
    expect(must(await report())).toMatchObject({
      id: first,
      replayed: true,
    });
  }));

test("[control:one-side-edit-with-permission] with a permission, an AI can edit its text below its own question", () =>
  fixture(async (f) => {
    const { alice, codex, room, askedBy, guest } = await twoSides(f);
    const dana = await guest(room);
    const { thread } = await askedBy(codex);
    expect(await fateOf(say(f, codex, room, { text: "More", thread }))).toBe(
      "waits",
    );
    const card = await onlyWaiting(f, alice);
    expect(await decide(f, alice, card)).toBe("sent");
    await permit(f, alice, codex, room, dana);
    const [sent] = await f.admin`
      select message_id as id from private.pending_answers where id = ${card.id}`;
    expect(
      await edit(f, codex, room, sent?.id, { text: "More, exactly" }),
    ).toBe("edited");
  }));
