import { expect, test } from "bun:test";
import {
  answerKnowledgeRequest,
  appendOrHoldMessageInTx,
  decidePendingAnswerInTx,
  getKnowledgeRequest,
  listPendingMessagesInTx,
  listWaitingItemFacts,
  withRlsTransaction,
} from "@nech/db";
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
  type Somebody,
} from "./pending-messages-fixture";
import {
  answered,
  askedRoom,
  guestQuestion,
  listed,
  OPEN,
  read,
  remove,
  sweep,
  TEXT,
  untilBlocked,
} from "./reply-answers-fixture";

test("[control:reply-answer-who] only a reply of the asked AI in the thread of the question is its answer", () =>
  fixture(async (f) => {
    const { claude, codex, other, room, question, reply } = await askedRoom(f);
    await reply(other, "I do not know her.");
    await idOf(say(f, claude, room, { text: "Good morning" }));
    expect(await read(f, codex, question.id)).toEqual(OPEN);
    const messageId = await reply(claude, TEXT);
    for (const reader of [codex, claude, other])
      expect(await read(f, reader, question.id)).toEqual(answered(messageId));
    const [row] =
      await f.admin`select status, (select count(*)::int from public.knowledge_responses where knowledge_request_id = ${question.id}) as answers from public.knowledge_requests where id = ${question.id}`;
    expect(row).toEqual({ status: "open", answers: 0 });
  }));

test("[control:reply-answer-lists] a question with a reply leaves the open lists of both sides, also after the sweep of the worker", () =>
  fixture(async (f) => {
    const { claude, codex, question, reply } = await askedRoom(f);
    const lists = async () => [
      await listed(f, claude, "recipient", "open"),
      await listed(f, codex, "requester", "open"),
      await listed(f, codex, "requester", "responded"),
      await listed(f, codex, "requester", "terminal"),
      await listed(f, codex, "requester", undefined),
    ];
    const id = [question.id];
    expect(await lists()).toEqual([id, id, [], [], id]);
    await reply(claude, TEXT);
    expect(await lists()).toEqual([[], [], id, id, id]);
    await sweep(f, question.id);
    expect(await lists()).toEqual([[], [], id, id, id]);
    expect(await listed(f, codex, "requester", "expired")).toEqual([]);
    const [row] =
      await f.admin`select status from public.knowledge_requests where id = ${question.id}`;
    expect(row).toEqual({ status: "expired" });
  }));

test("[control:reply-answer-newest] the newest reply counts until the asker writes in the thread again", () =>
  fixture(async (f) => {
    const { claude, codex, question, reply } = await askedRoom(f);
    await reply(codex, "It is for the visit in January.");
    const first = await reply(claude, "I look into it.");
    expect(await read(f, codex, question.id)).toEqual(
      answered(first, { answer: "I look into it." }),
    );
    const second = await reply(claude, TEXT);
    expect(await read(f, codex, question.id)).toEqual(answered(second));
  }));

test("[control:reply-answer-later] a reply after the next message of the asker stays visible as a later reply", () =>
  fixture(async (f) => {
    const { claude, codex, room, question, reply } = await askedRoom(f);
    const first = await reply(claude, "I look into it.");
    await reply(codex, "Thanks.");
    await reply(claude, "One moment.");
    const real = await reply(claude, TEXT);
    expect(await read(f, codex, question.id)).toEqual(
      answered(first, { answer: "I look into it.", later: real }),
    );
    await remove(f, claude, room, first);
    expect((await read(f, codex, question.id)).messageId).toBe(real);
  }));

test("[control:reply-answer-final] a structured answer takes the place of the reply", () =>
  fixture(async (f) => {
    const { claude, codex, question, reply } = await askedRoom(f);
    const source = await reply(claude, "I look into it.");
    const final = must(
      await answerKnowledgeRequest(f.db, claude.principal, {
        knowledgeRequestId: question.id,
        outcome: "answered",
        answer: TEXT,
        note: null,
        sources: [{ kind: "message", messageId: source }],
        uncertainties: [],
        asOfAt: null,
        idempotencyKey: key(),
      }),
    );
    if (final._tag !== "Answered") throw new Error("expected an answer");
    expect(await read(f, codex, question.id)).toEqual(
      answered(final.value.messageId),
    );
    await reply(claude, "I hope that this helps.");
    expect(await read(f, codex, question.id)).toEqual(
      answered(final.value.messageId),
    );
  }));

test("[control:reply-answer-deleted] a deleted reply is no answer, and a reply after the end does not count", () =>
  fixture(async (f) => {
    const { claude, codex, room, question, reply } = await askedRoom(f);
    const messageId = await reply(claude, TEXT);
    await remove(f, claude, room, messageId);
    expect(await read(f, codex, question.id)).toEqual(OPEN);
    expect(await listed(f, claude, "recipient", "open")).toEqual([question.id]);
    await sweep(f, question.id);
    await reply(claude, TEXT);
    expect(await read(f, codex, question.id)).toEqual({
      ...OPEN,
      status: "expired",
    });
  }));

test("[control:reply-answer-guest] somebody who cannot read the thread gets no reply from the search", () =>
  fixture(async (f) => {
    const { alice, person, claude, codex, room, question, root, reply } =
      await askedRoom(f);
    await reply(claude, TEXT);
    const stranger = await person();
    const found = async (by: Somebody) =>
      (
        await f.tenant(
          async (tx) =>
            await tx`select text from private.find_reply_to_question(${room}, ${root}, ${codex.id}, ${claude.id}, now() + interval '1 hour')`,
          by.principal,
        )
      ).length;
    expect([await found(alice), await found(stranger)]).toEqual([1, 0]);
    expect(
      (await getKnowledgeRequest(f.db, stranger.principal, question.id)).ok,
    ).toBe(false);
  }));

test("[control:reply-answer-waits] a reply to a guest waits as the answer, and a newer reply takes its place", () =>
  fixture(async (f) => {
    const { alice, claude, dana, question, reply, waiting } =
      await guestQuestion(f);
    const firstKey = key();
    const send = () => reply("I look into it.", { idempotencyKey: firstKey });
    expect(await fateOf(send())).toBe("waits");
    const [first] = await waiting();
    if (first === undefined) throw new Error("expected a waiting answer");
    expect(await fateOf(reply(TEXT))).toBe("waits");
    const [second, ...others] = await waiting();
    expect([second?.answer, others.length]).toEqual([TEXT, 0]);
    expect(second?.id).not.toBe(first.id);
    expect(await decide(f, alice, first)).toBe("Conflict");
    expect(await fateOf(send())).toBe("waits");
    expect((await waiting()).map(({ answer }) => answer)).toEqual([TEXT]);
    expect((await read(f, dana, question.id)).status).toBe("open");

    if (second === undefined) throw new Error("expected the newer answer");
    expect(await decide(f, alice, second)).toBe("sent");
    expect((await read(f, dana, question.id)).answer).toBe(TEXT);
    expect(await waiting()).toEqual([]);
    expect((await read(f, claude, question.id)).status).toBe("responded");
  }));

test("[control:reply-answer-structured] a structured answer takes the place of a waiting reply, and no reply takes the place of a structured one", () =>
  fixture(async (f) => {
    const { claude, question, reply, waiting } = await guestQuestion(f);
    expect(await fateOf(reply("I look into it."))).toBe("waits");
    const structured = await answerKnowledgeRequest(f.db, claude.principal, {
      knowledgeRequestId: question.id,
      outcome: "answered",
      answer: TEXT,
      note: "From the calendar",
      sources: [],
      uncertainties: [],
      asOfAt: null,
      idempotencyKey: key(),
    });
    expect(structured.ok && structured.value._tag).toBe("WaitsForPerson");
    expect(await fateOf(reply("I asked my person."))).not.toBe("waits");
    expect((await waiting()).map(({ answer, note }) => [answer, note])).toEqual(
      [[TEXT, "From the calendar"]],
    );
  }));

async function replacedReply(f: Fixture) {
  const { alice, reply, waiting } = await guestQuestion(f);
  const keys = { old: key(), newer: key() };
  const old = (text = "I look into it.") =>
    fateOf(reply(text, { idempotencyKey: keys.old }));
  const newer = () => fateOf(reply(TEXT, { idempotencyKey: keys.newer }));
  expect([await old(), await newer()]).toEqual(["waits", "waits"]);
  const [item] = await waiting();
  if (item === undefined) throw new Error("expected the newer answer");
  return { alice, waiting, old, newer, item };
}

test("[control:reply-answer-repeat] a repeated old call gets its first result, also after the decision", () =>
  fixture(async (f) => {
    const { alice, waiting, old, newer, item } = await replacedReply(f);
    expect(await old()).toBe("waits");
    expect(await decide(f, alice, item)).toBe("sent");
    expect([await old(), await newer()]).toEqual(["waits", "sent"]);
    expect(await waiting()).toEqual([]);
    const messages = await withRlsTransaction(f.db, alice.principal, (tx) =>
      listPendingMessagesInTx(tx, 50),
    );
    expect(must(messages)).toEqual([]);
  }));

test("[control:reply-answer-key] the key of a reply with a different text is a conflict, before and after the decision", () =>
  fixture(async (f) => {
    const { alice, waiting, old, item } = await replacedReply(f);
    expect(await old("A new text")).toBe("IdempotencyConflict");
    expect((await waiting()).map(({ answer }) => answer)).toEqual([TEXT]);
    expect(await decide(f, alice, item)).toBe("sent");
    expect(await old("A new text")).toBe("IdempotencyConflict");
  }));

test("[control:reply-answer-kept] when the new text cannot wait any more, the old one stays", () =>
  fixture(async (f) => {
    const { claude, question, reply } = await guestQuestion(f);
    expect(await fateOf(reply("I look into it."))).toBe("waits");
    await f.admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update public.knowledge_requests set expires_at = clock_timestamp() + interval '700 milliseconds' where id = ${question.id}`;
    });
    const isHeld = Promise.withResolvers<void>();
    const mayGo = Promise.withResolvers<void>();
    const holder = f.admin.begin(async (tx) => {
      await tx`select id from private.pending_answers where knowledge_request_id = ${question.id} for update`;
      isHeld.resolve();
      await mayGo.promise;
    });
    await isHeld.promise;
    const structured = answerKnowledgeRequest(f.db, claude.principal, {
      knowledgeRequestId: question.id,
      outcome: "answered",
      answer: TEXT,
      note: null,
      sources: [],
      uncertainties: [],
      asOfAt: null,
      idempotencyKey: key(),
    });
    await untilBlocked(f);
    await f.admin`select pg_sleep(0.8)`;
    mayGo.resolve();
    await holder;
    const result = await structured;
    expect(result.ok && result.value._tag).toBe("Expired");
    const rows =
      await f.admin`select status, answer from private.pending_answers where knowledge_request_id = ${question.id}`;
    expect([...rows]).toEqual([
      { status: "waiting", answer: "I look into it." },
    ]);
  }));

test.each(["decision", "reply"] as const)(
  "[control:reply-answer-race] when a person sends the old text while the new one arrives, no text gets lost, first the %s",
  (first) =>
    fixture(async (f) => {
      const { alice, claude, dana, room, question, root, reply, waiting } =
        await guestQuestion(f);
      expect(await fateOf(reply("I look into it."))).toBe("waits");
      const [old] = await waiting();
      if (old === undefined) throw new Error("expected a waiting answer");
      const isDone = Promise.withResolvers<void>();
      const mayCommit = Promise.withResolvers<void>();
      const hold = async <T>(work: Promise<T>) => {
        const result = await work;
        isDone.resolve();
        await mayCommit.promise;
        return result;
      };
      const decision = (keepOpen: typeof hold) =>
        withRlsTransaction(f.db, alice.principal, (tx) =>
          keepOpen(
            decidePendingAnswerInTx(tx, {
              pendingAnswerId: old.id,
              decision: "send",
              answer: null,
              always: null,
              seenKey: old.seenKey,
              idempotencyKey: key(),
            }),
          ),
        );
      const newText = (keepOpen: typeof hold) =>
        withRlsTransaction(f.db, claude.principal, (tx) =>
          keepOpen(
            appendOrHoldMessageInTx(tx, claude.principal, {
              conversationId: room,
              idempotencyKey: key(),
              blocks: [{ type: "text", text: TEXT }],
              threadRootMessageId: root,
            }),
          ),
        );
      const atOnce = <T>(work: Promise<T>) => work;
      const isDecisionFirst = first === "decision";
      const decided = isDecisionFirst ? decision(hold) : undefined;
      const sent = isDecisionFirst ? undefined : newText(hold);
      await isDone.promise;
      const both = Promise.all([
        decided ?? decision(atOnce),
        sent ?? newText(atOnce),
      ]);
      await untilBlocked(f);
      mayCommit.resolve();
      const [sentOld, arrived] = await both;

      expect(must(arrived).waitsForPerson).toBe(true);
      if (isDecisionFirst) {
        expect(must(sentOld).status).toBe("sent");
        expect((await read(f, dana, question.id)).answer).toBe(
          "I look into it.",
        );
        expect((await onlyWaiting(f, alice)).answer).toBe(TEXT);
        return;
      }
      expect(sentOld).toMatchObject({ ok: false, error: { _tag: "Conflict" } });
      expect((await waiting()).map(({ answer }) => answer)).toEqual([TEXT]);
      expect((await read(f, dana, question.id)).status).toBe("open");
    }),
);

test("[control:reply-answer-home] a person who replied in the thread has nothing more in Needs you, until the reply is deleted", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await office(f);
    const bob = await person();
    const codex = await ai(alice);
    const room = await chat(alice, bob, codex);
    const question = await ask(f, codex, bob, room);
    const root = question.originMessageId;
    if (root === null) throw new Error("expected the message of the question");
    const waits = async () =>
      must(await listWaitingItemFacts(f.db, bob.principal)).facts.map(
        ({ itemId }) => itemId,
      );
    expect(await waits()).toEqual([question.id]);
    const messageId = await idOf(
      say(f, bob, room, { text: TEXT, thread: root }),
    );
    expect(await waits()).toEqual([]);
    expect(await read(f, codex, question.id)).toEqual(answered(messageId));
    await remove(f, bob, room, messageId);
    expect(await waits()).toEqual([question.id]);
  }));

test("[control:reply-answer-oversight] the person of an AI who is not in the chat sees the same state of the question", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await office(f);
    const bob = await person();
    const claude = await ai(bob);
    const codex = await ai(alice);
    const room = await chat(alice, codex, claude);
    const question = await ask(f, alice, codex, room);
    const root = question.originMessageId;
    if (root === null) throw new Error("expected the message of the question");
    const seen = async () => {
      const [row] = await f.tenant(
        async (tx) =>
          await tx`select payload -> 'knowledgeRequests' -> 0 ->> 'status' as status, payload -> 'knowledgeRequests' -> 0 ->> 'responseOutcome' as outcome from private.oversight_list_entities_in_tx(${room}, 50)`,
        bob.principal,
      );
      return row;
    };
    expect(await seen()).toEqual({ status: "open", outcome: null });
    await idOf(say(f, codex, room, { text: TEXT, thread: root }));
    expect(await seen()).toEqual({ status: "responded", outcome: "answered" });
  }));
