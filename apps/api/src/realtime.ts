import { randomUUID } from "node:crypto";
import {
  authenticateBearerToken,
  isStreamTicket,
  parseConversationId,
  parseWorkspaceId,
  type ConversationId,
  type CredentialLookupStore,
  type ParticipantId,
  type ParticipantPrincipal,
  type Result,
  type WorkspaceId,
} from "@nech/auth";
import {
  consumeStreamTicket,
  createRealtimeListener,
  parseRealtimeNotification,
  verifyRealtimeAccess,
  type RealtimeListenerHandle,
  type RealtimeNotification,
  type RlsDb,
  type StorageFailure,
  type RealtimeObjectIds,
  type VerifiedRealtimeAccess,
  type VerifyRealtimeAccessOptions,
  EMPTY_REALTIME_OBJECT_IDS,
} from "@nech/db";
import { mapAuthFailureToApiError, toApiErrorDto } from "./errors";
import { parseBearerHeader } from "./auth";

export const DEFAULT_REALTIME_ALLOWED_ORIGINS: readonly string[] = [
  "http://localhost:3700",
];
export const MAX_LAST_EVENT_ID_LENGTH = 128;
const DEFAULT_MAX_STREAMS_PER_PRINCIPAL = 5;
const DEFAULT_MAX_STREAMS_PER_INSTANCE = 1000;
const DEFAULT_MAX_QUEUE_FRAMES = 256;
const DEFAULT_COALESCE_MS = 200;
const DEFAULT_HEARTBEAT_MS = 30_000;
const DEFAULT_PING_MS = 15_000;
const DEFAULT_STALL_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_STREAM_LIFETIME_MS = 15 * 60_000;
const DEFAULT_MAX_CONCURRENT_VERIFIES = 5;
const CORS_ALLOWED_HEADERS =
  "authorization, x-nech-workspace-id, last-event-id, cache-control";
const CORS_MAX_AGE_SECONDS = "600";

const textEncoder = new TextEncoder();

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function stripControlChars(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code > 0x1f && code !== 0x7f) {
      out += value[i] ?? "";
    }
  }
  return out;
}

export function parseRealtimeAllowedOrigins(
  raw: string | undefined,
): Result<readonly string[], string> {
  if (raw === undefined || raw.trim() === "") {
    return { ok: true, value: DEFAULT_REALTIME_ALLOWED_ORIGINS };
  }
  const entries = raw.split(",").map((entry) => entry.trim());
  const origins = new Set<string>();
  for (const entry of entries) {
    if (entry === "" || entry === "*") {
      return {
        ok: false,
        error:
          "NECH_REALTIME_ALLOWED_ORIGINS must list exact http(s) origins without wildcards",
      };
    }
    let parsed: URL;
    try {
      parsed = new URL(entry);
    } catch {
      return {
        ok: false,
        error: `invalid origin in NECH_REALTIME_ALLOWED_ORIGINS: "${entry}"`,
      };
    }
    if (
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      parsed.origin !== entry
    ) {
      return {
        ok: false,
        error: `origin in NECH_REALTIME_ALLOWED_ORIGINS must have no path or trailing slash: "${entry}"`,
      };
    }
    origins.add(parsed.origin);
  }
  if (origins.size === 0) {
    return {
      ok: false,
      error: "NECH_REALTIME_ALLOWED_ORIGINS must include at least one origin",
    };
  }
  return { ok: true, value: [...origins] };
}

export function validateLastEventId(
  raw: string | null | undefined,
): Result<string | null, string> {
  if (raw === null || raw === undefined) {
    return { ok: true, value: null };
  }
  if (raw.length > MAX_LAST_EVENT_ID_LENGTH) {
    return { ok: false, error: "invalid Last-Event-ID header" };
  }
  if (hasControlChar(raw)) {
    return { ok: false, error: "invalid Last-Event-ID header" };
  }
  return { ok: true, value: raw };
}

export function formatSseFrame(
  eventName: string,
  payload: Readonly<Record<string, unknown>>,
): string {
  const safeEvent = stripControlChars(eventName);
  return `event: ${safeEvent}\ndata: ${JSON.stringify(payload)}\n\n`;
}

function createSemaphore(maxConcurrent: number): {
  readonly run: <T>(task: () => Promise<T>) => Promise<T>;
  readonly getPeak: () => number;
} {
  let active = 0;
  let peak = 0;
  const waiters: (() => void)[] = [];

  const acquire = async (): Promise<void> => {
    if (active < maxConcurrent) {
      active += 1;
      if (active > peak) peak = active;
      return;
    }
    await new Promise<void>((resolve) => {
      waiters.push(resolve);
    });
  };

  const release = (): void => {
    const next = waiters.shift();
    if (next !== undefined) {
      next();
      return;
    }
    active -= 1;
  };

  return {
    async run<T>(task: () => Promise<T>): Promise<T> {
      await acquire();
      try {
        return await task();
      } finally {
        release();
      }
    },
    getPeak: () => peak,
  };
}

export interface RealtimeBrokerStats {
  readonly activeStreams: number;
  readonly listenerReady: boolean;
  readonly shuttingDown: boolean;
  readonly peakConcurrentVerifies: number;
}

export interface RealtimeBrokerConfig {
  readonly rlsDb: RlsDb;
  readonly lookupStore: CredentialLookupStore;
  readonly directDatabaseUrl?: string | undefined;
  readonly allowedOrigins?: readonly string[] | undefined;
  readonly maxStreamsPerPrincipal?: number | undefined;
  readonly maxStreamsPerInstance?: number | undefined;
  readonly maxQueueFrames?: number | undefined;
  readonly coalesceMs?: number | undefined;
  readonly heartbeatMs?: number | undefined;
  readonly pingMs?: number | undefined;
  readonly stallTimeoutMs?: number | undefined;
  readonly maxStreamLifetimeMs?: number | undefined;
  readonly maxConcurrentVerifies?: number | undefined;
  readonly verifyAccess?: typeof verifyRealtimeAccess | undefined;
  readonly now?: (() => Date) | undefined;
}

export interface RealtimeObserver {
  readonly onNotification: (event: RealtimeNotification) => void;
  readonly onListen?: (info: { readonly reconnect: boolean }) => void;
  readonly onClose?: () => void;
}
export interface RealtimeBroker {
  readonly observe: (observer: RealtimeObserver) => () => void;
  readonly verifyAccess: (
    principal: ParticipantPrincipal,
    conversationIds: readonly ConversationId[],
    objectIds: RealtimeObjectIds,
    options?: VerifyRealtimeAccessOptions,
  ) => Promise<Result<VerifiedRealtimeAccess, StorageFailure>>;
  readonly start: () => Promise<Result<void, StorageFailure>>;
  readonly shutdown: () => Promise<void>;
  readonly isListenerReady: () => boolean;
  readonly setListenerReadyForTest: (ready: boolean) => void;
  readonly injectNotification: (rawPayload: string) => void;
  readonly getStats: () => RealtimeBrokerStats;
  readonly handleOptions: (request: Request) => Response;
  readonly handleStreamRequest: (request: Request) => Promise<Response>;
}

type RequiredRealtimeScope =
  | "messages:read"
  | "approvals:read"
  | "requests:read"
  | "artefacts:read"
  | "handoffs:read"
  | "knowledge:read"
  | "memory:read";

function notificationIds(event: RealtimeNotification): RealtimeObjectIds {
  const empty = EMPTY_REALTIME_OBJECT_IDS;
  switch (event.t) {
    case "message.created":
    case "message.updated":
    case "message.deleted":
      return {
        ...empty,
        messageIds: event.r === undefined ? [event.m] : [event.m, event.r],
      };
    case "approval.updated":
      return { ...empty, approvalIds: [event.v] };
    case "policy.updated":
      return event.s === "r" ? { ...empty, requestIds: [event.q] } : empty;
    case "request.updated":
      return { ...empty, requestIds: [event.q] };
    case "artefact.updated":
      return { ...empty, artefactIds: [event.a] };
    case "handoff.updated":
      return { ...empty, handoffIds: [event.h] };
    case "knowledge_request.updated":
      return { ...empty, knowledgeRequestIds: [event.k] };
    case "memory.updated":
    case "read_cursor.updated":
    case "membership.changed":
    case "conversation.updated":
    case "channel.updated":
    case "auth.participant":
    case "auth.credential":
    case "auth.connection":
    case "auth.contact":
    case "pending_message.updated":
    case "revoke_all":
      return empty;
    default: {
      const unhandled: never = event;
      return unhandled;
    }
  }
}

function unionIds(groups: readonly RealtimeObjectIds[]): RealtimeObjectIds {
  return {
    messageIds: [...new Set(groups.flatMap((ids) => ids.messageIds))],
    approvalIds: [...new Set(groups.flatMap((ids) => ids.approvalIds))],
    requestIds: [...new Set(groups.flatMap((ids) => ids.requestIds))],
    artefactIds: [...new Set(groups.flatMap((ids) => ids.artefactIds))],
    handoffIds: [...new Set(groups.flatMap((ids) => ids.handoffIds))],
    knowledgeRequestIds: [
      ...new Set(groups.flatMap((ids) => ids.knowledgeRequestIds)),
    ],
  };
}

interface OutboundSseFrame {
  readonly objectIds: RealtimeObjectIds;
  readonly frame: string;
  readonly conversationId: ConversationId | null;
  readonly requiredScope: RequiredRealtimeScope | null;
}

interface StreamSubscription {
  readonly id: string;
  readonly principal: ParticipantPrincipal;
  readonly workspaceId: WorkspaceId;
  readonly participantId: ParticipantId;
  readonly principalKey: string;
  readonly scopedConversationId: ConversationId | null;
  readonly includeOversight: boolean;
  streamExpiresAt: Date;
  closeOnExpiryAsRevoked: boolean;
  state: "buffering" | "open" | "revoked" | "closed";
  controller: ReadableStreamDefaultController<Uint8Array> | null;
  pendingNotifications: RealtimeNotification[];
  pendingAuthCheck: boolean;
  verifyInFlight: boolean;
  pullVerifyRequested: boolean;
  pullVerifyInFlight: boolean;
  pendingResyncReason: "listener_reconnected" | "queue_overflow" | null;
  outboundQueue: OutboundSseFrame[];
  resyncPending: boolean;
  lastDrainAt: number;
  flushInFlight: boolean;
  flushAgain: boolean;
  coalesceTimer: ReturnType<typeof setTimeout> | null;
  heartbeatTimer: ReturnType<typeof setInterval> | null;
  pingTimer: ReturnType<typeof setInterval> | null;
  lifetimeTimer: ReturnType<typeof setTimeout> | null;
  stallTimer: ReturnType<typeof setInterval> | null;
  abortCleanup: (() => void) | null;
}

export function handleRealtimeOptionsRequest(
  request: Request,
  allowedOrigins: ReadonlySet<string>,
): Response {
  const origin = request.headers.get("origin");
  if (origin !== null && !allowedOrigins.has(origin)) {
    const headers = new Headers({ Vary: "Origin" });
    return jsonErrorResponse(403, "FORBIDDEN", "origin not allowed", headers);
  }
  const headers = buildCorsResponseHeaders(origin, allowedOrigins);
  if (origin !== null && allowedOrigins.has(origin)) {
    headers.set("Access-Control-Allow-Methods", "GET, OPTIONS");
    headers.set("Access-Control-Allow-Headers", CORS_ALLOWED_HEADERS);
    headers.set("Access-Control-Max-Age", CORS_MAX_AGE_SECONDS);
  }
  return new Response(null, { status: 204, headers });
}

function buildCorsResponseHeaders(
  origin: string | null,
  allowedOrigins: ReadonlySet<string>,
  extra?: Readonly<Record<string, string>>,
): Headers {
  const headers = new Headers(extra);
  headers.set("Vary", "Origin");
  if (origin !== null && allowedOrigins.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
  }
  return headers;
}

function jsonErrorResponse(
  status: 400 | 401 | 403 | 405 | 429 | 503,
  code:
    | "INVALID_INPUT"
    | "UNAUTHENTICATED"
    | "FORBIDDEN"
    | "METHOD_NOT_ALLOWED"
    | "RATE_LIMITED"
    | "STORAGE_UNAVAILABLE",
  message: string,
  headers: Headers,
): Response {
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  return new Response(JSON.stringify({ error: { code, message } }), {
    status,
    headers,
  });
}

function parseStreamQueryConversationId(
  url: URL,
): Result<ConversationId | null, string> {
  let conversationIdRaw: string | null = null;
  for (const [key, value] of url.searchParams.entries()) {
    if (key !== "conversationId") {
      return { ok: false, error: "unsupported query parameter" };
    }
    if (conversationIdRaw !== null) {
      return { ok: false, error: "duplicate conversationId query parameter" };
    }
    conversationIdRaw = value;
  }
  if (conversationIdRaw === null) {
    return { ok: true, value: null };
  }
  const parsed = parseConversationId(conversationIdRaw);
  if (!parsed.ok) {
    return { ok: false, error: "invalid conversationId query parameter" };
  }
  return { ok: true, value: parsed.value };
}

export function matchesAuthNotification(
  principal: ParticipantPrincipal,
  event: RealtimeNotification,
): boolean {
  switch (event.t) {
    case "revoke_all":
      return true;
    case "auth.participant":
      return (
        event.w === principal.workspaceId && event.p === principal.participantId
      );
    case "auth.connection":
      return (
        event.w === principal.workspaceId &&
        (event.p === principal.participantId ||
          (principal.kind === "machine" && principal.connectionId === event.k))
      );
    case "auth.contact":
      return (
        event.w === principal.workspaceId &&
        (event.p === principal.participantId ||
          (principal.kind === "external-contact" &&
            principal.contactId === event.k))
      );
    case "auth.credential":
      return (
        event.w === principal.workspaceId &&
        (event.p === principal.participantId ||
          (principal.kind !== "human" && principal.credentialId === event.k))
      );
    case "approval.updated":
    case "policy.updated":
    case "message.created":
    case "message.updated":
    case "message.deleted":
    case "membership.changed":
    case "conversation.updated":
    case "channel.updated":
    case "read_cursor.updated":
    case "request.updated":
    case "artefact.updated":
    case "handoff.updated":
    case "knowledge_request.updated":
    case "memory.updated":
    case "pending_message.updated":
      return false;
    default:
      return event satisfies never;
  }
}

export function createRealtimeBroker(
  config: RealtimeBrokerConfig,
): RealtimeBroker {
  const allowedOrigins = new Set(
    config.allowedOrigins ?? DEFAULT_REALTIME_ALLOWED_ORIGINS,
  );
  const maxStreamsPerPrincipal =
    config.maxStreamsPerPrincipal ?? DEFAULT_MAX_STREAMS_PER_PRINCIPAL;
  const maxStreamsPerInstance =
    config.maxStreamsPerInstance ?? DEFAULT_MAX_STREAMS_PER_INSTANCE;
  const maxQueueFrames = config.maxQueueFrames ?? DEFAULT_MAX_QUEUE_FRAMES;
  const coalesceMs = config.coalesceMs ?? DEFAULT_COALESCE_MS;
  const heartbeatMs = config.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  const pingMs = config.pingMs ?? DEFAULT_PING_MS;
  const stallTimeoutMs = config.stallTimeoutMs ?? DEFAULT_STALL_TIMEOUT_MS;
  const maxStreamLifetimeMs =
    config.maxStreamLifetimeMs ?? DEFAULT_MAX_STREAM_LIFETIME_MS;
  const maxConcurrentVerifies =
    config.maxConcurrentVerifies ?? DEFAULT_MAX_CONCURRENT_VERIFIES;
  const observers = new Set<RealtimeObserver>();
  const verifyFn = config.verifyAccess ?? verifyRealtimeAccess;
  const nowFn = config.now ?? (() => new Date());

  const verifySemaphore = createSemaphore(maxConcurrentVerifies);
  const activeStreams = new Map<string, StreamSubscription>();
  const streamsByWorkspace = new Map<WorkspaceId, Set<StreamSubscription>>();
  const streamsByPrincipal = new Map<string, Set<StreamSubscription>>();

  let listenerHandle: RealtimeListenerHandle | null = null;
  let listenerReady = false;
  let shuttingDown = false;

  const registerStream = (sub: StreamSubscription): void => {
    activeStreams.set(sub.id, sub);
    let wsSet = streamsByWorkspace.get(sub.workspaceId);
    if (wsSet === undefined) {
      wsSet = new Set();
      streamsByWorkspace.set(sub.workspaceId, wsSet);
    }
    wsSet.add(sub);

    let pSet = streamsByPrincipal.get(sub.principalKey);
    if (pSet === undefined) {
      pSet = new Set();
      streamsByPrincipal.set(sub.principalKey, pSet);
    }
    pSet.add(sub);
  };

  const clearStreamTimers = (sub: StreamSubscription): void => {
    if (sub.coalesceTimer !== null) {
      clearTimeout(sub.coalesceTimer);
      sub.coalesceTimer = null;
    }
    if (sub.heartbeatTimer !== null) {
      clearInterval(sub.heartbeatTimer);
      sub.heartbeatTimer = null;
    }
    if (sub.pingTimer !== null) {
      clearInterval(sub.pingTimer);
      sub.pingTimer = null;
    }
    if (sub.lifetimeTimer !== null) {
      clearTimeout(sub.lifetimeTimer);
      sub.lifetimeTimer = null;
    }
    if (sub.stallTimer !== null) {
      clearInterval(sub.stallTimer);
      sub.stallTimer = null;
    }
    if (sub.abortCleanup !== null) {
      sub.abortCleanup();
      sub.abortCleanup = null;
    }
  };

  const unregisterStream = (sub: StreamSubscription): void => {
    clearStreamTimers(sub);
    activeStreams.delete(sub.id);
    const wsSet = streamsByWorkspace.get(sub.workspaceId);
    if (wsSet !== undefined) {
      wsSet.delete(sub);
      if (wsSet.size === 0) {
        streamsByWorkspace.delete(sub.workspaceId);
      }
    }
    const pSet = streamsByPrincipal.get(sub.principalKey);
    if (pSet !== undefined) {
      pSet.delete(sub);
      if (pSet.size === 0) {
        streamsByPrincipal.delete(sub.principalKey);
      }
    }
  };

  const closeStream = (
    sub: StreamSubscription,
    terminalFrame?: string,
  ): void => {
    if (sub.state === "closed") return;
    sub.state = "closed";
    sub.pendingNotifications.length = 0;
    sub.outboundQueue.length = 0;
    sub.resyncPending = false;
    const ctrl = sub.controller;
    sub.controller = null;
    unregisterStream(sub);
    if (ctrl !== null) {
      try {
        if (terminalFrame !== undefined) {
          ctrl.enqueue(textEncoder.encode(terminalFrame));
        }
      } catch {
        void 0;
      }
      try {
        ctrl.close();
      } catch {
        void 0;
      }
    }
  };

  const revokeStream = (
    sub: StreamSubscription,
    reason: "expired" | "revoked" = "revoked",
  ): void => {
    if (sub.state === "revoked" || sub.state === "closed") return;
    sub.state = "revoked";
    closeStream(sub, formatSseFrame("revoked", { reason }));
  };

  const expireStream = (sub: StreamSubscription): void => {
    if (sub.closeOnExpiryAsRevoked) {
      revokeStream(
        sub,
        sub.principal.kind === "external-contact" ? "expired" : "revoked",
      );
      return;
    }
    closeStream(sub, "retry: 1000\n\n");
  };

  const armLifetimeTimer = (sub: StreamSubscription): void => {
    if (sub.lifetimeTimer !== null) {
      clearTimeout(sub.lifetimeTimer);
      sub.lifetimeTimer = null;
    }
    if (sub.state !== "open") return;
    const remainingMs = sub.streamExpiresAt.getTime() - nowFn().getTime();
    if (remainingMs <= 0) {
      expireStream(sub);
      return;
    }
    sub.lifetimeTimer = setTimeout(() => {
      if (sub.state === "open") {
        expireStream(sub);
      }
    }, remainingMs);
  };

  const applyCredentialExpiry = (
    sub: StreamSubscription,
    credentialExpiresAt: Date | null,
  ): boolean => {
    if (credentialExpiresAt === null) {
      return nowFn().getTime() < sub.streamExpiresAt.getTime();
    }
    if (credentialExpiresAt.getTime() < sub.streamExpiresAt.getTime()) {
      sub.streamExpiresAt = credentialExpiresAt;
      sub.closeOnExpiryAsRevoked = true;
      if (sub.state === "open") {
        armLifetimeTimer(sub);
      }
    } else if (
      credentialExpiresAt.getTime() === sub.streamExpiresAt.getTime() &&
      sub.principal.kind !== "human"
    ) {
      sub.closeOnExpiryAsRevoked = true;
    }
    if (nowFn().getTime() >= sub.streamExpiresAt.getTime()) {
      if (sub.state === "open") {
        expireStream(sub);
      }
      return false;
    }
    return true;
  };

  const drainOutboundQueue = (sub: StreamSubscription): void => {
    if (sub.state !== "open" || sub.pendingAuthCheck || sub.verifyInFlight) {
      return;
    }
    if (nowFn().getTime() >= sub.streamExpiresAt.getTime()) {
      expireStream(sub);
      return;
    }
    const controller = sub.controller;
    if (controller === null || (controller.desiredSize ?? 0) <= 0) {
      return;
    }
    sub.lastDrainAt = nowFn().getTime();
    if (sub.resyncPending) {
      sub.resyncPending = false;
      try {
        controller.enqueue(
          textEncoder.encode(
            formatSseFrame("resync", { reason: "queue_overflow" }),
          ),
        );
      } catch {
        closeStream(sub);
      }
      return;
    }
    if (sub.outboundQueue.length === 0) {
      return;
    }
    const drained = sub.outboundQueue.splice(0);
    try {
      controller.enqueue(
        textEncoder.encode(drained.map((item) => item.frame).join("")),
      );
    } catch {
      closeStream(sub);
    }
  };

  const enqueueFrame = (
    sub: StreamSubscription,
    frame: string,
    conversationId: ConversationId | null = null,
    requiredScope: RequiredRealtimeScope | null = null,
    objectIds: RealtimeObjectIds = EMPTY_REALTIME_OBJECT_IDS,
  ): void => {
    if (sub.state !== "open") return;
    if (nowFn().getTime() >= sub.streamExpiresAt.getTime()) {
      expireStream(sub);
      return;
    }
    const ctrl = sub.controller;
    if (
      ctrl !== null &&
      !sub.pendingAuthCheck &&
      !sub.verifyInFlight &&
      (ctrl.desiredSize ?? 0) > 0 &&
      sub.outboundQueue.length === 0 &&
      !sub.resyncPending
    ) {
      try {
        ctrl.enqueue(textEncoder.encode(frame));
        sub.lastDrainAt = nowFn().getTime();
        return;
      } catch {
        closeStream(sub);
        return;
      }
    }
    if (sub.resyncPending) {
      return;
    }
    if (sub.outboundQueue.length >= maxQueueFrames) {
      sub.outboundQueue.length = 0;
      sub.resyncPending = true;
      return;
    }
    sub.outboundQueue.push({ frame, conversationId, requiredScope, objectIds });
  };

  const pushPendingNotification = (
    sub: StreamSubscription,
    event: RealtimeNotification,
  ): void => {
    if (sub.pendingResyncReason !== null) {
      return;
    }
    if (sub.pendingNotifications.length >= maxQueueFrames) {
      sub.pendingNotifications.length = 0;
      sub.pendingResyncReason = "queue_overflow";
      return;
    }
    sub.pendingNotifications.push(event);
  };

  const flushPending = async (sub: StreamSubscription): Promise<void> => {
    if (sub.state !== "open") return;
    if (sub.flushInFlight) {
      sub.flushAgain = true;
      return;
    }
    if (sub.coalesceTimer !== null) {
      clearTimeout(sub.coalesceTimer);
      sub.coalesceTimer = null;
    }
    const batch = sub.pendingNotifications.splice(0);
    const needsAuthCheck = sub.pendingAuthCheck;
    sub.pendingAuthCheck = false;
    const startedForPull = sub.pullVerifyRequested;
    sub.pullVerifyRequested = false;
    const resyncReason = sub.pendingResyncReason;
    sub.pendingResyncReason = null;

    if (batch.length === 0 && !needsAuthCheck && resyncReason === null) {
      return;
    }

    if (nowFn().getTime() >= sub.streamExpiresAt.getTime()) {
      expireStream(sub);
      return;
    }

    sub.flushInFlight = true;
    sub.verifyInFlight = true;
    sub.pullVerifyInFlight = startedForPull;
    try {
      const convSet = new Set<ConversationId>();
      if (sub.scopedConversationId !== null) {
        convSet.add(sub.scopedConversationId);
      }
      for (const evt of batch) {
        if ("c" in evt) {
          convSet.add(evt.c);
        }
      }
      for (const queued of sub.outboundQueue) {
        if (queued.conversationId !== null) {
          convSet.add(queued.conversationId);
        }
      }

      const contact = sub.principal.kind === "external-contact";
      const fresh = batch.map((evt) => ({
        evt,
        objectIds:
          contact || evt.t === "approval.updated"
            ? notificationIds(evt)
            : EMPTY_REALTIME_OBJECT_IDS,
      }));
      const groups = [...fresh, ...sub.outboundQueue].map(
        (item) => item.objectIds,
      );
      const objectIds = groups.some((ids) => ids !== EMPTY_REALTIME_OBJECT_IDS)
        ? unionIds(groups)
        : EMPTY_REALTIME_OBJECT_IDS;
      const verified = await verifySemaphore.run(() =>
        sub.includeOversight
          ? verifyFn(config.rlsDb, sub.principal, [...convSet], objectIds, {
              includeOversight: true,
            })
          : verifyFn(config.rlsDb, sub.principal, [...convSet], objectIds),
      );

      if (sub.state !== "open") {
        return;
      }
      if (nowFn().getTime() >= sub.streamExpiresAt.getTime()) {
        expireStream(sub);
        return;
      }
      if (sub.pendingAuthCheck) {
        if (resyncReason !== null && sub.pendingResyncReason === null) {
          sub.pendingResyncReason = resyncReason;
        }
        if (batch.length > 0 && sub.pendingResyncReason === null) {
          if (batch.length + sub.pendingNotifications.length > maxQueueFrames) {
            sub.pendingNotifications.length = 0;
            sub.pendingResyncReason = "queue_overflow";
          } else {
            sub.pendingNotifications.unshift(...batch);
          }
        }
        sub.flushAgain = true;
        return;
      }
      if (!verified.ok) {
        closeStream(sub);
        return;
      }
      if (!verified.value.active) {
        revokeStream(sub);
        return;
      }
      if (!applyCredentialExpiry(sub, verified.value.credentialExpiresAt)) {
        return;
      }
      if (
        sub.scopedConversationId !== null &&
        !verified.value.allowed.has(sub.scopedConversationId)
      ) {
        revokeStream(sub);
        return;
      }

      const hasLiveScope = (scope: RequiredRealtimeScope | null): boolean => {
        if (scope === null || scope === "messages:read") {
          return verified.value.active;
        }
        switch (scope) {
          case "approvals:read":
            return verified.value.canReadApprovals;
          case "requests:read":
            return verified.value.canReadRequests;
          case "artefacts:read":
            return verified.value.canReadArtefacts;
          case "handoffs:read":
            return verified.value.canReadHandoffs;
          case "knowledge:read":
            return verified.value.canReadKnowledge;
          case "memory:read":
            return (
              sub.principal.kind !== "external-contact" &&
              verified.value.canReadMemory
            );
          default: {
            const unhandled: never = scope;
            return unhandled;
          }
        }
      };

      const canAccessConversation = (conversationId: ConversationId): boolean =>
        verified.value.allowed.has(conversationId) ||
        (sub.includeOversight &&
          verified.value.oversightAllowed?.has(conversationId) === true);

      const { visible } = verified.value;
      const canSee = (ids: RealtimeObjectIds) =>
        ids === EMPTY_REALTIME_OBJECT_IDS ||
        (ids.approvalIds.every((id) => visible.approvalIds.includes(id)) &&
          ids.messageIds.every((id) => visible.messageIds.includes(id)) &&
          ids.requestIds.every((id) => visible.requestIds.includes(id)) &&
          ids.artefactIds.every((id) => visible.artefactIds.includes(id)) &&
          ids.handoffIds.every((id) => visible.handoffIds.includes(id)) &&
          ids.knowledgeRequestIds.every((id) =>
            visible.knowledgeRequestIds.includes(id),
          ));
      if (sub.outboundQueue.length > 0) {
        sub.outboundQueue = sub.outboundQueue.filter(
          (item) =>
            (item.conversationId === null ||
              canAccessConversation(item.conversationId)) &&
            hasLiveScope(item.requiredScope) &&
            canSee(item.objectIds),
        );
      }

      const batchFrames: OutboundSseFrame[] = [];
      if (resyncReason !== null) {
        batchFrames.push({
          frame: formatSseFrame("resync", { reason: resyncReason }),
          conversationId: null,
          requiredScope: null,
          objectIds: EMPTY_REALTIME_OBJECT_IDS,
        });
      }

      for (const { evt, objectIds } of fresh) {
        if (sub.state !== "open") return;
        if (!canSee(objectIds)) continue;
        const collectFrame = (
          frame: string,
          conversationId: ConversationId | null = null,
          requiredScope: RequiredRealtimeScope | null = null,
        ): void => {
          batchFrames.push({ frame, conversationId, requiredScope, objectIds });
        };
        switch (evt.t) {
          case "message.created":
          case "message.updated":
          case "message.deleted":
            if (canAccessConversation(evt.c)) {
              collectFrame(
                formatSseFrame(evt.t, {
                  workspaceId: evt.w,
                  conversationId: evt.c,
                  messageId: evt.m,
                  sequence: evt.s,
                  ...(evt.r !== undefined
                    ? { threadRootMessageId: evt.r }
                    : {}),
                }),
                evt.c,
                "messages:read",
              );
            }
            break;
          case "read_cursor.updated":
            if (
              evt.p === sub.participantId &&
              verified.value.allowed.has(evt.c)
            ) {
              collectFrame(
                formatSseFrame("read_cursor.updated", {
                  workspaceId: evt.w,
                  conversationId: evt.c,
                  participantId: evt.p,
                }),
                evt.c,
                "messages:read",
              );
            }
            break;
          case "pending_message.updated":
            if (
              evt.p === sub.participantId &&
              verified.value.canReadKnowledge
            ) {
              collectFrame(
                formatSseFrame("pending_message.updated", {
                  workspaceId: evt.w,
                  participantId: evt.p,
                }),
                null,
                "knowledge:read",
              );
            }
            break;
          case "membership.changed":
            if (canAccessConversation(evt.c)) {
              collectFrame(
                formatSseFrame("membership.changed", {
                  workspaceId: evt.w,
                  conversationId: evt.c,
                  participantId: evt.p,
                }),
                evt.c,
                "messages:read",
              );
            } else if (
              evt.p === sub.participantId &&
              sub.scopedConversationId === null
            ) {
              collectFrame(
                formatSseFrame("resync", { reason: "membership_changed" }),
              );
            }
            break;
          case "conversation.updated":
          case "channel.updated":
            if (canAccessConversation(evt.c)) {
              collectFrame(
                formatSseFrame(evt.t, {
                  workspaceId: evt.w,
                  conversationId: evt.c,
                }),
                evt.c,
                "messages:read",
              );
            }
            break;
          case "approval.updated":
            if (
              hasLiveScope("approvals:read") &&
              canAccessConversation(evt.c)
            ) {
              collectFrame(
                formatSseFrame(evt.t, {
                  workspaceId: evt.w,
                  conversationId: evt.c,
                  approvalId: evt.v,
                }),
                evt.c,
                "approvals:read",
              );
            }
            break;
          case "policy.updated":
            switch (evt.s) {
              case "w":
                collectFrame(
                  formatSseFrame(evt.t, {
                    workspaceId: evt.w,
                    scope: "workspace",
                  }),
                  null,
                  "messages:read",
                );
                break;
              case "p":
                collectFrame(
                  formatSseFrame(evt.t, {
                    workspaceId: evt.w,
                    scope: "participant",
                    participantId: evt.p,
                  }),
                  null,
                  "messages:read",
                );
                break;
              case "c":
              case "r": {
                const scope =
                  contact && evt.s === "r" ? "requests:read" : "messages:read";
                if (hasLiveScope(scope) && canAccessConversation(evt.c)) {
                  collectFrame(
                    formatSseFrame(evt.t, {
                      workspaceId: evt.w,
                      scope: "conversation",
                      conversationId: evt.c,
                    }),
                    evt.c,
                    scope,
                  );
                }
                break;
              }
              default:
                return evt satisfies never;
            }
            break;
          case "request.updated":
            if (
              verified.value.canReadRequests &&
              canAccessConversation(evt.c)
            ) {
              collectFrame(
                formatSseFrame("request.updated", {
                  workspaceId: evt.w,
                  conversationId: evt.c,
                  requestId: evt.q,
                }),
                evt.c,
                "requests:read",
              );
            }
            break;
          case "artefact.updated":
            if (
              verified.value.canReadArtefacts &&
              canAccessConversation(evt.c) &&
              (evt.p === undefined || evt.p === sub.participantId)
            ) {
              collectFrame(
                formatSseFrame("artefact.updated", {
                  workspaceId: evt.w,
                  conversationId: evt.c,
                  artefactId: evt.a,
                }),
                evt.c,
                "artefacts:read",
              );
            }
            break;
          case "handoff.updated":
            if (
              verified.value.canReadHandoffs &&
              canAccessConversation(evt.c) &&
              (evt.p === undefined || evt.p === sub.participantId)
            ) {
              collectFrame(
                formatSseFrame("handoff.updated", {
                  workspaceId: evt.w,
                  conversationId: evt.c,
                  handoffId: evt.h,
                }),
                evt.c,
                "handoffs:read",
              );
            }
            break;
          case "knowledge_request.updated":
            if (
              verified.value.canReadKnowledge &&
              canAccessConversation(evt.c)
            ) {
              collectFrame(
                formatSseFrame("knowledge_request.updated", {
                  workspaceId: evt.w,
                  conversationId: evt.c,
                  knowledgeRequestId: evt.k,
                }),
                evt.c,
                "knowledge:read",
              );
            }
            break;
          case "memory.updated":
            if (
              sub.principal.kind !== "external-contact" &&
              verified.value.canReadMemory
            ) {
              if (evt.s === "p") {
                if (evt.p === sub.participantId) {
                  collectFrame(
                    formatSseFrame("memory.updated", {
                      workspaceId: evt.w,
                      memoryId: evt.m,
                      scope: "personal",
                      conversationId: null,
                    }),
                    null,
                    "memory:read",
                  );
                }
              } else if (evt.s === "c") {
                if (canAccessConversation(evt.c)) {
                  collectFrame(
                    formatSseFrame("memory.updated", {
                      workspaceId: evt.w,
                      memoryId: evt.m,
                      scope: "conversation",
                      conversationId: evt.c,
                    }),
                    evt.c,
                    "memory:read",
                  );
                }
              } else {
                collectFrame(
                  formatSseFrame("memory.updated", {
                    workspaceId: evt.w,
                    memoryId: evt.m,
                    scope: "workspace",
                    conversationId: null,
                  }),
                  null,
                  "memory:read",
                );
              }
            }
            break;
          case "auth.participant":
          case "auth.connection":
          case "auth.contact":
          case "auth.credential":
          case "revoke_all":
            break;
          default: {
            const unhandled: never = evt;
            return unhandled;
          }
        }
      }

      if (sub.state !== "open") return;
      if (nowFn().getTime() >= sub.streamExpiresAt.getTime()) {
        expireStream(sub);
        return;
      }
      const controller = sub.controller;
      if (
        controller !== null &&
        (controller.desiredSize ?? 0) > 0 &&
        !sub.pendingAuthCheck
      ) {
        const combined: string[] = [];
        if (sub.resyncPending) {
          sub.resyncPending = false;
          combined.push(formatSseFrame("resync", { reason: "queue_overflow" }));
        }
        for (const item of sub.outboundQueue.splice(0)) {
          combined.push(item.frame);
        }
        for (const item of batchFrames) {
          combined.push(item.frame);
        }
        sub.verifyInFlight = false;
        sub.pullVerifyInFlight = false;
        sub.lastDrainAt = nowFn().getTime();
        if (combined.length > 0) {
          try {
            controller.enqueue(textEncoder.encode(combined.join("")));
          } catch {
            closeStream(sub);
            return;
          }
        }
      } else {
        for (const item of batchFrames) {
          enqueueFrame(
            sub,
            item.frame,
            item.conversationId,
            item.requiredScope,
            item.objectIds,
          );
        }
        sub.verifyInFlight = false;
        sub.pullVerifyInFlight = false;
      }
    } catch {
      closeStream(sub);
    } finally {
      sub.verifyInFlight = false;
      sub.pullVerifyInFlight = false;
      sub.flushInFlight = false;
      if (sub.flushAgain && sub.state === "open") {
        sub.flushAgain = false;
        void flushPending(sub);
      } else {
        drainOutboundQueue(sub);
      }
    }
  };

  const scheduleCoalescedFlush = (sub: StreamSubscription): void => {
    if (sub.state !== "open") return;
    if (sub.coalesceTimer !== null) return;
    sub.coalesceTimer = setTimeout(() => {
      sub.coalesceTimer = null;
      void flushPending(sub);
    }, coalesceMs);
  };

  const triggerImmediateFlush = (sub: StreamSubscription): void => {
    if (sub.state === "buffering") {
      sub.pendingAuthCheck = true;
      return;
    }
    if (sub.state !== "open") return;
    if (sub.coalesceTimer !== null) {
      clearTimeout(sub.coalesceTimer);
      sub.coalesceTimer = null;
    }
    void flushPending(sub);
  };

  const handleNotification = (rawPayload: string): void => {
    if (shuttingDown) return;
    const parsed = parseRealtimeNotification(rawPayload);
    if (!parsed.ok) {
      return;
    }
    const event = parsed.value;
    for (const observer of observers) observer.onNotification(event);
    if (event.t === "revoke_all") {
      for (const sub of activeStreams.values()) {
        sub.pendingAuthCheck = true;
        triggerImmediateFlush(sub);
      }
      return;
    }

    const wsSubs = streamsByWorkspace.get(event.w);
    if (wsSubs === undefined || wsSubs.size === 0) return;

    if (
      event.t === "auth.participant" ||
      event.t === "auth.connection" ||
      event.t === "auth.contact" ||
      event.t === "auth.credential"
    ) {
      for (const sub of wsSubs) {
        if (
          matchesAuthNotification(sub.principal, event) ||
          (sub.includeOversight && event.t === "auth.participant")
        ) {
          sub.pendingAuthCheck = true;
          triggerImmediateFlush(sub);
        }
      }
      return;
    }

    if (event.t === "pending_message.updated") {
      for (const sub of wsSubs) {
        if (
          sub.participantId === event.p &&
          sub.scopedConversationId === null
        ) {
          pushPendingNotification(sub, event);
          scheduleCoalescedFlush(sub);
        }
      }
      return;
    }

    if (event.t === "read_cursor.updated") {
      for (const sub of wsSubs) {
        if (
          sub.participantId === event.p &&
          (sub.scopedConversationId === null ||
            sub.scopedConversationId === event.c)
        ) {
          pushPendingNotification(sub, event);
          scheduleCoalescedFlush(sub);
        }
      }
      return;
    }

    for (const sub of wsSubs) {
      if (event.t === "memory.updated") {
        if (sub.principal.kind === "external-contact") {
          continue;
        }
        if (event.s === "p" && event.p !== sub.participantId) {
          continue;
        }
        if (
          sub.scopedConversationId !== null &&
          (event.s !== "c" || sub.scopedConversationId !== event.c)
        ) {
          continue;
        }
        pushPendingNotification(sub, event);
        scheduleCoalescedFlush(sub);
        continue;
      }
      if (
        sub.scopedConversationId !== null &&
        (!("c" in event) || sub.scopedConversationId !== event.c)
      ) {
        continue;
      }
      if (
        event.t === "policy.updated" &&
        ((event.s === "w" && sub.principal.kind === "external-contact") ||
          (event.s === "p" && event.p !== sub.participantId))
      ) {
        continue;
      }
      if (
        (event.t === "artefact.updated" || event.t === "handoff.updated") &&
        event.p !== undefined &&
        sub.participantId !== event.p
      ) {
        continue;
      }
      pushPendingNotification(sub, event);
      if (
        event.t === "membership.changed" &&
        (event.p === sub.participantId || sub.includeOversight)
      ) {
        sub.pendingAuthCheck = true;
        triggerImmediateFlush(sub);
      } else {
        scheduleCoalescedFlush(sub);
      }
    }
  };

  const handleOptions = (request: Request): Response =>
    handleRealtimeOptionsRequest(request, allowedOrigins);

  const handleStreamRequest = async (request: Request): Promise<Response> => {
    const origin = request.headers.get("origin");
    if (origin !== null && !allowedOrigins.has(origin)) {
      const headers = new Headers({ Vary: "Origin" });
      return jsonErrorResponse(403, "FORBIDDEN", "origin not allowed", headers);
    }
    const corsHeaders = (): Headers =>
      buildCorsResponseHeaders(origin, allowedOrigins);

    if (request.method !== "GET") {
      const headers = corsHeaders();
      headers.set("Allow", "GET, OPTIONS");
      if (request.method === "HEAD") {
        headers.set("Cache-Control", "no-store");
        return new Response(null, { status: 405, headers });
      }
      return jsonErrorResponse(
        405,
        "METHOD_NOT_ALLOWED",
        "realtime stream accepts GET only",
        headers,
      );
    }

    const token = parseBearerHeader(request.headers.get("authorization"));
    if (token === undefined) {
      return jsonErrorResponse(
        401,
        "UNAUTHENTICATED",
        "missing or malformed bearer authorization",
        corsHeaders(),
      );
    }
    if (token.split(".").length === 3) {
      return jsonErrorResponse(
        401,
        "UNAUTHENTICATED",
        "human JWTs are not accepted on SSE streams; request a stream ticket via POST /v1/realtime/tickets",
        corsHeaders(),
      );
    }

    const rawWorkspaceId = request.headers.get("x-nech-workspace-id");
    if (rawWorkspaceId === null || rawWorkspaceId.trim() === "") {
      return jsonErrorResponse(
        401,
        "UNAUTHENTICATED",
        "missing x-nech-workspace-id header",
        corsHeaders(),
      );
    }
    const parsedWorkspace = parseWorkspaceId(rawWorkspaceId);
    if (!parsedWorkspace.ok) {
      return jsonErrorResponse(
        401,
        "UNAUTHENTICATED",
        "invalid x-nech-workspace-id header",
        corsHeaders(),
      );
    }

    const url = new URL(request.url);
    const parsedQueryConv = parseStreamQueryConversationId(url);
    if (!parsedQueryConv.ok) {
      return jsonErrorResponse(
        400,
        "INVALID_INPUT",
        parsedQueryConv.error,
        corsHeaders(),
      );
    }

    const checkedLastEventId = validateLastEventId(
      request.headers.get("last-event-id"),
    );
    if (!checkedLastEventId.ok) {
      return jsonErrorResponse(
        400,
        "INVALID_INPUT",
        checkedLastEventId.error,
        corsHeaders(),
      );
    }

    if (shuttingDown || !listenerReady) {
      const headers = corsHeaders();
      headers.set("Retry-After", "2");
      return jsonErrorResponse(
        503,
        "STORAGE_UNAVAILABLE",
        "realtime listener temporarily unavailable",
        headers,
      );
    }

    if (activeStreams.size >= maxStreamsPerInstance) {
      const headers = corsHeaders();
      headers.set("Retry-After", "5");
      return jsonErrorResponse(
        503,
        "STORAGE_UNAVAILABLE",
        "realtime stream capacity reached",
        headers,
      );
    }

    let principal: ParticipantPrincipal;
    let effectiveConversationId: ConversationId | null;
    let includeOversight = false;
    let streamExpiresAt: Date;
    let closeOnExpiryAsRevoked = false;

    if (isStreamTicket(token)) {
      const consumed = await consumeStreamTicket(
        config.lookupStore,
        token,
        parsedWorkspace.value,
        nowFn,
      );
      if (!consumed.ok) {
        const spec = mapAuthFailureToApiError(consumed.error);
        const dto = toApiErrorDto(spec);
        const headers = corsHeaders();
        headers.set("Content-Type", "application/json; charset=utf-8");
        headers.set("Cache-Control", "no-store");
        if (spec.retryAfterSeconds !== undefined) {
          headers.set("Retry-After", String(spec.retryAfterSeconds));
        } else if (spec.httpStatus === 503) {
          headers.set("Retry-After", "2");
        }
        return new Response(JSON.stringify({ error: dto }), {
          status: spec.httpStatus,
          headers,
        });
      }
      const nowMs = nowFn().getTime();
      if (consumed.value.streamExpiresAt.getTime() <= nowMs) {
        return jsonErrorResponse(
          401,
          "UNAUTHENTICATED",
          "stream ticket lifetime expired",
          corsHeaders(),
        );
      }
      includeOversight = consumed.value.includeOversight;
      const boundConvId = consumed.value.conversationId;
      if (includeOversight) {
        if (boundConvId !== null || parsedQueryConv.value !== null) {
          return jsonErrorResponse(
            400,
            "INVALID_INPUT",
            "includeOversight streams cannot be scoped to a conversationId",
            corsHeaders(),
          );
        }
        effectiveConversationId = null;
      } else if (boundConvId !== null) {
        if (
          parsedQueryConv.value !== null &&
          parsedQueryConv.value !== boundConvId
        ) {
          return jsonErrorResponse(
            403,
            "FORBIDDEN",
            "conversationId does not match stream ticket scope",
            corsHeaders(),
          );
        }
        effectiveConversationId = boundConvId;
      } else {
        effectiveConversationId = parsedQueryConv.value;
      }
      principal = consumed.value.principal;
      streamExpiresAt = new Date(
        Math.min(
          consumed.value.streamExpiresAt.getTime(),
          nowMs + maxStreamLifetimeMs,
        ),
      );
    } else {
      const auth = await authenticateBearerToken(
        config.lookupStore,
        token,
        parsedWorkspace.value,
        nowFn,
      );
      if (!auth.ok) {
        const spec = mapAuthFailureToApiError(auth.error);
        const dto = toApiErrorDto(spec);
        const headers = corsHeaders();
        headers.set("Content-Type", "application/json; charset=utf-8");
        headers.set("Cache-Control", "no-store");
        if (spec.retryAfterSeconds !== undefined) {
          headers.set("Retry-After", String(spec.retryAfterSeconds));
        } else if (spec.httpStatus === 503) {
          headers.set("Retry-After", "2");
        }
        return new Response(JSON.stringify({ error: dto }), {
          status: spec.httpStatus,
          headers,
        });
      }
      if (!auth.value.scopes.includes("messages:read")) {
        return jsonErrorResponse(
          403,
          "FORBIDDEN",
          "missing messages:read scope",
          corsHeaders(),
        );
      }
      principal = auth.value;
      if (
        principal.kind === "machine" &&
        principal.sandbox &&
        parsedQueryConv.value === null
      )
        return jsonErrorResponse(
          403,
          "FORBIDDEN",
          "Choose a sandbox conversation",
          corsHeaders(),
        );
      effectiveConversationId = parsedQueryConv.value;
      const maxExpiryMs = nowFn().getTime() + maxStreamLifetimeMs;
      if (
        auth.value.credentialExpiresAt !== null &&
        auth.value.credentialExpiresAt.getTime() <= maxExpiryMs
      ) {
        streamExpiresAt = auth.value.credentialExpiresAt;
        closeOnExpiryAsRevoked = true;
      } else {
        streamExpiresAt = new Date(maxExpiryMs);
      }
    }

    if (shuttingDown || !listenerReady) {
      const headers = corsHeaders();
      headers.set("Retry-After", "2");
      return jsonErrorResponse(
        503,
        "STORAGE_UNAVAILABLE",
        "realtime listener temporarily unavailable",
        headers,
      );
    }

    if (activeStreams.size >= maxStreamsPerInstance) {
      const headers = corsHeaders();
      headers.set("Retry-After", "5");
      return jsonErrorResponse(
        503,
        "STORAGE_UNAVAILABLE",
        "realtime stream capacity reached",
        headers,
      );
    }

    const principalKey = `${principal.workspaceId}:${principal.participantId}`;
    const existingForPrincipal =
      streamsByPrincipal.get(principalKey)?.size ?? 0;
    if (existingForPrincipal >= maxStreamsPerPrincipal) {
      const headers = corsHeaders();
      headers.set("Retry-After", "5");
      return jsonErrorResponse(
        429,
        "RATE_LIMITED",
        "maximum concurrent realtime streams reached for principal",
        headers,
      );
    }

    const sub: StreamSubscription = {
      id: randomUUID(),
      principal,
      workspaceId: principal.workspaceId,
      participantId: principal.participantId,
      principalKey,
      scopedConversationId: effectiveConversationId,
      includeOversight,
      streamExpiresAt,
      closeOnExpiryAsRevoked,
      state: "buffering",
      controller: null,
      pendingNotifications: [],
      pendingAuthCheck: false,
      verifyInFlight: false,
      pullVerifyRequested: false,
      pullVerifyInFlight: false,
      pendingResyncReason: null,
      outboundQueue: [],
      resyncPending: false,
      lastDrainAt: nowFn().getTime(),
      flushInFlight: false,
      flushAgain: false,
      coalesceTimer: null,
      heartbeatTimer: null,
      pingTimer: null,
      lifetimeTimer: null,
      stallTimer: null,
      abortCleanup: null,
    };

    registerStream(sub);

    const initialVerify = await verifySemaphore.run(() =>
      includeOversight
        ? verifyFn(
            config.rlsDb,
            principal,
            effectiveConversationId !== null ? [effectiveConversationId] : [],
            EMPTY_REALTIME_OBJECT_IDS,
            { includeOversight: true },
          )
        : verifyFn(
            config.rlsDb,
            principal,
            effectiveConversationId !== null ? [effectiveConversationId] : [],
          ),
    );

    if (!initialVerify.ok) {
      unregisterStream(sub);
      const headers = corsHeaders();
      headers.set("Retry-After", "2");
      return jsonErrorResponse(
        503,
        "STORAGE_UNAVAILABLE",
        "storage temporarily unavailable",
        headers,
      );
    }
    if (!initialVerify.value.active) {
      unregisterStream(sub);
      return jsonErrorResponse(
        403,
        "FORBIDDEN",
        "principal is inactive or lacks messages:read scope",
        corsHeaders(),
      );
    }
    applyCredentialExpiry(sub, initialVerify.value.credentialExpiresAt);
    if (
      effectiveConversationId !== null &&
      !initialVerify.value.allowed.has(effectiveConversationId)
    ) {
      unregisterStream(sub);
      return jsonErrorResponse(
        403,
        "FORBIDDEN",
        "participant is not an active conversation member",
        corsHeaders(),
      );
    }
    while (
      sub.pendingAuthCheck &&
      !request.signal.aborted &&
      !shuttingDown &&
      listenerReady &&
      sub.state === "buffering"
    ) {
      sub.pendingAuthCheck = false;
      const recheck = await verifySemaphore.run(() =>
        includeOversight
          ? verifyFn(
              config.rlsDb,
              principal,
              effectiveConversationId !== null ? [effectiveConversationId] : [],
              EMPTY_REALTIME_OBJECT_IDS,
              { includeOversight: true },
            )
          : verifyFn(
              config.rlsDb,
              principal,
              effectiveConversationId !== null ? [effectiveConversationId] : [],
            ),
      );
      if (
        !recheck.ok ||
        !recheck.value.active ||
        (effectiveConversationId !== null &&
          !recheck.value.allowed.has(effectiveConversationId))
      ) {
        unregisterStream(sub);
        if (!recheck.ok) {
          const headers = corsHeaders();
          headers.set("Retry-After", "2");
          return jsonErrorResponse(
            503,
            "STORAGE_UNAVAILABLE",
            "storage temporarily unavailable",
            headers,
          );
        }
        return jsonErrorResponse(
          403,
          "FORBIDDEN",
          "principal access revoked during stream open",
          corsHeaders(),
        );
      }
      applyCredentialExpiry(sub, recheck.value.credentialExpiresAt);
    }

    if (
      request.signal.aborted ||
      shuttingDown ||
      !listenerReady ||
      sub.state !== "buffering"
    ) {
      unregisterStream(sub);
      const headers = corsHeaders();
      headers.set("Retry-After", "2");
      return jsonErrorResponse(
        503,
        "STORAGE_UNAVAILABLE",
        "realtime stream closed before open",
        headers,
      );
    }

    if (nowFn().getTime() >= sub.streamExpiresAt.getTime()) {
      unregisterStream(sub);
      return jsonErrorResponse(
        401,
        "UNAUTHENTICATED",
        "stream lifetime expired before open",
        corsHeaders(),
      );
    }

    const stream = new ReadableStream<Uint8Array>(
      {
        start(controller) {
          sub.controller = controller;
          sub.state = "open";
          sub.lastDrainAt = nowFn().getTime();

          const onAbort = (): void => {
            closeStream(sub);
          };
          request.signal.addEventListener("abort", onAbort, { once: true });
          sub.abortCleanup = () => {
            request.signal.removeEventListener("abort", onAbort);
          };
          if (request.signal.aborted || shuttingDown || !listenerReady) {
            closeStream(sub);
            return;
          }

          armLifetimeTimer(sub);
          if (sub.state !== "open") {
            return;
          }

          sub.pingTimer = setInterval(() => {
            if (
              sub.state === "open" &&
              sub.outboundQueue.length === 0 &&
              !sub.resyncPending
            ) {
              enqueueFrame(sub, ": ping\n\n");
            }
          }, pingMs);

          sub.heartbeatTimer = setInterval(() => {
            if (sub.state === "open") {
              sub.pendingAuthCheck = true;
              triggerImmediateFlush(sub);
            }
          }, heartbeatMs);

          const stallCheckIntervalMs = Math.min(
            1000,
            Math.max(25, Math.floor(stallTimeoutMs / 4)),
          );
          sub.stallTimer = setInterval(() => {
            if (sub.state !== "open") return;
            if (
              (sub.outboundQueue.length > 0 || sub.resyncPending) &&
              nowFn().getTime() - sub.lastDrainAt >= stallTimeoutMs
            ) {
              closeStream(sub);
            }
          }, stallCheckIntervalMs);

          enqueueFrame(
            sub,
            formatSseFrame("ready", {
              workspaceId: sub.workspaceId,
              participantId: sub.participantId,
              conversationId: sub.scopedConversationId,
            }),
          );
          enqueueFrame(sub, formatSseFrame("resync", { reason: "connected" }));

          if (
            sub.pendingNotifications.length > 0 ||
            sub.pendingAuthCheck ||
            sub.pendingResyncReason !== null
          ) {
            void flushPending(sub);
          }
        },
        pull() {
          if (
            !sub.resyncPending &&
            sub.outboundQueue.some(
              (item) =>
                item.conversationId !== null || item.requiredScope !== null,
            )
          ) {
            if (!sub.pullVerifyInFlight) {
              sub.lastDrainAt = nowFn().getTime();
              sub.pendingAuthCheck = true;
              sub.pullVerifyRequested = true;
              void flushPending(sub);
            }
            return;
          }
          drainOutboundQueue(sub);
        },
        cancel() {
          closeStream(sub);
        },
      },
      new CountQueuingStrategy({ highWaterMark: 1 }),
    );

    const sseHeaders = buildCorsResponseHeaders(origin, allowedOrigins, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    });

    return new Response(stream, {
      status: 200,
      headers: sseHeaders,
    });
  };

  return {
    observe(observer) {
      observers.add(observer);
      return () => {
        observers.delete(observer);
      };
    },
    verifyAccess: (principal, conversationIds, objectIds, options) =>
      verifySemaphore.run(() =>
        options !== undefined
          ? verifyFn(
              config.rlsDb,
              principal,
              conversationIds,
              objectIds,
              options,
            )
          : verifyFn(config.rlsDb, principal, conversationIds, objectIds),
      ),
    async start(): Promise<Result<void, StorageFailure>> {
      if (shuttingDown) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "realtime broker is shutting down",
          },
        };
      }
      if (listenerHandle !== null) {
        return { ok: true, value: undefined };
      }
      if (
        config.directDatabaseUrl === undefined ||
        config.directDatabaseUrl.trim() === ""
      ) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "directDatabaseUrl is required to start realtime listener",
          },
        };
      }
      const started = await createRealtimeListener({
        connectionString: config.directDatabaseUrl,
        onNotification: handleNotification,
        onListen: ({ reconnect }) => {
          if (shuttingDown) return;
          listenerReady = true;
          if (reconnect) {
            for (const sub of activeStreams.values()) {
              sub.pendingNotifications.length = 0;
              sub.pendingResyncReason = "listener_reconnected";
              sub.pendingAuthCheck = true;
              triggerImmediateFlush(sub);
            }
          }
          for (const observer of observers) observer.onListen?.({ reconnect });
        },
        onClose: () => {
          listenerReady = false;
          for (const observer of observers) observer.onClose?.();
        },
      });
      if (!started.ok) {
        listenerReady = false;
        return started;
      }
      listenerHandle = started.value;
      listenerReady = true;
      return { ok: true, value: undefined };
    },

    async shutdown(): Promise<void> {
      if (shuttingDown) return;
      shuttingDown = true;
      listenerReady = false;
      for (const observer of observers) observer.onClose?.();
      const shutdownFrame = formatSseFrame("shutdown", { reason: "shutdown" });
      for (const sub of Array.from(activeStreams.values())) {
        closeStream(sub, shutdownFrame);
      }
      const handle = listenerHandle;
      listenerHandle = null;
      if (handle !== null) {
        await handle.close();
      }
    },

    isListenerReady: () => listenerReady && !shuttingDown,

    setListenerReadyForTest: (ready: boolean) => {
      listenerReady = ready;
    },

    injectNotification: handleNotification,

    getStats: (): RealtimeBrokerStats => ({
      activeStreams: activeStreams.size,
      listenerReady: listenerReady && !shuttingDown,
      shuttingDown,
      peakConcurrentVerifies: verifySemaphore.getPeak(),
    }),

    handleOptions,
    handleStreamRequest,
  };
}
