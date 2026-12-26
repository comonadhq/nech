import { expect, test } from "bun:test";
import { answerKnowledgeRequest } from "@nech/db";
import { fixture, must, type Fixture } from "./b17-schema-counts.test";
import { goBack, twoSides } from "./one-side-fixture";
import {
  decide,
  fateOf,
  idOf,
  key,
  onlyWaiting,
  say,
} from "./pending-messages-fixture";
import {
  runWorker,
  structured,
  sweep,
  waitingAnswersOf,
  waitingMessages,
} from "./reply-answers-fixture";
import { fateOfStep, requestTo, stepOf } from "./request-steps-fixture";

const ANSWER = "The price is 400 pounds.";
const NO = expect.stringContaining("your person did not send this text");

const refusedAnswer = async (f: Fixture, text: string) => {
  const all = await twoSides(f);
  const { question } = await all.askedBy(all.bob);
  must(await structured(f, all.claude, question.id, text));
  await all.refuse();
  return all;
};

const waitingAnswer = async (f: Fixture, text: string) => {
  const all = await twoSides(f);
  const { question } = await all.askedBy(all.bob);
  must(await structured(f, all.claude, question.id, text));
  return { ...all, question };
};

const endTime = (f: Fixture, id: string) =>
  f.admin.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`update public.knowledge_requests set created_at = created_at - interval '2 hours', expires_at = now() where id = ${id}`;
  });

test("[control:one-side-title-with-lines] the note of a step is compared also when the title has a blank line", () =>
  fixture(async (f) => {
    const { bob, claude, room } = await refusedAnswer(f, ANSWER);
    const { id } = await requestTo(f, bob, claude, room, {
      title: "Hello Claude.\n\nPlease send the numbers.",
    });
    expect(await fateOfStep(stepOf(f, claude, id, "decline", ANSWER))).toEqual(
      NO,
    );
  }));

test("[control:one-side-long-title] the body of a request is compared also below a title with 62 line breaks", () =>
  fixture(async (f) => {
    const { bob, claude, room } = await refusedAnswer(f, ANSWER);
    await expect(
      requestTo(f, claude, bob, room, {
        title: `a${"\n".repeat(62)}b`,
        body: ANSWER,
      }),
    ).rejects.toThrow("your person did not send this text");
  }));

test("[control:one-side-joined-words] an answer together with its note is one text too", () =>
  fixture(async (f) => {
    const all = await twoSides(f);
    const { bob, claude, codex, room, askedBy } = all;
    const { question } = await askedBy(bob);
    const note = "She agreed to it on Monday.";
    must(
      await answerKnowledgeRequest(f.db, claude.principal, {
        knowledgeRequestId: question.id,
        outcome: "answered",
        answer: ANSWER,
        note,
        sources: [],
        uncertainties: [],
        asOfAt: null,
        idempotencyKey: key(),
      }),
    );
    const joined = `${ANSWER}\n\n${note}`;
    expect(await fateOf(say(f, codex, room, { text: joined }))).toBe("waits");
    await all.refuse();
    expect(await fateOf(say(f, claude, room, { text: joined }))).toBe(
      "Forbidden",
    );
  }));

test("[control:one-side-last-line] a long result goes out although its last line is a short text that waits", () =>
  fixture(async (f) => {
    const { bob, claude, room } = await waitingAnswer(f, "Done.");
    const { id } = await requestTo(f, bob, claude, room);
    must(await stepOf(f, claude, id, "accept", null));
    expect(
      await fateOfStep(
        stepOf(f, claude, id, "respond", "I changed the plan.\n\nDone."),
      ),
    ).toBe("sent");
  }));

test("[control:one-side-title-of-somebody] a title with refused words blocks no step", () =>
  fixture(async (f) => {
    const { bob, claude, room } = await refusedAnswer(f, ANSWER);
    const { id } = await requestTo(f, bob, claude, room, { title: ANSWER });
    expect(await fateOfStep(stepOf(f, claude, id, "accept", null))).toBe(
      "sent",
    );
    expect(
      await fateOfStep(stepOf(f, claude, id, "respond", "It is ready.")),
    ).toBe("sent");
  }));

test("[control:one-side-short-reply] a short reply to somebody else gets its own card while the same words wait as an answer", () =>
  fixture(async (f) => {
    const { alice, claude, codex, room, person } = await waitingAnswer(
      f,
      "Yes.",
    );
    const carol = await person();
    await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values (${f.ws}, ${room}, ${carol.id}, 'member')`;
    const thread = await idOf(say(f, carol, room, { text: "Is it ready?" }));
    for (const by of [claude, codex])
      expect(await fateOf(say(f, by, room, { text: "Yes.", thread }))).toBe(
        "waits",
      );
    expect(await waitingMessages(f, alice)).toHaveLength(2);
  }));

test("[control:one-side-report-beside-a-reply] a report at a different place waits beside the reply and does not replace it", () =>
  fixture(async (f) => {
    const { alice, bob, claude, room, askedBy } = await twoSides(f);
    const { thread } = await askedBy(bob);
    const real = "The meeting is at 5 pm.";
    expect(await fateOf(say(f, claude, room, { text: real, thread }))).toBe(
      "waits",
    );
    expect(
      await fateOf(
        say(f, claude, room, {
          text: "The deploy is done.",
          mentions: [bob.id],
        }),
      ),
    ).toBe("waits");
    expect(await waitingAnswersOf(f, alice)).toMatchObject([{ answer: real }]);
    expect((await onlyWaiting(f, alice)).answer).toBe("The deploy is done.");
  }));

test("[control:one-side-own-change] words that the person sent through a change count as a yes", () =>
  fixture(async (f) => {
    const { alice, bob, claude, room, askedBy } = await refusedAnswer(
      f,
      "Yes.",
    );
    const { question } = await askedBy(bob);
    must(await structured(f, claude, question.id, "I think so."));
    const [card] = await waitingAnswersOf(f, alice);
    if (card === undefined) throw new Error("expected a waiting answer");
    expect(await decide(f, alice, card, { answer: "Yes." })).toBe("changed");
    expect(await fateOf(say(f, claude, room, { text: "Yes." }))).toBe("sent");
  }));

test("[control:one-side-named-question] the refusal names the question that is the cause", () =>
  fixture(async (f) => {
    const { bob, claude, room, askedBy } = await twoSides(f);
    const first = await askedBy(bob);
    await askedBy(bob);
    const result = await say(f, claude, room, {
      text: ANSWER,
      cause: first.thread,
    });
    expect(result.ok ? "sent" : result.error.reason).toContain(
      `answer_knowledge_request for question ${first.question.id}`,
    );
  }));

test.each(["the same words", "other words"] as const)(
  "[control:one-side-before-the-sweep] a text whose question is over is a no from that moment, also before the sweep, for %s",
  (kind) =>
    fixture(async (f) => {
      const { alice, bob, claude, codex, room, askedBy } = await twoSides(f);
      const { question, thread } = await askedBy(bob);
      expect(
        await fateOf(say(f, codex, room, { text: "Claude looks.", thread })),
      ).toBe("waits");
      expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
      must(await structured(f, claude, question.id, ANSWER));
      await endTime(f, question.id);
      const text = kind === "other words" ? "Four hundred." : ANSWER;
      expect(
        await fateOf(say(f, codex, room, { text, mentions: [bob.id] })),
      ).toBe("waits");
    }),
);

test("[control:one-side-late-sweep] a sweep after the yes does not bring the hold back", () =>
  fixture(async (f) => {
    const { alice, bob, claude, room, question } = await waitingAnswer(
      f,
      ANSWER,
    );
    await endTime(f, question.id);
    const toBob = (text: string) =>
      fateOf(say(f, claude, room, { text, mentions: [bob.id] }));
    expect(await toBob("Good morning")).toBe("waits");
    expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
    await runWorker(f, question.id);
    expect(await toBob("How are you?")).toBe("sent");
  }));

test("[control:one-side-hidden-step] a card of my second AI does not hide a step of the asking side", () =>
  fixture(async (f) => {
    const { alice, claude, codex, cursor, room } = await refusedAnswer(
      f,
      ANSWER,
    );
    const { id, messageId: thread } = await requestTo(f, claude, cursor, room);
    must(await stepOf(f, cursor, id, "accept", null));
    must(await stepOf(f, cursor, id, "ask_input", "What is the price?"));
    await requestTo(f, codex, alice, room, { thread });
    expect(
      await fateOf(say(f, claude, room, { text: "Four hundred.", thread })),
    ).toBe("waits");
  }));

test("[control:one-side-yes-for-one-question] a yes to a text for one question is no yes for a second one that ends later", () =>
  fixture(async (f) => {
    const { alice, bob, claude, room, askedBy } = await twoSides(f);
    const first = await askedBy(bob);
    const second = await askedBy(bob);
    expect(
      await fateOf(
        say(f, claude, room, { text: "I look.", thread: second.thread }),
      ),
    ).toBe("waits");
    const [card] = await waitingAnswersOf(f, alice);
    if (card === undefined) throw new Error("expected a waiting answer");
    expect(await decide(f, alice, card)).toBe("sent");
    expect(
      await fateOf(
        say(f, claude, room, {
          text: "The build is green.",
          thread: second.thread,
        }),
      ),
    ).toBe("waits");
    expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
    await goBack(f, 1);
    await sweep(f, first.question.id);
    expect(
      await fateOf(
        say(f, claude, room, { text: "Four hundred.", mentions: [bob.id] }),
      ),
    ).toBe("waits");
  }));
