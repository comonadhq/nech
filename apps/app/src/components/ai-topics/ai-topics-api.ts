import {
  AI_SETUP_QUESTION,
  AI_SETUP_QUESTION_PURPOSE,
  type AskKnowledgeResponseDto,
  type ParticipantProfileDto,
} from "@nech/contracts";
import { parseGetParticipantResponse } from "../../lib/m5-client-model";
import { readApiError, readJsonSafe } from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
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
  | { readonly status: "not_asked" }
  | { readonly status: "waiting"; readonly askedAt: string }
  | { readonly status: "answered"; readonly answer: string | null };

export async function fetchTopicsQuestion({
  workspaceSlug,
  participantId,
  signal,
}: {
  readonly workspaceSlug: string;
  readonly participantId: string;
  readonly signal: AbortSignal;
}): Promise<TopicsQuestion> {
  const { requests } = await fetchKnowledgeList({
    workspaceSlug,
    role: "requester",
    status: "all",
    conversationId: "all",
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
  if (newest === undefined) return { status: "not_asked" };
  switch (newest.status) {
    case "cancelled":
    case "expired":
      return { status: "not_asked" };
    case "open":
      return { status: "waiting", askedAt: newest.createdAt };
    case "responded": {
      const { response } = await fetchKnowledgeDetail({
        workspaceSlug,
        knowledgeRequestId: newest.id,
        signal,
      });
      return { status: "answered", answer: response?.answer ?? null };
    }
    default: {
      const unreachable: never = newest.status;
      return unreachable;
    }
  }
}

export async function saveAiTopics({
  workspaceSlug,
  participantId,
  ...body
}: {
  readonly workspaceSlug: string;
  readonly participantId: string;
  readonly description: string;
  readonly knowledgeDomains: readonly string[];
  readonly expectedRevision: number;
}): Promise<ParticipantProfileDto> {
  const response = await fetchWorkspaceApi(
    `/api/workspaces/${encodeURIComponent(workspaceSlug)}/participants/${encodeURIComponent(participantId)}/describe`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  const data = await readJsonSafe(response);
  if (response.status === 409) {
    throw new Error(
      "Somebody changed this AI a moment ago. Read the text again and press Save.",
    );
  }
  const saved = parseGetParticipantResponse(data);
  if (!response.ok || saved === undefined) {
    throw new Error(readApiError(data, "Nech did not save the text."));
  }
  return saved.participant;
}
