import {
  buildAiSetupQuestionKey,
  type AiSetupQuestion,
  type AskKnowledgeResponseDto,
  type ClientApproval,
} from "@nech/contracts";
import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { askForTopics, fetchQuestionsSince } from "../ai-topics/ai-topics-api";
import { hasTopics, isEarlyTopicsReply } from "../../lib/early-topics-reply";
import { fetchKnowledgeDetail } from "../knowledge/knowledge-api";
import { fetchConnectionApprovals } from "./ai-setup-api";
import { forgetSetupStart, rememberSetupStart } from "./ai-setup-memory";
import {
  findCurrentApproval,
  resolveSnapshotProgress,
  type AiSetupQuestionState,
  type AiSetupSnapshot,
} from "./ai-setup-model";

export const AI_SETUP_POLL_MS = 2_000;
const READ_LIMIT_MS = 30_000;

export interface AiSetupSession {
  readonly workspaceSlug: string;
  readonly session: number;
  readonly open: boolean;
  readonly readOpenedAtMs: () => number;
}

function toSetupQuestion(
  { status, createdAt }: AskKnowledgeResponseDto["request"],
  answer: string | null,
): AiSetupQuestion {
  switch (status) {
    case "open":
      return { status, askedAt: createdAt };
    case "responded":
      return { status, answer };
    case "cancelled":
    case "expired":
      return { status };
    default: {
      const unreachable: never = status;
      return unreachable;
    }
  }
}

function carryQuestion(
  previous: AiSetupSnapshot | undefined,
  approval: ClientApproval | null,
): AiSetupQuestionState {
  if (
    previous === undefined ||
    previous.approval === null ||
    approval === null ||
    buildAiSetupQuestionKey(previous.approval) !==
      buildAiSetupQuestionKey(approval)
  ) {
    return { kind: "unsent" };
  }
  return previous.question;
}

function findEarlierQuestion(
  question: AiSetupQuestionState,
): string | undefined {
  switch (question.kind) {
    case "unsent":
      return undefined;
    case "failed":
      return question.earlierQuestionId;
    case "sent":
      return question.knowledgeRequestId;
    default: {
      const unreachable: never = question;
      return unreachable;
    }
  }
}

async function sendTestQuestion(
  workspaceSlug: string,
  approval: ClientApproval,
  earlierQuestionId: string | undefined,
  signal: AbortSignal,
  limit: AbortSignal,
): Promise<AiSetupQuestionState> {
  const asked = await askForTopics({
    workspaceSlug,
    participantId: approval.participantId,
    idempotencyKey: buildAiSetupQuestionKey(approval, earlierQuestionId),
    signal,
    limit,
  });
  const earlier = earlierQuestionId === undefined ? {} : { earlierQuestionId };
  if (!asked.ok) {
    return {
      kind: "failed",
      message: asked.message,
      sendAgain: false,
      ...earlier,
    };
  }
  const { conversationId, request } = asked;
  return {
    kind: "sent",
    conversationId,
    knowledgeRequestId: request.id,
    question: toSetupQuestion(request, null),
    ...earlier,
  };
}

type SentQuestion = Extract<AiSetupQuestionState, { readonly kind: "sent" }>;

async function findLastQuestion(
  workspaceSlug: string,
  { participantId, approvedAt }: ClientApproval,
  signal: AbortSignal,
): Promise<SentQuestion | null> {
  const [last, earlier] = await fetchQuestionsSince({
    workspaceSlug,
    participantId,
    since: approvedAt,
    signal,
  });
  return last === undefined
    ? null
    : {
        kind: "sent",
        conversationId: last.conversationId,
        knowledgeRequestId: last.id,
        question: toSetupQuestion(last, null),
        ...(earlier === undefined ? {} : { earlierQuestionId: earlier.id }),
      };
}

async function readTopicsOfEarlier(
  workspaceSlug: string,
  earlierQuestionId: string | undefined,
  signal: AbortSignal,
): Promise<SentQuestion | null> {
  if (earlierQuestionId === undefined) return null;
  const { request, response } = await fetchKnowledgeDetail({
    workspaceSlug,
    knowledgeRequestId: earlierQuestionId,
    signal,
  });
  const answer = response?.answer ?? null;
  return hasTopics(answer)
    ? {
        kind: "sent",
        conversationId: request.conversationId,
        knowledgeRequestId: request.id,
        question: toSetupQuestion(request, answer),
      }
    : null;
}

async function readAnswer(
  workspaceSlug: string,
  snapshot: AiSetupSnapshot,
  sent: SentQuestion,
  signal: AbortSignal,
): Promise<AiSetupSnapshot> {
  const detail = await fetchKnowledgeDetail({
    workspaceSlug,
    knowledgeRequestId: sent.knowledgeRequestId,
    signal,
  });
  const question: AiSetupQuestion = isEarlyTopicsReply(
    detail,
    Date.parse(snapshot.observedAt),
  )
    ? { status: "no_topics" }
    : toSetupQuestion(detail.request, detail.response?.answer ?? null);
  const late =
    question.status === "responded"
      ? null
      : await readTopicsOfEarlier(
          workspaceSlug,
          sent.earlierQuestionId,
          signal,
        );
  return endWhenAnswered(workspaceSlug, {
    ...snapshot,
    question: late ?? { ...sent, question },
  });
}

function endWhenAnswered(
  workspaceSlug: string,
  snapshot: AiSetupSnapshot,
): AiSetupSnapshot {
  if (isAnswered(snapshot)) forgetSetupStart(workspaceSlug);
  return snapshot;
}

export async function advanceAiSetup({
  workspaceSlug,
  openedAtMs,
  previous,
  signal,
  limit,
}: {
  readonly workspaceSlug: string;
  readonly openedAtMs: number;
  readonly previous: AiSetupSnapshot | undefined;
  readonly signal: AbortSignal;
  readonly limit: AbortSignal;
}): Promise<AiSetupSnapshot> {
  const view = await fetchConnectionApprovals({ workspaceSlug, signal });
  const openForMs = Math.max(0, Date.now() - openedAtMs);
  const openedAt =
    previous?.openedAt ??
    new Date(Date.parse(view.observedAt) - openForMs).toISOString();
  const startedAt =
    previous?.startedAt ?? rememberSetupStart(workspaceSlug, openedAt);
  const approval = findCurrentApproval(view.approvals, startedAt);
  const question = carryQuestion(previous, approval);
  const snapshot: AiSetupSnapshot = {
    startedAt,
    openedAt,
    observedAt: view.observedAt,
    approval,
    question,
  };
  if (question.kind === "sent" && question.sendAgain !== true) {
    return readAnswer(workspaceSlug, snapshot, question, signal);
  }
  const earlierQuestionId = findEarlierQuestion(question);
  const late = await readTopicsOfEarlier(
    workspaceSlug,
    earlierQuestionId,
    signal,
  );
  if (late !== null)
    return endWhenAnswered(workspaceSlug, { ...snapshot, question: late });
  if (question.kind === "failed" && !question.sendAgain) return snapshot;
  const progress = resolveSnapshotProgress(snapshot);
  if (progress.kind !== "signed_in" && progress.kind !== "no_topics")
    return snapshot;
  const sent =
    (previous === undefined
      ? await findLastQuestion(workspaceSlug, progress.approval, signal)
      : null) ??
    (await sendTestQuestion(
      workspaceSlug,
      progress.approval,
      earlierQuestionId,
      signal,
      limit,
    ));
  if (
    sent.kind !== "sent" ||
    (previous !== undefined && sent.question.status !== "responded")
  ) {
    return { ...snapshot, question: sent };
  }
  const read = await readAnswer(workspaceSlug, snapshot, sent, signal);
  const answeredBeforeOpen =
    Date.parse(progress.approval.approvedAt) <= Date.parse(openedAt);
  if (previous !== undefined || !answeredBeforeOpen || !isAnswered(read)) {
    return read;
  }
  return {
    ...snapshot,
    startedAt: rememberSetupStart(workspaceSlug, openedAt),
    approval: null,
  };
}

function isAnswered(snapshot: AiSetupSnapshot | undefined): boolean {
  return (
    snapshot !== undefined &&
    resolveSnapshotProgress(snapshot).kind === "answered"
  );
}

async function withinLimit<Value>(
  closed: AbortSignal,
  run: (signals: {
    readonly signal: AbortSignal;
    readonly limit: AbortSignal;
  }) => Promise<Value>,
): Promise<Value> {
  const limit = new AbortController();
  const read = new AbortController();
  const stopRead = () => read.abort();
  closed.addEventListener("abort", stopRead);
  const timer = setTimeout(() => {
    limit.abort();
    stopRead();
  }, READ_LIMIT_MS);
  try {
    return await run({ signal: read.signal, limit: limit.signal });
  } finally {
    clearTimeout(timer);
    closed.removeEventListener("abort", stopRead);
  }
}

export function aiSetupQueryOptions({
  workspaceSlug,
  session,
  open,
  readOpenedAtMs,
}: AiSetupSession) {
  const queryKey = ["ai-setup", workspaceSlug, session] as const;
  return queryOptions({
    queryKey,
    queryFn: ({ client, signal }) =>
      withinLimit(signal, (signals) =>
        advanceAiSetup({
          workspaceSlug,
          openedAtMs: readOpenedAtMs(),
          previous: client.getQueryData<AiSetupSnapshot>(queryKey),
          ...signals,
        }),
      ),
    enabled: open,
    gcTime: 0,
    retry: false,
    networkMode: "always",
    refetchInterval: ({ state }) =>
      isAnswered(state.data) ? false : AI_SETUP_POLL_MS,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: ({ state }) =>
      isAnswered(state.data) ? false : "always",
  });
}

export async function sendTestQuestionAgain(
  client: QueryClient,
  setup: AiSetupSession,
): Promise<void> {
  const { queryKey } = aiSetupQueryOptions(setup);
  client.setQueryData(queryKey, (current) => {
    if (current === undefined) return current;
    const { question } = current;
    const mayAskAgain =
      question.kind === "failed" ||
      (question.kind === "sent" && question.question.status === "no_topics");
    return mayAskAgain
      ? { ...current, question: { ...question, sendAgain: true } }
      : current;
  });
  await client.refetchQueries({ queryKey, exact: true });
}
