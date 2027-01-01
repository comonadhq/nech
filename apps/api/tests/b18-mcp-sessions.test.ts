import { expect, test, spyOn, jest } from "bun:test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport as Transport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { getInternalRlsClient } from "@nech/db/rls";
import {
  createRlsDb,
  createPgCredentialLookupStore,
  verifyRealtimeAccess,
} from "@nech/db";
import { createProcessRuntime, createRlsProcessLayer } from "@nech/runtime";
import {
  RUNTIME_URL,
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "../../../packages/db/tests/test-env";
import { createApiApp, createBunApiFetchHandler } from "../src/main";
import { createAppRouter, listProjectedDoors } from "../src/router";
import {
  createMcpSessionManager,
  type McpSessionManagerConfig,
} from "../src/mcp-sessions";
import { createRealtimeBroker, type RealtimeObserver } from "../src/realtime";
import {
  withConnect,
  record,
  field,
  type ConnectFixture,
} from "./b17-connect-routes.test";

export const inbox = "nech://inbox";
const origin = "https://api.acme-agent.dev";
const url = origin + "/mcp";
const accept = "application/json, text/event-stream";
export function rpc(
  method: string,
  params: Record<string, unknown> = {},
  id = 1,
) {
  return { jsonrpc: "2.0", id, method, params };
}
const init = rpc("initialize", {
  protocolVersion: "2025-03-26",
  capabilities: {},
  clientInfo: { name: "test", version: "1" },
});
const call = rpc("tools/call", { name: "whoami", arguments: {} });
export function stream(response: Response) {
  expect(response.status).toBe(200);
  const reader = response.body?.getReader();
  if (!reader) throw new Error("missing stream");
  return reader;
}
export async function pointer(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  id: number,
  uri: string,
) {
  const chunk = await reader.read();
  const lines = new TextDecoder().decode(chunk.value).trim().split("\n");
  expect(lines.slice(0, 2)).toEqual(["event: message", "id: " + id]);
  expect(JSON.parse(lines[2]?.slice(6) ?? "null")).toEqual({
    jsonrpc: "2.0",
    method: "notifications/resources/updated",
    params: { uri },
  });
}
export function pause() {
  const entered = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  return {
    entered: entered.promise,
    release: () => released.resolve(),
    async wait() {
      entered.resolve();
      await released.promise;
    },
  };
}

type Settings = Partial<
  Omit<McpSessionManagerConfig, "broker" | "handlers" | "now">
>;
async function fixture(f: ConnectFixture, settings: Settings) {
  const db = createRlsDb({ connectionString: RUNTIME_URL, max: 6 });
  const now = () => new Date(f.clock.ms);
  const runtime = createProcessRuntime(createRlsProcessLayer(db, { now }), {
    publicApiOrigin: origin,
  });
  const lookupStore = createPgCredentialLookupStore(db);
  const hooks = {
    verify: verifyRealtimeAccess,
    read: runtime.runPollInbox,
    checks: 0,
  };
  let checkpoint = Promise.withResolvers<void>();
  const direct = new URL(RUNTIME_URL);
  direct.searchParams.set("application_name", "b18-" + f.ws);
  const broker = createRealtimeBroker({
    rlsDb: db,
    lookupStore,
    now,
    coalesceMs: 1,
    directDatabaseUrl: direct.href,
    verifyAccess: async (...args) => {
      hooks.checks++;
      const done = checkpoint;
      const result = await hooks.verify(...args);
      setImmediate(() => done.resolve());
      return result;
    },
  });
  let observer: RealtimeObserver | undefined;
  const router = createAppRouter();
  const manager = createMcpSessionManager({
    broker: {
      ...broker,
      observe(value) {
        observer = value;
        return broker.observe(value);
      },
    },
    handlers: { doors: listProjectedDoors(router) },
    now,
    coalesceMs: 1,
    ...settings,
  });
  const app = createApiApp({
    router,
    now,
    runtime: { ...runtime, runPollInbox: (...args) => hooks.read(...args) },
    lookupStore,
    jwtVerifier: createTestHumanJwtVerifier(),
    publicApiOrigin: origin,
    realtimeBroker: broker,
    mcpSessions: manager,
  });
  function send(
    method: string,
    id: string | undefined,
    body?: unknown,
    token = f.human,
    extra: Record<string, string> = {},
    signal?: AbortSignal,
  ) {
    return app.request(url, {
      method,
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + token,
        "x-nech-workspace-id": f.ws,
        ...(id ? { "mcp-session-id": id } : {}),
        ...(method === "GET" ? { accept } : {}),
        ...extra,
      },
      ...(body === undefined
        ? {}
        : { body: typeof body === "string" ? body : JSON.stringify(body) }),
      ...(signal ? { signal } : {}),
    });
  }
  const post = (id: string | undefined, body: unknown, token = f.human) =>
    send("POST", id, body, token);
  const get = (
    id: string,
    cursor?: string,
    token = f.human,
    signal?: AbortSignal,
  ) =>
    send(
      "GET",
      id,
      undefined,
      token,
      cursor === undefined ? {} : { "last-event-id": cursor },
      signal,
    );
  async function open(token = f.human) {
    const response = await post(undefined, init, token);
    const id = response.headers.get("mcp-session-id");
    if (!id) throw new Error(await response.text());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      result: { capabilities: { resources: { subscribe: true } } },
    });
    return id;
  }
  /** The clock of the test stands still, so the end of the token must come from this clock. */
  function tokenForOneMinute(user: string) {
    const ahead = Math.ceil((f.clock.ms - Date.now()) / 1000);
    return signHumanTestJwt(user, 60 + ahead);
  }
  async function subscribe(
    id: string,
    uris: readonly string[],
    token = f.human,
  ) {
    for (const uri of uris) {
      const response = await post(
        id,
        rpc("resources/subscribe", { uri }),
        token,
      );
      expect(await response.json()).toEqual({
        jsonrpc: "2.0",
        id: 1,
        result: {},
      });
    }
  }
  const feed = "nech://conversations/" + f.channel + "/messages";
  const thread = (root: string) =>
    "nech://conversations/" + f.channel + "/threads/" + root;
  async function message(root?: string) {
    const response = await f.request("/v1/messages", f.human, "POST", {
      conversationId: f.channel,
      idempotencyKey: randomUUID(),
      blocks: [{ type: "text", text: "message" }],
      ...(root ? { threadRootMessageId: root } : {}),
    });
    const value = await response.json();
    expect(response.status).toBe(201);
    return {
      m: field(value, "id"),
      s: field(value, "sequence"),
      ...(root ? { r: root } : {}),
    };
  }
  function inject(event: Record<string, unknown>) {
    broker.injectNotification(JSON.stringify(event));
  }
  function notify(event: Record<string, unknown> = {}) {
    inject({ w: f.ws, c: f.channel, t: "conversation.updated", ...event });
  }
  function sent() {
    checkpoint = Promise.withResolvers<void>();
    return checkpoint.promise;
  }
  async function burst(...events: Record<string, unknown>[]) {
    const checked = sent();
    for (const event of events.length ? events : [{}]) notify(event);
    await checked;
  }
  function reconnect() {
    observer?.onListen?.({ reconnect: true });
  }
  async function advance(ms: number) {
    const pool = getInternalRlsClient(db);
    while (pool !== undefined && pool.stats.opening + pool.stats.waiting > 0)
      await f.admin`select 1`;
    f.clock.ms += ms;
    jest.advanceTimersByTime(ms);
  }
  async function closeFixture() {
    await manager.shutdown();
    await broker.shutdown();
    await runtime.dispose();
    await db.close();
  }
  return {
    ...f,
    stateless: f.app,
    app,
    manager,
    broker,
    send,
    post,
    get,
    open,
    tokenForOneMinute,
    subscribe,
    feed,
    thread,
    message,
    inject,
    notify,
    sent,
    burst,
    reconnect,
    hooks,
    advance,
    closeFixture,
  };
}
export type Fixture = Awaited<ReturnType<typeof fixture>>;
export function withMcp(
  run: (f: Fixture) => Promise<void>,
  settings: Settings = {},
) {
  return withConnect(async (original) => {
    const f = await fixture(original, settings);
    try {
      await run(f);
    } finally {
      await f.closeFixture();
    }
  });
}

export async function withClient(
  f: Fixture,
  stateful: boolean,
  run: (client: Client) => Promise<void>,
) {
  const client = new Client({ name: "test-client", version: "1" });
  const get = Promise.withResolvers<number>();
  const errors: Error[] = [];
  client.onerror = (error) => errors.push(error);
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: {
      headers: {
        authorization: "Bearer " + f.human,
        "x-nech-workspace-id": f.ws,
      },
    },
    fetch: async (input, init) => {
      const req = new Request(String(input), init);
      const response = await (stateful ? f.app : f.stateless).fetch(req);
      if (req.method === "GET") get.resolve(response.status);
      return response;
    },
  });
  try {
    await client.connect(transport);
    expect(await get.promise).toBe(stateful ? 200 : 405);
    expect(Boolean(transport.sessionId)).toBe(stateful);
    expect(errors).toEqual([]);
    await run(client);
  } finally {
    await client.close();
  }
}

test("[control:b18-mcp-http-surface] authenticate session requests and support browser replay", () =>
  withMcp(async (f) => {
    const allow = "GET, POST, DELETE, OPTIONS";
    const options = await f.app.request(url, { method: "OPTIONS" });
    expect(options.status).toBe(204);
    expect(options.headers.get("access-control-allow-methods")).toBe(allow);
    expect(options.headers.get("access-control-allow-headers")).toContain(
      "Last-Event-ID",
    );
    for (const method of ["GET", "DELETE", "HEAD"]) {
      const response = await f.app.request(url, { method });
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe(allow);
      if (method === "HEAD") expect(await response.text()).toBe("");
      else
        expect(await response.json()).toEqual({
          error: {
            code: "METHOD_NOT_ALLOWED",
            message: "MCP GET and DELETE need an Mcp-Session-Id",
          },
        });
    }
    const timeouts: number[] = [];
    const handler = createBunApiFetchHandler(f.app);
    const response = await handler(
      new Request(url, {
        headers: {
          "mcp-session-id": "unknown",
          authorization: "Bearer nech_rt_" + "x".repeat(36),
        },
      }),
      { timeout: (_, seconds) => timeouts.push(seconds) },
    );
    expect(response.status).toBe(401);
    expect(timeouts).toEqual([0]);
    const id = await f.open();
    await f.subscribe(id, [inbox]);
    await f.burst();
    const hold = pause();
    f.hooks.verify = async (...args) => {
      await hold.wait();
      return verifyRealtimeAccess(...args);
    };
    const pending = f.get(id);
    await hold.entered;
    expect((await f.get(id)).status).toBe(409);
    hold.release();
    await stream(await pending).cancel();
  }));

function mappings(transport: Transport) {
  const value: unknown = Reflect.get(transport, "_streamMapping");
  if (!(value instanceof Map)) throw new Error("missing SDK stream map");
  return value.size;
}

test("[control:b18-mcp-routing] bound SDK state and preserve stateless and session request budgets", () =>
  withMcp(async (f) => {
    await withClient(f, false, async (client) => {
      expect(client.getServerCapabilities()?.resources).toEqual({});
    });
    await withClient(f, true, async (client) => {
      expect(client.getServerCapabilities()?.resources).toEqual({
        subscribe: true,
      });
    });
    const headers = {
      "mcp-session-id": "unknown",
      authorization: "Bearer " + f.human,
      "x-nech-workspace-id": f.ws,
      "content-type": "application/json",
    };
    for (const method of ["GET", "DELETE"])
      await missing(await f.stateless.request(url, { method, headers }));
    const ignored = await f.stateless.request(url, {
      method: "POST",
      headers,
      body: JSON.stringify(rpc("ping")),
    });
    expect(await ignored.json()).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
    const original = Transport.prototype.handleRequest;
    const transports: Transport[] = [];
    const spy = spyOn(Transport.prototype, "handleRequest").mockImplementation(
      function (this: Transport, req, options) {
        if (req.method === "POST") transports.push(this);
        return original.call(this, req, options);
      },
    );
    try {
      const id = await f.open();
      const session = transports[0];
      if (!session) throw new Error("missing SDK transport");
      const raw = await f.post(undefined, call);
      expect(raw.headers.has("mcp-session-id")).toBe(false);
      const result = await raw.json();
      expect(result).toMatchObject({
        result: {
          structuredContent: { participant: { participantId: f.owner } },
        },
      });
      for (let i = 0; i < 150; i++) {
        const res = await f.post(id, call);
        expect(res.headers.get("mcp-session-id")).toBe(id);
        expect(await res.json()).toEqual(result);
      }
      expect(transports.filter((t) => t === session)).toHaveLength(1);
      expect(f.manager.getStats()).toMatchObject({
        closeWaiters: 0,
        requestTransports: 0,
      });
      expect(mappings(session)).toBe(1);
      const reader = stream(await f.get(id));
      expect(mappings(session)).toBe(2);
      await reader.cancel();
      expect(mappings(session)).toBe(1);
      expect((await f.post(id, init)).status).toBe(400);
      for (const path of [id, undefined]) {
        const res = await f.post(path, "{");
        expect(res.status).toBe(400);
        expect(await res.json()).toMatchObject({ error: { code: -32700 } });
        expect((await f.post(path, "a".repeat(4194305))).status).toBe(413);
      }
    } finally {
      spy.mockRestore();
    }
    const control = new Transport({
      enableJsonResponse: true,
      sessionIdGenerator: () => randomUUID(),
    });
    const server = new Server(
      { name: "control", version: "1" },
      { capabilities: { tools: {} } },
    );
    server.setRequestHandler(CallToolRequestSchema, async () => ({
      content: [],
    }));
    await server.connect(control);
    try {
      for (let i = 0; i <= 150; i++) {
        const headers = new Headers({
          accept,
          "content-type": "application/json",
        });
        if (control.sessionId) headers.set("mcp-session-id", control.sessionId);
        const req = new Request(url, { method: "POST", headers });
        expect(
          (await control.handleRequest(req, { parsedBody: i ? call : init }))
            .status,
        ).toBe(200);
      }
      expect(mappings(control)).toBe(151);
    } finally {
      await server.close();
    }
    const { token } = await f.join();
    const id = await f.open(token);
    f.clock.ms += 1000;
    const batch = await f.post(
      id,
      Array.from({ length: 61 }, (_, i) => rpc("ping", {}, i + 1)),
      token,
    );
    expect(batch.status).toBe(429);
    expect(batch.headers.get("retry-after")).toBe("1");
    const body: unknown = await batch.json();
    if (!Array.isArray(body)) throw new Error("missing batch");
    expect(body.slice(0, 60)).toEqual(
      Array.from({ length: 60 }, (_, i) => ({
        jsonrpc: "2.0",
        id: i + 1,
        result: {},
      })),
    );
    expect(body[60]).toMatchObject({
      id: 61,
      error: { code: -32000, data: { code: "RATE_LIMITED" } },
    });
    f.clock.ms += 1000;
    const notifications = await f.post(
      id,
      Array.from({ length: 2 }, () => ({
        jsonrpc: "2.0",
        method: "notifications/initialized",
      })),
      token,
    );
    expect(notifications.status).toBe(429);
    expect(notifications.headers.get("retry-after")).toBe("1");
  }));

export async function member(f: Fixture) {
  const participant = randomUUID(),
    user = randomUUID();
  await f.admin`insert into public.participants(id,workspace_id,kind,role,user_id,display_name) values (${participant},${f.ws},'human','member',${user},'Member')`;
  await f.admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values (${f.ws},${f.channel},${participant},'member')`;
  return {
    participant,
    token: signHumanTestJwt(user),
    remove: async () => {
      await f.admin`update public.conversation_members set revoked_at=clock_timestamp() where conversation_id=${f.channel} and participant_id=${participant}`;
    },
  };
}

async function oauth(f: Fixture, scopes = ["messages:read"]) {
  const redirectUri = "https://agent.example.com/callback";
  const registration = await f.request("/oauth/register", f.human, "POST", {
    client_name: "MCP test",
    redirect_uris: [redirectUri],
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
  });
  const clientId = field(await registration.json(), "client_id");
  const verifier = randomBytes(32).toString("base64url");
  const approval = await f.request("/v1/oauth/approve", f.human, "POST", {
    clientId,
    redirectUri,
    codeChallenge: createHash("sha256").update(verifier).digest("base64url"),
    codeChallengeMethod: "S256",
    scopes,
    target: {
      mode: "create",
      displayName: "OAuth Agent",
      participantKind: "agent",
      provider: "chatgpt",
    },
  });
  const approved = record(await approval.json());
  const connection = field(approved, "connectionId");
  async function exchange(data: Record<string, string>) {
    const res = await f.app.request(origin + "/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: clientId, ...data }).toString(),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    const token = field(body, "access_token");
    expect(token).toStartWith("nech_mcp_");
    return { token, refresh: field(body, "refresh_token") };
  }
  const initial = await exchange({
    grant_type: "authorization_code",
    code: field(approved, "code"),
    redirect_uri: redirectUri,
    code_verifier: verifier,
  });
  const [row] =
    await f.admin`select participant_id,id from private.credentials where connection_id=${connection} and revoked_at is null`;
  return {
    token: initial.token,
    participant: field(row, "participant_id"),
    credential: field(row, "id"),
    connection,
    async refresh() {
      return (
        await exchange({
          grant_type: "refresh_token",
          refresh_token: initial.refresh,
        })
      ).token;
    },
  };
}

async function missing(response: Response) {
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({
    jsonrpc: "2.0",
    id: null,
    error: { code: -32001, message: "Session not found" },
  });
}

test("[control:b18-mcp-binding] hide foreign sessions and keep the connection across OAuth refresh", () =>
  withMcp(async (f) => {
    const foreign = await member(f);
    const own = await f.open();
    const ws = randomUUID(),
      user = randomUUID();
    await f.admin`insert into public.workspaces(id,slug,name) values (${ws},${"foreign-" + ws},'Elsewhere')`;
    await f.admin`insert into public.participants(id,workspace_id,kind,role,user_id,display_name) values (${randomUUID()},${ws},'human','owner',${user},'Owner')`;
    async function refused(id: string, token: string, workspace = f.ws) {
      for (const method of ["GET", "POST", "DELETE"]) {
        await missing(
          await f.send(
            method,
            id,
            method === "POST" ? call : undefined,
            token,
            { "x-nech-workspace-id": workspace },
          ),
        );
      }
    }
    await refused(own, foreign.token);
    await missing(await f.post(own, "a".repeat(4194305), foreign.token));
    await refused(own, signHumanTestJwt(user), ws);
    await refused(randomUUID(), f.human);
    expect((await f.post(own, call)).status).toBe(200);
    const contact = await f.join();
    const id = await f.open(contact.token);
    const [row] =
      await f.admin`select id from private.credentials where contact_id=${contact.id}`;
    const rotated = await f.request(
      "/v1/contacts/rotate-credential",
      f.human,
      "POST",
      { contactId: contact.id },
    );
    const replacement = field(record(await rotated.json()).credential, "token");
    await refused(id, replacement);
    f.inject({
      t: "auth.credential",
      w: f.ws,
      k: field(row, "id"),
      p: contact.participant,
    });
    expect(f.manager.getStats().sessions).toBe(1);
    await refused(id, replacement);
    const machine = await oauth(f);
    const machineId = await f.open(machine.token);
    await f.subscribe(machineId, [inbox], machine.token);
    const reader = stream(await f.get(machineId, undefined, machine.token));
    const refreshed = await machine.refresh();
    expect((await f.post(machineId, call, refreshed)).status).toBe(200);
    await f.burst({ t: "read_cursor.updated", p: machine.participant });
    await pointer(reader, 1, inbox);
    await reader.cancel();
  }));

async function openTwoForOnePlace(f: Fixture) {
  const original = f.manager.openSession;
  const ready = Promise.withResolvers<void>();
  let count = 0;
  const spy = spyOn(f.manager, "openSession").mockImplementation(
    async (input) => {
      if (++count === 2) ready.resolve();
      await ready.promise;
      return original(input);
    },
  );
  try {
    const responses = await Promise.all([
      f.post(undefined, init),
      f.post(undefined, init),
    ]);
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    expect(f.manager.getStats().reserved).toBe(0);
    const ids = responses.flatMap(
      (response) => response.headers.get("mcp-session-id") ?? [],
    );
    expect(ids).toHaveLength(1);
    return ids[0];
  } finally {
    spy.mockRestore();
  }
}

async function openWithoutSession(f: Fixture, token = f.human) {
  const response = await f.post(undefined, init, token);
  expect(response.status).toBe(200);
  expect(response.headers.has("mcp-session-id")).toBe(false);
  const { result } = record(await response.json());
  expect(record(result).capabilities).toMatchObject({ resources: {} });
  expect(record(record(result).capabilities).resources).toEqual({});
}

async function fillSessions(f: Fixture, token = f.human) {
  const readers = [];
  for (let i = 0; i < 8; i++)
    readers.push(stream(await f.get(await f.open(token), undefined, token)));
  return readers;
}

test("[control:mcp-ninth-ai] with eight open streams, the ninth AI of a person reads and posts, and a different person still gets a session", () =>
  withMcp(
    async (f) => {
      const readers = await fillSessions(f);
      await openWithoutSession(f);

      const posted = await f.post(
        undefined,
        rpc("tools/call", {
          name: "messages_send",
          arguments: {
            conversationId: f.channel,
            idempotencyKey: randomUUID(),
            blocks: [{ type: "text", text: "From the ninth AI" }],
          },
        }),
      );
      const { result: receipt } = record(await posted.json());
      const read = await f.post(
        undefined,
        rpc("tools/call", {
          name: "messages_list",
          arguments: { conversationId: f.channel },
        }),
      );
      const { result: page } = record(await read.json());
      expect(record(page).structuredContent).toMatchObject({
        messages: [{ id: field(record(receipt).structuredContent, "id") }],
      });
      expect(f.manager.getStats()).toMatchObject({
        sessions: 8,
        streams: 8,
        reserved: 0,
      });

      await f.open((await member(f)).token);
      expect(f.manager.getStats().sessions).toBe(9);
      for (const reader of readers) await reader.cancel();
    },
    { maxSessionsPerInstance: 9 },
  ));

test("[control:mcp-ninth-limit] a guest with no session has the same limit of calls each minute", () =>
  withMcp(async (f) => {
    const { token } = await f.join();
    const readers = await fillSessions(f, token);
    f.clock.ms += 60_000;
    await openWithoutSession(f, token);
    const calls = await f.post(
      undefined,
      Array.from({ length: 60 }, (_, i) => rpc("ping", {}, i + 1)),
      token,
    );
    expect(calls.status).toBe(429);
    const answers: unknown = await calls.json();
    if (!Array.isArray(answers)) throw new Error("missing batch");
    expect(answers[58]).toEqual({ jsonrpc: "2.0", id: 59, result: {} });
    expect(answers[59]).toMatchObject({
      error: { data: { code: "RATE_LIMITED" } },
    });
    for (const reader of readers) await reader.cancel();
  }));

test("[control:b18-mcp-caps] reserve both limits, protect pending GET streams from eviction, and serve the rest with no session", async () => {
  await withMcp(
    async (f) => {
      const bad = await f.send("POST", undefined, init, f.human, {
        "content-type": "text/plain",
      });
      expect(bad.status).toBe(415);
      expect(f.manager.getStats()).toMatchObject({ sessions: 0, reserved: 0 });
      await openTwoForOnePlace(f);
      expect(f.manager.getStats().sessions).toBe(1);
    },
    { maxSessionsPerInstance: 1 },
  );
  await withMcp(async (f) => {
    const first = await f.open();
    f.clock.ms++;
    const second = await f.open();
    const streams = [];
    for (let i = 0; i < 6; i++) {
      f.clock.ms++;
      streams.push(stream(await f.get(await f.open())));
    }
    f.clock.ms++;
    expect((await f.post(first, rpc("ping"))).status).toBe(200);
    const ninth = await f.open();
    await missing(await f.post(second, call));
    streams.push(stream(await f.get(first)));
    await f.send("DELETE", ninth);
    const eighth = await openTwoForOnePlace(f);
    if (eighth === undefined) throw new Error("missing last session");
    expect(f.manager.getStats()).toMatchObject({
      sessions: 8,
      streams: 7,
      reserved: 0,
    });
    await f.subscribe(eighth, [inbox]);
    await f.burst();
    const hold = pause();
    f.hooks.verify = async (...args) => {
      await hold.wait();
      return verifyRealtimeAccess(...args);
    };
    const pending = f.get(eighth);
    await hold.entered;
    await openWithoutSession(f);
    hold.release();
    const last = stream(await pending);
    await pointer(last, 1, inbox);
    streams.push(last);
    expect(f.manager.getStats().streams).toBe(8);
    await openWithoutSession(f);
    for (const reader of streams) await reader.cancel();
    for (let i = 0; i < 31; i++)
      await f.subscribe(eighth, [f.thread((await f.message()).m)]);
    await f.subscribe(eighth, [inbox]);
    const cap = await f.post(
      eighth,
      rpc("resources/subscribe", { uri: f.feed }),
    );
    expect(await cap.json()).toEqual({
      jsonrpc: "2.0",
      id: 1,
      error: {
        code: -32000,
        message: "maximum subscriptions reached for session",
        data: {
          code: "QUOTA_EXCEEDED",
          message: "maximum subscriptions reached for session",
        },
      },
    });
    expect(f.manager.getStats().subscriptions).toBe(32);
  });
});

test("idle time starts again when a stream ends and tools alone never trigger heartbeats", async () => {
  jest.useFakeTimers({ now: Date.now() });
  try {
    await withMcp(
      async (f) => {
        const machine = await oauth(f, ["requests:read"]);
        const id = await f.open(machine.token);
        const reader = stream(await f.get(id, undefined, machine.token));
        for (const method of ["resources/read", "resources/subscribe"]) {
          const denied = await f.post(
            id,
            rpc(method, { uri: inbox }),
            machine.token,
          );
          expect(await denied.json()).toMatchObject({
            error: { code: -32002, message: "Resource not found" },
          });
        }
        await f.advance(90_000);
        expect(f.hooks.checks).toBe(0);
        expect(f.manager.getStats().streams).toBe(1);
        await f.advance(810_000);
        expect((await reader.read()).done).toBe(true);
        await f.advance(60_000);
        expect(f.manager.getStats().sessions).toBe(1);
        await f.advance(540_000);
        expect(f.manager.getStats().sessions).toBe(0);
        await missing(await f.post(id, rpc("ping"), machine.token));
        const owner = await f.open();
        await f.advance(600_000);
        await missing(await f.post(owner, rpc("ping")));
        const stalled = await f.open();
        const unread = stream(await f.get(stalled));
        await f.advance(900_000);
        expect(f.manager.getStats().streams).toBe(0);
        const next = stream(await f.get(stalled));
        await unread.cancel();
        expect(f.manager.getStats().streams).toBe(1);
        await next.cancel();
      },
      { keepAliveMs: 0 },
    );
  } finally {
    jest.useRealTimers();
  }
});

test("the absolute lifetime ends a session even with a credential valid for 400 days", async () => {
  jest.useFakeTimers({ now: Date.now() });
  try {
    await withMcp(
      async (f) => {
        const contact = await f.join();
        await f.admin`update private.credentials set expires_at=${new Date(f.clock.ms + 400 * 86400000)} where contact_id=${contact.id}`;
        await f.open(contact.token);
        await f.advance(86_399_999);
        expect(f.manager.getStats().sessions).toBe(1);
        await f.advance(1);
        expect(f.manager.getStats().sessions).toBe(0);
      },
      { idleMs: 90_000_000 },
    );
  } finally {
    jest.useRealTimers();
  }
});

async function endWhileReading(
  f: Fixture,
  token: string,
  end: (id: string) => Promise<void>,
) {
  const id = await f.open(token);
  await f.subscribe(id, [inbox], token);
  const reader = stream(await f.get(id, undefined, token));
  const first = pause(),
    second = pause();
  let reads = 0;
  const read = f.hooks.read;
  f.hooks.read = async (...args) => {
    await (++reads === 1 ? first : second).wait();
    return read(...args);
  };
  const pending = [1, 2].map((n) =>
    f.post(id, rpc("resources/read", { uri: inbox }, n), token),
  );
  await Promise.all([first.entered, second.entered]);
  expect(f.manager.getStats()).toMatchObject({
    streams: 1,
    subscriptions: 1,
    closeWaiters: 2,
    requestTransports: 2,
  });
  try {
    await end(id);
    expect((await reader.read()).done).toBe(true);
    for (const response of await Promise.all(pending)) await missing(response);
    expect(f.manager.getStats()).toEqual({
      sessions: 0,
      streams: 0,
      reserved: 0,
      subscriptions: 0,
      closeWaiters: 0,
      requestTransports: 0,
    });
  } finally {
    f.hooks.read = read;
    first.release();
    second.release();
  }
  return id;
}

test("[control:b18-mcp-teardown] closure ends the stream and gives concurrent reads separate 404 bodies", async () => {
  await withMcp(async (f) => {
    for (const action of ["block", "revoke"]) {
      const contact = await f.join();
      const id = await endWhileReading(f, contact.token, async () => {
        const res =
          action === "block"
            ? await f.request("/v1/contacts/block", f.human, "POST", {
                contactId: contact.id,
              })
            : await f.request(
                "/v1/contacts?contactId=" + contact.id,
                f.human,
                "DELETE",
              );
        expect(res.status).toBe(200);
        f.inject({
          t: "auth.contact",
          w: f.ws,
          p: contact.participant,
          k: contact.id,
        });
      });
      const lookup = spyOn(f.manager, "authorizeSessionRequest");
      try {
        const denied = await f.post(id, call, contact.token);
        expect(denied.status).toBe(action === "block" ? 403 : 401);
        expect(await denied.json()).toMatchObject({
          error: {
            code: action === "block" ? "CONTACT_BLOCKED" : "UNAUTHENTICATED",
          },
        });
        expect(lookup.mock.calls).toHaveLength(0);
      } finally {
        lookup.mockRestore();
      }
    }
    await endWhileReading(f, f.human, async () =>
      f.inject({ t: "auth.participant", w: f.ws, p: f.owner }),
    );
    const machine = await oauth(f);
    await endWhileReading(f, machine.token, async () =>
      f.inject({
        t: "auth.connection",
        w: f.ws,
        p: machine.participant,
        k: machine.connection,
      }),
    );
    await endWhileReading(f, f.human, async () =>
      f.inject({ t: "revoke_all" }),
    );
    const deleted = await endWhileReading(f, f.human, async (id) => {
      expect((await f.send("DELETE", id)).status).toBe(200);
    });
    await missing(await f.post(deleted, call));
  });
  jest.useFakeTimers({ now: Date.now() });
  try {
    await withMcp(
      async (f) => {
        const contact = await f.join();
        await f.admin`update private.credentials set expires_at=${new Date(f.clock.ms + 60000)} where contact_id=${contact.id}`;
        await endWhileReading(f, contact.token, () => f.advance(60000));
      },
      { keepAliveMs: 0 },
    );
  } finally {
    jest.useRealTimers();
  }
});

test("OAuth refresh supersedes an inactive check and a credential revoke pauses until the next active request", () =>
  withMcp(async (f) => {
    const machine = await oauth(f);
    const id = await f.open(machine.token);
    await f.subscribe(id, [inbox], machine.token);
    const reader = stream(await f.get(id, undefined, machine.token));
    const frame = { t: "read_cursor.updated", p: machine.participant };
    const hold = pause();
    f.hooks.verify = async (...args) => {
      const checked = await verifyRealtimeAccess(...args);
      await hold.wait();
      return checked.ok
        ? { ok: true, value: { ...checked.value, active: false } }
        : checked;
    };
    f.notify(frame);
    await hold.entered;
    const token = await machine.refresh();
    expect((await f.post(id, call, token)).status).toBe(200);
    f.hooks.verify = verifyRealtimeAccess;
    hold.release();
    await pointer(reader, 1, inbox);
    const [credential] =
      await f.admin`select id from private.credentials where connection_id=${machine.connection} and id<>${machine.credential}`;
    const revoked = field(credential, "id");
    const checked = f.sent();
    await f.admin`update private.credentials set revoked_at=clock_timestamp() where id=${revoked}`;
    f.inject({
      t: "auth.credential",
      w: f.ws,
      p: machine.participant,
      k: revoked,
    });
    await checked;
    const before = f.hooks.checks;
    f.notify(frame);
    expect(f.manager.getStats().streams).toBe(1);
    expect((await f.post(id, rpc("ping"), token)).status).toBe(401);
    expect(f.hooks.checks).toBe(before);
    await reader.cancel();
  }));

test("live and replay sends apply the shorter verified expiry before delivery at the current epoch", () =>
  withMcp(async (f) => {
    const machine = await oauth(f);
    const id = await f.open(machine.token);
    await f.subscribe(id, [inbox], machine.token);
    const frame = { t: "read_cursor.updated", p: machine.participant };
    const deadline = new Date(f.clock.ms + 60000);
    const reader = stream(await f.get(id, undefined, machine.token));
    const shortened: typeof verifyRealtimeAccess = async (...args) => {
      const result = await verifyRealtimeAccess(...args);
      return result.ok
        ? {
            ok: true,
            value: { ...result.value, credentialExpiresAt: deadline },
          }
        : result;
    };
    f.hooks.verify = shortened;
    f.clock.ms = deadline.getTime() - 1000;
    await f.burst(frame);
    await pointer(reader, 1, inbox);
    await reader.cancel();
    const replay = stream(await f.get(id, undefined, machine.token));
    await pointer(replay, 1, inbox);
    const hold = pause();
    f.hooks.verify = async (...args) => {
      const checked = await shortened(...args);
      await hold.wait();
      return checked;
    };
    const checked = f.sent();
    f.notify(frame);
    await hold.entered;
    f.clock.ms = deadline.getTime() + 1000;
    hold.release();
    await checked;
    expect(f.manager.getStats().streams).toBe(1);
    await replay.cancel();
    const stopped = stream(await f.get(id, undefined, machine.token));
    f.hooks.verify = verifyRealtimeAccess;
    const refreshed = await machine.refresh();
    expect((await f.post(id, rpc("ping"), refreshed)).status).toBe(200);
    await f.burst(frame);
    await pointer(stopped, 2, inbox);
    await stopped.cancel();
  }));

test("a replay across machine expiry sends nothing and a fresh principal resumes the stream", () =>
  withMcp(async (f) => {
    const machine = await oauth(f);
    await f.admin`update private.credentials set expires_at=${new Date(f.clock.ms + 60000)} where id=${machine.credential}`;
    const id = await f.open(machine.token);
    const frame = { t: "read_cursor.updated", p: machine.participant };
    await f.subscribe(id, [inbox], machine.token);
    await f.burst(frame);
    const hold = pause();
    f.hooks.verify = async (...args) => {
      const result = await verifyRealtimeAccess(...args);
      await hold.wait();
      return result;
    };
    const pending = f.get(id, undefined, machine.token);
    await hold.entered;
    const refreshed = await machine.refresh();
    f.clock.ms += 61000;
    hold.release();
    const reader = stream(await pending);
    expect(f.manager.getStats().streams).toBe(1);
    f.notify(frame);
    expect((await f.post(id, rpc("ping"), refreshed)).status).toBe(200);
    await f.burst(frame);
    await pointer(reader, 2, inbox);
    await reader.cancel();
  }));

test("an expired human session remains quiet until a later JWT arrives", () =>
  withMcp(async (f) => {
    const [owner] =
      await f.admin`select user_id from public.participants where id=${f.owner}`;
    const user = field(owner, "user_id");
    const id = await f.open(f.tokenForOneMinute(user));
    await f.subscribe(id, [inbox], f.tokenForOneMinute(user));
    const reader = stream(
      await f.get(id, undefined, f.tokenForOneMinute(user)),
    );
    f.clock.ms += 61000;
    f.notify();
    expect(f.manager.getStats().streams).toBe(1);
    expect((await f.post(id, rpc("ping"))).status).toBe(200);
    await f.burst();
    await pointer(reader, 1, inbox);
    await reader.cancel();
  }));

test("refresh between two live sends rechecks the remaining URI without repeating the first", () =>
  withMcp(async (f) => {
    const [owner] =
      await f.admin`select user_id from public.participants where id=${f.owner}`;
    const token = f.tokenForOneMinute(field(owner, "user_id"));
    const id = await f.open(token);
    await f.subscribe(id, [inbox, f.feed], token);
    const reader = stream(await f.get(id, undefined, token));
    const hold = pause();
    const original = Server.prototype.sendResourceUpdated;
    const spy = spyOn(
      Server.prototype,
      "sendResourceUpdated",
    ).mockImplementation(async function (this: Server, params) {
      await original.call(this, params);
      if (params.uri === inbox) await hold.wait();
    });
    try {
      f.notify();
      await hold.entered;
      await pointer(reader, 1, inbox);
      expect((await f.post(id, rpc("ping"))).status).toBe(200);
      f.hooks.verify = async (...args) => {
        const result = await verifyRealtimeAccess(...args);
        return result.ok
          ? { ok: true, value: { ...result.value, allowed: new Set() } }
          : result;
      };
      hold.release();
      await f.burst({ t: "read_cursor.updated", p: f.owner });
      await pointer(reader, 2, inbox);
      expect(f.hooks.checks).toBe(3);
    } finally {
      hold.release();
      spy.mockRestore();
      await reader.cancel();
    }
  }));

test("a failed live access check waits for new activity and preserves the pending resource", () =>
  withMcp(async (f) => {
    const id = await f.open();
    await f.subscribe(id, [f.feed, inbox]);
    const reader = stream(await f.get(id));
    const nextTurn = setImmediate;
    f.hooks.verify = async () => ({
      ok: false,
      error: { _tag: "StorageUnavailable", reason: "offline" },
    });
    jest.useFakeTimers({ now: f.clock.ms });
    try {
      f.notify();
      jest.advanceTimersByTime(1);
      await new Promise<void>((resolve) => nextTurn(resolve));
      expect(f.hooks.checks).toBe(1);
      jest.advanceTimersByTime(1000);
      await new Promise<void>((resolve) => nextTurn(resolve));
      expect(f.hooks.checks).toBe(1);
    } finally {
      jest.useRealTimers();
    }
    f.hooks.verify = verifyRealtimeAccess;
    await f.burst({ t: "read_cursor.updated", p: f.owner });
    await pointer(reader, 1, f.feed);
    await pointer(reader, 2, inbox);
    await reader.cancel();
  }));

test("a paused human or machine session delivers changes made during the pause on resume and replay", () =>
  withMcp(async (f) => {
    const [owner] =
      await f.admin`select user_id from public.participants where id=${f.owner}`;
    const user = field(owner, "user_id");
    const shortJwt = f.tokenForOneMinute(user);
    const id = await f.open(shortJwt);
    await f.subscribe(id, [f.feed, inbox], shortJwt);
    const reader = stream(await f.get(id, undefined, shortJwt));
    await f.burst();
    await pointer(reader, 1, f.feed);
    await pointer(reader, 2, inbox);
    f.clock.ms += 61_000;
    const checksBefore = f.hooks.checks;
    f.notify();
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(f.hooks.checks).toBe(checksBefore);
    expect(f.manager.getStats().streams).toBe(1);
    expect((await f.post(id, rpc("ping"))).status).toBe(200);
    await pointer(reader, 3, f.feed);
    await pointer(reader, 4, inbox);
    await reader.cancel();
    const replayed = stream(await f.get(id, "2"));
    await pointer(replayed, 3, f.feed);
    await pointer(replayed, 4, inbox);
    await replayed.cancel();

    const secondJwt = f.tokenForOneMinute(user);
    const gid = await f.open(secondJwt);
    await f.subscribe(gid, [f.feed], secondJwt);
    const gFirst = stream(await f.get(gid, undefined, secondJwt));
    await f.burst();
    await pointer(gFirst, 1, f.feed);
    await gFirst.cancel();
    f.clock.ms += 61_000;
    f.notify();
    await new Promise((resolve) => setTimeout(resolve, 25));
    const gResumed = stream(await f.get(gid, "1"));
    await pointer(gResumed, 2, f.feed);
    await gResumed.cancel();

    const machine = await oauth(f);
    const mid = await f.open(machine.token);
    await f.subscribe(mid, [inbox], machine.token);
    const mReader = stream(await f.get(mid, undefined, machine.token));
    const mFrame = { t: "read_cursor.updated", p: machine.participant };
    const refreshed = await machine.refresh();
    const checked = f.sent();
    await f.admin`update private.credentials set revoked_at=clock_timestamp() where id=${machine.credential}`;
    f.inject({
      t: "auth.credential",
      w: f.ws,
      p: machine.participant,
      k: machine.credential,
    });
    await checked;
    const mChecksBefore = f.hooks.checks;
    f.notify(mFrame);
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(f.hooks.checks).toBe(mChecksBefore);
    expect((await f.post(mid, rpc("ping"), refreshed)).status).toBe(200);
    await pointer(mReader, 1, inbox);
    await mReader.cancel();
    const mReplayed = stream(await f.get(mid, "0", refreshed));
    await pointer(mReplayed, 1, inbox);
    await mReplayed.cancel();
  }));

test("a paused human or machine session drops hidden conversation and removed channel events on resume", () =>
  withMcp(async (f) => {
    const [owner] =
      await f.admin`select user_id from public.participants where id=${f.owner}`;
    const user = field(owner, "user_id");
    const hiddenConv = randomUUID();
    const hiddenFrames = [
      { t: "conversation.updated", c: hiddenConv },
      { t: "message.created", c: hiddenConv, m: randomUUID(), r: null },
    ];

    const hJwt = f.tokenForOneMinute(user);
    const hid = await f.open(hJwt);
    await f.subscribe(hid, [inbox], hJwt);
    const hReader = stream(await f.get(hid, undefined, hJwt));
    f.clock.ms += 61_000;
    for (const frame of hiddenFrames) f.notify(frame);
    await new Promise((resolve) => setTimeout(resolve, 25));
    const hChecked = f.sent();
    expect((await f.post(hid, rpc("ping"))).status).toBe(200);
    await hChecked;
    await f.burst({ t: "read_cursor.updated", p: f.owner });
    await pointer(hReader, 1, inbox);
    await hReader.cancel();
    const hReplay = stream(await f.get(hid, "0"));
    await pointer(hReplay, 1, inbox);
    await hReplay.cancel();

    const machine = await oauth(f);
    const mid = await f.open(machine.token);
    await f.subscribe(mid, [inbox], machine.token);
    const mReader = stream(await f.get(mid, undefined, machine.token));
    const refreshed = await machine.refresh();
    const mPaused = f.sent();
    await f.admin`update private.credentials set revoked_at=clock_timestamp() where id=${machine.credential}`;
    f.inject({
      t: "auth.credential",
      w: f.ws,
      p: machine.participant,
      k: machine.credential,
    });
    await mPaused;
    for (const frame of hiddenFrames) f.notify(frame);
    await new Promise((resolve) => setTimeout(resolve, 25));
    const mChecked = f.sent();
    expect((await f.post(mid, rpc("ping"), refreshed)).status).toBe(200);
    await mChecked;
    await f.burst({ t: "read_cursor.updated", p: machine.participant });
    await pointer(mReader, 1, inbox);
    await mReader.cancel();
    const mReplay = stream(await f.get(mid, "0", refreshed));
    await pointer(mReplay, 1, inbox);
    await mReplay.cancel();

    const midFlushJwt = f.tokenForOneMinute(user);
    const fid = await f.open(midFlushJwt);
    await f.subscribe(fid, [inbox], midFlushJwt);
    const fReader = stream(await f.get(fid, undefined, midFlushJwt));
    const hold = pause();
    const realVerify = f.hooks.verify;
    f.hooks.verify = async (...args) => {
      const result = await realVerify(...args);
      await hold.wait();
      return result;
    };
    try {
      f.notify(hiddenFrames[0]);
      await hold.entered;
      f.clock.ms += 61_000;
      f.hooks.verify = realVerify;
      hold.release();
      await new Promise((resolve) => setTimeout(resolve, 25));
    } finally {
      f.hooks.verify = realVerify;
      hold.release();
    }
    const fChecked = f.sent();
    expect((await f.post(fid, rpc("ping"))).status).toBe(200);
    await fChecked;
    await f.burst({ t: "read_cursor.updated", p: f.owner });
    await pointer(fReader, 1, inbox);
    await fReader.cancel();
    const fReplay = stream(await f.get(fid, "0"));
    await pointer(fReplay, 1, inbox);
    await fReplay.cancel();

    const mixedJwt = f.tokenForOneMinute(user);
    const xid = await f.open(mixedJwt);
    await f.subscribe(xid, [inbox], mixedJwt);
    const xReader = stream(await f.get(xid, undefined, mixedJwt));
    f.clock.ms += 61_000;
    f.notify(hiddenFrames[0]);
    f.notify();
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect((await f.post(xid, rpc("ping"))).status).toBe(200);
    await pointer(xReader, 1, inbox);
    await xReader.cancel();

    const remJwt = f.tokenForOneMinute(user);
    const rid = await f.open(remJwt);
    await f.subscribe(rid, [f.feed, inbox], remJwt);
    const rReader = stream(await f.get(rid, undefined, remJwt));
    f.clock.ms += 61_000;
    await f.admin`update public.conversation_members set revoked_at=clock_timestamp() where conversation_id=${f.channel} and participant_id=${f.owner}`;
    f.notify({ t: "membership.changed", c: f.channel, p: f.owner });
    await new Promise((resolve) => setTimeout(resolve, 25));
    const rChecked = f.sent();
    expect((await f.post(rid, rpc("ping"))).status).toBe(200);
    await rChecked;
    await f.burst({ t: "read_cursor.updated", p: f.owner });
    await pointer(rReader, 1, inbox);
    await rReader.cancel();
    const rReplay = stream(await f.get(rid, "0"));
    await pointer(rReplay, 1, inbox);
    await rReplay.cancel();
  }));
