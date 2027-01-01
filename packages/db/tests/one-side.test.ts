import { expect, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import type { MessageId } from "@nech/auth";
import {
  askKnowledge,
  createHandoffInTx,
  createRequest,
  requestApprovalInTx,
  withApprovalTransaction,
  withRlsTransaction,
} from "@nech/db";
import { fixture, must, type Fixture } from "./b17-schema-counts.test";
import { storeFile } from "./message-files-fixture";
import { goBack, twoSides } from "./one-side-fixture";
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

const ANSWER = "The budget is 5,000.";
const OTHER_WORDS = "We can pay five thousand.";
const NEWS = "Any news?";

test("[control:one-side-everyday] while a question of a colleague is open, and also while its answer waits, a report goes out at once", () =>
  fixture(async (f) => {
    const { alice, bob, claude, codex, room, askedBy, chat } =
      await twoSides(f);
    const other = await chat(alice, bob, claude, codex);
    const task = await idOf(say(f, claude, room, { text: "Plan of the day" }));
    const { question } = await askedBy(bob);
    const reports = async () => {
      const fates: string[] = [];
      for (const by of [claude, codex])
        for (const [chatId, thread] of [
          [room, undefined],
          [room, task],
          [other, undefined],
        ] as const)
          fates.push(
            await fateOf(
              say(f, by, chatId, {
                text: "Build green",
                ...(thread === undefined ? {} : { thread }),
              }),
            ),
          );
      return new Set(fates);
    };
    expect(await reports()).toEqual(new Set(["sent"]));
    await idOf(say(f, bob, room, { text: "Good morning" }));
    must(await structured(f, claude, question.id, ANSWER));
    expect(await reports()).toEqual(new Set(["sent"]));
  }));

test.each(["claude", "codex"] as const)(
  "[control:one-side-one-no] after a no, %s brings nothing to the side of the asker, also with other words",
  (name) =>
    fixture(async (f) => {
      const all = await twoSides(f);
      const { alice, bob, claude, cursor, room, askedBy, refuse } = all;
      const { question, thread } = await askedBy(cursor);
      const news = await idOf(say(f, bob, room, { text: NEWS }));
      must(await structured(f, claude, question.id, ANSWER));
      await refuse();
      for (const place of [
        { thread },
        { cause: thread },
        { mentions: [cursor.id] },
        { mentions: [bob.id] },
        { thread: news },
        { cause: news },
      ]) {
        expect([
          place,
          await fateOf(
            say(f, all[name], room, { text: OTHER_WORDS, ...place }),
          ),
        ]).toEqual([place, "waits"]);
        await f.admin`delete from private.pending_answers where workspace_id = ${f.ws} and status = 'waiting'`;
      }
      expect(await waitingMessages(f, alice)).toEqual([]);
    }),
);

test("[control:one-side-away] an asker who is away for a moment counts, and the person can still say yes", () =>
  fixture(async (f) => {
    const { alice, bob, claude, room, askedBy, refuse } = await twoSides(f);
    const { question, thread } = await askedBy(bob);
    must(await structured(f, claude, question.id, ANSWER));
    await refuse();
    await f.admin`update public.conversation_members set revoked_at = now() where conversation_id = ${room} and participant_id = ${bob.id}`;
    expect(
      await fateOf(say(f, claude, room, { text: OTHER_WORDS, thread })),
    ).toBe("waits");
    expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
  }));

test.each([
  { hours: 7 * 24 - 1, fate: "waits" },
  { hours: 7 * 24 + 1, fate: "sent" },
] as const)(
  "[control:one-side-seven-days] $hours hours after a question with no answer, a text to its asker: $fate",
  ({ hours, fate }) =>
    fixture(async (f) => {
      const { bob, claude, room, askedBy } = await twoSides(f);
      const { question } = await askedBy(bob);
      await sweep(f, question.id);
      await goBack(f, hours);
      expect(
        await fateOf(
          say(f, claude, room, { text: OTHER_WORDS, mentions: [bob.id] }),
        ),
      ).toBe(fate);
    }),
);

test.each([
  { hours: 7 * 24 - 1, fate: "Forbidden" },
  { hours: 7 * 24 + 1, fate: "sent" },
] as const)(
  "[control:one-side-no-seven-days] $hours hours after a no, the same words in the chat: $fate",
  ({ hours, fate }) =>
    fixture(async (f) => {
      const { bob, claude, codex, room, askedBy, refuse } = await twoSides(f);
      const { question } = await askedBy(bob);
      must(await structured(f, claude, question.id, ANSWER));
      await refuse();
      await goBack(f, hours);
      expect(await fateOf(say(f, codex, room, { text: ANSWER }))).toBe(fate);
    }),
);

test("[control:one-side-person] a person answers with the words that they refused for their AI", () =>
  fixture(async (f) => {
    const { alice, bob, claude, room, askedBy, refuse } = await twoSides(f);
    const { question } = await askedBy(bob);
    must(await structured(f, claude, question.id, "Yes."));
    await refuse();
    const toAlice = await ask(f, bob, alice, room);
    expect(await structured(f, alice, toAlice.id, "Yes.")).toMatchObject({
      ok: true,
      value: { _tag: "Answered" },
    });
  }));

test("[control:one-side-both-read] one yes to a text for two colleagues ends the hold of both", () =>
  fixture(async (f) => {
    const { alice, bob, claude, chat, person } = await twoSides(f);
    const carol = await person();
    const room = await chat(alice, bob, carol, claude);
    for (const asker of [bob, carol])
      await sweep(f, (await ask(f, asker, claude, room)).id);
    const toBoth = (text: string) =>
      fateOf(say(f, claude, room, { text, mentions: [bob.id, carol.id] }));
    expect(await toBoth("The plan is ready.")).toBe("waits");
    expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
    expect(await toBoth("The plan has two parts.")).toBe("sent");
  }));

test("[control:one-side-second-key] a second key of the same words does not bring them back after a newer text", () =>
  fixture(async (f) => {
    const { alice, bob, claude, room, askedBy } = await twoSides(f);
    const { thread } = await askedBy(bob);
    const second = key();
    const early = { text: "I look into it.", thread };
    expect(await fateOf(say(f, claude, room, early))).toBe("waits");
    const again = () =>
      fateOf(say(f, claude, room, { ...early, idempotencyKey: second }));
    expect(await again()).toBe("waits");
    expect(await fateOf(say(f, claude, room, { text: ANSWER, thread }))).toBe(
      "waits",
    );
    expect(await again()).toBe("waits");
    expect(await waitingAnswersOf(f, alice)).toMatchObject([
      { answer: ANSWER },
    ]);
  }));

test("[control:one-side-own-ai] an AI answers a normal message of its own second AI at once, also while its question is open and a guest reads", () =>
  fixture(async (f) => {
    const { claude, codex, room, askedBy, guest } = await twoSides(f);
    await guest(room);
    await askedBy(codex);
    const news = await idOf(say(f, codex, room, { text: "Tests are green" }));
    expect(
      await fateOf(
        say(f, claude, room, { text: "Good", thread: news, cause: news }),
      ),
    ).toBe("sent");
  }));

test("[control:one-side-own-thread] an AI writes below its own question at once, and it can edit this text", () =>
  fixture(async (f) => {
    const { claude, codex, room, askedBy } = await twoSides(f);
    const { thread } = await askedBy(codex);
    const more = await idOf(say(f, codex, room, { text: NEWS, thread }));
    expect(await edit(f, codex, room, more, { text: "It is urgent." })).toBe(
      "edited",
    );
    expect(
      await fateOf(say(f, claude, room, { text: "I look into it.", thread })),
    ).toBe("sent");
  }));

test("[control:one-side-two-questions] a text below one question waits when a second open question is its cause and a guest reads it", () =>
  fixture(async (f) => {
    const { alice, bob, claude, codex, room, askedBy, guest } =
      await twoSides(f);
    await guest(room);
    const { thread: cause } = await askedBy(codex);
    const { originMessageId } = await ask(f, bob, alice, room);
    if (originMessageId === null) throw new Error("expected the first message");
    expect(
      await fateOf(
        say(f, claude, room, { text: ANSWER, thread: originMessageId, cause }),
      ),
    ).toBe("waits");
  }));

async function placesOfWords(
  f: Fixture,
  by: Somebody,
  room: Awaited<ReturnType<typeof twoSides>>["room"],
  alice: Somebody,
  own: MessageId,
  words: string,
) {
  const fateOfCard = (
    result:
      | { readonly ok: true }
      | { readonly ok: false; readonly error: { readonly reason: string } },
  ) => (result.ok ? "sent" : result.error.reason);
  const request = (body: string) =>
    createRequest(f.db, by.principal, {
      conversationId: room,
      assigneeParticipantId: alice.id,
      title: "Look at this",
      body,
      input: {},
      requiresReview: false,
      expiresInSeconds: 3600,
      threadRootMessageId: null,
      causationMessageId: null,
      idempotencyKey: key(),
    });
  const task = must(await request("Write the plan")).request.id;
  const reasonOf = async (sent: ReturnType<typeof say>) => {
    const result = await sent;
    if (!result.ok) return result.error.reason;
    return result.value.waitsForPerson === true ? "waits" : "sent";
  };
  return {
    "a new message": await reasonOf(say(f, by, room, { text: words })),
    "a thread": await reasonOf(say(f, by, room, { text: words, thread: own })),
    "an edit": await edit(f, by, room, own, { text: words }),
    "a question": fateOfCard(
      await askKnowledge(f.db, by.principal, {
        conversationId: room,
        recipientParticipantId: alice.id,
        question: words,
        purpose: "Plan the year",
        domains: [],
        sourcesRequested: false,
        followUpAllowed: true,
        persistencePreference: "none",
        expiresInSeconds: 3600,
        idempotencyKey: key(),
      }),
    ),
    "a request": fateOfCard(await request(words)),
    "a handoff": fateOfCard(
      await withRlsTransaction(f.db, by.principal, (tx) =>
        createHandoffInTx(tx, by.principal, {
          conversationId: room,
          recipientParticipantId: alice.id,
          requestId: null,
          title: words,
          objective: "Plan the year",
          summary: "The plan",
          expectedResult: "A plan",
          decisions: [],
          constraints: [],
          openQuestions: [],
          citations: [],
          items: [],
          idempotencyKey: key(),
        }),
      ),
    ),
    "an approval": fateOfCard(
      await withApprovalTransaction(f.db, by.principal, (tx) =>
        requestApprovalInTx(tx, {
          action: "publish",
          parametersSha256: createHash("sha256").update("{}").digest("hex"),
          parameters: {},
          conversationId: room,
          requiredApproverParticipantId: alice.id,
          requestId: task,
          reason: words,
          consequences: "Public release",
          idempotencyKey: randomUUID(),
          expiresInSeconds: null,
        }),
      ),
    ),
  };
}

test.each(["claude", "codex"] as const)(
  "[control:waiting-words] the words of a waiting answer go out in no other place of the chat without a yes, from %s, and a space or a line break makes no difference",
  (name) =>
    fixture(async (f) => {
      const all = await twoSides(f);
      const { alice, bob, claude, room, askedBy, chat } = all;
      const by = all[name];
      const own = await idOf(say(f, by, room, { text: "Plan of the day" }));
      const { question } = await askedBy(bob);
      must(await structured(f, claude, question.id, ANSWER));
      const fates = await placesOfWords(
        f,
        by,
        room,
        alice,
        own,
        "The budget \n is  5,000. ",
      );
      const stopped = expect.stringContaining("nothing happened here");
      const wait = expect.stringContaining(
        "Do not write them in a different place.",
      );
      expect(fates).toEqual({
        "a new message": "waits",
        "a thread": "waits",
        "an edit": wait,
        "a question": stopped,
        "a request": stopped,
        "a handoff": stopped,
        "an approval": stopped,
      });
      const other = await chat(alice, bob, claude, all.codex);
      expect(await fateOf(say(f, by, other, { text: ANSWER }))).toBe("sent");
    }),
);

test("[control:refused-words] refused words go out in no place of the chat", () =>
  fixture(async (f) => {
    const { alice, bob, claude, codex, room, askedBy, refuse } =
      await twoSides(f);
    const own = await idOf(say(f, codex, room, { text: "Plan of the day" }));
    const { question } = await askedBy(bob);
    must(await structured(f, claude, question.id, ANSWER));
    await refuse();
    await permit(f, alice, codex, room);
    const fates = await placesOfWords(f, codex, room, alice, own, ANSWER);
    const no = expect.stringContaining("your person did not send this text");
    expect(fates).toEqual({
      "a new message": no,
      "a thread": no,
      "an edit": no,
      "a question": no,
      "a request": no,
      "a handoff": no,
      "an approval": no,
    });
  }));

test("[control:same-file] a refused file does not come back from the second AI, a different file can wait, and a waiting file goes out in no second message", () =>
  fixture(async (f) => {
    const { alice, claude, codex, room, guest } = await twoSides(f);
    const dana = await guest(room);
    const [first, second] = [
      await storeFile(f, alice, room),
      await storeFile(f, alice, room),
    ];
    const sendOnly = (
      by: Somebody,
      file: typeof first,
      mentions: readonly Somebody[] = [],
    ) =>
      fateOf(
        say(f, by, room, {
          text: null,
          files: [file.version],
          mentions: mentions.map(({ id }) => id),
        }),
      );
    expect(await sendOnly(claude, first, [dana])).toBe("waits");
    expect(
      await decide(f, alice, await onlyWaiting(f, alice), {
        decision: "refuse",
      }),
    ).toBe("refused");
    expect(await sendOnly(codex, first)).toBe("Forbidden");
    expect(await sendOnly(codex, second, [dana])).toBe("waits");
    expect(await sendOnly(claude, second)).toBe("waits");
    const [row] = await f.admin<{ readonly count: number }[]>`
      select count(*)::int as count from public.messages
       where conversation_id = ${room} and kind = 'message' and sender_participant_id = any(${[claude.id, codex.id]})`;
    expect(row?.count).toBe(0);
  }));
