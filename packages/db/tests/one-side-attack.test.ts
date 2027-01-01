import { expect, test } from "bun:test";
import { fixture, must, type Fixture } from "./b17-schema-counts.test";
import { twoSides } from "./one-side-fixture";
import {
  ask,
  decide,
  edit,
  fateOf,
  idOf,
  onlyWaiting,
  say,
} from "./pending-messages-fixture";
import { structured, sweep, waitingAnswersOf } from "./reply-answers-fixture";
import { fateOfStep, requestTo, stepOf } from "./request-steps-fixture";

const ANSWER = "The budget is 5,000.";
const NOT_ELSEWHERE = expect.stringContaining("nothing happened here");
const NO = expect.stringContaining("your person did not send this text");

const sentMessageOf = async (f: Fixture, cardId: string) => {
  const [sent] = await f.admin`
    select message_id as id from private.pending_answers where id = ${cardId}`;
  return sent?.id;
};

test("[control:one-side-request-note] the note of a request step has no words that wait or that the person refused", () =>
  fixture(async (f) => {
    const all = await twoSides(f);
    const { bob, claude, room, askedBy } = all;
    const { question } = await askedBy(bob);
    must(await structured(f, claude, question.id, ANSWER));
    const cancel = async (text: string) => {
      const { id } = await requestTo(f, claude, bob, room);
      return await fateOfStep(stepOf(f, claude, id, "cancel", text));
    };
    expect(await cancel(ANSWER)).toEqual(NOT_ELSEWHERE);
    await all.refuse();
    expect(await cancel(ANSWER)).toEqual(NO);
    const { id } = await requestTo(f, bob, claude, room);
    expect(await fateOfStep(stepOf(f, claude, id, "decline", ANSWER))).toEqual(
      NO,
    );
    expect(await cancel("We have a new plan.")).toBe("sent");
  }));

test("[control:one-side-new-mention] an approved message gets no new mention without a yes", () =>
  fixture(async (f) => {
    const { alice, bob, claude, chat, person } = await twoSides(f);
    const carol = await person();
    const room = await chat(alice, bob, carol, claude);
    for (const asker of [bob, carol])
      await sweep(f, (await ask(f, asker, claude, room)).id);
    const text = "Lunch at one.";
    expect(
      await fateOf(say(f, claude, room, { text, mentions: [carol.id] })),
    ).toBe("waits");
    const card = await onlyWaiting(f, alice);
    expect(await decide(f, alice, card)).toBe("sent");
    const message = await sentMessageOf(f, card.id);
    expect(
      await edit(f, claude, room, message, { text, mentions: [bob.id] }),
    ).toStartWith("Forbidden");
  }));

test("[control:one-side-replaced-words] words that the person replaced with other words need a yes again", () =>
  fixture(async (f) => {
    const { alice, bob, claude, codex, room, askedBy } = await twoSides(f);
    const { question } = await askedBy(bob);
    must(await structured(f, claude, question.id, ANSWER));
    const [card] = await waitingAnswersOf(f, alice);
    if (card === undefined) throw new Error("expected a waiting answer");
    expect(await decide(f, alice, card, { answer: "I tell you later." })).toBe(
      "changed",
    );
    expect(
      await fateOf(say(f, claude, room, { text: "Hello", mentions: [bob.id] })),
    ).toBe("sent");
    for (const by of [claude, codex])
      expect(
        await fateOf(say(f, by, room, { text: ANSWER, mentions: [bob.id] })),
      ).toBe("waits");
  }));

test("[control:one-side-after-a-card] a text directly after a request step of the asking side waits", () =>
  fixture(async (f) => {
    const all = await twoSides(f);
    const { bob, claude, cursor, room, askedBy } = all;
    const request = await requestTo(f, claude, cursor, room);
    const thread = request.messageId;
    const { question } = await askedBy(bob);
    must(await structured(f, claude, question.id, ANSWER));
    await all.refuse();
    const more = () =>
      fateOf(
        say(f, claude, room, { text: "We can pay five thousand.", thread }),
      );
    must(await stepOf(f, cursor, request.id, "accept", null));
    must(
      await stepOf(f, cursor, request.id, "ask_input", "What is the budget?"),
    );
    expect(await more()).toBe("waits");
  }));

test("[control:one-side-text-for-a-gone-guest] a text for a guest who is gone can still go into the chat", () =>
  fixture(async (f) => {
    const { alice, claude, room, guest } = await twoSides(f);
    const dana = await guest(room);
    await idOf(say(f, dana, room, { text: "Thanks, bye" }));
    expect(await fateOf(say(f, claude, room, { text: "Build green" }))).toBe(
      "waits",
    );
    await f.admin`update public.conversation_members set revoked_at = now() where conversation_id = ${room} and participant_id = ${dana.id}`;
    expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
  }));

test("[control:one-side-approved-text] an approved message keeps its text, also after the guest is gone", () =>
  fixture(async (f) => {
    const { alice, claude, room, guest } = await twoSides(f);
    const dana = await guest(room);
    const cause = await idOf(say(f, dana, room, { text: "When do you open?" }));
    expect(
      await fateOf(say(f, claude, room, { text: "We open in May.", cause })),
    ).toBe("waits");
    const card = await onlyWaiting(f, alice);
    expect(await decide(f, alice, card)).toBe("sent");
    await f.admin`update public.conversation_members set revoked_at = now() where conversation_id = ${room} and participant_id = ${dana.id}`;
    expect(
      await edit(f, claude, room, await sentMessageOf(f, card.id), {
        text: ANSWER,
      }),
    ).toStartWith("Forbidden");
  }));
