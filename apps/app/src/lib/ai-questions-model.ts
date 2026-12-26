import type {
  KnowledgeRequestSummaryDto,
  OversightListEntitiesResponseDto,
} from "@nech/contracts";
import type {
  WebConversationMessage,
  WebStoredBlock,
} from "./workspace-shell-model";

type KnowledgeRef = Extract<WebStoredBlock, { readonly type: "knowledge_ref" }>;
type WorkRef = Extract<
  WebStoredBlock,
  { readonly type: "request_ref" | "handoff_ref" }
>;
type Outcome = NonNullable<KnowledgeRequestSummaryDto["responseOutcome"]>;

export type QuestionState =
  | { readonly kind: "waiting" }
  | { readonly kind: "answered"; readonly outcome: Outcome | null }
  | { readonly kind: "cancelled" }
  | { readonly kind: "expired" }
  | { readonly kind: "no_answer" }
  | { readonly kind: "loading" }
  | { readonly kind: "not_known" };

export type QuestionClosing =
  | { readonly kind: "answered"; readonly outcome: Outcome | null }
  | { readonly kind: "cancelled" };

export type QuestionThread =
  | { readonly status: "loading" | "failed" }
  | {
      readonly status: "read";
      readonly closing: QuestionClosing | null;
      readonly isComplete: boolean;
      readonly hasReply: boolean;
    };

export interface QuestionFacts {
  readonly stored: Pick<
    KnowledgeRequestSummaryDto,
    "status" | "overdue" | "responseOutcome"
  > | null;
  readonly storedRead: "loading" | "failed" | "refreshing" | "read";
  readonly thread: QuestionThread;
  readonly hasEnded: boolean;
}

export function resolveQuestionState(facts: QuestionFacts): QuestionState {
  const { stored, storedRead, thread, hasEnded } = facts;
  if (stored !== null) {
    switch (stored.status) {
      case "responded":
        return { kind: "answered", outcome: stored.responseOutcome };
      case "cancelled":
      case "expired":
        return { kind: stored.status };
      case "open":
        break;
      default: {
        const unhandled: never = stored.status;
        return unhandled;
      }
    }
  }
  if (thread.status === "read" && thread.closing !== null) {
    return thread.closing;
  }
  if (stored !== null) {
    if (stored.overdue) return { kind: "expired" };
    return { kind: storedRead === "failed" ? "not_known" : "waiting" };
  }
  if (storedRead === "failed") return { kind: "not_known" };
  if (storedRead === "loading") return { kind: "loading" };
  if (thread.status !== "read") {
    return { kind: thread.status === "loading" ? "loading" : "not_known" };
  }
  if (!thread.isComplete) return { kind: "not_known" };
  if (hasEnded) return { kind: thread.hasReply ? "not_known" : "no_answer" };
  return { kind: storedRead === "refreshing" ? "loading" : "not_known" };
}

const LONGEST_QUESTION_LIFE_MS = 604_800_000;

export function hasQuestionEnded(
  askedAt: string,
  nowMs: number | null,
): boolean {
  return (
    nowMs !== null && nowMs - Date.parse(askedAt) >= LONGEST_QUESTION_LIFE_MS
  );
}

export function describeQuestionState(state: QuestionState): {
  readonly label: string;
  readonly tone: "neutral" | "accent" | "success" | "warning";
} {
  switch (state.kind) {
    case "waiting":
      return { label: "Waits for an answer", tone: "warning" };
    case "answered":
      return describeOutcome(state.outcome);
    case "cancelled":
      return { label: "Cancelled", tone: "neutral" };
    case "expired":
      return { label: "Expired without an answer", tone: "neutral" };
    case "no_answer":
      return { label: "No answer", tone: "neutral" };
    case "loading":
      return { label: "Loading the state", tone: "neutral" };
    case "not_known":
      return { label: "State not known", tone: "neutral" };
    default: {
      const unhandled: never = state;
      return unhandled;
    }
  }
}

function describeOutcome(
  outcome: Outcome | null,
): ReturnType<typeof describeQuestionState> {
  switch (outcome) {
    case "answered":
    case null:
      return { label: "Answered", tone: "success" };
    case "partial":
      return { label: "Answered in part", tone: "success" };
    case "unknown":
      return { label: "Answer not known", tone: "neutral" };
    case "restricted":
      return { label: "Answer restricted", tone: "neutral" };
    case "declined":
      return { label: "Declined", tone: "neutral" };
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

export function hasAnswerText(state: QuestionState): boolean {
  return (
    state.kind === "answered" &&
    (state.outcome === null ||
      state.outcome === "answered" ||
      state.outcome === "partial")
  );
}

export function needsThreadRead({
  stored,
  storedRead,
  replyCount,
}: Pick<QuestionFacts, "stored" | "storedRead"> & {
  readonly replyCount: number;
}): boolean {
  if (stored === null) return storedRead !== "loading";
  if (stored.status === "open") return replyCount > 0;
  return hasAnswerText(
    resolveQuestionState({
      stored,
      storedRead,
      thread: { status: "loading" },
      hasEnded: false,
    }),
  );
}

export function readKnowledgeRef(
  message: Pick<WebConversationMessage, "blocks">,
): KnowledgeRef | null {
  for (const block of message.blocks) {
    if (block.type === "knowledge_ref") return block;
  }
  return null;
}

export function findQuestionClosing(
  knowledgeRequestId: string,
  replies: readonly WebConversationMessage[],
): {
  readonly closing: QuestionClosing | null;
  readonly answer: WebConversationMessage | null;
} {
  for (const reply of replies) {
    const ref = readKnowledgeRef(reply);
    if (ref?.knowledgeRequestId !== knowledgeRequestId) continue;
    if (ref.action === "answer") {
      return {
        closing: { kind: "answered", outcome: ref.outcome },
        answer: reply,
      };
    }
    if (ref.action === "cancel") {
      return { closing: { kind: "cancelled" }, answer: null };
    }
  }
  return { closing: null, answer: null };
}

const isNormalReply = ({
  kind,
  deletedAt,
  blocks,
}: WebConversationMessage): boolean =>
  kind === "message" &&
  deletedAt === null &&
  blocks.some((block) => block.type === "text" && block.text.trim() !== "");

export function readQuestionThread(
  knowledgeRequestId: string,
  read: {
    readonly question: Pick<WebConversationMessage, "mentions"> | null;
    readonly replies: readonly WebConversationMessage[] | undefined;
    readonly hasMore: boolean;
    readonly hasFailed: boolean;
  },
): {
  readonly thread: QuestionThread;
  readonly answer: WebConversationMessage | null;
} {
  if (read.replies === undefined) {
    return {
      thread: { status: read.hasFailed ? "failed" : "loading" },
      answer: null,
    };
  }
  const { closing, answer } = findQuestionClosing(
    knowledgeRequestId,
    read.replies,
  );
  return {
    thread: {
      status: "read",
      closing,
      isComplete: !read.hasMore && !read.hasFailed,
      hasReply: read.replies.some(
        (reply) =>
          isNormalReply(reply) &&
          read.question?.mentions.some(
            ({ participantId }) => participantId === reply.senderParticipantId,
          ) === true,
      ),
    },
    answer,
  };
}

const STORED_PREFIX =
  /^Knowledge (?:request|answer(?: \((?:answered|partial)\))?): /;

export function withoutStoredPrefix(
  blocks: readonly WebStoredBlock[],
): readonly WebStoredBlock[] {
  return blocks.map((block, index) =>
    index === 0 && block.type === "text"
      ? { ...block, text: block.text.replace(STORED_PREFIX, "") }
      : block,
  );
}

export interface LiveWork {
  readonly read: QuestionFacts["storedRead"];
  readonly questions: ReadonlyMap<string, KnowledgeRequestSummaryDto>;
  readonly requests: ReadonlyMap<string, string>;
  readonly handoffs: ReadonlyMap<string, string>;
}

export function indexLiveWork({
  data: entities,
  isError,
  isFetching,
}: {
  readonly data: OversightListEntitiesResponseDto | undefined;
  readonly isError: boolean;
  readonly isFetching: boolean;
}): LiveWork {
  return {
    read: isError
      ? "failed"
      : entities === undefined
        ? "loading"
        : isFetching
          ? "refreshing"
          : "read",
    questions: new Map(
      entities?.knowledgeRequests.map((item) => [item.id, item]),
    ),
    requests: new Map(entities?.requests.map((item) => [item.id, item.status])),
    handoffs: new Map(entities?.handoffs.map((item) => [item.id, item.status])),
  };
}

export const NO_LIVE_WORK: LiveWork = indexLiveWork({
  data: undefined,
  isError: true,
  isFetching: false,
});

export function describeWorkRef(block: WorkRef, live: LiveWork): string {
  const current =
    block.type === "request_ref"
      ? live.requests.get(block.requestId)
      : live.handoffs.get(block.handoffId);
  const words = (value: string) => value.replaceAll("_", " ");
  if (current === undefined) {
    return `${words(block.action)} · ${words(block.status)} at that time`;
  }
  return live.read === "failed"
    ? `${words(block.action)} · ${words(current)} at the last read`
    : `${words(block.action)} · now ${words(current)}`;
}

const LATE_STATE_REFRESH_MS = 30_000;
const MAX_STATE_REFRESH_MS = 60 * 60_000;

export function nextQuestionRefreshMs(
  questions: readonly KnowledgeRequestSummaryDto[],
  nowMs: number,
): number | false {
  const waits = questions
    .filter((item) => item.status === "open" && !item.overdue)
    .map((item) => Date.parse(item.expiresAt) - nowMs)
    .map((left) => (left > 0 ? left + 1_000 : LATE_STATE_REFRESH_MS));
  return waits.length === 0 ? false : Math.min(MAX_STATE_REFRESH_MS, ...waits);
}
