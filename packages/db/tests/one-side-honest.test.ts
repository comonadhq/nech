import { expect, test } from "bun:test";
import type { KnowledgeRequestId } from "@nech/auth";
import { fixture, must, type Fixture } from "./b17-schema-counts.test";
import { goBack, twoSides, type Room } from "./one-side-fixture";
import {
  ask,
  decide,
  edit,
  fateOf,
  idOf,
  onlyWaiting,
  say,
  type Somebody,
} from "./pending-messages-fixture";
import {
  permit,
  structured,
  waitingAnswersOf,
  waitingMessages,
} from "./reply-answers-fixture";
import { fateOfStep, requestTo, stepOf } from "./request-steps-fixture";

const BUDGET = "The budget is 5,000.";
const START = "We start on 4 January.";

test.each([
  "a reply that waits",
  "a reply that goes out",
  "an answer",
] as const)(
  "[control:one-side-took-the-place] an AI reads that its newer text took the place of its earlier reply, for %s",
  (kind) =>
    fixture(async (f) => {
      const { alice, bob, claude, room, askedBy } = await twoSides(f);
      const { question, thread } = await askedBy(bob);
      const reply = async (text: string) =>
        must(await say(f, claude, room, { text, thread })).tookPlaceOfReply ??
        false;
      expect(await reply(BUDGET)).toBe(false);
      if (kind === "a reply that goes out")
        await permit(f, alice, claude, room);
      if (kind === "an answer") {
        const answer = must(await structured(f, claude, question.id, START));
        expect(answer).toMatchObject({ value: { tookPlaceOfReply: true } });
      } else expect(await reply(START)).toBe(true);
    }),
);

test.each(["reply", "answer"] as const)(
  "[control:one-side-two-questions-one-text] one asker gets the same short text as the %s to each of two open questions",
  (kind) =>
    fixture(async (f) => {
      const { alice, bob, claude, room, askedBy } = await twoSides(f);
      const both = [await askedBy(bob), await askedBy(bob)];
      for (const { question, thread } of both) {
        if (kind === "answer")
          must(await structured(f, claude, question.id, "Yes."));
        else
          expect(
            await fateOf(say(f, claude, room, { text: "Yes.", thread })),
          ).toBe("waits");
      }
      const cards = await waitingAnswersOf(f, alice);
      expect(cards.map(({ answer }) => answer)).toEqual(["Yes.", "Yes."]);
      expect(await waitingMessages(f, alice)).toEqual([]);
      for (const card of cards)
        expect(await decide(f, alice, card)).toBe("sent");
    }),
);

async function answeredCopies(
  f: Fixture,
  id: KnowledgeRequestId,
  askers: readonly Somebody[],
  count: number,
) {
  await f.admin.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`
      with copy as materialized (
        select kr, gen_random_uuid() as question,
            (${askers.map((asker) => asker.id)}::uuid[])[1 + n % ${askers.length}::int] as asker
          from public.knowledge_requests kr cross join generate_series(1, ${count}::int) n where kr.id = ${id}
      ), questions as (
        insert into public.knowledge_requests
        select (jsonb_populate_record(kr, jsonb_build_object('id', question, 'origin_message_id', gen_random_uuid(),
            'requester_participant_id', asker, 'create_idempotency_key', question::text))).* from copy
      ), answers as (
        insert into public.knowledge_responses
        select (jsonb_populate_record(r, jsonb_build_object('id', gen_random_uuid(), 'knowledge_request_id', c.question,
            'message_id', gen_random_uuid(), 'idempotency_key', c.question::text))).*
          from copy c join public.knowledge_responses r on r.knowledge_request_id = ${id}
      )
      insert into private.pending_answers
      select (jsonb_populate_record(pa, jsonb_build_object('id', gen_random_uuid(), 'knowledge_request_id', c.question,
          'idempotency_key', c.question::text))).*
        from copy c join private.pending_answers pa on pa.knowledge_request_id = ${id}`;
  });
  await f.admin`analyze public.knowledge_requests, public.knowledge_responses, private.pending_answers`;
}

async function answeredQuestion(
  f: Fixture,
  { alice, bob, claude }: Awaited<ReturnType<typeof twoSides>>,
  room: Room,
) {
  const { id } = await ask(f, bob, claude, room);
  must(await structured(f, claude, id, BUDGET));
  const [card] = await waitingAnswersOf(f, alice);
  if (card === undefined) throw new Error("expected a waiting answer");
  expect(await decide(f, alice, card)).toBe("sent");
  return id;
}

test("[control:one-side-many-names] with 1,200 answered questions of 40 people in the week, an AI can write to all of them in one message", () =>
  fixture(async (f) => {
    const all = await twoSides(f);
    const { alice, bob, claude, person, chat } = all;
    const names = await Promise.all(Array.from({ length: 40 }, () => person()));
    const room = await chat(alice, bob, claude, ...names);
    await answeredCopies(f, await answeredQuestion(f, all, room), names, 1_200);
    expect(
      await fateOf(
        say(f, claude, room, {
          text: "The report is ready.",
          mentions: [bob.id, ...names.map((name) => name.id)],
        }),
      ),
    ).toBe("sent");
  }));

test("[control:one-side-many-texts] with 5,000 answered questions of one colleague in the week, an AI can write to this colleague in a thread", () =>
  fixture(async (f) => {
    const all = await twoSides(f);
    const { bob, claude, room } = all;
    const thread = await idOf(say(f, claude, room, { text: "Our reports" }));
    await answeredCopies(f, await answeredQuestion(f, all, room), [bob], 5_000);
    expect(
      await fateOf(
        say(f, claude, room, {
          text: "The report is ready.",
          thread,
          mentions: [bob.id],
        }),
      ),
    ).toBe("sent");
  }));

test("[control:one-side-after-the-yes] a text because of an answer goes out after the yes, and a text below the question still waits", () =>
  fixture(async (f) => {
    const { alice, bob, claude, codex, room, askedBy } = await twoSides(f);
    const { question, thread } = await askedBy(bob);
    must(await structured(f, claude, question.id, BUDGET));
    const [card] = await waitingAnswersOf(f, alice);
    if (card === undefined) throw new Error("expected a waiting answer");
    expect(await decide(f, alice, card)).toBe("sent");
    const [response] = await f.admin<{ message_id: typeof thread }[]>`
      select message_id from public.knowledge_responses where knowledge_request_id = ${question.id}`;
    if (response === undefined) throw new Error("expected an answer");
    for (const cause of [response.message_id, thread])
      for (const by of [claude, codex])
        expect(
          await fateOf(say(f, by, room, { text: `Page ${by.id}`, cause })),
        ).toBe("sent");
    expect(
      await fateOf(say(f, codex, room, { text: "And one more.", thread })),
    ).toBe("waits");
  }));

test("[control:one-side-because-of-a-no] a text because of a question waits while the no of the person holds", () =>
  fixture(async (f) => {
    const { bob, claude, codex, room, askedBy, refuse } = await twoSides(f);
    const { question, thread } = await askedBy(bob);
    must(await structured(f, claude, question.id, BUDGET));
    await refuse();
    const text = "It is five grand.";
    expect(await fateOf(say(f, codex, room, { text, cause: thread }))).toBe(
      "waits",
    );
    await goBack(f, 24 * 7);
    expect(
      await fateOf(say(f, codex, room, { text: "Page 2", cause: thread })),
    ).toBe("sent");
  }));

test("[control:one-side-own-report-between] in its own thread, an AI writes on after its own messages, and not directly after the other side", () =>
  fixture(async (f) => {
    const { bob, claude, codex, cursor, room } = await twoSides(f);
    const thread = await idOf(say(f, claude, room, { text: "Our reports" }));
    await idOf(say(f, bob, room, { text: "Nice", thread }));
    await idOf(say(f, claude, room, { text: "Report 2", thread }));
    await ask(f, cursor, codex, room);
    expect(
      await fateOf(say(f, claude, room, { text: "Report 3", thread })),
    ).toBe("sent");
    await idOf(say(f, bob, room, { text: "What is the price?", thread }));
    expect(await fateOf(say(f, claude, room, { text: "400", thread }))).toBe(
      "waits",
    );
  }));

test("[control:one-side-step-stops] an AI reads that a step did not happen because the same words wait", () =>
  fixture(async (f) => {
    const { bob, claude, codex, room, askedBy, person } = await twoSides(f);
    const carol = await person();
    await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values (${f.ws}, ${room}, ${carol.id}, 'member')`;
    const { question } = await askedBy(bob);
    const { id } = await requestTo(f, carol, codex, room);
    must(await stepOf(f, codex, id, "accept", null));
    must(await structured(f, claude, question.id, "Done."));
    expect(await fateOfStep(stepOf(f, codex, id, "respond", "Done."))).toBe(
      "The same words wait for your person in this chat, so nothing happened here. Try it again after the decision, or ask your person.",
    );
  }));

test("[control:one-side-correction] a correction of a message to somebody with an open question reads that it needs a new message", () =>
  fixture(async (f) => {
    const { bob, claude, room, askedBy } = await twoSides(f);
    const message = await idOf(
      say(f, claude, room, { text: "Report buidl green", mentions: [bob.id] }),
    );
    await askedBy(bob);
    expect(
      await edit(f, claude, room, message, { text: "Report build green" }),
    ).toBe(
      "Forbidden: This text needs the yes of your person, and an edit cannot wait for it. Send a new message with the correction.",
    );
  }));

test("[control:one-side-gone-guest-card] the card of a message to a guest who is gone lists no guest as its reader", () =>
  fixture(async (f) => {
    const { alice, bob, claude, room, guest } = await twoSides(f);
    const dana = await guest(room);
    const cause = await idOf(say(f, dana, room, { text: "Is it open?" }));
    expect(await fateOf(say(f, claude, room, { text: "Yes.", cause }))).toBe(
      "waits",
    );
    expect((await onlyWaiting(f, alice)).readerParticipantIds).toContain(
      dana.id,
    );
    await f.admin`update public.conversation_members set revoked_at = now() where participant_id = ${dana.id}`;
    const card = await onlyWaiting(f, alice);
    expect(card).toMatchObject({
      askerParticipantId: dana.id,
      blockedBy: null,
    });
    expect(card.readerParticipantIds).toContain(bob.id);
    expect(card.readerParticipantIds).not.toContain(dana.id);
  }));
