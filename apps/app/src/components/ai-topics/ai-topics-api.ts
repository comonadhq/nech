import {
  AI_SETUP_QUESTION,
  AI_SETUP_QUESTION_PURPOSE,
  type AskKnowledgeResponseDto,
  type ParticipantProfileDto,
} from "@nech/contracts";
import { parseGetParticipantResponse } from "../../lib/m5-client-model";
import { readApiError, readJsonSafe } from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import { fetchParticipantDetail } from "../agents/agents-api";
import {
  createDirectMessage,
  fetchKnowledgeDetail,
  fetchKnowledgeList,
  submitKnowledgeQuestion,
} from "../knowledge/knowledge-api";

export type AskedForTopics =
  | {
      readonly ok: true;
      readonly conversationId: string;
      readonly request: AskKnowledgeResponseDto["request"];
    }
  | { readonly ok: false; readonly message: string };

export async function askForTopics({
  workspaceSlug,
  participantId,
  idempotencyKey,
  signal,
}: {
  readonly workspaceSlug: string;
  readonly participantId: string;
  readonly idempotencyKey: string;
  readonly signal?: AbortSignal | undefined;
}): Promise<AskedForTopics> {
  signal?.throwIfAborted();
  const chat = await createDirectMessage({ workspaceSlug, participantId });
  if (!chat.ok) return { ok: false, message: chat.message };
  signal?.throwIfAborted();
  const sent = await submitKnowledgeQuestion({
    workspaceSlug,
    payload: {
      conversationId: chat.data,
      recipientParticipantId: participantId,
      question: AI_SETUP_QUESTION,
      purpose: AI_SETUP_QUESTION_PURPOSE,
      domains: [],
      sourcesRequested: false,
      followUpAllowed: false,
      persistencePreference: "none",
    },
    idempotencyKey,
  });
  return sent.ok
    ? { ok: true, conversationId: chat.data, request: sent.data.request }
    : { ok: false, message: sent.message };
}

export type TopicsQuestion =
  | { readonly status: "not_asked" | "no_answer" }
  | { readonly status: "waiting"; readonly askedAt: string }
  | { readonly status: "answered"; readonly answer: string | null };

const QUESTION_PAGES = 8;

export async function fetchTopicsQuestion({
  workspaceSlug,
  participantId,
  signal,
}: {
  readonly workspaceSlug: string;
  readonly participantId: string;
  readonly signal: AbortSignal;
}): Promise<TopicsQuestion> {
  let cursor: string | undefined;
  for (let page = 0; page < QUESTION_PAGES; page += 1) {
    const { requests, nextCursor } = await fetchKnowledgeList({
      workspaceSlug,
      role: "requester",
      status: "all",
      conversationId: "all",
      cursor,
      signal,
    });
    const newest = requests
      .filter(
        (request) =>
          request.recipientParticipantId === participantId &&
          request.question === AI_SETUP_QUESTION,
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .at(0);
    if (newest !== undefined) {
      return readTopicsQuestion(workspaceSlug, newest, signal);
    }
    if (nextCursor === null) break;
    cursor = nextCursor;
  }
  return { status: "not_asked" };
}

async function readTopicsQuestion(
  workspaceSlug: string,
  question: AskKnowledgeResponseDto["request"],
  signal: AbortSignal,
): Promise<TopicsQuestion> {
  switch (question.status) {
    case "cancelled":
    case "expired":
      return { status: "no_answer" };
    case "open":
      return { status: "waiting", askedAt: question.createdAt };
    case "responded": {
      const { response } = await fetchKnowledgeDetail({
        workspaceSlug,
        knowledgeRequestId: question.id,
        signal,
      });
      return { status: "answered", answer: response?.answer ?? null };
    }
    default: {
      const unreachable: never = question.status;
      return unreachable;
    }
  }
}

export interface SavedAiTopics {
  readonly kind: "saved" | "changed";
  readonly profile: ParticipantProfileDto;
}

export async function saveAiTopics({
  workspaceSlug,
  participantId,
  ...body
}: {
  readonly workspaceSlug: string;
  readonly participantId: string;
  readonly description: string | null;
  readonly knowledgeDomains: readonly string[];
  readonly expectedRevision: number;
}): Promise<SavedAiTopics> {
  let response: Response;
  try {
    response = await fetchWorkspaceApi(
      `/api/workspaces/${encodeURIComponent(workspaceSlug)}/participants/${encodeURIComponent(participantId)}/describe`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
    );
  } catch {
    throw new Error(
      "No answer from the server. Your text is still here. Check your connection and try again.",
    );
  }
  if (response.status === 409) {
    const { participant } = await fetchParticipantDetail({
      workspaceSlug,
      participantId,
    });
    return { kind: "changed", profile: participant };
  }
  const data = await readJsonSafe(response);
  const saved = parseGetParticipantResponse(data);
  if (!response.ok || saved === undefined) {
    throw new Error(
      readApiError(data, "Nech could not save your text. Try again."),
    );
  }
  return { kind: "saved", profile: saved.participant };
}
