import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  parseConversationId,
  parseKnowledgeRequestId,
  parseKnowledgeResponseId,
  parseMemoryId,
  parseMessageId,
  parseParticipantId,
  type Result,
} from "@nech/auth";
import {
  toGetKnowledgeRequestWireRecord,
  toListKnowledgeRequestsWireRecord,
  type KnowledgeRequestSummarySnapshot,
} from "../src";

const AT = new Date("2026-12-26T10:00:00.000Z");
const NOW = new Date("2026-12-26T09:00:00.000Z");

function made<T>(parse: (raw: string) => Result<T, unknown>): T {
  const id = parse(randomUUID());
  if (!id.ok) throw new Error("expected an ID");
  return id.value;
}

const asker = made(parseParticipantId);
const asked = made(parseParticipantId);

const question = (
  change: Partial<KnowledgeRequestSummarySnapshot> = {},
): KnowledgeRequestSummarySnapshot => ({
  id: made(parseKnowledgeRequestId),
  conversationId: made(parseConversationId),
  requesterParticipantId: asker,
  recipientParticipantId: asked,
  question: "When do the 40 chairs arrive?",
  purpose: "Plan the lorry",
  domains: [],
  sourcesRequested: false,
  followUpAllowed: true,
  persistencePreference: "thread",
  status: "open",
  expiryTrigger: null,
  originMessageId: made(parseMessageId),
  correlationId: randomUUID(),
  expiresAt: AT,
  createdAt: AT,
  updatedAt: AT,
  terminalAt: null,
  responseOutcome: null,
  waitsForPerson: false,
  ...change,
});

const ended = () =>
  question({ status: "expired", expiryTrigger: "sweep", terminalAt: AT });

const withFact = () =>
  question({
    similarFacts: [
      {
        memoryId: made(parseMemoryId),
        question: "When do the chairs arrive?",
        answer: "On 6 February.",
        isAnswerCut: false,
        isSaidToBeWrong: false,
        saidByParticipantId: asked,
        saidByDisplayName: "Claude",
        keptAt: AT,
        endsAt: AT,
        answerMessageId: made(parseMessageId),
        confirmedByParticipantId: null,
        confirmedByDisplayName: null,
        confirmedAt: null,
        doesNotAgreeWith: null,
      },
    ],
  });

const readerOf = (
  participantId: typeof asker,
  canReadMessages = true,
  canAnswer = true,
) => ({
  reader: { participantId, canReadMessages, canAnswer },
});

const stepOfList = (
  requests: readonly KnowledgeRequestSummarySnapshot[],
  participantId?: typeof asker,
  canReadMessages = true,
  canAnswer = true,
) =>
  toListKnowledgeRequestsWireRecord(
    {
      requests,
      hasMore: false,
      nextCursor: null,
      ...(participantId === undefined
        ? {}
        : readerOf(participantId, canReadMessages, canAnswer)),
    },
    NOW,
  ).nextStep;

test("[control:next-step-names-questions] the asker reads which of their questions nobody answered", () => {
  const [first, second, open] = [ended(), ended(), question()];
  const step = stepOfList([first, open, second], asker);
  expect(step).toContain(`in their time: ${first.id}, ${second.id}.`);
  expect(step).not.toContain(open.id);
  expect(stepOfList([first], asked)).toBeUndefined();
  expect(stepOfList([first])).toBeUndefined();
});

test("[control:next-step-cancelled] the asker reads that a question ended with no answer because of somebody else", () => {
  const cancelled = question({ status: "cancelled", terminalAt: AT });
  const step = stepOfList([cancelled, question()], asker);
  expect(step).toBe(
    `These questions were cancelled before an answer came: ${cancelled.id}. If you did not cancel them, the one you asked has no access any more, or somebody removed the text. Ask somebody else, or ask your person.`,
  );
  expect(stepOfList([cancelled], asked)).toBeUndefined();
});

test("[control:next-step-no-right-to-read] an asker who cannot read messages does not read that nobody answered", () => {
  const question = ended();
  const step = stepOfList([question], asker, false);
  expect(step).not.toContain("Nobody answered");
  expect(step).toContain(question.id);
  expect(step).toContain("messages:read");
});

test("[control:next-step-no-right-to-answer] an AI with no right to answer reads only the way that is open to it", () => {
  const step = stepOfList([question()], asked, true, false);
  expect(step).toBe(
    "Answer an open question with a normal message below it, with its originMessageId as threadRootMessageId. When your message there waits for your person already, write no second one.",
  );
});

test("[control:next-step-keeps-each] one list gives the step for a question with no answer, for an open question and for a fact", () => {
  const mine = { ...ended(), requesterParticipantId: asked };
  const step = stepOfList([mine, withFact()], asked) ?? "";
  const places = [
    mine.id,
    "answer_knowledge_request",
    "The facts in similarFacts",
  ].map((words) => step.indexOf(words));
  expect(places).not.toContain(-1);
  expect(places).toEqual(places.toSorted((a, b) => a - b));
});

test("[control:next-step-how-to-answer] only the one who was asked reads how to answer, and only while the question is open", () => {
  expect(stepOfList([question()], asked)).toContain(
    "with its originMessageId as threadRootMessageId",
  );
  expect(stepOfList([question()], asker)).toBeUndefined();
  expect(
    stepOfList([question({ waitsForPerson: true })], asked),
  ).toBeUndefined();
  expect(
    stepOfList([question({ status: "responded", terminalAt: AT })], asked),
  ).toBeUndefined();
});

const answeredWith = (takesAnAnswer: boolean, expiresAt = AT) => ({
  request: question({
    status: "responded",
    responseOutcome: "answered",
    terminalAt: AT,
    expiresAt,
  }),
  response: {
    id: made(parseKnowledgeResponseId),
    responderParticipantId: asked,
    outcome: "answered" as const,
    answer: "I look into it.",
    note: null,
    sources: [],
    uncertainties: [],
    asOfAt: null,
    messageId: made(parseMessageId),
    createdAt: AT,
    personDecision: null,
    laterReplyMessageId: made(parseMessageId),
    takesAnAnswer,
  },
});

const stepOf = (
  detail: ReturnType<typeof answeredWith>,
  participantId: typeof asker | undefined,
  canAnswer = true,
) =>
  toGetKnowledgeRequestWireRecord(
    {
      ...detail,
      ...(participantId === undefined
        ? {}
        : readerOf(participantId, true, canAnswer)),
    },
    NOW,
  ).nextStep;

test("[control:next-step-later-reply] the asker and the asked AI read different steps about a later reply, and nobody else reads one", () => {
  const detail = answeredWith(true);
  expect(stepOf(detail, asker)).toContain("Read the later reply in the thread");
  expect(stepOf(detail, asked)).toContain(
    `send it with answer_knowledge_request before ${AT.toISOString()}`,
  );
  expect(stepOf(detail, asked, false)).toBeUndefined();
  expect(stepOf(detail, made(parseParticipantId))).toBeUndefined();
  expect(stepOf(detail, undefined)).toBeUndefined();
});

test("[control:next-step-final-answer] the asked AI reads no step that the server refuses, after a stored answer, while an answer waits, or after the end", () => {
  for (const detail of [answeredWith(false), answeredWith(true, NOW)]) {
    expect(stepOf(detail, asked)).toBeUndefined();
    expect(stepOf(detail, asker)).toContain("Read the later reply");
  }
});
