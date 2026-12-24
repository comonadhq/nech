import {
  AI_SETUP_QUESTION,
  AI_SETUP_QUESTION_PURPOSE,
  buildAiSetupQuestionKey,
  type AiSetupQuestion,
  type ClientApproval,
  type GetKnowledgeRequestResponseDto,
} from "@nech/contracts";
import { queryOptions, type QueryClient } from "@tanstack/react-query";
import {
  createDirectMessage,
  fetchKnowledgeDetail,
  submitKnowledgeQuestion,
} from "../knowledge/knowledge-api";
import { fetchConnectionApprovals } from "./ai-setup-api";
import { forgetSetupStart, rememberSetupStart } from "./ai-setup-memory";
import {
  findCurrentApproval,
  resolveSnapshotProgress,
  type AiSetupQuestionState,
  type AiSetupSnapshot,
} from "./ai-setup-model";

export const AI_SETUP_POLL_MS = 2_000;

export interface AiSetupSession {
  readonly workspaceSlug: string;
  readonly session: number;
  readonly open: boolean;
  readonly readOpenedAtMs: () => number;
}

function toSetupQuestion({
  request,
  response,
}: GetKnowledgeRequestResponseDto): AiSetupQuestion {
  return request.status === "responded"
    ? { status: "responded", answer: response?.answer ?? null }
    : { status: request.status };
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

async function sendTestQuestion(
  workspaceSlug: string,
  approval: ClientApproval,
  signal: AbortSignal,
): Promise<AiSetupQuestionState> {
  signal.throwIfAborted();
  const chat = await createDirectMessage({
    workspaceSlug,
    participantId: approval.participantId,
  });
  if (!chat.ok) {
    return { kind: "failed", message: chat.message, sendAgain: false };
  }
  signal.throwIfAborted();
  const sent = await submitKnowledgeQuestion({
    workspaceSlug,
    payload: {
      conversationId: chat.data,
      recipientParticipantId: approval.participantId,
      question: AI_SETUP_QUESTION,
      purpose: AI_SETUP_QUESTION_PURPOSE,
      domains: [],
      sourcesRequested: false,
      followUpAllowed: false,
      persistencePreference: "none",
    },
    idempotencyKey: buildAiSetupQuestionKey(approval),
  });
  if (!sent.ok) {
    return { kind: "failed", message: sent.message, sendAgain: false };
  }
  return {
    kind: "sent",
    conversationId: chat.data,
    knowledgeRequestId: sent.data.request.id,
    question:
      sent.data.request.status === "responded"
        ? { status: "responded", answer: null }
        : { status: sent.data.request.status },
  };
}

async function readAnswer(
  workspaceSlug: string,
  snapshot: AiSetupSnapshot,
  sent: Extract<AiSetupQuestionState, { readonly kind: "sent" }>,
  signal: AbortSignal,
): Promise<AiSetupSnapshot> {
  const detail = await fetchKnowledgeDetail({
    workspaceSlug,
    knowledgeRequestId: sent.knowledgeRequestId,
    signal,
  });
  const read: AiSetupSnapshot = {
    ...snapshot,
    question: { ...sent, question: toSetupQuestion(detail) },
  };
  if (isAnswered(read)) forgetSetupStart(workspaceSlug);
  return read;
}

export async function advanceAiSetup({
  workspaceSlug,
  openedAtMs,
  previous,
  signal,
}: {
  readonly workspaceSlug: string;
  readonly openedAtMs: number;
  readonly previous: AiSetupSnapshot | undefined;
  readonly signal: AbortSignal;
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
  if (question.kind === "sent") {
    return readAnswer(workspaceSlug, snapshot, question, signal);
  }
  if (question.kind === "failed" && !question.sendAgain) return snapshot;
  const progress = resolveSnapshotProgress(snapshot);
  if (progress.kind !== "signed_in") return snapshot;
  const sent = await sendTestQuestion(workspaceSlug, progress.approval, signal);
  if (sent.kind !== "sent" || sent.question.status !== "responded") {
    return { ...snapshot, question: sent };
  }
  const answeredBeforeOpen =
    Date.parse(progress.approval.approvedAt) <= Date.parse(openedAt);
  if (previous !== undefined || !answeredBeforeOpen) {
    return readAnswer(workspaceSlug, snapshot, sent, signal);
  }
  forgetSetupStart(workspaceSlug);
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
      advanceAiSetup({
        workspaceSlug,
        openedAtMs: readOpenedAtMs(),
        previous: client.getQueryData<AiSetupSnapshot>(queryKey),
        signal,
      }),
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
  client.setQueryData(queryKey, (current) =>
    current !== undefined && current.question.kind === "failed"
      ? { ...current, question: { ...current.question, sendAgain: true } }
      : current,
  );
  await client.refetchQueries({ queryKey, exact: true });
}
