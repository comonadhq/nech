import { expect, test } from "bun:test";
import type { ConversationId, MessageId } from "@nech/auth";
import {
  createMemoryInTx,
  deleteMessageInTx,
  findCitedFactsInTx,
  findFactsForQuestionsInTx,
  getMemory,
  withRlsTransaction,
  type SimilarFactRecord,
} from "@nech/db";
import { fixture, must, type Fixture } from "./b17-schema-counts.test";
import {
  ANSWER,
  askAndAnswer,
  change,
  confirm,
  factsFor,
  letTimePass,
  officeWithRoom,
  onlyFact,
  QUESTION,
  redactAnswer,
  removeMessage,
} from "./kept-answers-fixture";
import { key, type Somebody } from "./pending-messages-fixture";
import { untilBlocked } from "./until-blocked";

const similarTo = async (
  f: Fixture,
  reader: Somebody,
  conversationId: ConversationId,
  request: Parameters<typeof findFactsForQuestionsInTx>[1][number]["id"],
): Promise<readonly SimilarFactRecord[]> =>
  must(
    await withRlsTransaction(f.db, reader.principal, (tx) =>
      findFactsForQuestionsInTx(tx, [
        { id: request, conversationId, question: QUESTION },
      ]),
    ),
  ).get(request) ?? [];

async function deleteAndWait(
  f: Fixture,
  by: Somebody,
  conversationId: ConversationId,
  messageId: MessageId,
) {
  const isDone = Promise.withResolvers<void>();
  const mayCommit = Promise.withResolvers<void>();
  const deletion = withRlsTransaction(f.db, by.principal, async (tx) => {
    const result = await deleteMessageInTx(tx, by.principal, {
      conversationId,
      messageId,
    });
    isDone.resolve();
    await mayCommit.promise;
    return result;
  });
  await isDone.promise;
  return async () => {
    mayCommit.resolve();
    must(await deletion);
  };
}

test("[control:kept-answer-no-body] a fact with a title and a summary alone reaches an AI, and stops no question", () =>
  fixture(async (f) => {
    const { claude, codex, room } = await officeWithRoom(f);
    must(
      await withRlsTransaction(f.db, claude.principal, (tx) =>
        createMemoryInTx(tx, claude.principal, {
          scope: "conversation",
          conversationId: room,
          kind: "fact",
          requestedStatus: "active",
          content: {
            title: QUESTION,
            summary: ANSWER,
            body: null,
            tags: [],
            knowledgeDomains: [],
          },
          sources: [],
          replacesMemoryId: null,
          idempotencyKey: key(),
        }),
      ),
    );
    const { request } = await askAndAnswer(f, codex, claude, room);
    const similar = await similarTo(f, codex, room, request.id);
    expect(similar.map(({ answer }) => answer)).toEqual([ANSWER]);
  }));

test("[control:kept-answer-cited-no-body] an answer that cites a fact with no body can be read", () =>
  fixture(async (f) => {
    const { alice, claude, codex, room, mail } = await officeWithRoom(f);
    const { messageId } = await askAndAnswer(f, codex, claude, room, {
      source: await mail(),
    });
    if (messageId === null) throw new Error("expected an answer");
    const { id } = await onlyFact(f, alice);
    await f.admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update public.memory_records set body = null, summary = ${ANSWER} where id = ${id}`;
    });
    const cited = must(
      await withRlsTransaction(f.db, codex.principal, (tx) =>
        findCitedFactsInTx(tx, [messageId]),
      ),
    );
    expect(cited.map(({ answer }) => answer)).toEqual([ANSWER]);
  }));

test("[control:kept-answer-two-deletions] two sources that go away at the same time end a confirmed fact", () =>
  fixture(async (f) => {
    const { alice, bob, claude, codex, room, mail } = await officeWithRoom(f);
    const sources = [await mail(), await mail()] as const;
    await askAndAnswer(f, codex, claude, room, { sources });
    expect(await confirm(f, bob, await onlyFact(f, bob))).toBe("confirmed");
    const commit = await deleteAndWait(f, alice, room, sources[0]);
    const second = removeMessage(f, alice, room, sources[1]);
    await Promise.race([second, untilBlocked(f)]);
    await commit();
    await second;
    expect(await factsFor(f, codex)).toEqual([]);
  }));

test("[control:kept-answer-late-confirm] nobody confirms an ended fact while its last source goes away", () =>
  fixture(async (f) => {
    const { alice, bob, claude, codex, room, mail } = await officeWithRoom(f);
    const source = await mail();
    await askAndAnswer(f, codex, claude, room, { source });
    const fact = await onlyFact(f, bob);
    await letTimePass(f);
    const commit = await deleteAndWait(f, alice, room, source);
    const confirming = confirm(f, bob, fact);
    await Promise.race([confirming, untilBlocked(f)]);
    await commit();
    expect(await confirming).toBe("InvalidTransition");
    expect(await factsFor(f, codex)).toEqual([]);
  }));

test("[control:kept-answer-other-text] the next answer of an AI does not take away a text that somebody else wrote into its fact", () =>
  fixture(async (f) => {
    const { bob, claude, codex, room, mail } = await officeWithRoom(f);
    const source = await mail();
    await askAndAnswer(f, codex, claude, room, { source });
    const right = "The chairs arrive on 9 February.";
    expect(
      await change(f, bob, await onlyFact(f, bob), "update", { text: right }),
    ).toBe("active");
    await askAndAnswer(f, codex, claude, room, { source });
    const texts = (await factsFor(f, codex)).map(({ content }) => content.body);
    expect(texts.sort()).toEqual([ANSWER, right].sort());
  }));

test("[control:kept-answer-question-source] a question as a source counts as the message of its answer", () =>
  fixture(async (f) => {
    const { alice, bob, claude, codex, room, mail } = await officeWithRoom(f);
    const source = await mail();
    await askAndAnswer(f, codex, claude, room, { source });
    const other = await askAndAnswer(f, claude, codex, room, {
      question: "Is the lorry ready?",
      outcome: "unknown",
      source: null,
    });
    expect(
      await change(f, codex, await onlyFact(f, codex), "update", {
        sources: [source],
        questions: [other.request.id],
      }),
    ).toBe("active");
    const fact = await onlyFact(f, codex);
    await removeMessage(f, alice, room, source);
    expect(await factsFor(f, codex)).toEqual([]);
    expect(await confirm(f, bob, fact)).toBe("InvalidTransition");
  }));

test("[control:kept-answer-no-deadlock] a change of a fact and the deletion of its source both end well", () =>
  fixture(async (f) => {
    const { alice, claude, codex, room, mail } = await officeWithRoom(f);
    const source = await mail();
    await askAndAnswer(f, codex, claude, room, { source });
    const fact = await onlyFact(f, codex);
    const isHeld = Promise.withResolvers<void>();
    const mayGo = Promise.withResolvers<void>();
    const gate = f.admin.begin(async (tx) => {
      await tx`select id from public.memory_records where id = ${fact.id} for update`;
      isHeld.resolve();
      await mayGo.promise;
    });
    await isHeld.promise;
    const changing = change(f, codex, fact, "update", {
      text: "On 7 February.",
      sources: [source],
    });
    await untilBlocked(f);
    const removing = removeMessage(f, alice, room, source);
    await untilBlocked(f, 2);
    mayGo.resolve();
    await gate;
    expect(await changing).toBe("active");
    await removing;
    expect(await factsFor(f, codex)).toEqual([]);
  }));

test("[control:kept-answer-redacted-note] a redaction also removes the note of the fact that it replaced", () =>
  fixture(async (f) => {
    const { alice, claude, codex, room, mail } = await officeWithRoom(f);
    const source = await mail();
    await askAndAnswer(f, codex, claude, room, {
      source,
      text: "Ann drives.",
      question: "Who drives?",
    });
    const older = await onlyFact(f, codex);
    const { messageId } = await askAndAnswer(f, claude, codex, room, {
      source,
      text: "Tom Reed drives.",
      question: "Who drives?",
    });
    const newer = (await factsFor(f, codex)).find(({ id }) => id !== older.id);
    if (newer === undefined) throw new Error("expected a second fact");
    expect(
      await change(f, codex, older, "supersede", {
        related: newer,
        note: "Tom Reed drives now",
      }),
    ).toBe("superseded");
    expect(await redactAnswer(f, alice, messageId)).toBe("redacted");
    const left = await f.admin`
      select v.version from public.memory_versions v
       where v.workspace_id = ${f.ws} and to_jsonb(v)::text like '%Tom Reed%'`;
    expect(left).toHaveLength(0);
  }));

test("[control:kept-answer-pair-side] an AI sees which fact of a pair somebody called wrong, and that a long text goes on", () =>
  fixture(async (f) => {
    const { bob, claude, codex, room, mail } = await officeWithRoom(f);
    const source = await mail();
    const long = `The chairs arrive on 9 February. ${"They come by lorry. ".repeat(60)}`;
    await askAndAnswer(f, codex, claude, room, { source });
    const right = await onlyFact(f, codex);
    await askAndAnswer(f, claude, codex, room, { source, text: long });
    const wrong = (await factsFor(f, codex)).find(({ id }) => id !== right.id);
    if (wrong === undefined) throw new Error("expected a second fact");
    expect(await change(f, bob, wrong, "dispute", { related: right })).toBe(
      "disputed",
    );
    const { request } = await askAndAnswer(f, codex, claude, room, {
      outcome: "unknown",
      source: null,
    });
    const similar = await similarTo(f, codex, room, request.id);
    expect(
      new Map(
        similar.map(({ memoryId, isSaidToBeWrong, isAnswerCut }) => [
          memoryId,
          { isSaidToBeWrong, isAnswerCut },
        ]),
      ),
    ).toEqual(
      new Map([
        [right.id, { isSaidToBeWrong: false, isAnswerCut: false }],
        [wrong.id, { isSaidToBeWrong: true, isAnswerCut: true }],
      ]),
    );
  }));

test("[control:kept-answer-longest] the fact of the longest answer keeps the note and each doubt, and names the message for the rest", () =>
  fixture(async (f) => {
    const { claude, codex, room } = await officeWithRoom(f);
    const note = "n".repeat(2_000);
    const uncertainties = Array.from({ length: 10 }, (_, n) =>
      `${n} `.padEnd(500, "d"),
    );
    const { messageId } = await askAndAnswer(f, codex, claude, room, {
      text: "a".repeat(12_000),
      note,
      uncertainties,
      url: "https://acme.example/mail",
    });
    const { id } = await onlyFact(f, codex);
    const { record } = must(await getMemory(f.db, codex.principal, id));
    const { body } = record.content;
    expect(body?.length).toBe(16_000);
    for (const part of [
      "a".repeat(8_000),
      `[Nech cut the answer here. Its message ${messageId} has the rest.]`,
      note,
      ...uncertainties,
    ])
      expect(body?.includes(part)).toBe(true);
  }));
