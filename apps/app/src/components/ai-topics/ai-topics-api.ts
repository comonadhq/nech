import {
  AI_SETUP_QUESTION,
  AI_SETUP_QUESTION_PURPOSE,
  type AskKnowledgeResponseDto,
} from "@nech/contracts";
import { hasTopics, isEarlyTopicsReply } from "../../lib/early-topics-reply";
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
import type { AiTopicsProfile } from "./ai-topics-draft";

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
  limit,
}: {
  readonly workspaceSlug: string;
  readonly participantId: string;
  readonly idempotencyKey: string;
  readonly signal?: AbortSignal | undefined;
  readonly limit?: AbortSignal | undefined;
}): Promise<AskedForTopics> {
  signal?.throwIfAborted();
  const chat = await createDirectMessage({
    workspaceSlug,
    participantId,
    signal: limit,
  });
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
    signal: limit,
  });
  return sent.ok
    ? { ok: true, conversationId: chat.data, request: sent.data.request }
    : { ok: false, message: sent.message };
}

export type TopicsQuestion =
  | { readonly status: "not_asked" }
  | {
      readonly status: "waiting" | "no_topics" | "no_answer" | "no_text";
      readonly earlierAnswer: string | null;
    }
  | { readonly status: "answered"; readonly answer: string };

type TopicsRequest = AskKnowledgeResponseDto["request"];

const QUESTION_PAGES = 8;
const EARLIER_QUESTIONS = 3;

async function readQuestionPage({
  workspaceSlug,
  participantId,
  cursor,
  signal,
}: {
  readonly workspaceSlug: string;
  readonly participantId: string;
  readonly cursor?: string | undefined;
  readonly signal: AbortSignal;
}): Promise<{
  readonly questions: readonly TopicsRequest[];
  readonly oldestAtMs: number;
  readonly nextCursor: string | null;
}> {
  const { requests, nextCursor } = await fetchKnowledgeList({
    workspaceSlug,
    role: "requester",
    status: "all",
    conversationId: "all",
    cursor,
    signal,
  });
  return {
    questions: requests
      .filter(
        (request) =>
          request.recipientParticipantId === participantId &&
          request.question === AI_SETUP_QUESTION,
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    oldestAtMs: Math.min(
      ...requests.map(({ createdAt }) => Date.parse(createdAt)),
    ),
    nextCursor,
  };
}

export async function fetchQuestionsSince({
  since,
  ...page
}: {
  readonly workspaceSlug: string;
  readonly participantId: string;
  readonly since: string;
  readonly signal: AbortSignal;
}): Promise<readonly TopicsRequest[]> {
  const sinceMs = Date.parse(since);
  const found: TopicsRequest[] = [];
  let cursor: string | undefined;
  for (let read = 0; read < QUESTION_PAGES; read += 1) {
    const { questions, oldestAtMs, nextCursor } = await readQuestionPage({
      ...page,
      cursor,
    });
    found.push(
      ...questions.filter(({ createdAt }) => Date.parse(createdAt) >= sinceMs),
    );
    if (found.length >= 2 || nextCursor === null || oldestAtMs < sinceMs) break;
    cursor = nextCursor;
  }
  return found;
}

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
    const { questions, nextCursor } = await readQuestionPage({
      workspaceSlug,
      participantId,
      cursor,
      signal,
    });
    const [newest, ...older] = questions;
    if (newest !== undefined) {
      return readTopicsQuestion(workspaceSlug, newest, older, signal);
    }
    if (nextCursor === null) break;
    cursor = nextCursor;
  }
  return { status: "not_asked" };
}

async function readTopicsQuestion(
  workspaceSlug: string,
  newest: TopicsRequest,
  older: readonly TopicsRequest[],
  signal: AbortSignal,
): Promise<TopicsQuestion> {
  const read = ({ id }: TopicsRequest) =>
    fetchKnowledgeDetail({ workspaceSlug, knowledgeRequestId: id, signal });
  const readEarlier = async (): Promise<string | null> => {
    const responded = older
      .filter(({ status }) => status === "responded")
      .slice(0, EARLIER_QUESTIONS);
    for (const earlier of responded) {
      const answer = (await read(earlier)).response?.answer ?? null;
      if (hasTopics(answer)) return answer;
    }
    return null;
  };
  switch (newest.status) {
    case "cancelled":
    case "expired":
      return { status: "no_answer", earlierAnswer: await readEarlier() };
    case "open":
      return { status: "waiting", earlierAnswer: await readEarlier() };
    case "responded": {
      const detail = await read(newest);
      if (isEarlyTopicsReply(detail, Date.now()))
        return { status: "no_topics", earlierAnswer: await readEarlier() };
      const answer = detail.response?.answer ?? null;
      return answer === null
        ? { status: "no_text", earlierAnswer: await readEarlier() }
        : { status: "answered", answer };
    }
    default: {
      const unreachable: never = newest.status;
      return unreachable;
    }
  }
}

export interface SavedAiTopics {
  readonly kind: "saved" | "changed";
  readonly profile: AiTopicsProfile;
}

type SavedText = Pick<AiTopicsProfile, "description" | "knowledgeDomains">;

export interface SaveAiTopicsInput extends SavedText {
  readonly workspaceSlug: string;
  readonly seen: AiTopicsProfile;
}

function hasSameText(first: SavedText, second: SavedText): boolean {
  return (
    first.description === second.description &&
    first.knowledgeDomains.length === second.knowledgeDomains.length &&
    first.knowledgeDomains.every((topic) =>
      second.knowledgeDomains.includes(topic),
    )
  );
}

export async function saveAiTopics(
  input: SaveAiTopicsInput,
): Promise<SavedAiTopics> {
  const first = await sendAiTopics(input);
  if (first.kind === "saved") return first;
  if (hasSameText(first.profile, input)) {
    return { kind: "saved", profile: first.profile };
  }
  return hasSameText(first.profile, input.seen)
    ? sendAiTopics({ ...input, seen: first.profile })
    : first;
}

async function sendAiTopics({
  workspaceSlug,
  seen: { participantId, profileRevision },
  description,
  knowledgeDomains,
}: SaveAiTopicsInput): Promise<SavedAiTopics> {
  let response: Response;
  try {
    response = await fetchWorkspaceApi(
      `/api/workspaces/${encodeURIComponent(workspaceSlug)}/participants/${encodeURIComponent(participantId)}/describe`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          description,
          knowledgeDomains,
          expectedRevision: profileRevision,
        }),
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
