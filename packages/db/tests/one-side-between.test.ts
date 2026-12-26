import { expect, test } from "bun:test";
import type { MessageId } from "@nech/auth";
import { fixture, must } from "./b17-schema-counts.test";
import { goBack, twoSides } from "./one-side-fixture";
import {
  ask,
  decide,
  fateOf,
  idOf,
  onlyWaiting,
  say,
  share,
} from "./pending-messages-fixture";
import { structured, waitingAnswersOf } from "./reply-answers-fixture";

const PRICE = "The price is 400 pounds.";

test("[control:one-side-old-notice] the notice of a share link does not stand between a message of the asking side and the next text", () =>
  fixture(async (f) => {
    const { bob, claude, codex, cursor, room } = await twoSides(f);
    const thread = await idOf(say(f, claude, room, { text: "Reports" }));
    await ask(f, cursor, codex, room);
    await idOf(say(f, bob, room, { text: "What is the price?", thread }));
    must(await share(f, claude, room, null, thread));
    await goBack(f, 1);
    for (const by of [claude, codex])
      expect(
        await fateOf(say(f, by, room, { text: `${PRICE} ${by.id}`, thread })),
      ).toBe("waits");
  }));

test("[control:one-side-notice-of-a-third] the notice of a share link of a third side does not stand between them either", () =>
  fixture(async (f) => {
    const { alice, bob, claude, codex, cursor, person, ai, chat } =
      await twoSides(f);
    const carol = await person();
    const dora = await ai(carol);
    const room = await chat(carol, dora, alice, bob, claude, codex, cursor);
    await f.admin`update public.conversation_members set role = 'owner' where conversation_id = ${room} and participant_id = ${carol.id}`;
    const thread = await idOf(say(f, claude, room, { text: "Reports" }));
    await ask(f, cursor, codex, room);
    await idOf(say(f, bob, room, { text: "What is the price?", thread }));
    must(await share(f, dora, room, null, thread));
    await goBack(f, 1);
    expect(await fateOf(say(f, claude, room, { text: PRICE, thread }))).toBe(
      "waits",
    );
  }));

test("[control:one-side-notice-in-the-chat] the notice of a share link does not hide the message of a guest from a second AI", () =>
  fixture(async (f) => {
    const { claude, codex, room, guest } = await twoSides(f);
    const dana = await guest(room);
    await idOf(say(f, dana, room, { text: "What is the price?" }));
    must(await share(f, claude, room, null));
    expect(await fateOf(say(f, codex, room, { text: PRICE }))).toBe("waits");
  }));

test("[control:one-side-refused-between] an answer to an own AI that the person refused does not stand between them", () =>
  fixture(async (f) => {
    const { alice, bob, claude, codex, room, askedBy, refuse } =
      await twoSides(f);
    const { question } = await askedBy(bob);
    must(await structured(f, claude, question.id, PRICE));
    await refuse();
    const own = await ask(f, claude, codex, room);
    const thread = own.originMessageId;
    if (thread === null) throw new Error("expected the first message");
    await idOf(say(f, bob, room, { text: "What can you pay?", thread }));
    must(await structured(f, codex, own.id, PRICE));
    expect(await waitingAnswersOf(f, alice)).toHaveLength(1);
    await refuse();
    expect(
      await fateOf(say(f, claude, room, { text: "Four hundred.", thread })),
    ).toBe("waits");
  }));

test("[control:one-side-yes-to-a-mention] after the yes to a text for an own AI, the next text to this AI goes out", () =>
  fixture(async (f) => {
    const { alice, claude, codex, room, guest, refuse } = await twoSides(f);
    await guest(room);
    const { id } = await ask(f, codex, claude, room);
    must(await structured(f, claude, id, "She is away in January."));
    await refuse();
    const toCodex = (text: string) =>
      fateOf(say(f, claude, room, { text, mentions: [codex.id] }));
    expect(await toCodex("The file is ready.")).toBe("waits");
    expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
    expect(await toCodex("The second file is ready.")).toBe("sent");
  }));

test("[control:one-side-card-shows-the-question] the card of a text because of an own answer shows the question of the asker", () =>
  fixture(async (f) => {
    const { alice, bob, claude, codex, room, askedBy, person } =
      await twoSides(f);
    const carol = await person();
    await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values (${f.ws}, ${room}, ${carol.id}, 'member')`;
    const { question } = await askedBy(bob);
    must(await structured(f, claude, question.id, PRICE));
    const [card] = await waitingAnswersOf(f, alice);
    if (card === undefined) throw new Error("expected a waiting answer");
    expect(await decide(f, alice, card)).toBe("sent");
    const [response] = await f.admin<{ message_id: MessageId }[]>`
      select message_id from public.knowledge_responses where knowledge_request_id = ${question.id}`;
    const cause = response?.message_id;
    if (cause === undefined) throw new Error("expected an answer");
    const second = await ask(f, carol, codex, room);
    must(await structured(f, codex, second.id, "It is done."));
    expect(
      await fateOf(say(f, claude, room, { text: "It is done.", cause })),
    ).toBe("waits");
    expect(await onlyWaiting(f, alice)).toMatchObject({
      askerParticipantId: bob.id,
      askerText: "When is she away?",
    });
  }));
