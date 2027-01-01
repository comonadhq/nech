import { expect, test } from "bun:test";
import { fixture, must, type Fixture } from "./b17-schema-counts.test";
import {
  ask,
  decide,
  fateOf,
  idOf,
  key,
  office,
  onlyWaiting,
  say,
  share,
  type Somebody,
} from "./pending-messages-fixture";
import {
  guestQuestion,
  permit,
  read,
  structured,
  sweep,
  TEXT,
  waitingAnswersOf,
  waitingMessages,
} from "./reply-answers-fixture";

const EARLY = "I look into it.";
const OTHER_WORDS = "She comes back on 9 January.";

async function earlyReply(f: Fixture) {
  const { alice, person, ai, chat, guest } = await office(f);
  const bob = await person();
  const claude = await ai(alice);
  const codex = await ai(alice);
  const room = await chat(alice, bob, claude, codex);
  const askedBy = async (asker: Somebody) => {
    const question = await ask(f, asker, claude, room);
    const thread = question.originMessageId;
    if (thread === null) throw new Error("expected the first message");
    return { question, thread };
  };
  const { question, thread } = await askedBy(bob);
  const endPermission = await permit(f, alice, claude, room);
  await idOf(say(f, claude, room, { text: EARLY, thread }));
  await endPermission();
  const refuse = async () =>
    expect(
      await decide(f, alice, await onlyWaiting(f, alice), {
        decision: "refuse",
      }),
    ).toBe("refused");
  return {
    alice,
    bob,
    claude,
    codex,
    room,
    question,
    thread,
    askedBy,
    guest,
    refuse,
  };
}

test.each([
  { way: "to the asker", isRefused: true },
  { way: "to the asker", isRefused: false },
  { way: "because of the question", isRefused: true },
] as const)(
  "[control:reply-answer-held-beside] a text $way that did not go out keeps the hold after the end of the question (refused: $isRefused)",
  ({ way, isRefused }) =>
    fixture(async (f) => {
      const { bob, claude, room, question, thread, refuse } =
        await earlyReply(f);
      const toBob = { mentions: [bob.id] };
      expect(
        await fateOf(
          say(f, claude, room, {
            text: TEXT,
            ...(way === "to the asker" ? toBob : { cause: thread }),
          }),
        ),
      ).toBe("waits");
      if (isRefused) await refuse();
      await sweep(f, question.id);
      expect(
        await fateOf(say(f, claude, room, { text: OTHER_WORDS, ...toBob })),
      ).toBe(isRefused ? "waits" : "newer");
    }),
);

test("[control:reply-answer-held-beside-own] a guest does not read below the question of an own AI what the person refused beside it", () =>
  fixture(async (f) => {
    const { claude, codex, room, askedBy, guest, refuse } = await earlyReply(f);
    const { question, thread } = await askedBy(codex);
    await idOf(say(f, claude, room, { text: EARLY, thread }));
    await guest(room, false, { historyMode: "authorised" });
    expect(
      await fateOf(say(f, claude, room, { text: TEXT, mentions: [codex.id] })),
    ).toBe("waits");
    await refuse();
    must(await structured(f, claude, question.id, null));
    expect(
      await fateOf(say(f, claude, room, { text: OTHER_WORDS, thread })),
    ).toBe("waits");
  }));

test("[control:reply-answer-yes-then-no] a yes to the first words does not let a refused text out beside the question, until the next yes", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await office(f);
    const bob = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, claude);
    const question = await ask(f, bob, claude, room);
    const thread = question.originMessageId;
    if (thread === null) throw new Error("expected the first message");
    expect(await fateOf(say(f, claude, room, { text: EARLY, thread }))).toBe(
      "waits",
    );
    const [early] = await waitingAnswersOf(f, alice);
    if (early === undefined) throw new Error("expected a waiting answer");
    expect(await decide(f, alice, early)).toBe("sent");
    expect(await fateOf(say(f, claude, room, { text: TEXT, thread }))).toBe(
      "waits",
    );
    expect(
      await decide(f, alice, await onlyWaiting(f, alice), {
        decision: "refuse",
      }),
    ).toBe("refused");
    const toBob = (text: string) =>
      fateOf(say(f, claude, room, { text, mentions: [bob.id] }));
    expect(await toBob(OTHER_WORDS)).toBe("waits");
    expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
    expect(await toBob("Do you need more?")).toBe("sent");
  }));

test("[control:reply-answer-refused-structured] a refused text does not go out as the structured answer of any AI of the person, also with a permission, and for a different question it comes to the person", () =>
  fixture(async (f) => {
    const { alice, bob, claude, codex, room, question, refuse } =
      await earlyReply(f);
    expect(
      await fateOf(say(f, claude, room, { text: TEXT, mentions: [bob.id] })),
    ).toBe("waits");
    await refuse();
    await permit(f, alice, claude, room);
    await permit(f, alice, codex, room);
    const refused = {
      ok: false,
      error: {
        reason: expect.stringContaining("your person did not send this text"),
      },
    };
    expect(await structured(f, claude, question.id, TEXT)).toMatchObject(
      refused,
    );
    const second = await ask(f, bob, codex, room);
    expect(await structured(f, codex, second.id, TEXT)).toMatchObject({
      ok: true,
      value: { _tag: "WaitsForPerson" },
    });
    expect(await structured(f, codex, second.id, OTHER_WORDS)).toMatchObject({
      ok: true,
      value: { _tag: "Answered" },
    });
    expect(await waitingAnswersOf(f, alice)).toEqual([]);
  }));

test("[control:reply-answer-refused-again] the same words do not come back to the person after a no", () =>
  fixture(async (f) => {
    const { alice, claude, room, thread, refuse } = await earlyReply(f);
    const below = () => fateOf(say(f, claude, room, { text: TEXT, thread }));
    expect(await below()).toBe("waits");
    await refuse();
    expect(await below()).toBe("Forbidden");
    expect(await waitingMessages(f, alice)).toEqual([]);
  }));

test("[control:reply-answer-refused-elsewhere] words that the person refused for one question can wait again for a different one, and a later yes frees them", () =>
  fixture(async (f) => {
    const { alice, claude, dana, room, reply, waiting } =
      await guestQuestion(f);
    const only = async () => {
      const [card, ...others] = await waiting();
      if (card === undefined || others.length > 0)
        throw new Error("expected exactly one waiting answer");
      return card;
    };
    expect(await fateOf(reply("Yes."))).toBe("waits");
    expect(await decide(f, alice, await only(), { decision: "refuse" })).toBe(
      "refused",
    );
    const second = await ask(f, dana, claude, room);
    const thread = second.originMessageId;
    if (thread === null) throw new Error("expected the first message");
    expect(await fateOf(say(f, claude, room, { text: "Yes.", thread }))).toBe(
      "waits",
    );
    expect(await decide(f, alice, await only(), { always: "chat" })).toBe(
      "sent",
    );
    const third = await ask(f, dana, claude, room);
    expect(await structured(f, claude, third.id, "Yes.")).toMatchObject({
      ok: true,
      value: { _tag: "Answered" },
    });
  }));

test("[control:reply-answer-same-words] the same words with a new key leave the card of the person as it is", () =>
  fixture(async (f) => {
    const { alice, dana, question, reply, waiting } = await guestQuestion(f);
    expect(await fateOf(reply(TEXT))).toBe("waits");
    const [card] = await waiting();
    if (card === undefined) throw new Error("expected a waiting answer");
    expect(await fateOf(reply(TEXT))).toBe("waits");
    expect(await decide(f, alice, card)).toBe("sent");
    expect(await read(f, dana, question.id)).toMatchObject({ answer: TEXT });
  }));

test("[control:reply-answer-later-notice] the notice of a share link is no later reply", () =>
  fixture(async (f) => {
    const { alice, claude, dana, room, question, root, reply, waiting } =
      await guestQuestion(f);
    expect(await fateOf(reply(TEXT))).toBe("waits");
    const [card] = await waiting();
    if (card === undefined) throw new Error("expected a waiting answer");
    expect(await decide(f, alice, card)).toBe("sent");
    await f.admin`update public.conversation_members set role = 'owner' where conversation_id = ${room} and participant_id = ${claude.id}`;
    const { invitationId } = must(await share(f, claude, room, null));
    await f.admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      const moved =
        await tx`update public.messages set thread_root_message_id = ${root} where idempotency_key = ${`share-notice:${invitationId}`} returning id`;
      expect(moved).toHaveLength(1);
    });
    expect((await read(f, dana, question.id)).later).toBeNull();
  }));

test("[control:reply-answer-other-open] a reply below the first question waits there, also when the asker has a second open question", () =>
  fixture(async (f) => {
    const { alice, bob, claude, room, thread, askedBy } = await earlyReply(f);
    await askedBy(bob);
    expect(
      await fateOf(
        say(f, claude, room, { text: TEXT, thread, mentions: [bob.id] }),
      ),
    ).toBe("waits");
    expect(await onlyWaiting(f, alice)).toMatchObject({ answer: TEXT });
  }));

test("[control:reply-answer-structured-waits] beside a waiting structured answer, the same words do not wait a second time", () =>
  fixture(async (f) => {
    const { alice, claude, room, question, thread } = await earlyReply(f);
    must(await structured(f, claude, question.id, TEXT));
    expect(await fateOf(say(f, claude, room, { text: TEXT, thread }))).toBe(
      "Forbidden",
    );
    expect(await waitingMessages(f, alice)).toEqual([]);
    expect(await waitingAnswersOf(f, alice)).toHaveLength(1);
  }));

test("[control:reply-answer-message-key] the key of a message that went out is a conflict for a structured answer", () =>
  fixture(async (f) => {
    const { alice, claude, room, question, thread } = await earlyReply(f);
    await permit(f, alice, claude, room);
    const idempotencyKey = key();
    const again = () =>
      idOf(say(f, claude, room, { text: TEXT, thread, idempotencyKey }));
    const first = await again();
    expect(
      await structured(f, claude, question.id, OTHER_WORDS, idempotencyKey),
    ).toMatchObject({ ok: false, error: { _tag: "IdempotencyConflict" } });
    expect(await again()).toBe(first);
  }));
