import type {
  AnswerKnowledgeResponseDto,
  AskKnowledgeResponseDto,
  CancelKnowledgeRequestResponseDto,
  GetKnowledgeRequestResponseDto,
  ListKnowledgeRequestsResponseDto,
} from "@nech/contracts";
import * as model from "../../lib/m5-client-model";
import { UUID_PATTERN } from "../../lib/return-url";
import {
  isRecord,
  readApiError,
  readApiErrorDto,
  readJsonSafe,
} from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import type { useWorkspaceWrite } from "../workspace-chrome";
import type { KnowledgeAnswerPayload } from "./knowledge-model";

export type KnowledgeWriteOutcome<T> =
  | { readonly ok: true; readonly data: T }
  | {
      readonly ok: false;
      readonly status: number | null;
      readonly message: string;
      readonly raw?: unknown;
    };

export async function fetchKnowledgeList(params: {
  readonly workspaceSlug: string;
  readonly role: string;
  readonly status: string;
  readonly conversationId: string;
  readonly cursor?: string | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<ListKnowledgeRequestsResponseDto> {
  const query = new URLSearchParams({ role: params.role, limit: "25" });
  if (params.status !== "all") query.set("status", params.status);
  if (params.conversationId !== "all") {
    query.set("conversationId", params.conversationId);
  }
  if (params.cursor !== undefined && params.cursor !== "") {
    query.set("cursor", params.cursor);
  }
  const path = `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/knowledge?${query.toString()}`;
  let res: Response;
  try {
    res = await fetchWorkspaceApi(path, {
      method: "GET",
      cache: "no-store",
      headers: { accept: "application/json" },
      ...(params.signal !== undefined ? { signal: params.signal } : {}),
    });
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new Error("Network error while loading knowledge requests.");
  }
  if (res.status === 401) {
    window.location.assign("/login");
    throw new Error("Session expired.");
  }
  const raw = await readJsonSafe(res);
  if (!res.ok) {
    throw new Error(readApiError(raw, "Unable to load this view."));
  }
  const parsed = model.parseListKnowledgeRequestsResponse(raw);
  if (parsed === undefined) {
    throw new Error("Invalid workspace response.");
  }
  return parsed;
}

export async function fetchKnowledgeDetail(params: {
  readonly workspaceSlug: string;
  readonly knowledgeRequestId: string;
  readonly isForPerson?: boolean;
  readonly signal?: AbortSignal | undefined;
}): Promise<GetKnowledgeRequestResponseDto> {
  const path = `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/knowledge/${encodeURIComponent(params.knowledgeRequestId)}${params.isForPerson === true ? "?includeFact=true&includeLaterReply=true" : ""}`;
  let res: Response;
  try {
    res = await fetchWorkspaceApi(path, {
      method: "GET",
      cache: "no-store",
      headers: { accept: "application/json" },
      ...(params.signal !== undefined ? { signal: params.signal } : {}),
    });
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new Error("Network error while loading workspace data.");
  }
  if (res.status === 401) {
    window.location.assign("/login");
    throw new Error("Session expired.");
  }
  const raw = await readJsonSafe(res);
  if (!res.ok) {
    throw new Error(
      res.status === 404
        ? "This item is no longer available."
        : readApiError(raw, "Unable to load this view."),
    );
  }
  const parsed = model.parseGetKnowledgeRequestResponse(raw);
  if (parsed === undefined) {
    throw new Error("Invalid workspace response.");
  }
  return parsed;
}

export async function createDirectMessage(params: {
  readonly workspaceSlug: string;
  readonly participantId: string;
  readonly signal?: AbortSignal | undefined;
}): Promise<KnowledgeWriteOutcome<string>> {
  let res: Response;
  try {
    res = await fetchWorkspaceApi(
      `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/direct-messages`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        signal: params.signal ?? null,
        body: JSON.stringify({ participantIds: [params.participantId] }),
      },
    );
  } catch {
    return {
      ok: false,
      status: null,
      message: "Network error. Check your connection and try again.",
    };
  }
  const raw = await readJsonSafe(res);
  if (res.status === 401) {
    window.location.assign("/login");
    return { ok: false, status: 401, message: "Session expired." };
  }
  if (!res.ok) {
    const failure = readApiErrorDto(raw);
    return {
      ok: false,
      status: res.status,
      message: failure?.message ?? "Unable to save changes.",
    };
  }
  if (
    !isRecord(raw) ||
    typeof raw.conversationId !== "string" ||
    !UUID_PATTERN.test(raw.conversationId)
  ) {
    return { ok: false, status: null, message: "Invalid workspace receipt." };
  }
  return { ok: true, data: raw.conversationId };
}

export async function submitKnowledgeQuestion(params: {
  readonly workspaceSlug: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly idempotencyKey: string;
  readonly signal?: AbortSignal | undefined;
}): Promise<KnowledgeWriteOutcome<AskKnowledgeResponseDto>> {
  let res: Response;
  try {
    res = await fetchWorkspaceApi(
      `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/knowledge`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        signal: params.signal ?? null,
        body: JSON.stringify({
          ...params.payload,
          idempotencyKey: params.idempotencyKey,
        }),
      },
    );
  } catch {
    return {
      ok: false,
      status: null,
      message: "Network error. Check your connection and try again.",
    };
  }
  const raw = await readJsonSafe(res);
  if (res.status === 401) {
    window.location.assign("/login");
    return { ok: false, status: 401, message: "Session expired." };
  }
  if (!res.ok) {
    const failure = readApiErrorDto(raw);
    return {
      ok: false,
      status: res.status,
      message: failure?.message ?? "Unable to save changes.",
      raw,
    };
  }
  const parsed = model.parseAskKnowledgeResponse(raw);
  if (parsed === undefined) {
    return { ok: false, status: null, message: "Invalid workspace receipt." };
  }
  return { ok: true, data: parsed };
}

export async function submitKnowledgeAnswer(params: {
  readonly workspaceSlug: string;
  readonly knowledgeRequestId: string;
  readonly payload: KnowledgeAnswerPayload;
  readonly idempotencyKey: string;
}): Promise<KnowledgeWriteOutcome<AnswerKnowledgeResponseDto>> {
  let res: Response;
  try {
    res = await fetchWorkspaceApi(
      `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/knowledge/${encodeURIComponent(params.knowledgeRequestId)}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({
          ...params.payload,
          idempotencyKey: params.idempotencyKey,
        }),
      },
    );
  } catch {
    return {
      ok: false,
      status: null,
      message: "Network error. Check your connection and try again.",
    };
  }
  const raw = await readJsonSafe(res);
  if (res.status === 401) {
    window.location.assign("/login");
    return { ok: false, status: 401, message: "Session expired." };
  }
  if (!res.ok) {
    const failure = readApiErrorDto(raw);
    return {
      ok: false,
      status: res.status,
      message: failure?.message ?? "Unable to save changes.",
    };
  }
  const parsed = model.parseAnswerKnowledgeResponse(raw);
  if (parsed === undefined) {
    return { ok: false, status: null, message: "Invalid workspace receipt." };
  }
  return { ok: true, data: parsed };
}

export async function submitKnowledgeCancel(params: {
  readonly workspaceSlug: string;
  readonly knowledgeRequestId: string;
}): Promise<KnowledgeWriteOutcome<CancelKnowledgeRequestResponseDto>> {
  let res: Response;
  try {
    res = await fetchWorkspaceApi(
      `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/knowledge/${encodeURIComponent(params.knowledgeRequestId)}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({ action: "cancel" }),
      },
    );
  } catch {
    return {
      ok: false,
      status: null,
      message: "Network error. Check your connection and try again.",
    };
  }
  const raw = await readJsonSafe(res);
  if (res.status === 401) {
    window.location.assign("/login");
    return { ok: false, status: 401, message: "Session expired." };
  }
  if (!res.ok) {
    const failure = readApiErrorDto(raw);
    return {
      ok: false,
      status: res.status,
      message: failure?.message ?? "Unable to save changes.",
    };
  }
  const parsed = model.parseCancelKnowledgeRequestResponse(raw);
  if (parsed === undefined) {
    return { ok: false, status: null, message: "Invalid workspace receipt." };
  }
  return { ok: true, data: parsed };
}

export async function ensureDirectMessage(
  write: ReturnType<typeof useWorkspaceWrite>,
  slug: string,
  id: string,
): Promise<string | null> {
  const result = await write.send(
    "/api/workspaces/" + slug + "/direct-messages",
    { participantIds: [id] },
    (raw) =>
      isRecord(raw) &&
      typeof raw.conversationId === "string" &&
      UUID_PATTERN.test(raw.conversationId)
        ? raw.conversationId
        : undefined,
    "plain",
  );
  return result?.ok ? result.data : null;
}
