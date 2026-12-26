import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { addAi, addPerson, useTool } from "./ai-tools";
import {
  field,
  record,
  withConnect,
  type ConnectFixture,
} from "./b17-connect-routes.test";

const ANSWER = "The chairs arrive on 6 February.";

function itemsOf(value: unknown) {
  if (!Array.isArray(value)) throw new Error("expected a list");
  return value.map(record);
}

async function asks(
  f: ConnectFixture,
  token: string,
  recipientParticipantId: string,
  question: string,
) {
  const { data } = await useTool(f, token, "ask_agent", {
    conversationId: f.channel,
    recipientParticipantId,
    question,
    purpose: "Plan the lorry",
    idempotencyKey: randomUUID(),
  });
  return data;
}

const answers = async (
  f: ConnectFixture,
  token: string,
  knowledgeRequestId: string,
  answer: string,
  messageId: string,
) =>
  (
    await useTool(f, token, "answer_knowledge_request", {
      knowledgeRequestId,
      outcome: "answered",
      answer,
      sources: [{ kind: "message", messageId }],
      idempotencyKey: randomUUID(),
    })
  ).data;

test("[control:kept-answer-tools] with only the tools of Nech, a second AI gets the answer of the first question with its source", () =>
  withConnect(async (f) => {
    const claude = await addAi(f, "Claude", f.owner);
    const codex = await addAi(f, "Codex", f.owner);
    const mail = field(
      (
        await useTool(f, codex.token, "messages_send", {
          conversationId: f.channel,
          blocks: [{ type: "text", text: "Mail of Acme: 6 February" }],
          idempotencyKey: randomUUID(),
        })
      ).data,
      "id",
    );
    const first = await asks(
      f,
      codex.token,
      claude.id,
      "When do the 40 chairs arrive?",
    );
    expect(first.nextStep).toBeUndefined();
    const answered = await answers(
      f,
      claude.token,
      field(record(first.request), "id"),
      ANSWER,
      mail,
    );
    const kept = record(answered.keptFact);
    expect(answered.similarFacts).toBeUndefined();

    const second = await asks(
      f,
      codex.token,
      claude.id,
      "When do the chairs of Acme arrive?",
    );
    const fact = {
      memoryId: kept.memoryId,
      question: "When do the 40 chairs arrive?",
      answer: ANSWER,
      saidByDisplayName: "Claude",
      answerMessageId: answered.messageId,
      endsAt: kept.endsAt,
      confirmedAt: null,
      doesNotAgreeWith: null,
    };
    expect(record(second.request).similarFacts).toEqual([
      expect.objectContaining(fact),
    ]);
    expect(second.nextStep).toContain("cancel_knowledge_request");

    const list = await useTool(f, claude.token, "list_knowledge_requests", {
      role: "recipient",
      status: "open",
    });
    expect(itemsOf(list.data.requests)[0]?.similarFacts).toEqual([
      expect.objectContaining(fact),
    ]);
    expect(list.data.nextStep).toContain("answerMessageId");
    const cited = await answers(
      f,
      claude.token,
      field(record(second.request), "id"),
      "On 6 February, as before.",
      field(answered, "messageId"),
    );
    expect(cited.keptFact).toBeUndefined();

    const found = await useTool(f, codex.token, "search_memories", {
      text: "chairs arrive",
    });
    expect(
      itemsOf(found.data.hits).map((hit) => record(hit.record).fact),
    ).toEqual([
      {
        endsAt: kept.endsAt,
        answerMessageId: answered.messageId,
        saidByDisplayName: "Claude",
        confirmedByDisplayName: null,
        doesNotAgreeWith: null,
      },
    ]);
  }));

test("[control:kept-answer-old-app] a person gets the new parts of a fact only when the page asks for them", () =>
  withConnect(async (f) => {
    const claude = await addAi(f, "Claude", f.owner);
    const codex = await addAi(f, "Codex", f.owner);
    const bob = await addPerson(f, "Bob");
    const mail = field(
      (
        await useTool(f, codex.token, "messages_send", {
          conversationId: f.channel,
          blocks: [{ type: "text", text: "Mail of Acme: 6 February" }],
          idempotencyKey: randomUUID(),
        })
      ).data,
      "id",
    );
    const question = await asks(
      f,
      codex.token,
      claude.id,
      "When do the chairs arrive?",
    );
    const { keptFact } = await answers(
      f,
      claude.token,
      field(record(question.request), "id"),
      ANSWER,
      mail,
    );
    const memoryId = field(record(keptFact), "memoryId");
    const read = async (path: string) => {
      const response = await f.request(`/v1/${path}`, bob.token);
      expect(response.status).toBe(200);
      return record(await response.json());
    };
    const detail = `memories/detail?memoryId=${memoryId}`;
    expect(record((await read(detail)).record)).not.toHaveProperty("fact");
    expect(
      record((await read(`${detail}&includeFact=true`)).record).fact,
    ).toMatchObject({
      endsAt: expect.any(String),
    });
    const confirmed = await f.request(
      "/v1/memories/confirm",
      bob.token,
      "POST",
      {
        memoryId,
        expectedVersion: 1,
        idempotencyKey: randomUUID(),
      },
    );
    expect(confirmed.status).toBe(200);
    expect(
      record((await read(`${detail}&includeFact=true`)).record),
    ).toMatchObject({
      confirmedByParticipantId: bob.id,
      fact: { endsAt: null },
    });
    const refused = await useTool(f, claude.token, "update_memory", {
      memoryId,
      expectedVersion: 2,
      title: "When do the chairs arrive?",
      body: "On 9 February.",
      idempotencyKey: randomUUID(),
    });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("call dispute_memory");
  }));

test("[control:kept-answer-tools-warn] an AI reads that a similar fact goes on, and that somebody called it wrong", () =>
  withConnect(async (f) => {
    const claude = await addAi(f, "Claude", f.owner);
    const codex = await addAi(f, "Codex", f.owner);
    const mail = field(
      (
        await useTool(f, codex.token, "messages_send", {
          conversationId: f.channel,
          blocks: [{ type: "text", text: "Mail of Acme: 6 February" }],
          idempotencyKey: randomUUID(),
        })
      ).data,
      "id",
    );
    const ask = () =>
      asks(f, codex.token, claude.id, "When do the 40 chairs arrive?");
    const { keptFact } = await answers(
      f,
      claude.token,
      field(record((await ask()).request), "id"),
      `${ANSWER} ${"They come by lorry. ".repeat(60)}`,
      mail,
    );
    const long = await ask();
    expect(itemsOf(record(long.request).similarFacts)[0]).toMatchObject({
      isAnswerCut: true,
    });
    expect(long.nextStep).toContain("get_memory");
    expect(long.nextStep).not.toContain("isSaidToBeWrong");

    const disputed = await useTool(f, codex.token, "dispute_memory", {
      memoryId: field(record(keptFact), "memoryId"),
      expectedVersion: 1,
      reason: "The mail says 9 February",
      idempotencyKey: randomUUID(),
    });
    expect(disputed.isError).toBe(false);
    const wrong = await ask();
    expect(itemsOf(record(wrong.request).similarFacts)[0]).toMatchObject({
      isSaidToBeWrong: true,
    });
    expect(wrong.nextStep).toContain("isSaidToBeWrong");
  }));
