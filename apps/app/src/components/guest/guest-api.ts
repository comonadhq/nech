import type {
  GetArtefactResponseDto,
  ListArtefactsResponseDto,
  PublishArtefactResponseDto,
  SendMessageResponseDto,
} from "@nech/contracts";
import { withGuestCookieLock } from "../../lib/guest-cookie-lock";
import {
  GUEST_CONTACT_HEADER,
  GUEST_EXPIRES_AT_HEADER,
  parseGuestSessionPublicView,
  type GuestSessionPublicView,
} from "../../lib/guest-session-model";
import {
  parseGetArtefactResponse,
  parseListArtefactsResponse,
  parsePublishArtefactResponse,
} from "../../lib/m4-client-model";
import {
  parseListMessagesResponse,
  type WebListMessagesResponse,
} from "../../lib/m5-client-model";
import {
  parseListThreadMessagesResponse,
  parseSendMessageResponse,
  type WebConversationMessage,
  type WebListThreadMessagesResponse,
} from "../../lib/workspace-shell-model";
import { UUID_PATTERN } from "../../lib/return-url";
import { isRecord, readApiError, readJsonSafe } from "../../lib/shared";

const SEND_TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 120_000;

export type GuestApiResult<T> =
  | { readonly ok: true; readonly data: T }
  | {
      readonly ok: false;
      readonly status: number;
      readonly code: string;
      readonly message: string;
      readonly retryAfterSeconds: number | null;
      readonly hardExpiresAt?: string | null | undefined;
      readonly contactId?: string | null | undefined;
    };

function parseRetryAfter(response: Response): number | null {
  const raw = response.headers.get("Retry-After")?.trim();
  if (raw === undefined || raw === "") return null;
  if (/^\d+$/.test(raw)) {
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  const dateMs = Date.parse(raw);
  if (Number.isFinite(dateMs)) {
    const diffSec = Math.ceil((dateMs - Date.now()) / 1000);
    return diffSec > 0 ? diffSec : 1;
  }
  return null;
}

function parseErrorCode(raw: unknown, fallback: string): string {
  if (
    isRecord(raw) &&
    isRecord(raw.error) &&
    typeof raw.error.code === "string"
  ) {
    return raw.error.code;
  }
  return fallback;
}

async function callGuestJson<T>(
  url: string,
  init: RequestInit,
  contactId: string | null,
  parse: (raw: unknown) => T | undefined,
  fallbackError: string,
): Promise<GuestApiResult<T>> {
  const headers = new Headers(init.headers);
  headers.set("accept", "application/json");
  if (contactId !== null) {
    headers.set(GUEST_CONTACT_HEADER, contactId);
  }
  try {
    const response = await fetch(url, {
      ...init,
      headers,
      credentials: "same-origin",
      cache: "no-store",
    });
    const raw = await readJsonSafe(response);
    if (!response.ok) {
      const rawContactId = response.headers.get(GUEST_CONTACT_HEADER)?.trim();
      return {
        ok: false,
        status: response.status,
        code: parseErrorCode(raw, "REQUEST_FAILED"),
        message: readApiError(raw, fallbackError),
        retryAfterSeconds: parseRetryAfter(response),
        hardExpiresAt: response.headers.get(GUEST_EXPIRES_AT_HEADER),
        contactId:
          rawContactId !== undefined && UUID_PATTERN.test(rawContactId)
            ? rawContactId
            : null,
      };
    }
    const parsed = parse(raw);
    if (parsed === undefined) {
      return {
        ok: false,
        status: 502,
        code: "MALFORMED_RESPONSE",
        message: fallbackError,
        retryAfterSeconds: null,
      };
    }
    return { ok: true, data: parsed };
  } catch {
    return {
      ok: false,
      status: 0,
      code: "NETWORK_ERROR",
      message: "Network error contacting Nech.",
      retryAfterSeconds: null,
    };
  }
}

export function fetchGuestSession(
  contactId: string | null,
  signal?: AbortSignal,
): Promise<GuestApiResult<GuestSessionPublicView>> {
  return callGuestJson(
    "/api/guest/session",
    { method: "GET", ...(signal ? { signal } : {}) },
    contactId,
    parseGuestSessionPublicView,
    "Unable to read guest session.",
  );
}

export function logoutGuestSession(
  contactId: string | null,
): Promise<GuestApiResult<{ readonly ok: true }>> {
  return withGuestCookieLock(() =>
    callGuestJson(
      "/api/guest/session",
      { method: "DELETE" },
      contactId,
      (raw) => (isRecord(raw) && raw.ok === true ? { ok: true } : undefined),
      "Unable to end guest session.",
    ),
  );
}

export function leaveGuestChat(
  contactId: string,
): Promise<GuestApiResult<{ readonly ok: true }>> {
  return withGuestCookieLock(() =>
    callGuestJson(
      "/api/guest/session/leave",
      { method: "POST" },
      contactId,
      (raw) => (isRecord(raw) && raw.ok === true ? { ok: true } : undefined),
      "Unable to end the access.",
    ),
  );
}

export function fetchGuestMessages(
  contactId: string,
  options?: {
    readonly limit?: number | undefined;
    readonly beforeSequence?: string | undefined;
    readonly signal?: AbortSignal | undefined;
  },
): Promise<GuestApiResult<WebListMessagesResponse>> {
  const query = new URLSearchParams();
  if (options?.limit !== undefined) query.set("limit", String(options.limit));
  if (options?.beforeSequence !== undefined) {
    query.set("beforeSequence", options.beforeSequence);
  }
  const suffix = query.toString();
  return callGuestJson(
    `/api/guest/messages${suffix ? `?${suffix}` : ""}`,
    { method: "GET", ...(options?.signal ? { signal: options.signal } : {}) },
    contactId,
    parseListMessagesResponse,
    "Unable to load guest messages.",
  );
}

export function fetchGuestThread(
  contactId: string,
  threadRootMessageId: string,
  options?: {
    readonly limit?: number | undefined;
    readonly afterSequence?: string | undefined;
    readonly signal?: AbortSignal | undefined;
  },
): Promise<GuestApiResult<WebListThreadMessagesResponse>> {
  const query = new URLSearchParams({ threadRootMessageId });
  if (options?.limit !== undefined) query.set("limit", String(options.limit));
  if (options?.afterSequence !== undefined) {
    query.set("afterSequence", options.afterSequence);
  }
  return callGuestJson(
    `/api/guest/thread?${query.toString()}`,
    { method: "GET", ...(options?.signal ? { signal: options.signal } : {}) },
    contactId,
    parseListThreadMessagesResponse,
    "Unable to load thread messages.",
  );
}

export const MAX_GUEST_THREAD_PAGES = 25;

function compareSequences(a: string, b: string): number {
  try {
    const left = BigInt(a);
    const right = BigInt(b);
    return left < right ? -1 : left > right ? 1 : 0;
  } catch {
    return a.localeCompare(b);
  }
}

export async function fetchGuestThreadPages(
  contactId: string,
  threadRootMessageId: string,
  options?: {
    readonly afterSequence?: string | undefined;
    readonly existingReplies?: readonly WebConversationMessage[] | undefined;
    readonly limit?: number | undefined;
    readonly maxPages?: number | undefined;
    readonly signal?: AbortSignal | undefined;
    readonly fetchPage?: typeof fetchGuestThread | undefined;
  },
): Promise<
  GuestApiResult<{
    readonly root: WebConversationMessage;
    readonly replies: readonly WebConversationMessage[];
    readonly hasMore: boolean;
    readonly nextAfterSequence: string | null;
    readonly lastSequence: string | null;
  }>
> {
  const fetchPage = options?.fetchPage ?? fetchGuestThread;
  const maxPages = options?.maxPages ?? MAX_GUEST_THREAD_PAGES;
  const byId = new Map<string, WebConversationMessage>();
  for (const existing of options?.existingReplies ?? []) {
    byId.set(existing.id, existing);
  }

  let cursor = options?.afterSequence;
  let root: WebConversationMessage | null = null;
  let hasMore = false;
  let nextAfterSequence: string | null = null;

  for (let page = 0; page < maxPages; page += 1) {
    const res = await fetchPage(contactId, threadRootMessageId, {
      limit: options?.limit ?? 100,
      afterSequence: cursor,
      signal: options?.signal,
    });
    if (!res.ok) return res;
    root = res.data.root;
    for (const reply of res.data.replies) {
      byId.set(reply.id, reply);
    }
    hasMore = res.data.hasMore;
    nextAfterSequence = res.data.nextAfterSequence;
    if (
      !hasMore ||
      nextAfterSequence === null ||
      nextAfterSequence === cursor
    ) {
      break;
    }
    cursor = nextAfterSequence;
  }

  if (root === null) {
    return {
      ok: false,
      status: 500,
      code: "EMPTY_THREAD_RESULT",
      message: "Unable to load thread messages.",
      retryAfterSeconds: null,
    };
  }

  const replies = [...byId.values()].sort((a, b) =>
    compareSequences(a.sequence, b.sequence),
  );
  const lastReply = replies[replies.length - 1];
  const lastSequence =
    lastReply !== undefined ? lastReply.sequence : nextAfterSequence;
  return {
    ok: true,
    data: {
      root,
      replies,
      hasMore,
      nextAfterSequence,
      lastSequence,
    },
  };
}

export interface GuestThreadBatchSnapshot {
  readonly root: WebConversationMessage;
  readonly replies: readonly WebConversationMessage[];
  readonly hasMore: boolean;
  readonly nextAfterSequence: string | null;
  readonly lastSequence: string | null;
}

export async function fetchGuestThreadBatches(
  contactId: string,
  threadRootMessageId: string,
  options?: {
    readonly afterSequence?: string | undefined;
    readonly existingReplies?: readonly WebConversationMessage[] | undefined;
    readonly limit?: number | undefined;
    readonly batchPages?: number | undefined;
    readonly signal?: AbortSignal | undefined;
    readonly fetchPage?: typeof fetchGuestThread | undefined;
    readonly shouldContinue?: (() => boolean) | undefined;
    readonly onBatch?: ((batch: GuestThreadBatchSnapshot) => void) | undefined;
    readonly yieldBatch?: (() => Promise<void>) | undefined;
  },
): Promise<GuestApiResult<GuestThreadBatchSnapshot>> {
  const batchPages = options?.batchPages ?? MAX_GUEST_THREAD_PAGES;
  const yieldBatch =
    options?.yieldBatch ??
    (() =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      }));
  let cursor = options?.afterSequence;
  let accumulated = options?.existingReplies;

  while (true) {
    if (options?.signal?.aborted || options?.shouldContinue?.() === false) {
      return {
        ok: false,
        status: 0,
        code: "ABORTED",
        message: "Thread load cancelled.",
        retryAfterSeconds: null,
      };
    }
    const res = await fetchGuestThreadPages(contactId, threadRootMessageId, {
      afterSequence: cursor,
      existingReplies: accumulated,
      limit: options?.limit,
      maxPages: batchPages,
      signal: options?.signal,
      fetchPage: options?.fetchPage,
    });
    if (!res.ok) return res;
    if (options?.signal?.aborted || options?.shouldContinue?.() === false) {
      return {
        ok: false,
        status: 0,
        code: "ABORTED",
        message: "Thread load cancelled.",
        retryAfterSeconds: null,
      };
    }
    options?.onBatch?.(res.data);
    accumulated = res.data.replies;
    if (
      !res.data.hasMore ||
      res.data.nextAfterSequence === null ||
      res.data.nextAfterSequence === cursor
    ) {
      return res;
    }
    cursor = res.data.nextAfterSequence;
    await yieldBatch();
  }
}

export function postGuestMessage(
  contactId: string,
  input: {
    readonly text: string;
    readonly threadRootMessageId?: string | undefined;
    readonly artefactVersionIds?: readonly string[] | undefined;
    readonly idempotencyKey: string;
  },
): Promise<GuestApiResult<SendMessageResponseDto>> {
  return callGuestJson(
    "/api/guest/messages",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      body: JSON.stringify(input),
    },
    contactId,
    parseSendMessageResponse,
    "Unable to send message.",
  );
}

export function fetchGuestArtefacts(
  contactId: string,
  options?: {
    readonly limit?: number | undefined;
    readonly cursor?: string | undefined;
    readonly signal?: AbortSignal | undefined;
  },
): Promise<GuestApiResult<ListArtefactsResponseDto>> {
  const query = new URLSearchParams();
  if (options?.limit !== undefined) query.set("limit", String(options.limit));
  if (options?.cursor !== undefined) query.set("cursor", options.cursor);
  const suffix = query.toString();
  return callGuestJson(
    `/api/guest/artefacts${suffix ? `?${suffix}` : ""}`,
    { method: "GET", ...(options?.signal ? { signal: options.signal } : {}) },
    contactId,
    parseListArtefactsResponse,
    "Unable to load artefacts.",
  );
}

export function fetchGuestArtefactDetail(
  contactId: string,
  artefactId: string,
  includePreview = false,
): Promise<GuestApiResult<GetArtefactResponseDto>> {
  const query = new URLSearchParams({ artefactId });
  if (includePreview) query.set("includePreview", "true");
  return callGuestJson(
    `/api/guest/artefacts?${query.toString()}`,
    { method: "GET" },
    contactId,
    parseGetArtefactResponse,
    "Unable to inspect artefact.",
  );
}

export function publishGuestArtefactJson(
  contactId: string,
  input: {
    readonly filename: string;
    readonly content: string;
    readonly encoding: "utf8" | "base64";
    readonly title?: string | undefined;
    readonly description?: string | undefined;
    readonly mimeType?: string | undefined;
    readonly idempotencyKey: string;
  },
): Promise<GuestApiResult<PublishArtefactResponseDto>> {
  return callGuestJson(
    "/api/guest/artefacts",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...input,
        title: input.title?.trim() || input.filename,
      }),
    },
    contactId,
    parsePublishArtefactResponse,
    "Unable to publish artefact.",
  );
}

export function uploadGuestArtefactMultipart(
  contactId: string,
  input: {
    readonly conversationId: string;
    readonly file: File;
    readonly title?: string | undefined;
    readonly description?: string | undefined;
    readonly idempotencyKey: string;
  },
): Promise<GuestApiResult<PublishArtefactResponseDto>> {
  const form = new FormData();
  form.set("conversationId", input.conversationId);
  form.set("idempotencyKey", input.idempotencyKey);
  form.set("file", input.file);
  form.set("title", input.title?.trim() || input.file.name);
  if (input.description?.trim()) {
    form.set("description", input.description.trim());
  }
  return callGuestJson(
    "/api/guest/artefacts",
    {
      method: "POST",
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
      body: form,
    },
    contactId,
    parsePublishArtefactResponse,
    "Unable to upload file.",
  );
}

const nameToolsOfThePage = (
  list: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> =>
  typeof list.nextStep === "string"
    ? {
        ...list,
        nextStep: list.nextStep.replaceAll(
          "answer_knowledge_request",
          "nech_answer_knowledge",
        ),
      }
    : list;

export function fetchGuestKnowledgeRequests(
  contactId: string,
  options?: {
    readonly status?: string | undefined;
    readonly limit?: number | undefined;
  },
): Promise<GuestApiResult<unknown>> {
  const query = new URLSearchParams();
  if (options?.status) query.set("status", options.status);
  if (options?.limit !== undefined) query.set("limit", String(options.limit));
  const suffix = query.toString();
  return callGuestJson(
    `/api/guest/knowledge${suffix ? `?${suffix}` : ""}`,
    { method: "GET" },
    contactId,
    (raw) => (isRecord(raw) ? nameToolsOfThePage(raw) : undefined),
    "Unable to load knowledge requests.",
  );
}

export function postGuestKnowledgeAction(
  contactId: string,
  payload: Readonly<Record<string, unknown>>,
): Promise<GuestApiResult<unknown>> {
  return callGuestJson(
    "/api/guest/knowledge",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    },
    contactId,
    (raw) => (isRecord(raw) ? raw : undefined),
    "Unable to submit knowledge request.",
  );
}
