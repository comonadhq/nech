import {
  WebStandardStreamableHTTPServerTransport,
  type EventStore,
} from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type {
  ParticipantPrincipal,
  WorkspaceId,
  ConversationId,
  MessageId,
} from "@nech/auth";
import {
  EMPTY_REALTIME_OBJECT_IDS,
  type RealtimeNotification,
  type VerifiedRealtimeAccess,
} from "@nech/db";
import {
  emptyMcpSessionState,
  parseResourceUri,
  matchResourceUris,
  coalescePointer,
  decideSubscribe,
  removeSubscription,
  parseEventId,
  planReplay,
  type MatchFrame,
  type McpSessionState,
  type ResourceRef,
} from "@nech/domain";
import {
  createMcpEndpoint,
  createMcpSessionClientState,
  initializesSession,
  runRequestTransport,
  mcpHttpError,
  type AuthenticatedMcpRequest,
  type McpHandlerDeps,
  type McpSubscriptions,
  type MutableMcpSessionClientState,
} from "./mcp";
import { matchesAuthNotification, type RealtimeBroker } from "./realtime";

export const STANDALONE_STREAM_ID = "_GET_stream";
export interface McpSessionManagerConfig {
  readonly broker: RealtimeBroker;
  readonly handlers: McpHandlerDeps;
  readonly sessionIdGenerator?: () => string;
  readonly now: () => Date;
  readonly maxSessionsPerPrincipal?: number;
  readonly maxSessionsPerInstance?: number;
  readonly maxSubscriptionsPerSession?: number;
  readonly idleMs?: number;
  readonly maxSessionLifetimeMs?: number;
  readonly coalesceMs?: number;
  readonly heartbeatMs?: number;
  readonly streamLifetimeMs?: number;
  readonly keepAliveMs?: number;
}
export interface McpSessionStats {
  readonly sessions: number;
  readonly reserved: number;
  readonly streams: number;
  readonly subscriptions: number;
  readonly closeWaiters: number;
  readonly requestTransports: number;
}
export interface McpSessionManager {
  readonly openSession: (ctx: AuthenticatedMcpRequest) => Promise<Response>;
  readonly authorizeSessionRequest: (
    sessionId: string,
    ctx: Pick<AuthenticatedMcpRequest, "principal">,
  ) => McpSessionLookup;
  readonly handleSessionRequest: (
    session: McpSessionHandle,
    ctx: AuthenticatedMcpRequest,
  ) => Promise<Response>;
  readonly shutdown: () => Promise<void>;
  readonly getStats: () => McpSessionStats;
}

interface McpSessionHandle {
  readonly id: string;
}
type McpSessionLookup =
  | { readonly ok: false }
  | { readonly ok: true; readonly session: McpSessionHandle };
type Pending = Map<string, MatchFrame[]>;
type Timer = ReturnType<typeof setTimeout>;

interface Session {
  readonly id: string;
  readonly principalKey: string;
  readonly key: string;
  principal: ParticipantPrincipal;
  authEpoch: number;
  readonly openedAt: number;
  lastActivityAt: number;
  expiresAt: number;
  stale: boolean;
  closed: boolean;
  streamOpen: boolean;
  getInFlight: boolean;
  readonly endpoint: ReturnType<typeof createMcpEndpoint>;
  readonly transport: WebStandardStreamableHTTPServerTransport;
  readonly subscriptions: McpSubscriptions;
  readonly clientState: MutableMcpSessionClientState;
  readonly closeWaiters: Set<() => void>;
  state: McpSessionState;
  pending: Pending;
  flushing: boolean;
  closeTimer: Timer | undefined;
  streamTimer: Timer | undefined;
  flushTimer: Timer | undefined;
  streamReader: ReadableStreamDefaultReader<Uint8Array> | null;
}

export function sessionNotFound() {
  return mcpHttpError(404, -32001, "Session not found");
}

function principalKey(p: ParticipantPrincipal) {
  return p.workspaceId + ":" + p.participantId;
}

function binding(p: ParticipantPrincipal) {
  const prefix = principalKey(p) + ":" + p.kind + ":";
  switch (p.kind) {
    case "human":
      return prefix + p.userId;
    case "external-contact":
      return prefix + p.contactId + ":" + p.credentialId;
    case "machine":
      return prefix + p.connectionId;
    default:
      return p satisfies never;
  }
}

function expiry(p: ParticipantPrincipal) {
  return (
    (p.kind === "human" ? p.jwtExpiresAt : p.credentialExpiresAt)?.getTime() ??
    Infinity
  );
}

function matchFrame(event: RealtimeNotification): MatchFrame {
  switch (event.t) {
    case "message.created":
    case "message.updated":
    case "message.deleted":
      return {
        kind: "message",
        conversationId: event.c,
        messageId: event.m,
        threadRootId: event.r ?? null,
      };
    case "read_cursor.updated":
      return {
        kind: "read_cursor",
        conversationId: event.c,
        participantId: event.p,
      };
    case "membership.changed":
      return {
        kind: "membership",
        conversationId: event.c,
        participantId: event.p,
      };
    case "conversation.updated":
      return { kind: "conversation", conversationId: event.c };
    case "approval.updated":
    case "policy.updated":
    case "channel.updated":
    case "request.updated":
    case "artefact.updated":
    case "handoff.updated":
    case "knowledge_request.updated":
    case "memory.updated":
    case "auth.connection":
    case "auth.participant":
    case "auth.contact":
    case "auth.credential":
    case "pending_message.updated":
    case "revoke_all":
      return { kind: "other" };
    default:
      return event satisfies never;
  }
}

function accessTargets(pending: Pending) {
  const conversations = new Set<ConversationId>();
  const messages = new Set<MessageId>();
  const refs = new Map<string, ResourceRef>();
  for (const [uri, frames] of pending) {
    const parsed = parseResourceUri(uri);
    if (!parsed.ok) continue;
    const ref = parsed.ref;
    refs.set(uri, ref);
    if (ref.kind !== "inbox") conversations.add(ref.conversationId);
    if (ref.kind === "thread") messages.add(ref.rootMessageId);
    for (const frame of frames) {
      if (frame.kind !== "other") conversations.add(frame.conversationId);
      if (frame.kind === "message") {
        messages.add(frame.messageId);
        if (frame.threadRootId !== null) messages.add(frame.threadRootId);
      }
    }
  }
  return {
    refs,
    conversationIds: [...conversations],
    objectIds: { ...EMPTY_REALTIME_OBJECT_IDS, messageIds: [...messages] },
  };
}

function readable(
  ref: ResourceRef,
  frames: readonly MatchFrame[],
  access: VerifiedRealtimeAccess,
  contact: boolean,
) {
  if (ref.kind !== "inbox" && !access.allowed.has(ref.conversationId))
    return false;
  const visible = (id: MessageId) =>
    !contact || access.visible.messageIds.includes(id);
  if (ref.kind === "thread" && !visible(ref.rootMessageId)) return false;
  return (
    frames.length === 0 ||
    frames.some((frame) => {
      if (frame.kind === "read_cursor") return true;
      if (frame.kind === "other" || !access.allowed.has(frame.conversationId))
        return false;
      return (
        frame.kind !== "message" ||
        (visible(frame.messageId) &&
          (frame.threadRootId === null || visible(frame.threadRootId)))
      );
    })
  );
}

export function createMcpSessionManager(
  config: McpSessionManagerConfig,
): McpSessionManager {
  const {
    broker,
    handlers,
    maxSessionsPerPrincipal = 8,
    maxSessionsPerInstance = 1000,
    maxSubscriptionsPerSession = 32,
    idleMs = 600_000,
    maxSessionLifetimeMs = 86_400_000,
    coalesceMs = 200,
    heartbeatMs = 30_000,
    streamLifetimeMs = 900_000,
    keepAliveMs = 15_000,
  } = config;
  const now = () => config.now().getTime();
  const sessions = new Map<string, Session>();
  const sessionsByWorkspace = new Map<WorkspaceId, Set<Session>>();
  const sessionsByPrincipal = new Map<string, Set<Session>>();
  const reservedByPrincipal = new Map<string, number>();
  let reservedTotal = 0;
  let requestTransports = 0;
  let shuttingDown = false;

  async function closeSession(session: Session) {
    if (session.closed) return;
    session.closed = true;
    clearTimeout(session.flushTimer);
    clearTimeout(session.closeTimer);
    clearTimeout(session.streamTimer);
    sessions.delete(session.id);
    const workspace = session.principal.workspaceId;
    const group = sessionsByWorkspace.get(workspace);
    group?.delete(session);
    if (group?.size === 0) sessionsByWorkspace.delete(workspace);
    const own = sessionsByPrincipal.get(session.principalKey);
    own?.delete(session);
    if (own?.size === 0) sessionsByPrincipal.delete(session.principalKey);
    session.state = emptyMcpSessionState();
    session.pending.clear();
    for (const wake of session.closeWaiters) wake();
    session.closeWaiters.clear();
    await session.transport.close();
  }

  function armAt(session: Session) {
    clearTimeout(session.closeTimer);
    const deadline = Math.min(
      session.openedAt + maxSessionLifetimeMs,
      session.principal.kind === "external-contact"
        ? session.expiresAt
        : Infinity,
    );
    const delay = deadline - now();
    if (delay <= 0) {
      void closeSession(session);
      return;
    }
    session.closeTimer = setTimeout(
      () => armAt(session),
      Math.min(delay, 2147483647),
    ).unref();
  }

  function active(session: Session) {
    if (session.closed || session.stale) return false;
    if (now() >= session.expiresAt) {
      if (session.principal.kind === "external-contact")
        void closeSession(session);
      else session.stale = true;
      return false;
    }
    return true;
  }

  function canSend(session: Session, uri: string) {
    return active(session) && session.state.subscriptions.has(uri);
  }

  async function verify(
    session: Session,
    targets: ReturnType<typeof accessTargets>,
  ) {
    const epoch = session.authEpoch;
    const result = await broker.verifyAccess(
      session.principal,
      targets.conversationIds,
      targets.objectIds,
    );
    if (session.closed) return "inactive";
    if (epoch !== session.authEpoch) return "superseded";
    if (!result.ok) return "failure";
    const access = result.value;
    if (!access.active) {
      if (session.principal.kind === "machine") session.stale = true;
      else void closeSession(session);
      return "inactive";
    }
    const deadline = access.credentialExpiresAt?.getTime();
    if (deadline !== undefined && deadline < session.expiresAt) {
      session.expiresAt = deadline;
      if (session.principal.kind === "external-contact") armAt(session);
    }
    return { access, epoch };
  }

  function createSessionEventStore(current: () => Session): EventStore {
    return {
      storeEvent(streamId, message) {
        const session = current();
        const store = session.state.store;
        const uri =
          streamId === STANDALONE_STREAM_ID &&
          "method" in message &&
          message.method === "notifications/resources/updated"
            ? message.params?.uri
            : undefined;
        const next =
          typeof uri === "string" && session.state.subscriptions.has(uri)
            ? coalescePointer(store, uri)
            : {
                id: store.nextId,
                store: { ...store, nextId: store.nextId + 1 },
              };
        session.state = { ...session.state, store: next.store };
        return Promise.resolve(String(next.id));
      },
      getStreamIdForEventId: async (id) =>
        parseEventId(id, current().state.store) === undefined
          ? undefined
          : STANDALONE_STREAM_ID,
      async replayEventsAfter(lastEventId, { send }) {
        const session = current();
        let cursor = parseEventId(lastEventId, session.state.store) ?? 0;
        while (active(session)) {
          const batch = planReplay(session.state.store, cursor);
          if (batch.length === 0) break;
          const targets = accessTargets(
            new Map(batch.map((entry) => [entry.uri, []])),
          );
          const checked = await verify(session, targets);
          if (checked === "superseded") continue;
          if (checked === "failure")
            throw new Error("MCP replay access check failed");
          if (checked === "inactive") break;
          const { access, epoch } = checked;
          for (const { id, uri } of batch) {
            if (epoch !== session.authEpoch) break;
            const ref = targets.refs.get(uri);
            if (
              ref &&
              readable(
                ref,
                [],
                access,
                session.principal.kind === "external-contact",
              ) &&
              canSend(session, uri)
            ) {
              await send(String(id), {
                jsonrpc: "2.0",
                method: "notifications/resources/updated",
                params: { uri },
              });
            }
            cursor = id;
          }
        }
        return STANDALONE_STREAM_ID;
      },
    };
  }

  function schedule(session: Session) {
    if (session.flushing || session.flushTimer || session.closed) return;
    session.flushTimer = setTimeout(() => {
      session.flushTimer = undefined;
      void flushSessionNotifications(session);
    }, coalesceMs).unref();
  }

  function queueFrame(
    target: Pending,
    uri: string,
    frame: MatchFrame,
    contact: boolean,
  ) {
    if (frame.kind === "other") return;
    const compact: MatchFrame =
      contact || frame.kind === "read_cursor"
        ? frame
        : { kind: "conversation", conversationId: frame.conversationId };
    const existing = target.get(uri);
    if (existing === undefined) {
      target.set(uri, [compact]);
      return;
    }
    if (existing.length === 0) return;
    if (!contact) {
      if (compact.kind === "read_cursor") {
        target.set(uri, [compact]);
        return;
      }
      if (
        !existing.some(
          (item) =>
            item.kind === "read_cursor" ||
            (item.kind !== "other" &&
              item.conversationId === compact.conversationId),
        )
      )
        existing.push(compact);
      return;
    }
    existing.push(compact);
  }

  function requeue(session: Session, pending: Pending) {
    const contact = session.principal.kind === "external-contact";
    for (const [uri, frames] of pending) {
      if (!session.state.subscriptions.has(uri)) continue;
      if (frames.length === 0) {
        session.pending.set(uri, []);
        continue;
      }
      for (const frame of frames)
        queueFrame(session.pending, uri, frame, contact);
    }
  }

  async function flushSessionNotifications(session: Session) {
    if (session.flushing || session.closed) return;
    session.flushing = true;
    clearTimeout(session.flushTimer);
    session.flushTimer = undefined;
    const pending = session.pending;
    session.pending = new Map();
    let deferred = false;
    try {
      while (active(session)) {
        const targets = accessTargets(pending);
        const checked = await verify(session, targets);
        if (checked === "superseded") continue;
        if (checked === "failure") {
          deferred = true;
          requeue(session, pending);
          return;
        }
        if (checked === "inactive") {
          if (!session.closed && session.stale) requeue(session, pending);
          return;
        }
        const { access, epoch } = checked;
        for (const [uri, ref] of targets.refs) {
          if (epoch !== session.authEpoch || !active(session)) break;
          if (
            readable(
              ref,
              pending.get(uri) ?? [],
              access,
              session.principal.kind === "external-contact",
            ) &&
            session.state.subscriptions.has(uri)
          ) {
            if (!active(session)) break;
            await session.endpoint.server.sendResourceUpdated({ uri });
          }
          pending.delete(uri);
        }
        if (epoch === session.authEpoch || pending.size === 0) break;
      }
      if (!session.closed && session.stale && pending.size)
        requeue(session, pending);
    } finally {
      session.flushing = false;
      if (!deferred && !session.stale && session.pending.size)
        schedule(session);
    }
  }

  function checkSession(session: Session) {
    if (!session.state.subscriptions.size || !active(session)) return;
    if (session.pending.size && !session.flushing)
      void flushSessionNotifications(session);
    else void verify(session, accessTargets(new Map()));
  }

  const stop = broker.observe({
    onNotification(event) {
      if (event.t === "revoke_all") {
        for (const session of sessions.values()) void closeSession(session);
        return;
      }
      const workspace = sessionsByWorkspace.get(event.w);
      if (!workspace) return;
      const frame = matchFrame(event);
      for (const session of workspace) {
        const principal = session.principal;
        if (matchesAuthNotification(principal, event)) {
          if (event.t === "auth.credential" && principal.kind === "machine")
            checkSession(session);
          else void closeSession(session);
          continue;
        }
        if (frame.kind === "other" || !session.state.subscriptions.size)
          continue;
        const isActive = active(session);
        if (session.closed) continue;
        const contact = principal.kind === "external-contact";
        for (const uri of matchResourceUris(
          frame,
          session.state.subscriptions,
          principal.participantId,
        ))
          queueFrame(session.pending, uri, frame, contact);
        if (!isActive) continue;
        if (
          frame.kind === "membership" &&
          frame.participantId === principal.participantId
        )
          void flushSessionNotifications(session);
        else if (session.pending.size) schedule(session);
      }
    },
    onListen({ reconnect }) {
      if (!reconnect) return;
      for (const session of sessions.values()) {
        if (!session.state.subscriptions.size) continue;
        for (const uri of session.state.subscriptions)
          session.pending.set(uri, []);
        void flushSessionNotifications(session);
      }
    },
  });

  function trackStream(session: Session, request: Request, response: Response) {
    if (!response.ok || response.body === null) return response;
    const reader = response.body.getReader();
    session.streamOpen = true;
    session.streamReader = reader;
    session.streamTimer = setTimeout(() => {
      session.transport.closeStandaloneSSEStream();
      finish();
    }, streamLifetimeMs).unref();
    function finish() {
      if (session.streamReader !== reader) return;
      request.signal.removeEventListener("abort", abort);
      clearTimeout(session.streamTimer);
      session.streamReader = null;
      session.streamOpen = false;
      session.lastActivityAt = now();
    }
    function cancel(reason: unknown) {
      finish();
      return reader.cancel(reason);
    }
    function abort() {
      void cancel(request.signal.reason);
    }
    request.signal.addEventListener("abort", abort, { once: true });
    if (request.signal.aborted) abort();
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const next = await reader.read();
        if (next.done) {
          finish();
          controller.close();
        } else controller.enqueue(next.value);
      },
      cancel,
    });
    return new Response(body, {
      headers: response.headers,
      status: response.status,
    });
  }

  async function post(session: Session, input: AuthenticatedMcpRequest) {
    const { promise, resolve } = Promise.withResolvers<Response>();
    const wake = () => resolve(sessionNotFound());
    session.closeWaiters.add(wake);
    const initialize =
      initializesSession(input.parsedBody) ||
      (Array.isArray(input.parsedBody) &&
        input.parsedBody.some(initializesSession));
    if (!initialize) requestTransports++;
    try {
      if (initialize)
        return await Promise.race([session.endpoint.post(input), promise]);
      const response = await runRequestTransport(
        input,
        handlers,
        session.subscriptions,
        promise,
        session.clientState,
      );
      if (session.closed) return sessionNotFound();
      response.headers.set("Mcp-Session-Id", session.id);
      return response;
    } finally {
      if (!initialize) requestTransports--;
      session.closeWaiters.delete(wake);
    }
  }

  async function handleSessionRequest(
    handle: McpSessionHandle,
    input: AuthenticatedMcpRequest,
  ) {
    const session = sessions.get(handle.id);
    if (!session || session.key !== binding(input.principal))
      return sessionNotFound();
    const { request } = input;
    if (request.method === "POST") {
      const response = await post(session, input);
      if (!session.closed && session.pending.size && active(session))
        void flushSessionNotifications(session);
      return response;
    }
    if (request.method === "DELETE")
      return session.transport.handleRequest(request);
    if (session.getInFlight)
      return mcpHttpError(
        409,
        -32000,
        "Conflict: Only one SSE stream is allowed per session",
      );
    session.getInFlight = true;
    try {
      const headers = new Headers(request.headers);
      if (!headers.get("last-event-id")) headers.set("last-event-id", "0");
      const response = await session.transport.handleRequest(
        new Request(request, { headers }),
      );
      const tracked = trackStream(session, request, response);
      if (response.ok && session.pending.size && active(session))
        void flushSessionNotifications(session);
      return tracked;
    } finally {
      session.getInFlight = false;
    }
  }

  function authorizeSessionRequest(
    id: string,
    { principal }: Pick<AuthenticatedMcpRequest, "principal">,
  ): McpSessionLookup {
    const session = sessions.get(id);
    if (!session || session.key !== binding(principal)) return { ok: false };
    const previous = session.principal;
    const expiresAt =
      principal.kind === "external-contact"
        ? Math.min(session.expiresAt, expiry(principal))
        : expiry(principal);
    if (
      session.stale ||
      expiresAt !== session.expiresAt ||
      previous.scopes.join() !== principal.scopes.join() ||
      (principal.kind === "machine" &&
        previous.kind === "machine" &&
        previous.credentialId !== principal.credentialId)
    )
      session.authEpoch++;
    session.principal = principal;
    session.lastActivityAt = now();
    session.stale = false;
    if (expiresAt !== session.expiresAt) {
      session.expiresAt = expiresAt;
      if (principal.kind === "external-contact") armAt(session);
    }
    if (session.closed) return { ok: false };
    return { ok: true, session: { id } };
  }

  async function openSession(input: AuthenticatedMcpRequest) {
    if (
      shuttingDown ||
      sessions.size + reservedTotal >= maxSessionsPerInstance
    ) {
      return Response.json(
        {
          error: {
            code: "STORAGE_UNAVAILABLE",
            message: "MCP session capacity reached",
          },
        },
        { status: 503, headers: { "Retry-After": "5" } },
      );
    }
    const { principal } = input;
    const key = principalKey(principal);
    const own = sessionsByPrincipal.get(key);
    const reserved = reservedByPrincipal.get(key) ?? 0;
    if ((own?.size ?? 0) + reserved >= maxSessionsPerPrincipal) {
      let victim: Session | undefined;
      for (const candidate of own ?? []) {
        if (
          !candidate.streamOpen &&
          !candidate.getInFlight &&
          (!victim || candidate.lastActivityAt < victim.lastActivityAt)
        )
          victim = candidate;
      }
      if (!victim)
        return Response.json(
          {
            error: {
              code: "RATE_LIMITED",
              message: "maximum concurrent MCP sessions reached for principal",
            },
          },
          { status: 429, headers: { "Retry-After": "5" } },
        );
      void closeSession(victim);
    }
    reservedTotal++;
    reservedByPrincipal.set(key, reserved + 1);
    let registered = false;
    function release() {
      reservedTotal--;
      const count = reservedByPrincipal.get(key) ?? 0;
      if (count <= 1) reservedByPrincipal.delete(key);
      else reservedByPrincipal.set(key, count - 1);
    }

    try {
      const openedAt = now();
      const id = config.sessionIdGenerator?.() ?? crypto.randomUUID();
      const transport = new WebStandardStreamableHTTPServerTransport({
        enableJsonResponse: true,
        keepAliveMs,
        sessionIdGenerator: () => id,
        eventStore: createSessionEventStore(() => session),
        onsessioninitialized: (sessionId) => {
          registered = true;
          release();
          sessions.set(sessionId, session);
          const group =
            sessionsByWorkspace.get(principal.workspaceId) ??
            new Set<Session>();
          sessionsByWorkspace.set(principal.workspaceId, group.add(session));
          const activeSessions =
            sessionsByPrincipal.get(key) ?? new Set<Session>();
          sessionsByPrincipal.set(key, activeSessions.add(session));
          armAt(session);
          if (shuttingDown) void closeSession(session);
        },
        onsessionclosed: () => closeSession(session),
      });
      const subscriptions: McpSubscriptions = {
        subscribe(uri) {
          const decision = decideSubscribe(
            session.state,
            uri,
            !session.closed,
            maxSubscriptionsPerSession,
          );
          if (decision.kind === "ok") session.state = decision.state;
          return decision;
        },
        unsubscribe(uri) {
          session.pending.delete(uri);
          session.state = removeSubscription(session.state, uri);
        },
      };
      const clientState = createMcpSessionClientState();
      const session: Session = {
        id,
        principalKey: key,
        key: binding(principal),
        principal,
        authEpoch: 0,
        openedAt,
        lastActivityAt: openedAt,
        expiresAt: expiry(principal),
        stale: false,
        closed: false,
        streamOpen: false,
        getInFlight: false,
        endpoint: createMcpEndpoint(
          transport,
          handlers,
          subscriptions,
          clientState,
        ),
        transport,
        subscriptions,
        clientState,
        state: emptyMcpSessionState(),
        pending: new Map(),
        flushing: false,
        closeWaiters: new Set(),
        streamReader: null,
        closeTimer: undefined,
        flushTimer: undefined,
        streamTimer: undefined,
      };
      transport.onclose = () => {
        void closeSession(session);
      };
      let accepted = false;
      try {
        await session.endpoint.connect();
        const response = await post(session, input);
        accepted = registered && response.ok;
        return response;
      } finally {
        if (!accepted) await closeSession(session);
      }
    } finally {
      if (!registered) release();
    }
  }

  const reaper = setInterval(
    () => {
      const cutoff = now() - idleMs;
      for (const session of sessions.values()) {
        if (
          !session.streamOpen &&
          !session.getInFlight &&
          session.lastActivityAt <= cutoff
        )
          void closeSession(session);
      }
    },
    Math.min(idleMs, 60_000),
  ).unref();
  const heartbeat = setInterval(() => {
    for (const session of sessions.values())
      if (session.streamOpen) checkSession(session);
  }, heartbeatMs).unref();

  return {
    openSession,
    authorizeSessionRequest,
    handleSessionRequest,
    async shutdown() {
      shuttingDown = true;
      stop();
      clearInterval(reaper);
      clearInterval(heartbeat);
      await Promise.all(Array.from(sessions.values(), closeSession));
    },
    getStats() {
      let streams = 0,
        subscriptions = 0,
        closeWaiters = 0;
      for (const session of sessions.values()) {
        if (session.streamOpen) streams++;
        subscriptions += session.state.subscriptions.size;
        closeWaiters += session.closeWaiters.size;
      }
      return {
        sessions: sessions.size,
        reserved: reservedTotal,
        streams,
        subscriptions,
        closeWaiters,
        requestTransports,
      };
    },
  };
}
