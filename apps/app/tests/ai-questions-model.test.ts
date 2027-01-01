import { describe, expect, test } from "bun:test";
import type {
  KnowledgeRequestSummaryDto,
  OversightListEntitiesResponseDto,
} from "@nech/contracts";
import {
  describeQuestionState,
  describeWorkRef,
  findQuestionClosing,
  hasAnswerText,
  hasQuestionEnded,
  indexLiveWork,
  needsThreadRead,
  nextQuestionRefreshMs,
  NO_LIVE_WORK,
  readQuestionThread,
  resolveQuestionState,
  withoutStoredPrefix,
  type QuestionFacts,
  type QuestionThread,
} from "../src/lib/ai-questions-model";
import type { WebConversationMessage } from "../src/lib/workspace-shell-model";

const QUESTION = "a1111111-1111-4111-8111-111111111111";
const OTHER = "a2222222-2222-4222-8222-222222222222";
const NOW = Date.parse("2026-12-24T12:00:00.000Z");

const outcomes = [
  "answered",
  "partial",
  "unknown",
  "restricted",
  "declined",
] as const;

const threads: readonly QuestionThread[] = [
  { status: "loading" },
  { status: "failed" },
  { status: "read", closing: null, isComplete: true, hasReply: false },
  { status: "read", closing: null, isComplete: true, hasReply: true },
  { status: "read", closing: null, isComplete: false, hasReply: false },
  {
    status: "read",
    closing: { kind: "cancelled" },
    isComplete: true,
    hasReply: false,
  },
  ...outcomes.map((outcome) => ({
    status: "read" as const,
    closing: { kind: "answered" as const, outcome },
    isComplete: true,
    hasReply: false,
  })),
];

const storedFacts: readonly NonNullable<QuestionFacts["stored"]>[] = [
  { status: "open", overdue: false, responseOutcome: null },
  { status: "open", overdue: true, responseOutcome: null },
  { status: "cancelled", overdue: false, responseOutcome: null },
  { status: "expired", overdue: false, responseOutcome: null },
  ...outcomes.map((responseOutcome) => ({
    status: "responded" as const,
    overdue: false,
    responseOutcome,
  })),
];

const FINAL = new Set(["answered", "cancelled", "expired"]);

function question(
  overrides: Partial<KnowledgeRequestSummaryDto>,
): KnowledgeRequestSummaryDto {
  return {
    id: QUESTION,
    conversationId: OTHER,
    requesterParticipantId: OTHER,
    recipientParticipantId: OTHER,
    question: "Which key?",
    purpose: "Deploy",
    domains: [],
    sourcesRequested: false,
    followUpAllowed: false,
    persistencePreference: "none",
    status: "open",
    expiryTrigger: null,
    originMessageId: null,
    correlationId: QUESTION,
    expiresAt: "2026-12-24T12:05:00.000Z",
    overdue: false,
    createdAt: "2026-12-24T11:00:00.000Z",
    updatedAt: "2026-12-24T11:00:00.000Z",
    terminalAt: null,
    responseOutcome: null,
    ...overrides,
  };
}

function entities(
  knowledgeRequests: readonly KnowledgeRequestSummaryDto[],
): OversightListEntitiesResponseDto {
  return {
    accessScope: "agent_owner",
    conversationId: OTHER,
    requests: [],
    handoffs: [],
    approvals: [],
    knowledgeRequests,
    memories: [],
    artefacts: [],
  };
}

function reply(
  sequence: string,
  blocks: Extract<
    WebConversationMessage,
    { status: "live" | "redacted" }
  >["blocks"],
): WebConversationMessage {
  return {
    status: "live",
    id: `b${sequence.padStart(7, "0")}-1111-4111-8111-111111111111`,
    conversationId: OTHER,
    senderParticipantId: OTHER,
    senderDisplayName: "Claude",
    senderHandle: "claude",
    sequence,
    postedAt: "2026-12-24T11:30:00.000Z",
    threadRootMessageId: QUESTION,
    broadcastToChannel: false,
    replyCount: 0,
    latestReplyAt: null,
    latestReply: null,
    revisionCount: 0,
    editedAt: null,
    deletedAt: null,
    kind: "knowledge_response",
    requestId: null,
    handoffId: null,
    knowledgeRequestId: QUESTION,
    correlationId: null,
    causationId: null,
    blocks,
    mentions: [],
  };
}

describe("The state of a question between two AI", () => {
  test("[control:b03-current-state] each stored status and outcome gives one label, also while the Thread loads or fails", () => {
    const labels = storedFacts.map((stored) =>
      threads.slice(0, 2).map(
        (thread) =>
          describeQuestionState(
            resolveQuestionState({
              stored,
              storedRead: "read",
              thread,
              hasEnded: false,
            }),
          ).label,
      ),
    );
    expect(labels).toEqual(
      [
        "Waits for an answer",
        "Expired without an answer",
        "Cancelled",
        "Expired without an answer",
        "Answered",
        "Answered in part",
        "Answer not known",
        "Answer restricted",
        "Declined",
      ].map((label) => [label, label]),
    );
  });

  test("[control:b03-never-reopens] one final fact from any source gives a final state", () => {
    for (const stored of [null, ...storedFacts]) {
      for (const storedRead of [
        "loading",
        "failed",
        "refreshing",
        "read",
      ] as const) {
        for (const thread of threads) {
          const hasFinalFact =
            (stored !== null && (stored.status !== "open" || stored.overdue)) ||
            (thread.status === "read" && thread.closing !== null);
          const state = resolveQuestionState({
            stored,
            storedRead,
            thread,
            hasEnded: true,
          });
          expect(FINAL.has(state.kind)).toBe(hasFinalFact);
          if (stored === null) expect(state.kind).not.toBe("waiting");
        }
      }
    }
  });

  test("[control:b03-not-known] a question with no recorded state never shows as open", () => {
    const at = (
      storedRead: QuestionFacts["storedRead"],
      thread: QuestionThread,
    ) =>
      resolveQuestionState({ stored: null, storedRead, thread, hasEnded: true })
        .kind;
    expect(at("loading", { status: "loading" })).toBe("loading");
    expect(at("read", { status: "loading" })).toBe("loading");
    expect(at("failed", { status: "failed" })).toBe("not_known");
    const complete = {
      status: "read",
      closing: null,
      isComplete: true,
      hasReply: false,
    } as const;
    expect(at("read", complete)).toBe("no_answer");
    expect(at("read", { ...complete, hasReply: true })).toBe("not_known");
    expect(at("failed", complete)).toBe("not_known");
    expect(at("loading", complete)).toBe("loading");
    expect(at("read", { ...complete, isComplete: false })).toBe("not_known");
  });

  test("[control:b03-failed-refresh] a refresh that failed keeps a final state and shows nothing else as current", () => {
    const kept = (item: KnowledgeRequestSummaryDto) => {
      const live = indexLiveWork({
        data: entities([item]),
        isError: true,
        isFetching: false,
      });
      return resolveQuestionState({
        stored: live.questions.get(QUESTION) ?? null,
        storedRead: live.read,
        thread: {
          status: "read",
          closing: null,
          isComplete: true,
          hasReply: false,
        },
        hasEnded: true,
      }).kind;
    };
    expect(kept(question({ id: OTHER }))).toBe("not_known");
    expect(kept(question({}))).toBe("not_known");
    expect(kept(question({ status: "cancelled" }))).toBe("cancelled");
    expect(kept(question({ overdue: true }))).toBe("expired");
    const readOf = (isFetching: boolean) =>
      indexLiveWork({ data: entities([]), isError: false, isFetching }).read;
    expect([readOf(false), readOf(true)]).toEqual(["read", "refreshing"]);
    expect(
      readQuestionThread(QUESTION, {
        question: null,
        replies: [],
        hasMore: false,
        hasFailed: true,
      }).thread,
    ).toEqual({
      status: "read",
      closing: null,
      isComplete: false,
      hasReply: false,
    });
  });

  test("[control:reply-answer-old-question] an older question with a normal reply of the asked AI does not show No answer", () => {
    const said = (text: string) => ({
      ...reply("7", [{ type: "text", text }]),
      kind: "message" as const,
    });
    const normal = said("The bank is in London.");
    const mention = (participantId: string) => ({
      question: {
        mentions: [
          {
            participantId,
            displayName: "Claude",
            handle: null,
            kind: "agent" as const,
            source: "explicit" as const,
          },
        ],
      },
    });
    const stateOf = (
      read: Pick<Parameters<typeof readQuestionThread>[1], "question">,
      replies: readonly WebConversationMessage[],
    ) =>
      resolveQuestionState({
        stored: null,
        storedRead: "read",
        thread: readQuestionThread(QUESTION, {
          ...read,
          replies,
          hasMore: false,
          hasFailed: false,
        }).thread,
        hasEnded: true,
      }).kind;
    const asked = mention(normal.senderParticipantId);
    expect(stateOf(asked, [normal])).toBe("not_known");
    expect(stateOf(asked, [])).toBe("no_answer");
    expect(stateOf(mention(QUESTION), [normal])).toBe("no_answer");
    expect(stateOf(asked, [said(" ")])).toBe("no_answer");
  });

  test("[control:b03-must-have-ended] a question has no answer only after the longest life of a question", () => {
    const at = (storedRead: QuestionFacts["storedRead"], hasEnded: boolean) =>
      resolveQuestionState({
        stored: null,
        storedRead,
        thread: {
          status: "read",
          closing: null,
          isComplete: true,
          hasReply: false,
        },
        hasEnded,
      }).kind;
    expect(at("read", false)).toBe("not_known");
    expect(at("refreshing", false)).toBe("loading");
    expect(at("read", true)).toBe("no_answer");
    expect(at("refreshing", true)).toBe("no_answer");
    const asked = "2026-12-17T12:00:00.000Z";
    expect(hasQuestionEnded(asked, NOW)).toBe(true);
    expect(hasQuestionEnded(asked, NOW - 1)).toBe(false);
    expect(hasQuestionEnded(asked, null)).toBe(false);
  });

  test("[control:b03-answer-in-thread] the answer is the reply that names the question, not the newest reply", () => {
    const answer = reply("2", [
      { type: "text", text: "Knowledge answer (partial): Use the blue key" },
      {
        type: "knowledge_ref",
        knowledgeRequestId: QUESTION,
        action: "answer",
        status: "responded",
        outcome: "partial",
      },
    ]);
    const foreign = reply("1", [
      { type: "text", text: "Knowledge answer (answered): Another question" },
      {
        type: "knowledge_ref",
        knowledgeRequestId: OTHER,
        action: "answer",
        status: "responded",
        outcome: "answered",
      },
    ]);
    const later = reply("3", [{ type: "text", text: "Thanks" }]);
    const found = findQuestionClosing(QUESTION, [foreign, answer, later]);
    expect(found.answer?.id).toBe(answer.id);
    expect(found.closing).toEqual({ kind: "answered", outcome: "partial" });
    expect(withoutStoredPrefix(answer.blocks)[0]).toEqual({
      type: "text",
      text: "Use the blue key",
    });
    expect(findQuestionClosing(QUESTION, [later])).toEqual({
      closing: null,
      answer: null,
    });
  });

  test("[control:b03-reads-thread] an open question with a reply reads its Thread, because the state read can be old", () => {
    const at = (
      stored: QuestionFacts["stored"],
      storedRead: QuestionFacts["storedRead"],
      replyCount: number,
    ) => needsThreadRead({ stored, storedRead, replyCount });
    const open = {
      status: "open",
      overdue: false,
      responseOutcome: null,
    } as const;
    const responded = { ...open, status: "responded" } as const;
    expect(at(open, "read", 1)).toBe(true);
    expect(at(open, "read", 0)).toBe(false);
    expect(at({ ...open, overdue: true }, "read", 1)).toBe(true);
    expect(at({ ...open, status: "cancelled" }, "read", 1)).toBe(false);
    expect(at({ ...responded, responseOutcome: "answered" }, "read", 1)).toBe(
      true,
    );
    expect(at({ ...responded, responseOutcome: "declined" }, "read", 1)).toBe(
      false,
    );
    expect(at(null, "loading", 1)).toBe(false);
    expect(at(null, "failed", 1)).toBe(true);
  });

  test("[control:b03-withheld] a declined, restricted or unknown answer has no text to load", () => {
    expect(
      outcomes.filter((outcome) =>
        hasAnswerText({ kind: "answered", outcome }),
      ),
    ).toEqual(["answered", "partial"]);
    expect(hasAnswerText({ kind: "waiting" })).toBe(false);
  });

  test("[control:b03-expiry-refresh] the page reads the state again just after the first open question ends", () => {
    const later = question({ expiresAt: "2026-12-24T12:30:00.000Z" });
    expect(nextQuestionRefreshMs([later, question({})], NOW)).toBe(301_000);
    expect(
      nextQuestionRefreshMs(
        [question({ expiresAt: "2026-12-24T11:59:00.000Z" })],
        NOW,
      ),
    ).toBe(30_000);
    expect(
      nextQuestionRefreshMs(
        [question({ expiresAt: "2026-12-30T12:00:00.000Z" })],
        NOW,
      ),
    ).toBe(3_600_000);
    expect(
      nextQuestionRefreshMs(
        [question({ status: "responded" }), question({ overdue: true })],
        NOW,
      ),
    ).toBe(false);
  });

  test("[control:b03-live-work] a Request and a Handoff show the status of now, or say that it is from that time", () => {
    const request = {
      type: "request_ref",
      requestId: QUESTION,
      action: "ask_input",
      status: "needs_input",
    } as const;
    const handoff = {
      type: "handoff_ref",
      handoffId: OTHER,
      action: "create",
      status: "open",
    } as const;
    expect(describeWorkRef(request, NO_LIVE_WORK)).toBe(
      "ask input · needs input at that time",
    );
    const live = {
      ...NO_LIVE_WORK,
      read: "read" as const,
      requests: new Map([[QUESTION, "completed"]]),
      handoffs: new Map([[OTHER, "accepted"]]),
    };
    expect(describeWorkRef(request, live)).toBe("ask input · now completed");
    expect(describeWorkRef(handoff, live)).toBe("create · now accepted");
    expect(describeWorkRef(request, { ...live, read: "failed" })).toBe(
      "ask input · completed at the last read",
    );
  });
});
