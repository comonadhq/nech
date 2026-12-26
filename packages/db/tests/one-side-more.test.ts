import { expect, test } from "bun:test";
import type { KnowledgeRequestId } from "@nech/auth";
import {
  answerKnowledgeRequest,
  askKnowledge,
  revokeAgentParticipantInTx,
  withRlsTransaction,
} from "@nech/db";
import { fixture, must, type Fixture } from "./b17-schema-counts.test";
import { storeFile } from "./message-files-fixture";
import {
  endOpenQuestions,
  goBack,
  twoSides,
  type Room,
} from "./one-side-fixture";
import {
  ask,
  decide,
  fateOf,
  idOf,
  key,
  onlyWaiting,
  say,
  share,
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

const ANSWER = "The budget is 5,000.";
const NO = expect.stringContaining("your person did not send this text");
const NOT_ELSEWHERE = expect.stringContaining("nothing happened here");

const removeAi = async (f: Fixture, by: Somebody, agent: Somebody) =>
  must(
    await withRlsTransaction(f.db, by.principal, (tx) =>
      revokeAgentParticipantInTx(tx, {
        workspaceId: by.principal.workspaceId,
        actorParticipantId: by.id,
        participantId: agent.id,
      }),
    ),
  );

const reasonOf = async (sent: ReturnType<typeof say>) => {
  const result = await sent;
  if (!result.ok) return result.error.reason;
  return result.value.waitsForPerson === true ? "waits" : "sent";
};

const askWith = (
  f: Fixture,
  asker: Somebody,
  recipient: Somebody,
  conversationId: Room,
  question: string,
  expiresInSeconds = 3600,
) =>
  askKnowledge(f.db, asker.principal, {
    conversationId,
    recipientParticipantId: recipient.id,
    question,
    purpose: "Plan the year",
    domains: [],
    sourcesRequested: false,
    followUpAllowed: true,
    persistencePreference: "none",
    expiresInSeconds,
    idempotencyKey: key(),
  });

const fateOfQuestion = async (asked: ReturnType<typeof askWith>) => {
  const result = await asked;
  return result.ok ? "sent" : result.error.reason;
};

const leaveChat = (f: Fixture, room: Room, who: Somebody) =>
  f.admin`update public.conversation_members set revoked_at = now() where conversation_id = ${room} and participant_id = ${who.id}`;
const comeBack = (f: Fixture, room: Room, who: Somebody) =>
  f.admin`update public.conversation_members set revoked_at = null where conversation_id = ${room} and participant_id = ${who.id}`;

test("[control:one-side-removed-ai] a refusal and an open question stay with the person after the asked AI is removed", () =>
  fixture(async (f) => {
    const all = await twoSides(f);
    const { alice, bob, claude, codex, room, askedBy } = all;
    const { question } = await askedBy(bob);
    must(await structured(f, claude, question.id, ANSWER));
    await all.refuse();
    await askedBy(bob);
    await removeAi(f, alice, claude);
    expect(await reasonOf(say(f, codex, room, { text: ANSWER }))).toEqual(NO);
    expect(
      await fateOf(say(f, codex, room, { text: "Hello", mentions: [bob.id] })),
    ).toBe("waits");
  }));

test("[control:one-side-new-owner] a refusal stays with the person who said no, and not with the AI that gets a new owner", () =>
  fixture(async (f) => {
    const all = await twoSides(f);
    const { bob, claude, codex, cursor, room, askedBy } = all;
    const { question } = await askedBy(bob);
    must(await structured(f, claude, question.id, ANSWER));
    await all.refuse();
    await f.admin`update public.participants set owner_participant_id = ${bob.id} where id = ${claude.id}`;
    expect(await reasonOf(say(f, codex, room, { text: ANSWER }))).toEqual(NO);
    expect(await fateOf(say(f, cursor, room, { text: ANSWER }))).toBe("sent");
  }));

test("[control:one-side-removed-asker] a thread that a removed AI of the asker started still belongs to this side", () =>
  fixture(async (f) => {
    const { alice, bob, claude, cursor, room, askedBy } = await twoSides(f);
    const thread = await idOf(say(f, cursor, room, { text: "Plan" }));
    await askedBy(bob);
    await removeAi(f, alice, cursor);
    expect(await fateOf(say(f, claude, room, { text: ANSWER, thread }))).toBe(
      "waits",
    );
  }));

test("[control:one-side-yes-elsewhere] a yes to the same words for somebody else is no yes for the asker", () =>
  fixture(async (f) => {
    const { alice, bob, claude, chat, person } = await twoSides(f);
    const carol = await person();
    const room = await chat(alice, bob, carol, claude);
    const thread = await idOf(say(f, carol, room, { text: "Shall we?" }));
    await sweep(f, (await ask(f, bob, claude, room)).id);
    const toBob = (text: string) =>
      fateOf(say(f, claude, room, { text, mentions: [bob.id] }));
    expect(await toBob("Ok.")).toBe("waits");
    const first = await onlyWaiting(f, alice);
    expect(await fateOf(say(f, claude, room, { text: "Ok.", thread }))).toBe(
      "waits",
    );
    const second = (await waitingMessages(f, alice)).find(
      ({ id }) => id !== first.id,
    );
    if (second === undefined) throw new Error("expected a second text");
    expect(await decide(f, alice, first, { decision: "refuse" })).toBe(
      "refused",
    );
    expect(await decide(f, alice, second)).toBe("sent");
    expect(await toBob(ANSWER)).toBe("waits");
  }));

test("[control:one-side-share-topic] the first message of a share link has no words that wait", () =>
  fixture(async (f) => {
    const { bob, claude, codex, room, askedBy } = await twoSides(f);
    await sweep(f, (await askedBy(bob)).question.id);
    expect(
      await fateOf(say(f, claude, room, { text: ANSWER, mentions: [bob.id] })),
    ).toBe("waits");
    expect(await share(f, codex, room, ANSWER)).toMatchObject({
      ok: false,
      error: { _tag: "Forbidden" },
    });
  }));

const withDoubts = (
  f: Fixture,
  by: Somebody,
  knowledgeRequestId: KnowledgeRequestId,
) =>
  answerKnowledgeRequest(f.db, by.principal, {
    knowledgeRequestId,
    outcome: "answered",
    answer: "Yes.",
    note: ANSWER,
    sources: [],
    uncertainties: ["Dana leaves in May."],
    asOfAt: null,
    idempotencyKey: key(),
  });

test("[control:one-side-note-and-doubts] the note and the doubts of an answer wait with it, and the person refuses them with it", () =>
  fixture(async (f) => {
    const all = await twoSides(f);
    const { bob, claude, codex, room, askedBy } = all;
    const { question } = await askedBy(bob);
    must(await withDoubts(f, claude, question.id));
    const parts = [ANSWER, "Dana leaves in May."];
    for (const text of parts)
      expect(await reasonOf(say(f, codex, room, { text }))).toBe("waits");
    await f.admin`delete from private.pending_answers where workspace_id = ${f.ws} and agent_participant_id = ${codex.id}`;
    await all.refuse();
    for (const text of parts)
      expect(await reasonOf(say(f, codex, room, { text }))).toEqual(NO);
  }));

test("[control:one-side-key-after-change] each key of a waiting text gives the decision of the person", () =>
  fixture(async (f) => {
    const { alice, bob, claude, room, askedBy } = await twoSides(f);
    await sweep(f, (await askedBy(bob)).question.id);
    const first = key();
    const second = key();
    const send = (idempotencyKey: typeof first) =>
      say(f, claude, room, {
        text: "The budget is 5,000, do not tell Dana.",
        mentions: [bob.id],
        idempotencyKey,
      });
    expect(await fateOf(send(first))).toBe("waits");
    expect(await fateOf(send(second))).toBe("waits");
    expect(
      await decide(f, alice, await onlyWaiting(f, alice), { answer: ANSWER }),
    ).toBe("changed");
    const decision = await send(first);
    expect(decision).toMatchObject({ ok: true, value: { replayed: true } });
    expect(await send(second)).toEqual(decision);
  }));

test("[control:one-side-file-with-words] a file that waits, or that the person refused, needs a yes in each message, also with other words", () =>
  fixture(async (f) => {
    const { alice, bob, claude, codex, room, askedBy } = await twoSides(f);
    const { version } = await storeFile(f, alice, room);
    const files = [version];
    await sweep(f, (await askedBy(bob)).question.id);
    expect(
      await fateOf(
        say(f, claude, room, { text: "The plan", files, mentions: [bob.id] }),
      ),
    ).toBe("waits");
    expect(await fateOf(say(f, codex, room, { text: null, files }))).toBe(
      "waits",
    );
    await f.admin`delete from private.pending_answers where workspace_id = ${f.ws} and agent_participant_id = ${codex.id}`;
    expect(
      await decide(f, alice, await onlyWaiting(f, alice), {
        decision: "refuse",
      }),
    ).toBe("refused");
    expect(await fateOf(say(f, codex, room, { text: "Report", files }))).toBe(
      "waits",
    );
    expect(await fateOf(say(f, codex, room, { text: "Build green" }))).toBe(
      "sent",
    );
    expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
    expect(await fateOf(say(f, codex, room, { text: "Done", files }))).toBe(
      "sent",
    );
  }));

test("[control:one-side-long-question] refused words of 70 lines do not go out as a question", () =>
  fixture(async (f) => {
    const all = await twoSides(f);
    const { bob, claude, codex, room, askedBy } = all;
    const words = Array.from({ length: 70 }, (_, n) => `Line ${n}`).join("\n");
    const { question } = await askedBy(bob);
    must(await structured(f, claude, question.id, words));
    await all.refuse();
    expect(await fateOfQuestion(askWith(f, codex, bob, room, words))).toEqual(
      NO,
    );
  }));

test("[control:one-side-no-right-to-answer] a reply of an AI with no right to answer waits as a message, and after the yes it is the answer", () =>
  fixture(async (f) => {
    const { alice, bob, claude, room, askedBy } = await twoSides(f);
    await f.admin`update private.credentials set scopes = ${["messages:read", "messages:send"]} where participant_id = ${claude.id}`;
    const { question, thread } = await askedBy(bob);
    expect(await say(f, claude, room, { text: ANSWER, thread })).toMatchObject({
      ok: true,
      value: { waitsForPerson: true },
    });
    expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
    expect(await read(f, bob, question.id)).toMatchObject({
      status: "responded",
      answer: ANSWER,
    });
  }));

test.each(["wait", "are refused"] as const)(
  "[control:one-side-short-answer] while the same words %s for one asker, the answer to a different question comes to the person",
  (state) =>
    fixture(async (f) => {
      const all = await twoSides(f);
      const { alice, bob, claude, codex, room, askedBy } = all;
      const { question } = await askedBy(bob);
      must(await structured(f, claude, question.id, "Yes."));
      if (state === "are refused") await all.refuse();
      const cardOf = async (id: KnowledgeRequestId) => {
        const card = (await waitingAnswersOf(f, alice)).find(
          ({ knowledgeRequestId }) => knowledgeRequestId === id,
        );
        if (card === undefined) throw new Error("expected a card");
        return card;
      };
      const replied = await askedBy(codex);
      expect(
        await fateOf(
          say(f, claude, room, { text: "Yes.", thread: replied.thread }),
        ),
      ).toBe("waits");
      expect((await cardOf(replied.question.id)).answer).toBe("Yes.");
      const own = await askedBy(codex);
      const one = key();
      const first = await structured(f, claude, own.question.id, "Yes.", one);
      expect(first).toMatchObject({
        ok: true,
        value: { _tag: "WaitsForPerson" },
      });
      expect(
        await structured(f, claude, own.question.id, "Yes.", one),
      ).toMatchObject({ ok: true, value: { _tag: "WaitsForPerson" } });
      expect(await decide(f, alice, await cardOf(own.question.id))).toBe(
        "sent",
      );
      expect(await read(f, codex, own.question.id)).toMatchObject({
        answer: "Yes.",
      });
    }),
);

test("[control:one-side-two-colleagues] the same words for a second colleague wait beside the first text", () =>
  fixture(async (f) => {
    const { alice, bob, claude, chat, person } = await twoSides(f);
    const carol = await person();
    const room = await chat(alice, bob, carol, claude);
    for (const asker of [bob, carol])
      await sweep(f, (await ask(f, asker, claude, room)).id);
    for (const { id } of [bob, carol])
      expect(
        await fateOf(say(f, claude, room, { text: "Ok.", mentions: [id] })),
      ).toBe("waits");
    expect(await waitingMessages(f, alice)).toHaveLength(2);
  }));

test.each([
  { hours: 7 * 24 - 1, fate: "waits" },
  { hours: 7 * 24 + 1, fate: "sent" },
] as const)(
  "[control:one-side-early-end] $hours hours after an early reply, a text to the asker: $fate",
  ({ hours, fate }) =>
    fixture(async (f) => {
      const { alice, bob, claude, codex, room } = await twoSides(f);
      const end = await permit(f, alice, claude, room);
      const { request } = must(
        await askWith(f, bob, claude, room, "When?", 7 * 24 * 3600),
      );
      if (request.originMessageId === null)
        throw new Error("expected the message of the question");
      await idOf(
        say(f, claude, room, {
          text: ANSWER,
          thread: request.originMessageId,
        }),
      );
      await end();
      await goBack(f, hours);
      expect(
        await fateOf(
          say(f, codex, room, { text: "Lunch?", mentions: [bob.id] }),
        ),
      ).toBe(fate);
    }),
);

test("[control:one-side-left] when nobody of the asking side is in the Workspace, a reply below the question goes to the colleague who writes there", () =>
  fixture(async (f) => {
    const { alice, claude, chat, person } = await twoSides(f);
    const bob = await person();
    const eve = await person();
    const room = await chat(alice, bob, eve, claude);
    const { originMessageId: thread } = await ask(f, bob, claude, room);
    if (thread === null) throw new Error("expected the first message");
    await f.admin`update public.participants set revoked_at = now() where id = ${bob.id}`;
    await idOf(say(f, eve, room, { text: "And now?", thread }));
    expect(await fateOf(say(f, claude, room, { text: ANSWER, thread }))).toBe(
      "sent",
    );
  }));

test("[control:one-side-asker-out] when the asking AI left the chat and its person did not, the person can send the reply", () =>
  fixture(async (f) => {
    const { alice, claude, cursor, room, askedBy } = await twoSides(f);
    const { thread } = await askedBy(cursor);
    await leaveChat(f, room, cursor);
    expect(await fateOf(say(f, claude, room, { text: ANSWER, thread }))).toBe(
      "waits",
    );
    expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
  }));

test("[control:one-side-replaced-key] the key of a replaced reply is a conflict for a structured answer", () =>
  fixture(async (f) => {
    const { bob, claude, room, askedBy } = await twoSides(f);
    const { question, thread } = await askedBy(bob);
    const old = key();
    const reply = (text: string, idempotencyKey = key()) =>
      say(f, claude, room, { text, thread, idempotencyKey });
    expect(await fateOf(reply("I look into it.", old))).toBe("waits");
    expect(await fateOf(reply(ANSWER))).toBe("waits");
    const definition = await f.admin<{ readonly text: string }[]>`
      select pg_get_functiondef(p.oid) as text from pg_proc p
       where p.pronamespace = 'private'::regnamespace and p.proname = 'answer_or_replace_in_tx'`;
    await f.admin.unsafe(definition.map(({ text }) => text).join(""));
    expect(
      await structured(f, claude, question.id, "Other words", old),
    ).toMatchObject({ ok: false, error: { _tag: "IdempotencyConflict" } });
  }));

test("[control:one-side-card-words] a question with the words of a waiting message says that these words wait", () =>
  fixture(async (f) => {
    const { bob, claude, cursor, room, askedBy } = await twoSides(f);
    await sweep(f, (await askedBy(bob)).question.id);
    const words = "Which branch do you mean?";
    expect(
      await fateOf(say(f, claude, room, { text: words, mentions: [bob.id] })),
    ).toBe("waits");
    expect(
      await fateOfQuestion(askWith(f, claude, cursor, room, words)),
    ).toEqual(NOT_ELSEWHERE);
  }));

test("[control:one-side-refused-lines] a repeated call with a refused answer of two lines gives the refusal", () =>
  fixture(async (f) => {
    const { alice, bob, claude, room, askedBy } = await twoSides(f);
    const { question } = await askedBy(bob);
    const one = key();
    const send = () =>
      structured(f, claude, question.id, "Line one\nLine two", one);
    must(await send());
    await leaveChat(f, room, bob);
    const [card] = await waitingAnswersOf(f, alice);
    if (card === undefined) throw new Error("expected a waiting answer");
    expect(await decide(f, alice, card, { decision: "refuse" })).toBe(
      "refused",
    );
    await comeBack(f, room, bob);
    const result = await send();
    expect(result.ok ? "sent" : result.error.reason).toEqual(NO);
  }));

test("[control:one-side-many-questions] with 300 answered and 300 open questions in the chat, an AI can still write to three people", () =>
  fixture(async (f) => {
    const { alice, bob, claude, person, chat } = await twoSides(f);
    const [carol, dana] = [await person(), await person()];
    const room = await chat(alice, bob, carol, dana, claude);
    const { id } = await ask(f, bob, claude, room);
    must(await structured(f, claude, id, ANSWER));
    const [card] = await waitingAnswersOf(f, alice);
    if (card === undefined) throw new Error("expected a waiting answer");
    await ask(f, bob, claude, room);
    expect(await decide(f, alice, card)).toBe("sent");
    await f.admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`
        with copy as materialized (
          select kr, gen_random_uuid() as question, gen_random_uuid() as message, n
            from public.knowledge_requests kr cross join generate_series(1, 300) n where kr.conversation_id = ${room}
        ), questions as (
          insert into public.knowledge_requests
          select (jsonb_populate_record(kr, jsonb_build_object('id', question, 'origin_message_id', message,
              'create_idempotency_key', question::text))).* from copy
        ), messages as (
          insert into public.messages
          select (jsonb_populate_record(m, jsonb_build_object('id', c.message, 'knowledge_request_id', c.question,
              'sequence', 100000 + row_number() over (), 'idempotency_key', c.message::text,
              'blocks', replace(m.blocks::text, (c.kr).id::text, c.question::text)::jsonb))).*
            from copy c join public.messages m on m.id = (c.kr).origin_message_id
        ), answers as (
          insert into public.knowledge_responses
          select (jsonb_populate_record(r, jsonb_build_object('id', gen_random_uuid(), 'knowledge_request_id', c.question,
              'message_id', gen_random_uuid(), 'idempotency_key', c.question::text))).*
            from copy c join public.knowledge_responses r on r.knowledge_request_id = (c.kr).id
        )
        insert into private.pending_answers
        select (jsonb_populate_record(pa, jsonb_build_object('id', gen_random_uuid(), 'knowledge_request_id', c.question,
            'idempotency_key', c.question::text))).*
          from copy c join private.pending_answers pa on pa.knowledge_request_id = (c.kr).id`;
    });
    const fates = [];
    for (const mentions of [[], [alice.id, carol.id, dana.id]])
      fates.push(
        await fateOf(say(f, claude, room, { text: "Build green", mentions })),
      );
    fates.push(
      await fateOf(say(f, claude, room, { text: "Hello", mentions: [bob.id] })),
    );
    await endOpenQuestions(f);
    expect(fates).toEqual(["sent", "sent", "Forbidden"]);
  }));
