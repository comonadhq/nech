import { EXPECTED_WORKSPACE_ID_HEADER } from "./active-workspace";
import { fetchWorkspaceApi } from "./workspace-fetch";
import { isRecord } from "./shared";

export const MAX_SSE_BUFFER_CHARS = 65_536;
export const MIN_RECONNECT_DELAY_MS = 1_000;
export const MAX_RECONNECT_DELAY_MS = 30_000;

export interface RawSseFrame {
  readonly event: string;
  readonly data: string;
  readonly id?: string | undefined;
  readonly retryMs?: number | undefined;
}

export interface SseParser {
  readonly feed: (chunk: Uint8Array) => readonly RawSseFrame[];
  readonly flush: () => readonly RawSseFrame[];
  readonly getRetryMs: () => number | undefined;
}

export function createSseParser(
  maxBufferChars: number = MAX_SSE_BUFFER_CHARS,
): SseParser {
  const decoder = new TextDecoder("utf-8");
  let lineBuffer = "";
  let pendingCarriageReturn = false;
  let lineOverflowed = false;
  let eventName = "";
  let dataLines: string[] = [];
  let eventId: string | undefined;
  let retryMs: number | undefined;
  let lastRetryMs: number | undefined;
  let eventCharCount = 0;
  let overflowedEvent = false;

  const resetEvent = (): void => {
    eventName = "";
    dataLines = [];
    eventId = undefined;
    retryMs = undefined;
    eventCharCount = 0;
    overflowedEvent = false;
  };

  const dispatchEvent = (out: RawSseFrame[]): void => {
    if (overflowedEvent) {
      resetEvent();
      return;
    }
    if (dataLines.length === 0) {
      resetEvent();
      return;
    }
    out.push({
      event: eventName === "" ? "message" : eventName,
      data: dataLines.join("\n"),
      ...(eventId !== undefined ? { id: eventId } : {}),
      ...(retryMs !== undefined ? { retryMs } : {}),
    });
    resetEvent();
  };

  const processLine = (line: string, out: RawSseFrame[]): void => {
    if (line === "") {
      dispatchEvent(out);
      return;
    }
    if (overflowedEvent) {
      return;
    }
    if (line.startsWith(":")) {
      return;
    }

    eventCharCount += line.length + 1;
    if (eventCharCount > maxBufferChars) {
      overflowedEvent = true;
      dataLines = [];
      return;
    }

    const colonIdx = line.indexOf(":");
    const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
    let value = colonIdx === -1 ? "" : line.slice(colonIdx + 1);
    if (value.startsWith(" ")) {
      value = value.slice(1);
    }

    if (field === "event") {
      eventName = value;
    } else if (field === "data") {
      dataLines.push(value);
    } else if (field === "id") {
      if (!value.includes("\0")) {
        eventId = value;
      }
    } else if (field === "retry") {
      if (/^\d+$/.test(value)) {
        const parsed = Number.parseInt(value, 10);
        if (Number.isSafeInteger(parsed) && parsed >= 0) {
          retryMs = parsed;
          lastRetryMs = parsed;
        }
      }
    }
  };

  const consumeText = (text: string, out: RawSseFrame[]): void => {
    let idx = 0;
    if (pendingCarriageReturn) {
      pendingCarriageReturn = false;
      if (text.startsWith("\n")) {
        idx = 1;
      }
    }
    for (; idx < text.length; idx += 1) {
      const ch = text[idx];
      if (ch === "\r") {
        if (lineOverflowed) {
          lineOverflowed = false;
          lineBuffer = "";
        } else {
          const line = lineBuffer;
          lineBuffer = "";
          processLine(line, out);
        }
        if (idx + 1 < text.length) {
          if (text[idx + 1] === "\n") {
            idx += 1;
          }
        } else {
          pendingCarriageReturn = true;
        }
      } else if (ch === "\n") {
        if (lineOverflowed) {
          lineOverflowed = false;
          lineBuffer = "";
        } else {
          const line = lineBuffer;
          lineBuffer = "";
          processLine(line, out);
        }
      } else if (lineOverflowed) {
        continue;
      } else if (lineBuffer.length < maxBufferChars) {
        lineBuffer += ch ?? "";
      } else {
        overflowedEvent = true;
        lineOverflowed = true;
        lineBuffer = "";
      }
    }
  };

  return {
    feed(chunk: Uint8Array): readonly RawSseFrame[] {
      const out: RawSseFrame[] = [];
      if (chunk.byteLength === 0) return out;
      const decoded = decoder.decode(chunk, { stream: true });
      consumeText(decoded, out);
      return out;
    },
    flush(): readonly RawSseFrame[] {
      const out: RawSseFrame[] = [];
      const tail = decoder.decode();
      if (tail.length > 0) {
        consumeText(tail, out);
      }
      lineBuffer = "";
      lineOverflowed = false;
      pendingCarriageReturn = false;
      resetEvent();
      return out;
    },
    getRetryMs(): number | undefined {
      return lastRetryMs;
    },
  };
}

import { UUID_PATTERN } from "./return-url";
function isFrameId(v: unknown): v is string {
  return typeof v === "string" && UUID_PATTERN.test(v);
}
export type RealtimeEvent =
  | {
      readonly type: "approval.updated";
      readonly workspaceId: string;
      readonly conversationId: string;
      readonly approvalId: string;
    }
  | {
      readonly type: "policy.updated";
      readonly workspaceId: string;
      readonly scope: "workspace";
    }
  | {
      readonly type: "policy.updated";
      readonly workspaceId: string;
      readonly scope: "participant";
      readonly participantId: string;
    }
  | {
      readonly type: "policy.updated";
      readonly workspaceId: string;
      readonly scope: "conversation";
      readonly conversationId: string;
    }
  | {
      readonly type: "ready";
      readonly workspaceId: string;
      readonly participantId: string;
      readonly conversationId: string | null;
    }
  | { readonly type: "resync"; readonly reason: string }
  | { readonly type: "revoked"; readonly reason: string }
  | { readonly type: "shutdown"; readonly reason: string }
  | {
      readonly type: "message.created";
      readonly workspaceId: string;
      readonly conversationId: string;
      readonly messageId: string;
      readonly threadRootMessageId?: string | undefined;
      readonly sequence: string;
    }
  | {
      readonly type: "message.updated" | "message.deleted";
      readonly workspaceId: string;
      readonly conversationId: string;
      readonly messageId: string;
      readonly threadRootMessageId?: string | undefined;
    }
  | {
      readonly type: "pending_message.updated";
      readonly workspaceId: string;
      readonly participantId: string;
    }
  | {
      readonly type: "membership.changed" | "read_cursor.updated";
      readonly workspaceId: string;
      readonly conversationId: string;
      readonly participantId: string;
    }
  | {
      readonly type: "conversation.updated" | "channel.updated";
      readonly workspaceId: string;
      readonly conversationId: string;
    }
  | {
      readonly type: "request.updated";
      readonly workspaceId: string;
      readonly conversationId: string;
      readonly requestId: string;
    }
  | {
      readonly type: "artefact.updated";
      readonly workspaceId: string;
      readonly conversationId: string;
      readonly artefactId: string;
    }
  | {
      readonly type: "handoff.updated";
      readonly workspaceId: string;
      readonly conversationId: string;
      readonly handoffId: string;
    }
  | {
      readonly type: "knowledge_request.updated";
      readonly workspaceId: string;
      readonly conversationId: string;
      readonly knowledgeRequestId: string;
    }
  | {
      readonly type: "memory.updated";
      readonly workspaceId: string;
      readonly memoryId: string;
      readonly scope: "personal" | "conversation" | "workspace";
      readonly conversationId: string | null;
    };

export function parseRealtimeEventFrame(
  frame: RawSseFrame,
): RealtimeEvent | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(frame.data);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed)) return undefined;

  switch (frame.event) {
    case "approval.updated": {
      const { workspaceId, conversationId, approvalId } = parsed;
      return isFrameId(workspaceId) &&
        isFrameId(conversationId) &&
        isFrameId(approvalId)
        ? { type: frame.event, workspaceId, conversationId, approvalId }
        : undefined;
    }
    case "policy.updated": {
      const { workspaceId, scope, participantId, conversationId } = parsed;
      if (!isFrameId(workspaceId)) return undefined;
      if (scope === "workspace")
        return { type: frame.event, workspaceId, scope };
      if (scope === "participant" && isFrameId(participantId))
        return { type: frame.event, workspaceId, scope, participantId };
      if (scope === "conversation" && isFrameId(conversationId))
        return { type: frame.event, workspaceId, scope, conversationId };
      return undefined;
    }
    case "ready":
      if (
        typeof parsed.workspaceId === "string" &&
        typeof parsed.participantId === "string" &&
        (parsed.conversationId === null ||
          typeof parsed.conversationId === "string")
      ) {
        return {
          type: "ready",
          workspaceId: parsed.workspaceId,
          participantId: parsed.participantId,
          conversationId: parsed.conversationId,
        };
      }
      return undefined;
    case "resync":
    case "revoked":
    case "shutdown":
      if (typeof parsed.reason === "string") {
        return { type: frame.event, reason: parsed.reason };
      }
      return undefined;
    case "message.created":
      if (
        typeof parsed.workspaceId === "string" &&
        typeof parsed.conversationId === "string" &&
        typeof parsed.messageId === "string" &&
        typeof parsed.sequence === "string" &&
        (parsed.threadRootMessageId === undefined ||
          typeof parsed.threadRootMessageId === "string")
      ) {
        return {
          type: "message.created",
          workspaceId: parsed.workspaceId,
          conversationId: parsed.conversationId,
          messageId: parsed.messageId,
          ...(parsed.threadRootMessageId !== undefined
            ? { threadRootMessageId: parsed.threadRootMessageId }
            : {}),
          sequence: parsed.sequence,
        };
      }
      return undefined;
    case "message.updated":
    case "message.deleted":
      if (
        typeof parsed.workspaceId === "string" &&
        typeof parsed.conversationId === "string" &&
        typeof parsed.messageId === "string" &&
        (parsed.threadRootMessageId === undefined ||
          typeof parsed.threadRootMessageId === "string")
      ) {
        return {
          type: frame.event,
          workspaceId: parsed.workspaceId,
          conversationId: parsed.conversationId,
          messageId: parsed.messageId,
          ...(parsed.threadRootMessageId !== undefined
            ? { threadRootMessageId: parsed.threadRootMessageId }
            : {}),
        };
      }
      return undefined;
    case "pending_message.updated":
      return typeof parsed.workspaceId === "string" &&
        typeof parsed.participantId === "string"
        ? {
            type: frame.event,
            workspaceId: parsed.workspaceId,
            participantId: parsed.participantId,
          }
        : undefined;
    case "membership.changed":
    case "read_cursor.updated":
      if (
        typeof parsed.workspaceId === "string" &&
        typeof parsed.conversationId === "string" &&
        typeof parsed.participantId === "string"
      ) {
        return {
          type: frame.event,
          workspaceId: parsed.workspaceId,
          conversationId: parsed.conversationId,
          participantId: parsed.participantId,
        };
      }
      return undefined;
    case "conversation.updated":
    case "channel.updated":
      if (
        typeof parsed.workspaceId === "string" &&
        typeof parsed.conversationId === "string"
      ) {
        return {
          type: frame.event,
          workspaceId: parsed.workspaceId,
          conversationId: parsed.conversationId,
        };
      }
      return undefined;
    case "request.updated":
      if (
        typeof parsed.workspaceId === "string" &&
        typeof parsed.conversationId === "string" &&
        typeof parsed.requestId === "string"
      ) {
        return {
          type: "request.updated",
          workspaceId: parsed.workspaceId,
          conversationId: parsed.conversationId,
          requestId: parsed.requestId,
        };
      }
      return undefined;
    case "artefact.updated":
      if (
        typeof parsed.workspaceId === "string" &&
        typeof parsed.conversationId === "string" &&
        typeof parsed.artefactId === "string"
      ) {
        return {
          type: "artefact.updated",
          workspaceId: parsed.workspaceId,
          conversationId: parsed.conversationId,
          artefactId: parsed.artefactId,
        };
      }
      return undefined;
    case "handoff.updated":
      if (
        typeof parsed.workspaceId === "string" &&
        typeof parsed.conversationId === "string" &&
        typeof parsed.handoffId === "string"
      ) {
        return {
          type: "handoff.updated",
          workspaceId: parsed.workspaceId,
          conversationId: parsed.conversationId,
          handoffId: parsed.handoffId,
        };
      }
      return undefined;
    case "knowledge_request.updated":
      if (
        typeof parsed.workspaceId === "string" &&
        typeof parsed.conversationId === "string" &&
        typeof parsed.knowledgeRequestId === "string"
      ) {
        return {
          type: "knowledge_request.updated",
          workspaceId: parsed.workspaceId,
          conversationId: parsed.conversationId,
          knowledgeRequestId: parsed.knowledgeRequestId,
        };
      }
      return undefined;
    case "memory.updated":
      if (
        typeof parsed.workspaceId === "string" &&
        typeof parsed.memoryId === "string" &&
        (parsed.scope === "personal" ||
          parsed.scope === "conversation" ||
          parsed.scope === "workspace")
      ) {
        if (
          parsed.scope === "conversation" &&
          typeof parsed.conversationId === "string"
        ) {
          return {
            type: "memory.updated",
            workspaceId: parsed.workspaceId,
            memoryId: parsed.memoryId,
            scope: parsed.scope,
            conversationId: parsed.conversationId,
          };
        }
        if (parsed.scope !== "conversation" && parsed.conversationId === null) {
          return {
            type: "memory.updated",
            workspaceId: parsed.workspaceId,
            memoryId: parsed.memoryId,
            scope: parsed.scope,
            conversationId: null,
          };
        }
      }
      return undefined;
    default:
      return undefined;
  }
}

export interface BrowserRealtimeTicketPayload {
  readonly ticket: string;
  readonly streamUrl: string;
  readonly workspaceId: string;
  readonly expiresAt: string;
  readonly streamExpiresAt?: string | undefined;
  readonly conversationId?: string | null | undefined;
}

export function parseBrowserRealtimeTicketPayload(
  raw: unknown,
): BrowserRealtimeTicketPayload | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.ticket !== "string" ||
    !raw.ticket.startsWith("nech_rt_") ||
    typeof raw.streamUrl !== "string" ||
    typeof raw.workspaceId !== "string" ||
    typeof raw.expiresAt !== "string"
  ) {
    return undefined;
  }
  return {
    ticket: raw.ticket,
    streamUrl: raw.streamUrl,
    workspaceId: raw.workspaceId,
    expiresAt: raw.expiresAt,
    ...(typeof raw.streamExpiresAt === "string"
      ? { streamExpiresAt: raw.streamExpiresAt }
      : {}),
    ...(raw.conversationId === null || typeof raw.conversationId === "string"
      ? { conversationId: raw.conversationId }
      : {}),
  };
}

export function parseRetryAfterMs(
  headerValue: string | null | undefined,
  nowMs: number = Date.now(),
): number | null {
  if (headerValue === null || headerValue === undefined) return null;
  const trimmed = headerValue.trim();
  if (trimmed === "") return null;
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(seconds) || seconds < 0) return null;
    return Math.min(Math.max(seconds * 1000, MIN_RECONNECT_DELAY_MS), 60_000);
  }
  const parsedDate = Date.parse(trimmed);
  if (Number.isNaN(parsedDate)) return null;
  const delta = parsedDate - nowMs;
  if (delta <= 0) return MIN_RECONNECT_DELAY_MS;
  return Math.min(Math.max(delta, MIN_RECONNECT_DELAY_MS), 60_000);
}

export function computeRealtimeReconnectDelayMs(
  attempt: number,
  options?: {
    readonly retryAfterHeader?: string | null | undefined;
    readonly serverRetryMs?: number | undefined;
    readonly random?: (() => number) | undefined;
    readonly nowMs?: number | undefined;
  },
): number {
  const safeAttempt = Math.max(0, Math.min(attempt, 5));
  const ceiling = Math.min(
    MAX_RECONNECT_DELAY_MS,
    MIN_RECONNECT_DELAY_MS * 2 ** safeAttempt,
  );
  const rand = (options?.random ?? Math.random)();
  const clampedRand = Number.isFinite(rand)
    ? Math.min(Math.max(rand, 0), 1)
    : 0.5;
  const jittered = Math.floor(
    MIN_RECONNECT_DELAY_MS + clampedRand * (ceiling - MIN_RECONNECT_DELAY_MS),
  );
  const retryAfterMs = parseRetryAfterMs(
    options?.retryAfterHeader,
    options?.nowMs,
  );
  if (retryAfterMs !== null) {
    return Math.max(jittered, retryAfterMs);
  }
  if (
    options?.serverRetryMs !== undefined &&
    Number.isFinite(options.serverRetryMs) &&
    options.serverRetryMs >= 0
  ) {
    const clampedServerRetry = Math.min(
      Math.max(Math.floor(options.serverRetryMs), MIN_RECONNECT_DELAY_MS),
      MAX_RECONNECT_DELAY_MS,
    );
    return Math.max(jittered, clampedServerRetry);
  }
  return jittered;
}

export type RealtimeStopReason =
  | { readonly kind: "ticket_http"; readonly status: number }
  | { readonly kind: "stream_http"; readonly status: number }
  | { readonly kind: "event"; readonly event: "revoked" | "shutdown" }
  | { readonly kind: "eof" }
  | { readonly kind: "network_error" };

export function shouldStopRealtimeReconnect(
  reason: RealtimeStopReason,
): boolean {
  switch (reason.kind) {
    case "ticket_http":
      return (
        reason.status === 401 ||
        reason.status === 403 ||
        reason.status === 404 ||
        reason.status === 409
      );
    case "stream_http":
      return reason.status === 401 || reason.status === 403;
    case "event":
      return reason.event === "revoked";
    case "eof":
    case "network_error":
      return false;
    default: {
      const unhandled: never = reason;
      return unhandled;
    }
  }
}

export type RealtimeConnectionStatus =
  "connecting" | "connected" | "reconnecting" | "revoked" | "disconnected";

export type RealtimeFetch = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export interface RealtimeStreamLoopOptions {
  readonly ticketUrl: string;
  readonly expectedWorkspaceId?: string | undefined;
  readonly includeOversight?: boolean | undefined;
  readonly fetchImpl?: RealtimeFetch | undefined;
  readonly onEvent: (event: RealtimeEvent) => void;
  readonly onStatusChange?:
    ((status: RealtimeConnectionStatus) => void) | undefined;
  readonly onRevoked?: (() => void) | undefined;
  readonly onUnauthorized?: (() => void) | undefined;
  readonly computeDelayMs?:
    | ((
        attempt: number,
        retryAfterHeader: string | null,
        serverRetryMs?: number,
      ) => number)
    | undefined;
}

export interface RealtimeStreamLoopHandle {
  readonly stop: () => void;
}

export function startRealtimeStreamLoop(
  options: RealtimeStreamLoopOptions,
): RealtimeStreamLoopHandle {
  const fetchTicket = options.fetchImpl ?? fetchWorkspaceApi;
  const fetchStream = options.fetchImpl ?? fetch;
  const delayFn =
    options.computeDelayMs ??
    ((attempt, retryAfterHeader, serverRetryMs) =>
      computeRealtimeReconnectDelayMs(attempt, {
        retryAfterHeader,
        serverRetryMs,
      }));

  let stopped = false;
  let activeController: AbortController | null = null;
  let activeReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;
  let consecutiveStream401 = 0;

  const setStatus = (status: RealtimeConnectionStatus): void => {
    if (!stopped) {
      options.onStatusChange?.(status);
    }
  };

  const scheduleReconnect = (
    retryAfterHeader: string | null,
    serverRetryMs?: number,
  ): void => {
    if (stopped) return;
    setStatus("reconnecting");
    const delayMs = delayFn(attempt, retryAfterHeader, serverRetryMs);
    attempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!stopped) {
        void connectOnce();
      }
    }, delayMs);
  };

  const connectOnce = async (): Promise<void> => {
    if (stopped) return;
    const controller = new AbortController();
    activeController = controller;
    const isCurrent = (): boolean =>
      !stopped && activeController === controller;

    if (attempt === 0) {
      setStatus("connecting");
    }

    let ticketRes: Response;
    try {
      ticketRes = await fetchTicket(options.ticketUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          ...(options.expectedWorkspaceId !== undefined
            ? { [EXPECTED_WORKSPACE_ID_HEADER]: options.expectedWorkspaceId }
            : {}),
        },
        body: options.includeOversight
          ? JSON.stringify({ includeOversight: true })
          : "{}",
        cache: "no-store",
        signal: controller.signal,
      });
    } catch {
      if (!isCurrent()) return;
      scheduleReconnect(null);
      return;
    }

    if (!isCurrent()) return;
    if (!ticketRes.ok) {
      void ticketRes.body?.cancel().catch(() => undefined);
      if (
        shouldStopRealtimeReconnect({
          kind: "ticket_http",
          status: ticketRes.status,
        })
      ) {
        stopped = true;
        if (ticketRes.status === 401) {
          options.onUnauthorized?.();
        } else {
          options.onStatusChange?.("revoked");
          options.onRevoked?.();
        }
        return;
      }
      scheduleReconnect(ticketRes.headers.get("retry-after"));
      return;
    }

    let ticketRaw: unknown;
    try {
      ticketRaw = await ticketRes.json();
    } catch {
      if (!isCurrent()) return;
      scheduleReconnect(null);
      return;
    }
    if (!isCurrent()) return;
    const ticketPayload = parseBrowserRealtimeTicketPayload(ticketRaw);
    if (ticketPayload === undefined) {
      scheduleReconnect(null);
      return;
    }
    if (
      options.expectedWorkspaceId !== undefined &&
      ticketPayload.workspaceId.toLowerCase() !==
        options.expectedWorkspaceId.toLowerCase()
    ) {
      stopped = true;
      options.onStatusChange?.("revoked");
      options.onRevoked?.();
      return;
    }

    let sseRes: Response;
    try {
      sseRes = await fetchStream(ticketPayload.streamUrl, {
        method: "GET",
        mode: "cors",
        credentials: "omit",
        cache: "no-store",
        headers: {
          authorization: `Bearer ${ticketPayload.ticket}`,
          "x-nech-workspace-id": ticketPayload.workspaceId,
          accept: "text/event-stream",
        },
        signal: controller.signal,
      });
    } catch {
      if (!isCurrent()) return;
      scheduleReconnect(null);
      return;
    }

    if (!isCurrent()) return;
    if (!sseRes.ok || sseRes.body === null) {
      void sseRes.body?.cancel().catch(() => undefined);
      if (!sseRes.ok && sseRes.status === 401) {
        if (consecutiveStream401 < 1) {
          consecutiveStream401 += 1;
          scheduleReconnect(sseRes.headers.get("retry-after"));
          return;
        }
        stopped = true;
        options.onStatusChange?.("disconnected");
        return;
      }
      if (
        !sseRes.ok &&
        shouldStopRealtimeReconnect({
          kind: "stream_http",
          status: sseRes.status,
        })
      ) {
        stopped = true;
        options.onStatusChange?.("revoked");
        options.onRevoked?.();
        return;
      }
      scheduleReconnect(sseRes.headers.get("retry-after"));
      return;
    }

    const parser = createSseParser();
    const reader = sseRes.body.getReader();
    activeReader = reader;
    let sawRevoked = false;

    const handleFrames = (frames: readonly RawSseFrame[]): void => {
      for (const frame of frames) {
        if (!isCurrent()) return;
        const parsed = parseRealtimeEventFrame(frame);
        if (parsed === undefined) continue;
        if (parsed.type === "ready") {
          attempt = 0;
          consecutiveStream401 = 0;
          setStatus("connected");
        }
        if (parsed.type === "revoked") {
          sawRevoked = true;
          stopped = true;
          options.onEvent(parsed);
          options.onStatusChange?.("revoked");
          options.onRevoked?.();
          return;
        }
        options.onEvent(parsed);
      }
    };

    try {
      while (isCurrent() && !sawRevoked) {
        const result = await reader.read();
        if (!isCurrent()) {
          await reader.cancel().catch(() => undefined);
          return;
        }
        if (result.done) {
          handleFrames(parser.flush());
          break;
        }
        handleFrames(parser.feed(result.value));
      }
    } catch {
      if (!isCurrent() || sawRevoked) return;
      scheduleReconnect(null);
      return;
    } finally {
      if (activeReader === reader) {
        activeReader = null;
      }
      if (sawRevoked || !isCurrent()) {
        await reader.cancel().catch(() => undefined);
      }
    }

    if (!isCurrent() || sawRevoked) return;
    scheduleReconnect(null, parser.getRetryMs());
  };

  void connectOnce();

  return {
    stop() {
      if (stopped) return;
      stopped = true;
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      const reader = activeReader;
      activeReader = null;
      void reader?.cancel().catch(() => undefined);
      const ctrl = activeController;
      activeController = null;
      ctrl?.abort();
    },
  };
}
