import { expect, test } from "bun:test";
import { revokeAgentParticipantInTx, withRlsTransaction } from "@nech/db";
import { giveTo } from "./agent-owner-fixture";
import { fixture, must, type Fixture } from "./b17-schema-counts.test";
import { storeFile } from "./message-files-fixture";
import { endOpenQuestions, twoSides, type Room } from "./one-side-fixture";
import {
  ask,
  decide,
  fateOf,
  idOf,
  key,
  onlyWaiting,
  say,
  type Somebody,
} from "./pending-messages-fixture";
import {
  permit,
  read,
  structured,
  sweep,
  waitingAnswersOf,
  waitingMessages,
} from "./reply-answers-fixture";
import { untilBlocked } from "./until-blocked";

const leaveChat = (f: Fixture, room: Room, who: Somebody) =>
  f.admin`update public.conversation_members set revoked_at = now() where conversation_id = ${room} and participant_id = ${who.id}`;

async function yesWaits(f: Fixture) {
  const all = await twoSides(f);
  const { bob, claude, askedBy } = all;
  const { question } = await askedBy(bob);
  must(await structured(f, claude, question.id, "Yes."));
  return all;
}

test("[control:one-side-one-card] the same message with a new key keeps one card, also when it names somebody of the side of the asker", () =>
  fixture(async (f) => {
    const { alice, bob, claude, cursor, room, askedBy } = await twoSides(f);
    await sweep(f, (await askedBy(cursor)).question.id);
    const send = () =>
      fateOf(say(f, claude, room, { text: "Ok.", mentions: [bob.id] }));
    expect([await send(), await send()]).toEqual(["waits", "waits"]);
    expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
  }));

test("[control:one-side-new-words-old-file] a new text with a file that waits has its own card", () =>
  fixture(async (f) => {
    const { alice, bob, claude, room, askedBy } = await twoSides(f);
    const { version } = await storeFile(f, alice, room);
    await sweep(f, (await askedBy(bob)).question.id);
    const send = (text: string, mentions: readonly Somebody[]) =>
      fateOf(
        say(f, claude, room, {
          text,
          files: [version],
          mentions: mentions.map(({ id }) => id),
        }),
      );
    expect(await send("The plan", [bob])).toBe("waits");
    expect(await send("Server X fails", [])).toBe("waits");
    const cards = await waitingMessages(f, alice);
    expect(cards.map(({ answer }) => answer).sort()).toEqual([
      "Server X fails",
      "The plan",
    ]);
    for (const card of cards) expect(await decide(f, alice, card)).toBe("sent");
  }));

test("[control:one-side-same-reply] the same reply with a new key leaves the card of the person as it is, also for an own second AI", () =>
  fixture(async (f) => {
    const { alice, claude, codex, room, askedBy } = await yesWaits(f);
    const { question, thread } = await askedBy(codex);
    const send = () => fateOf(say(f, claude, room, { text: "Yes.", thread }));
    const cardOf = async () => {
      const card = (await waitingAnswersOf(f, alice)).find(
        ({ knowledgeRequestId }) => knowledgeRequestId === question.id,
      );
      if (card === undefined) throw new Error("expected a card");
      return card;
    };
    expect(await send()).toBe("waits");
    const card = await cardOf();
    expect(await send()).toBe("waits");
    expect((await cardOf()).id).toBe(card.id);
    expect(await decide(f, alice, card)).toBe("sent");
  }));

test("[control:one-side-guest-gone] the same words in the thread of a guest who left wait, and the person can send them", () =>
  fixture(async (f) => {
    const { alice, bob, claude, codex, room, askedBy, guest } =
      await twoSides(f);
    const dana = await guest(room);
    const thread = await idOf(say(f, dana, room, { text: "Hello" }));
    await leaveChat(f, room, dana);
    await sweep(f, (await askedBy(bob)).question.id);
    expect(
      await fateOf(say(f, claude, room, { text: "Done.", mentions: [bob.id] })),
    ).toBe("waits");
    const first = await onlyWaiting(f, alice);
    expect(await fateOf(say(f, codex, room, { text: "Done.", thread }))).toBe(
      "waits",
    );
    const second = (await waitingMessages(f, alice)).find(
      ({ id }) => id !== first.id,
    );
    if (second === undefined) throw new Error("expected a second card");
    expect(await decide(f, alice, second)).toBe("sent");
  }));

test("[control:one-side-asker-out-same-words] when the asking AI left the chat, a reply with words that wait elsewhere can go out after the yes", () =>
  fixture(async (f) => {
    const { alice, claude, cursor, room, askedBy } = await yesWaits(f);
    const { thread } = await askedBy(cursor);
    await leaveChat(f, room, cursor);
    expect(await fateOf(say(f, claude, room, { text: "Yes.", thread }))).toBe(
      "waits",
    );
    expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
  }));

test("[control:one-side-answer-after-i-look] a short answer after I look into it comes to the person, and after the yes it is the answer", () =>
  fixture(async (f) => {
    const { alice, claude, codex, room, askedBy } = await yesWaits(f);
    const { question, thread } = await askedBy(codex);
    const reply = (text: string) =>
      fateOf(say(f, claude, room, { text, thread }));
    expect(await reply("I look into it.")).toBe("sent");
    expect(await reply("Yes.")).toBe("waits");
    expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
    expect(await read(f, codex, question.id)).toMatchObject({ answer: "Yes." });
  }));

test("[control:one-side-refused-elsewhere-no-right] with no right to answer, words that got a no for one question come to the person for a different one", () =>
  fixture(async (f) => {
    const all = await yesWaits(f);
    const { alice, bob, claude, room, askedBy } = all;
    await all.refuse();
    await f.admin`update private.credentials set scopes = ${["messages:read", "messages:send"]} where participant_id = ${claude.id}`;
    const { thread } = await askedBy(bob);
    const reply = () => fateOf(say(f, claude, room, { text: "Yes.", thread }));
    expect(await reply()).toBe("waits");
    expect(
      await decide(f, alice, await onlyWaiting(f, alice), {
        decision: "refuse",
      }),
    ).toBe("refused");
    expect(await reply()).toBe("Forbidden");
  }));

const holdChat = (f: Fixture, room: Room) => {
  const held = Promise.withResolvers<void>();
  const goOn = Promise.withResolvers<void>();
  const whole = f.admin.begin(async (tx) => {
    await tx`select id from public.conversations where id = ${room} for no key update`;
    held.resolve();
    await goOn.promise;
  });
  whole.catch(held.reject);
  return {
    held: held.promise,
    release: async () => {
      goOn.resolve();
      await whole;
    },
  };
};

const AI_CHANGES = {
  "is removed": async (f: Fixture, by: Somebody, agent: Somebody) => {
    must(
      await withRlsTransaction(f.db, by.principal, (tx) =>
        revokeAgentParticipantInTx(tx, {
          workspaceId: by.principal.workspaceId,
          actorParticipantId: by.id,
          participantId: agent.id,
        }),
      ),
    );
  },
  "gets a new person": async (
    f: Fixture,
    by: Somebody,
    agent: Somebody,
    person: Somebody,
  ) => {
    must(await giveTo(f, by, agent, person));
  },
};

test.each([
  { change: "is removed", kind: "answer" },
  { change: "is removed", kind: "message" },
  { change: "gets a new person", kind: "answer" },
  { change: "gets a new person", kind: "message" },
] as const)(
  "[control:one-side-changed-meanwhile] a waiting $kind leaves no card when its AI $change in the same moment",
  ({ change, kind }) =>
    fixture(async (f) => {
      const { alice, bob, claude, codex, room, askedBy } = await yesWaits(f);
      const { question } = await askedBy(codex);
      const first = holdChat(f, room);
      const second = Promise.withResolvers<ReturnType<typeof holdChat>>();
      try {
        await first.held;
        const writing =
          kind === "answer"
            ? structured(f, claude, question.id, "Yes.", key())
            : say(f, claude, room, { text: "Tomorrow", mentions: [bob.id] });
        await untilBlocked(f);
        const next = holdChat(f, room);
        second.resolve(next);
        await untilBlocked(f, 2);
        const changing = AI_CHANGES[change](f, alice, claude, bob);
        await untilBlocked(f, 3);
        await first.release();
        await next.held;
        await Promise.race([
          changing,
          new Promise((done) => setTimeout(done, 300)),
        ]);
        await next.release();
        await changing;
        await writing;
      } finally {
        await first.release();
        second.resolve(first);
        await (await second.promise).release();
      }
      const [left] = await f.admin`
        select count(*)::int as cards from private.pending_answers where workspace_id = ${f.ws} and status = 'waiting'`;
      expect(left).toEqual({ cards: 0 });
    }),
);

test("[control:one-side-many-replies] with 1,200 questions that have a reply, an AI can still write to three people", () =>
  fixture(async (f) => {
    const { alice, bob, claude, cursor, person, chat } = await twoSides(f);
    const carol = await person();
    const room = await chat(alice, bob, carol, cursor, claude);
    await permit(f, alice, claude, room);
    const thread = await idOf(say(f, alice, room, { text: "Plan" }));
    await idOf(say(f, claude, room, { text: "I look into it.", thread }));
    await ask(f, bob, claude, room);
    await f.admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`
        with copy as materialized (
          select kr, gen_random_uuid() as question, gen_random_uuid() as message, n
            from public.knowledge_requests kr cross join generate_series(1, 1200) n where kr.conversation_id = ${room}
        ), questions as (
          insert into public.knowledge_requests
          select (jsonb_populate_record(kr, jsonb_build_object('id', question, 'origin_message_id', message,
              'create_idempotency_key', question::text))).* from copy
        ), messages as (
          insert into public.messages
          select (jsonb_populate_record(m, jsonb_build_object('id', c.message, 'knowledge_request_id', c.question,
              'sequence', 100000 + c.n, 'idempotency_key', c.message::text,
              'blocks', replace(m.blocks::text, (c.kr).id::text, c.question::text)::jsonb))).*
            from copy c join public.messages m on m.id = (c.kr).origin_message_id
        )
        insert into public.messages
        select (jsonb_populate_record(m, jsonb_build_object('id', gen_random_uuid(), 'thread_root_message_id', c.message,
            'sequence', 200000 + c.n, 'idempotency_key', gen_random_uuid()::text, 'posted_at', now()))).*
          from copy c join public.messages m on m.thread_root_message_id = ${thread}`;
    });
    const fate = await fateOf(
      say(f, claude, room, {
        text: "Hello all",
        mentions: [bob.id, cursor.id, carol.id],
      }),
    );
    await endOpenQuestions(f);
    expect(fate).toBe("sent");
  }));
