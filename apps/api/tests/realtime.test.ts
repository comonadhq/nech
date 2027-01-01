import { dropTempDatabase } from "../../../packages/db/tests/support/temp-db";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { generateSandboxToken, hashBearerToken } from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  verifyRealtimeAccess,
  type RlsDb,
} from "@nech/db";
import {
  createProcessRuntime,
  createRlsProcessLayer,
  isRecord,
  type NechProcessRuntime,
} from "@nech/runtime";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import postgres from "postgres";
import {
  createApiApp,
  createApiServerFromEnv,
  createAppRouter,
  createBunApiFetchHandler,
  createJoseJwtVerifier,
  createRealtimeBroker,
  listProjectedDoors,
  parseRealtimeAllowedOrigins,
  validateLastEventId,
  type RealtimeBroker,
} from "../src";
import { stackSetting } from "../../../tooling/stack-settings";

const ADMIN_URL = stackSetting("NECH_TEST_ADMIN_DB_URL");
const RUNTIME_URL = stackSetting("NECH_TEST_RUNTIME_DB_URL");
const ISSUER = "http://127.0.0.1:55321/auth/v1";
const AUDIENCE = "authenticated";
const ALLOWED_ORIGIN = "http://localhost:3700";

function readStr(value: unknown, key: string): string | undefined {
  if (!isRecord(value)) return undefined;
  const field = value[key];
  return typeof field === "string" ? field : undefined;
}

interface ParsedSseEvent {
  readonly event: string;
  readonly data: string;
  readonly json: unknown;
}

interface SseStreamCollector {
  readonly events: ParsedSseEvent[];
  readonly comments: string[];
  readonly retries: string[];
  readonly closed: () => boolean;
  readonly waitForEvent: (
    predicate: (evt: ParsedSseEvent) => boolean,
    timeoutMs?: number,
  ) => Promise<ParsedSseEvent>;
  readonly waitForComment: (
    predicate: (comment: string) => boolean,
    timeoutMs?: number,
  ) => Promise<string>;
  readonly waitForRetry: (timeoutMs?: number) => Promise<string>;
  readonly waitForClose: (timeoutMs?: number) => Promise<void>;
  readonly cancel: () => Promise<void>;
}

function collectSseStream(response: Response): SseStreamCollector {
  const body = response.body;
  if (body === null) {
    throw new Error("SSE response had null body");
  }
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const events: ParsedSseEvent[] = [];
  const comments: string[] = [];
  const retries: string[] = [];
  let isClosed = false;
  let buffer = "";

  const processBlock = (block: string): void => {
    const lines = block.split("\n");
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith(":")) {
        comments.push(line.slice(1).trim());
      } else if (line.startsWith("event:")) {
        eventName = line.slice("event:".length).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice("data:".length).trimStart());
      } else if (line.startsWith("retry:")) {
        retries.push(line.slice("retry:".length).trim());
      }
    }
    if (dataLines.length > 0) {
      const data = dataLines.join("\n");
      let json: unknown;
      try {
        json = JSON.parse(data);
      } catch {
        json = undefined;
      }
      events.push({ event: eventName, data, json });
    }
  };

  const pump = (async () => {
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
        buffer = buffer.replace(/\r\n/g, "\n");
        let splitIdx = buffer.indexOf("\n\n");
        while (splitIdx !== -1) {
          const block = buffer.slice(0, splitIdx);
          buffer = buffer.slice(splitIdx + 2);
          if (block.length > 0) {
            processBlock(block);
          }
          splitIdx = buffer.indexOf("\n\n");
        }
      }
      const tail = decoder.decode();
      if (tail.length > 0) {
        buffer += tail.replace(/\r\n/g, "\n");
      }
      if (buffer.trim().length > 0) {
        processBlock(buffer.trim());
      }
    } catch {
      void 0;
    } finally {
      isClosed = true;
    }
  })();

  return {
    events,
    comments,
    retries,
    closed: () => isClosed,
    async waitForEvent(predicate, timeoutMs = 4000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const match = events.find(predicate);
        if (match !== undefined) return match;
        await Bun.sleep(15);
      }
      throw new Error(
        `Timed out waiting for SSE event (saw: ${events.map((e) => `${e.event}:${e.data}`).join(" | ")}, closed=${String(isClosed)})`,
      );
    },
    async waitForComment(predicate, timeoutMs = 3000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const match = comments.find(predicate);
        if (match !== undefined) return match;
        await Bun.sleep(15);
      }
      throw new Error(
        `Timed out waiting for SSE comment (saw: ${comments.join(", ")})`,
      );
    },
    async waitForRetry(timeoutMs = 3000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const first = retries[0];
        if (first !== undefined) return first;
        await Bun.sleep(15);
      }
      throw new Error("Timed out waiting for SSE retry directive");
    },
    async waitForClose(timeoutMs = 4000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (isClosed) return;
        await Bun.sleep(15);
      }
      throw new Error("Timed out waiting for SSE stream close");
    },
    async cancel() {
      try {
        await reader.cancel();
      } catch {
        void 0;
      }
      await pump;
    },
  };
}

describe("apps/api B07 SSE realtime authorization, tickets, broker, CORS, and lifecycle", () => {
  const admin = postgres(ADMIN_URL, { max: 4, prepare: false });
  const wsAId = randomUUID();
  const wsBId = randomUUID();
  const generalAId = randomUUID();
  const privateAId = randomUUID();
  const dmABId = randomUUID();
  const generalBId = randomUUID();

  const aliceUserId = randomUUID();
  const bobUserId = randomUUID();
  const outsiderUserId = randomUUID();
  const alicePartId = randomUUID();
  const bobPartId = randomUUID();
  const outsiderPartId = randomUUID();
  const guestPartId = randomUUID();
  const guestContactId = randomUUID();
  const guestCredId = randomUUID();
  const readAgentPartId = randomUUID();
  const readAgentConnId = randomUUID();
  const readAgentCredId = randomUUID();
  const sendOnlyPartId = randomUUID();
  const sendOnlyConnId = randomUUID();
  const sendOnlyCredId = randomUUID();

  const guestToken = `nech_api_rt_guest_${randomUUID()}`;
  const readAgentToken = `nech_api_rt_read_${randomUUID()}`;
  const sendOnlyToken = `nech_api_rt_send_${randomUUID()}`;

  let rlsDb: RlsDb;
  let runtime: NechProcessRuntime;
  let lookupStore: ReturnType<typeof createPgCredentialLookupStore>;
  let jwtVerifier: ReturnType<typeof createJoseJwtVerifier>;
  let signJwt: (userId: string, expSeconds?: number) => Promise<string>;
  let aliceJwt: string;
  let bobJwt: string;
  let outsiderJwt: string;
  let broker: RealtimeBroker;
  let app: ReturnType<typeof createApiApp>;

  async function issueTicket(
    jwt: string,
    workspaceId: string,
    body?: unknown,
  ): Promise<{
    readonly status: number;
    readonly body: Readonly<Record<string, unknown>>;
  }> {
    const res = await app.fetch(
      new Request("http://localhost/v1/realtime/tickets", {
        method: "POST",
        headers: {
          authorization: `Bearer ${jwt}`,
          "x-nech-workspace-id": workspaceId,
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      }),
    );
    const parsed: unknown = await res.json();
    return {
      status: res.status,
      body: isRecord(parsed) ? parsed : {},
    };
  }

  async function readJsonObject(
    res: Response,
  ): Promise<Readonly<Record<string, unknown>>> {
    const parsed: unknown = await res.json();
    return isRecord(parsed) ? parsed : {};
  }

  beforeAll(async () => {
    const { publicKey, privateKey } = await generateKeyPair("ES256");
    const jwk = await exportJWK(publicKey);
    jwk.kid = "nech-b07-api-es256";
    jwtVerifier = createJoseJwtVerifier({
      mode: "jwks",
      jwks: { keys: [jwk] },
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    signJwt = async (userId: string, expSeconds = 3600) => {
      const nowSec = Math.floor(Date.now() / 1000);
      return new SignJWT({ role: "authenticated" })
        .setProtectedHeader({ alg: "ES256", kid: "nech-b07-api-es256" })
        .setSubject(userId)
        .setIssuer(ISSUER)
        .setAudience(AUDIENCE)
        .setIssuedAt(nowSec)
        .setExpirationTime(nowSec + expSeconds)
        .sign(privateKey);
    };

    aliceJwt = await signJwt(aliceUserId);
    bobJwt = await signJwt(bobUserId);
    outsiderJwt = await signJwt(outsiderUserId);

    rlsDb = createRlsDb({ connectionString: RUNTIME_URL, max: 10 });
    runtime = createProcessRuntime(createRlsProcessLayer(rlsDb));
    lookupStore = createPgCredentialLookupStore(rlsDb);

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsAId}::uuid, ${`rt-api-a-${wsAId.slice(0, 8)}`}, 'RT API A'),
      (${wsBId}::uuid, ${`rt-api-b-${wsBId.slice(0, 8)}`}, 'RT API B')`;
    await admin`update public.usage_limits set max_active_agents = 100 where workspace_id = ${wsAId}::uuid`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${alicePartId}::uuid, ${wsAId}::uuid, 'human', 'owner', ${aliceUserId}::uuid, 'Alice RT'),
      (${bobPartId}::uuid, ${wsAId}::uuid, 'human', 'member', ${bobUserId}::uuid, 'Bob RT'),
      (${guestPartId}::uuid, ${wsAId}::uuid, 'external_contact', 'contact', null, 'Guest RT'),
      (${readAgentPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'ReadAgent RT'),
      (${sendOnlyPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'SendOnly RT'),
      (${outsiderPartId}::uuid, ${wsBId}::uuid, 'human', 'owner', ${outsiderUserId}::uuid, 'Outsider RT')`;
    await admin`insert into public.connections (id, workspace_id, participant_id, provider, transport, status) values
      (${readAgentConnId}::uuid, ${wsAId}::uuid, ${readAgentPartId}::uuid, 'chatgpt', 'mcp', 'active'),
      (${sendOnlyConnId}::uuid, ${wsAId}::uuid, ${sendOnlyPartId}::uuid, 'grok', 'webhook', 'active')`;
    await admin`insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes) values
      (${guestContactId}::uuid, ${wsAId}::uuid, ${guestPartId}::uuid, ${`guest-${guestContactId.slice(0, 8)}@example.test`}, array['messages:read']::text[])`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes) values
      (${guestCredId}::uuid, ${wsAId}::uuid, ${guestPartId}::uuid, null, ${guestContactId}::uuid, 'external-contact', ${hashBearerToken(guestToken)}, array['messages:read']::text[]),
      (${readAgentCredId}::uuid, ${wsAId}::uuid, ${readAgentPartId}::uuid, ${readAgentConnId}::uuid, null, 'machine', ${hashBearerToken(readAgentToken)}, array['messages:read', 'messages:send']::text[]),
      (${sendOnlyCredId}::uuid, ${wsAId}::uuid, ${sendOnlyPartId}::uuid, ${sendOnlyConnId}::uuid, null, 'machine', ${hashBearerToken(sendOnlyToken)}, array['messages:send']::text[])`;
    const dmPairKey =
      alicePartId < bobPartId
        ? `${alicePartId}:${bobPartId}`
        : `${bobPartId}:${alicePartId}`;
    await admin`insert into public.conversations (id, workspace_id, kind, last_sequence, dm_pair_key) values
      (${generalAId}::uuid, ${wsAId}::uuid, 'public_channel', 0, null),
      (${privateAId}::uuid, ${wsAId}::uuid, 'private_channel', 0, null),
      (${dmABId}::uuid, ${wsAId}::uuid, 'dm', 0, ${dmPairKey}),
      (${generalBId}::uuid, ${wsBId}::uuid, 'public_channel', 0, null)`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values
      (${generalAId}::uuid, ${wsAId}::uuid, 'general', 'General', 'Main'),
      (${privateAId}::uuid, ${wsAId}::uuid, 'secret', 'Secret', 'Private'),
      (${generalBId}::uuid, ${wsBId}::uuid, 'general', 'General B', 'Other')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence) values
      (${wsAId}::uuid, ${generalAId}::uuid, ${alicePartId}::uuid, 'owner', 'authorised', 0),
      (${wsAId}::uuid, ${generalAId}::uuid, ${bobPartId}::uuid, 'member', 'authorised', 0),
      (${wsAId}::uuid, ${generalAId}::uuid, ${guestPartId}::uuid, 'guest', 'authorised', 0),
      (${wsAId}::uuid, ${generalAId}::uuid, ${readAgentPartId}::uuid, 'member', 'authorised', 0),
      (${wsAId}::uuid, ${generalAId}::uuid, ${sendOnlyPartId}::uuid, 'member', 'authorised', 0),
      (${wsAId}::uuid, ${privateAId}::uuid, ${alicePartId}::uuid, 'owner', 'authorised', 0),
      (${wsAId}::uuid, ${dmABId}::uuid, ${alicePartId}::uuid, 'member', 'authorised', 0),
      (${wsAId}::uuid, ${dmABId}::uuid, ${bobPartId}::uuid, 'member', 'authorised', 0),
      (${wsBId}::uuid, ${generalBId}::uuid, ${outsiderPartId}::uuid, 'owner', 'authorised', 0)`;

    broker = createRealtimeBroker({
      rlsDb,
      lookupStore,
      directDatabaseUrl: RUNTIME_URL,
      allowedOrigins: [ALLOWED_ORIGIN],
      coalesceMs: 30,
      pingMs: 120,
    });
    const started = await broker.start();
    if (!started.ok) {
      throw new Error(`failed to start broker: ${started.error.reason}`);
    }
    app = createApiApp({
      runtime,
      lookupStore,
      jwtVerifier,
      realtimeBroker: broker,
      realtimeAllowedOrigins: [ALLOWED_ORIGIN],
    });
  });

  afterAll(async () => {
    if (broker !== undefined) await broker.shutdown();
    if (runtime !== undefined) await runtime.dispose();
    if (rlsDb !== undefined) await rlsDb.close();
    await admin.end({ timeout: 5 });
  });

  test("[control:realtime-request-shape] rejects malformed JSON, unknown fields, invalid conversationId, query params, and non-human callers without creating tickets", async () => {
    const beforeCount = await admin<{ count: number }[]>`
      select count(*)::integer as count
        from private.stream_tickets
       where workspace_id = ${wsAId}::uuid
    `;

    const malformed = await app.fetch(
      new Request("http://localhost/v1/realtime/tickets", {
        method: "POST",
        headers: {
          authorization: `Bearer ${aliceJwt}`,
          "x-nech-workspace-id": wsAId,
          "content-type": "application/json",
        },
        body: "{not-json",
      }),
    );
    expect(malformed.status).toBe(400);

    const unreadableBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new Error("aborted body"));
      },
    });
    const unreadable = await app.fetch(
      new Request("http://localhost/v1/realtime/tickets", {
        method: "POST",
        headers: {
          authorization: `Bearer ${aliceJwt}`,
          "x-nech-workspace-id": wsAId,
          "content-type": "application/json",
        },
        body: unreadableBody,
      }),
    );
    expect(unreadable.status).toBe(400);

    const unknownField = await issueTicket(aliceJwt, wsAId, {
      extra: true,
    });
    expect(unknownField.status).toBe(400);

    const badConv = await issueTicket(aliceJwt, wsAId, {
      conversationId: "not-a-uuid",
    });
    expect(badConv.status).toBe(400);

    const dupQuery = await app.fetch(
      new Request(
        `http://localhost/v1/realtime/tickets?conversationId=${generalAId}&conversationId=${privateAId}`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${aliceJwt}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(dupQuery.status).toBe(400);

    const agentAttempt = await issueTicket(readAgentToken, wsAId, {});
    expect(agentAttempt.status).toBe(403);

    const guestAttempt = await issueTicket(guestToken, wsAId, {});
    expect(guestAttempt.status).toBe(403);

    const afterCount = await admin<{ count: number }[]>`
      select count(*)::integer as count
        from private.stream_tickets
       where workspace_id = ${wsAId}::uuid
    `;
    expect(afterCount[0]?.count).toBe(beforeCount[0]?.count);
  });

  test("[control:realtime-ticket-prefix-api] rejects nech_rt_ stream tickets on all non-SSE doors without consuming them", async () => {
    const issued = await issueTicket(aliceJwt, wsAId, {});
    expect(issued.status).toBe(201);
    const ticket = String(issued.body.ticket);
    expect(ticket.startsWith("nech_rt_")).toBe(true);

    const nonSseRequests: readonly Request[] = [
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: {
          authorization: `Bearer ${ticket}`,
          "x-nech-workspace-id": wsAId,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          conversationId: generalAId,
          idempotencyKey: `tkt-msg-${randomUUID()}`,
          blocks: [{ type: "text", text: "Blocked" }],
        }),
      }),
      new Request("http://localhost/v1/workspace-shell", {
        method: "GET",
        headers: {
          authorization: `Bearer ${ticket}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
      new Request("http://localhost/v1/me/workspaces", {
        method: "GET",
        headers: { authorization: `Bearer ${ticket}` },
      }),
      new Request("http://localhost/v1/me/workspaces", {
        method: "POST",
        headers: {
          authorization: `Bearer ${ticket}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ name: "No", slug: "no-ticket" }),
      }),
      new Request("http://localhost/v1/invites/preview", {
        method: "POST",
        headers: {
          authorization: `Bearer ${ticket}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ token: "nech_inv_test" }),
      }),
      new Request("http://localhost/v1/realtime/tickets", {
        method: "POST",
        headers: {
          authorization: `Bearer ${ticket}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
      new Request("http://localhost/trpc/messages.send", {
        method: "POST",
        headers: {
          authorization: `Bearer ${ticket}`,
          "x-nech-workspace-id": wsAId,
          "content-type": "application/json",
        },
        body: JSON.stringify({}),
      }),
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: {
          authorization: `Bearer ${ticket}`,
          "x-nech-workspace-id": wsAId,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/list",
          params: {},
        }),
      }),
    ];

    for (const req of nonSseRequests) {
      const res = await app.fetch(req);
      expect(res.status).toBe(401);
      const text = await res.text();
      expect(text).not.toContain(ticket);
    }

    const abort = new AbortController();
    const sseRes = await app.fetch(
      new Request("http://localhost/v1/realtime/events", {
        method: "GET",
        headers: {
          authorization: `Bearer ${ticket}`,
          "x-nech-workspace-id": wsAId,
        },
        signal: abort.signal,
      }),
    );
    expect(sseRes.status).toBe(200);
    const collector = collectSseStream(sseRes);
    await collector.waitForEvent((e) => e.event === "ready");
    abort.abort();
    await collector.cancel();

    const replay = await app.fetch(
      new Request("http://localhost/v1/realtime/events", {
        method: "GET",
        headers: {
          authorization: `Bearer ${ticket}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    expect(replay.status).toBe(401);
  });

  test("[control:realtime-request-boundary] [control:realtime-raw-jwt-deny] rejects raw human JWT, query tickets, missing workspace header, and unsafe Last-Event-ID without echo", async () => {
    const issued = await issueTicket(aliceJwt, wsAId, {});
    expect(issued.status).toBe(201);
    const ticket = String(issued.body.ticket);

    const rawJwtRes = await app.fetch(
      new Request("http://localhost/v1/realtime/events", {
        method: "GET",
        headers: {
          authorization: `Bearer ${aliceJwt}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    expect(rawJwtRes.status).toBe(401);
    expect(await rawJwtRes.text()).not.toContain(aliceJwt);

    const queryOnlyRes = await app.fetch(
      new Request(`http://localhost/v1/realtime/events?ticket=${ticket}`, {
        method: "GET",
        headers: { "x-nech-workspace-id": wsAId },
      }),
    );
    expect(queryOnlyRes.status).toBe(401);
    expect(await queryOnlyRes.text()).not.toContain(ticket);

    const queryPlusAuthRes = await app.fetch(
      new Request(`http://localhost/v1/realtime/events?ticket=${ticket}`, {
        method: "GET",
        headers: {
          authorization: `Bearer ${ticket}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    expect(queryPlusAuthRes.status).toBe(400);
    expect(await queryPlusAuthRes.text()).not.toContain(ticket);

    const missingWsRes = await app.fetch(
      new Request("http://localhost/v1/realtime/events", {
        method: "GET",
        headers: { authorization: `Bearer ${ticket}` },
      }),
    );
    expect(missingWsRes.status).toBe(401);

    const invalidWsRes = await app.fetch(
      new Request("http://localhost/v1/realtime/events", {
        method: "GET",
        headers: {
          authorization: `Bearer ${ticket}`,
          "x-nech-workspace-id": "not-a-uuid",
        },
      }),
    );
    expect(invalidWsRes.status).toBe(401);

    const invalidConvQueryRes = await app.fetch(
      new Request("http://localhost/v1/realtime/events?conversationId=bad-id", {
        method: "GET",
        headers: {
          authorization: `Bearer ${ticket}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    expect(invalidConvQueryRes.status).toBe(400);

    const dupConvQueryRes = await app.fetch(
      new Request(
        `http://localhost/v1/realtime/events?conversationId=${generalAId}&conversationId=${privateAId}`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${ticket}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(dupConvQueryRes.status).toBe(400);

    const longCursor = `sentinel_cursor_${"x".repeat(120)}`;
    expect(longCursor.length).toBeGreaterThan(128);
    const badCursorRes = await app.fetch(
      new Request("http://localhost/v1/realtime/events", {
        method: "GET",
        headers: {
          authorization: `Bearer ${ticket}`,
          "x-nech-workspace-id": wsAId,
          "last-event-id": longCursor,
        },
      }),
    );
    expect(badCursorRes.status).toBe(400);
    expect(await badCursorRes.text()).not.toContain("sentinel_cursor_");

    const ctrlCursorRes = await app.fetch(
      new Request("http://localhost/v1/realtime/events", {
        method: "GET",
        headers: {
          authorization: `Bearer ${ticket}`,
          "x-nech-workspace-id": wsAId,
          "last-event-id": "ctrl_sentinel_\x7f_bad",
        },
      }),
    );
    expect(ctrlCursorRes.status).toBe(400);
    expect(await ctrlCursorRes.text()).not.toContain("ctrl_sentinel_");

    expect(validateLastEventId("good-cursor-123").ok).toBe(true);
    expect(validateLastEventId("a".repeat(128)).ok).toBe(true);
    expect(validateLastEventId("a".repeat(129)).ok).toBe(false);
    expect(validateLastEventId("line1\r\nevent: spoof").ok).toBe(false);
    expect(validateLastEventId("line1\nline2").ok).toBe(false);

    const abort = new AbortController();
    const validAfterRejects = await app.fetch(
      new Request("http://localhost/v1/realtime/events", {
        method: "GET",
        headers: {
          authorization: `Bearer ${ticket}`,
          "x-nech-workspace-id": wsAId,
          "last-event-id": "cursor-ok-1",
        },
        signal: abort.signal,
      }),
    );
    expect(validAfterRejects.status).toBe(200);
    const collector = collectSseStream(validAfterRejects);
    await collector.waitForEvent((e) => e.event === "ready");
    abort.abort();
    await collector.cancel();
  });

  test("[control:realtime-conversation-binding] enforces foreign workspace, non-member External Contact, immutable ticket filter, and scoped membership revocation", async () => {
    const foreignTicket = await issueTicket(aliceJwt, wsAId, {
      conversationId: generalBId,
    });
    expect(foreignTicket.status).toBe(404);

    const bobPrivateTicket = await issueTicket(bobJwt, wsAId, {
      conversationId: privateAId,
    });
    expect(bobPrivateTicket.status).toBe(404);

    const guestPrivateStream = await app.fetch(
      new Request(
        `http://localhost/v1/realtime/events?conversationId=${privateAId}`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${guestToken}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(guestPrivateStream.status).toBe(403);

    const changedFilterTicket = await issueTicket(aliceJwt, wsAId, {
      conversationId: generalAId,
    });
    expect(changedFilterTicket.status).toBe(201);
    const changedRes = await app.fetch(
      new Request(
        `http://localhost/v1/realtime/events?conversationId=${privateAId}`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${String(changedFilterTicket.body.ticket)}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(changedRes.status).toBe(403);

    const omittedFilterTicket = await issueTicket(aliceJwt, wsAId, {
      conversationId: generalAId,
    });
    expect(omittedFilterTicket.status).toBe(201);
    const headRes = await app.fetch(
      new Request("http://localhost/v1/realtime/events", {
        method: "HEAD",
        headers: {
          authorization: `Bearer ${String(omittedFilterTicket.body.ticket)}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    expect(headRes.status).toBe(405);
    expect(headRes.headers.get("allow")).toBe("GET, OPTIONS");

    const abort = new AbortController();
    const omittedRes = await app.fetch(
      new Request("http://localhost/v1/realtime/events", {
        method: "GET",
        headers: {
          authorization: `Bearer ${String(omittedFilterTicket.body.ticket)}`,
          "x-nech-workspace-id": wsAId,
        },
        signal: abort.signal,
      }),
    );
    expect(omittedRes.status).toBe(200);
    const omittedCol = collectSseStream(omittedRes);
    const readyEvt = await omittedCol.waitForEvent((e) => e.event === "ready");
    expect(readyEvt.json).toMatchObject({ conversationId: generalAId });

    const privateSend = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: {
          authorization: `Bearer ${aliceJwt}`,
          "x-nech-workspace-id": wsAId,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          conversationId: privateAId,
          idempotencyKey: `bind-priv-${randomUUID()}`,
          blocks: [{ type: "text", text: "Private should not cross bind" }],
        }),
      }),
    );
    expect(privateSend.status).toBe(201);

    const generalSend = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: {
          authorization: `Bearer ${aliceJwt}`,
          "x-nech-workspace-id": wsAId,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          conversationId: generalAId,
          idempotencyKey: `bind-gen-${randomUUID()}`,
          blocks: [{ type: "text", text: "General matches bind" }],
        }),
      }),
    );
    expect(generalSend.status).toBe(201);
    const generalMsg = await readJsonObject(generalSend);
    const generalMsgId = readStr(generalMsg, "id");
    expect(generalMsgId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    await omittedCol.waitForEvent(
      (e) =>
        e.event === "message.created" &&
        readStr(e.json, "messageId") === generalMsgId,
    );
    expect(
      omittedCol.events.some(
        (e) => readStr(e.json, "conversationId") === privateAId,
      ),
    ).toBe(false);
    abort.abort();
    await omittedCol.cancel();

    const tempChannelRes = await app.fetch(
      new Request("http://localhost/v1/channels", {
        method: "POST",
        headers: {
          authorization: `Bearer ${aliceJwt}`,
          "x-nech-workspace-id": wsAId,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          slug: `scoped-${randomUUID().slice(0, 6)}`,
          name: "Scoped Revoke Room",
          kind: "private_channel",
          memberParticipantIds: [bobPartId],
        }),
      }),
    );
    expect(tempChannelRes.status).toBe(201);
    const tempChan = await readJsonObject(tempChannelRes);
    const tempChanConvId = String(readStr(tempChan, "conversationId"));

    const preRevokeTicket = await issueTicket(bobJwt, wsAId, {
      conversationId: tempChanConvId,
    });
    expect(preRevokeTicket.status).toBe(201);

    const openScopedTicket = await issueTicket(bobJwt, wsAId, {
      conversationId: tempChanConvId,
    });
    expect(openScopedTicket.status).toBe(201);
    const openScopedRes = await app.fetch(
      new Request(
        `http://localhost/v1/realtime/events?conversationId=${tempChanConvId}`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${String(openScopedTicket.body.ticket)}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(openScopedRes.status).toBe(200);
    const scopedCol = collectSseStream(openScopedRes);
    await scopedCol.waitForEvent((e) => e.event === "ready");

    await admin`
      delete from public.conversation_members
       where workspace_id = ${wsAId}::uuid
         and conversation_id = ${tempChanConvId}::uuid
         and participant_id = ${bobPartId}::uuid
    `;

    const consumedAfterRemoval = await app.fetch(
      new Request(
        `http://localhost/v1/realtime/events?conversationId=${tempChanConvId}`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${String(preRevokeTicket.body.ticket)}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(consumedAfterRemoval.status).toBe(401);

    await scopedCol.waitForEvent((e) => e.event === "revoked");
    await scopedCol.waitForClose();
  });

  test("[control:realtime-scope-api] [control:realtime-cursor-privacy] enforces live per-event RLS across human, machine, External Contact, private channel, DM, and private read cursors", async () => {
    const sendOnlyRes = await app.fetch(
      new Request("http://localhost/v1/realtime/events", {
        method: "GET",
        headers: {
          authorization: `Bearer ${sendOnlyToken}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    expect(sendOnlyRes.status).toBe(403);

    const aliceTicket = await issueTicket(aliceJwt, wsAId, {});
    const bobTicket = await issueTicket(bobJwt, wsAId, {});
    const outsiderTicket = await issueTicket(outsiderJwt, wsBId, {});
    expect(aliceTicket.status).toBe(201);
    expect(bobTicket.status).toBe(201);
    expect(outsiderTicket.status).toBe(201);

    const a0 = new AbortController();
    const a1 = new AbortController();
    const a2 = new AbortController();
    const a3 = new AbortController();
    const a4 = new AbortController();
    const aborts = [a0, a1, a2, a3, a4];
    const [aliceRes, bobRes, guestRes, agentRes, outsiderRes] =
      await Promise.all([
        app.fetch(
          new Request("http://localhost/v1/realtime/events", {
            method: "GET",
            headers: {
              authorization: `Bearer ${String(aliceTicket.body.ticket)}`,
              "x-nech-workspace-id": wsAId,
            },
            signal: a0.signal,
          }),
        ),
        app.fetch(
          new Request("http://localhost/v1/realtime/events", {
            method: "GET",
            headers: {
              authorization: `Bearer ${String(bobTicket.body.ticket)}`,
              "x-nech-workspace-id": wsAId,
            },
            signal: a1.signal,
          }),
        ),
        app.fetch(
          new Request("http://localhost/v1/realtime/events", {
            method: "GET",
            headers: {
              authorization: `Bearer ${guestToken}`,
              "x-nech-workspace-id": wsAId,
            },
            signal: a2.signal,
          }),
        ),
        app.fetch(
          new Request("http://localhost/v1/realtime/events", {
            method: "GET",
            headers: {
              authorization: `Bearer ${readAgentToken}`,
              "x-nech-workspace-id": wsAId,
            },
            signal: a3.signal,
          }),
        ),
        app.fetch(
          new Request("http://localhost/v1/realtime/events", {
            method: "GET",
            headers: {
              authorization: `Bearer ${String(outsiderTicket.body.ticket)}`,
              "x-nech-workspace-id": wsBId,
            },
            signal: a4.signal,
          }),
        ),
      ]);

    const aliceCol = collectSseStream(aliceRes);
    const bobCol = collectSseStream(bobRes);
    const guestCol = collectSseStream(guestRes);
    const agentCol = collectSseStream(agentRes);
    const outsiderCol = collectSseStream(outsiderRes);

    try {
      await Promise.all([
        aliceCol.waitForEvent((e) => e.event === "ready"),
        bobCol.waitForEvent((e) => e.event === "ready"),
        guestCol.waitForEvent((e) => e.event === "ready"),
        agentCol.waitForEvent((e) => e.event === "ready"),
        outsiderCol.waitForEvent((e) => e.event === "ready"),
      ]);

      const secretSentinel = `SECRET_BODY_SENTINEL_${randomUUID()}`;
      const privRes = await app.fetch(
        new Request("http://localhost/v1/messages", {
          method: "POST",
          headers: {
            authorization: `Bearer ${aliceJwt}`,
            "x-nech-workspace-id": wsAId,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            conversationId: privateAId,
            idempotencyKey: `scope-priv-${randomUUID()}`,
            blocks: [{ type: "text", text: secretSentinel }],
          }),
        }),
      );
      expect(privRes.status).toBe(201);
      const privMsgId = readStr(await readJsonObject(privRes), "id");

      const dmRes = await app.fetch(
        new Request("http://localhost/v1/messages", {
          method: "POST",
          headers: {
            authorization: `Bearer ${aliceJwt}`,
            "x-nech-workspace-id": wsAId,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            conversationId: dmABId,
            idempotencyKey: `scope-dm-${randomUUID()}`,
            blocks: [{ type: "text", text: `DM_BODY_${secretSentinel}` }],
          }),
        }),
      );
      expect(dmRes.status).toBe(201);
      const dmMsgId = readStr(await readJsonObject(dmRes), "id");

      const genRes = await app.fetch(
        new Request("http://localhost/v1/messages", {
          method: "POST",
          headers: {
            authorization: `Bearer ${aliceJwt}`,
            "x-nech-workspace-id": wsAId,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            conversationId: generalAId,
            idempotencyKey: `scope-gen-${randomUUID()}`,
            blocks: [{ type: "text", text: `GEN_BODY_${secretSentinel}` }],
          }),
        }),
      );
      expect(genRes.status).toBe(201);
      const genMsgObj = await readJsonObject(genRes);
      const genMsgId = readStr(genMsgObj, "id");
      const genMsgSeq = readStr(genMsgObj, "sequence");

      const markReadRes = await app.fetch(
        new Request("http://localhost/v1/conversations/read", {
          method: "POST",
          headers: {
            authorization: `Bearer ${bobJwt}`,
            "x-nech-workspace-id": wsAId,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            conversationId: generalAId,
            lastReadSequence: genMsgSeq,
          }),
        }),
      );
      expect(markReadRes.status).toBe(200);

      await Promise.all([
        aliceCol.waitForEvent(
          (e) =>
            e.event === "message.created" &&
            readStr(e.json, "messageId") === privMsgId,
        ),
        aliceCol.waitForEvent(
          (e) =>
            e.event === "message.created" &&
            readStr(e.json, "messageId") === genMsgId,
        ),
        bobCol.waitForEvent(
          (e) =>
            e.event === "message.created" &&
            readStr(e.json, "messageId") === dmMsgId,
        ),
        bobCol.waitForEvent(
          (e) =>
            e.event === "read_cursor.updated" &&
            readStr(e.json, "conversationId") === generalAId,
        ),
        guestCol.waitForEvent(
          (e) =>
            e.event === "message.created" &&
            readStr(e.json, "messageId") === genMsgId,
        ),
        agentCol.waitForEvent(
          (e) =>
            e.event === "message.created" &&
            readStr(e.json, "messageId") === genMsgId,
        ),
      ]);

      await Bun.sleep(100);

      for (const col of [bobCol, guestCol, agentCol, outsiderCol]) {
        expect(
          col.events.some(
            (e) => readStr(e.json, "conversationId") === privateAId,
          ),
        ).toBe(false);
      }
      for (const col of [guestCol, agentCol, outsiderCol]) {
        expect(
          col.events.some((e) => readStr(e.json, "conversationId") === dmABId),
        ).toBe(false);
      }
      expect(
        outsiderCol.events.filter(
          (e) => e.event !== "ready" && e.event !== "resync",
        ),
      ).toHaveLength(0);

      for (const col of [aliceCol, guestCol, agentCol, outsiderCol]) {
        expect(col.events.some((e) => e.event === "read_cursor.updated")).toBe(
          false,
        );
      }
      const bobCursorEvt = bobCol.events.find(
        (e) => e.event === "read_cursor.updated",
      );
      expect(bobCursorEvt?.json).toEqual({
        workspaceId: wsAId,
        conversationId: generalAId,
        participantId: bobPartId,
      });

      for (const col of [aliceCol, bobCol, guestCol, agentCol, outsiderCol]) {
        for (const evt of col.events) {
          expect(evt.data).not.toContain(secretSentinel);
        }
      }
    } finally {
      for (const a of aborts) a.abort();
      await Promise.all([
        aliceCol.cancel(),
        bobCol.cancel(),
        guestCol.cancel(),
        agentCol.cancel(),
        outsiderCol.cancel(),
      ]);
    }
  });

  test("[control:realtime-connect-race] subscribes before initial verify to buffer mid-open commits and fails closed on DB error", async () => {
    const initialVerifyReached = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    let verifyCalls = 0;
    let failNextVerify = false;

    const raceBroker = createRealtimeBroker({
      rlsDb,
      lookupStore,
      allowedOrigins: [ALLOWED_ORIGIN],
      coalesceMs: 15,
      verifyAccess: async (db, principal, convIds, objectIds) => {
        verifyCalls += 1;
        if (verifyCalls === 1) {
          initialVerifyReached.resolve();
          await gate.promise;
        }
        if (failNextVerify) {
          return {
            ok: false,
            error: { _tag: "StorageUnavailable", reason: "simulated DB error" },
          };
        }
        return verifyRealtimeAccess(db, principal, convIds, objectIds);
      },
    });
    raceBroker.setListenerReadyForTest(true);

    try {
      const abort = new AbortController();
      const openPromise = raceBroker.handleStreamRequest(
        new Request("http://localhost/v1/realtime/events", {
          method: "GET",
          headers: {
            authorization: `Bearer ${readAgentToken}`,
            "x-nech-workspace-id": wsAId,
          },
          signal: abort.signal,
        }),
      );

      await initialVerifyReached.promise;
      const bufferedMsgId = randomUUID();
      raceBroker.injectNotification(
        JSON.stringify({
          t: "message.created",
          w: wsAId,
          c: generalAId,
          m: bufferedMsgId,
          s: "99",
        }),
      );
      gate.resolve();

      const res = await openPromise;
      expect(res.status).toBe(200);
      const col = collectSseStream(res);
      await col.waitForEvent((e) => e.event === "ready");
      await col.waitForEvent((e) => e.event === "resync");
      await col.waitForEvent(
        (e) =>
          e.event === "message.created" &&
          readStr(e.json, "messageId") === bufferedMsgId,
      );

      failNextVerify = true;
      const blockedMsgId = randomUUID();
      raceBroker.injectNotification(
        JSON.stringify({
          t: "message.created",
          w: wsAId,
          c: generalAId,
          m: blockedMsgId,
          s: "100",
        }),
      );
      await col.waitForClose();
      expect(
        col.events.some((e) => readStr(e.json, "messageId") === blockedMsgId),
      ).toBe(false);
      abort.abort();
      await col.cancel();
    } finally {
      await raceBroker.shutdown();
    }

    const abortRecheckEntered = Promise.withResolvers<void>();
    const abortRecheckGate = Promise.withResolvers<void>();
    let abortVerifyCalls = 0;
    const abortBroker = createRealtimeBroker({
      rlsDb,
      lookupStore,
      allowedOrigins: [ALLOWED_ORIGIN],
      verifyAccess: async (db, principal, convIds, objectIds) => {
        abortVerifyCalls += 1;
        if (abortVerifyCalls === 1) {
          abortBroker.injectNotification(
            JSON.stringify({
              t: "auth.participant",
              w: wsAId,
              p: readAgentPartId,
            }),
          );
        } else if (abortVerifyCalls === 2) {
          abortRecheckEntered.resolve();
          await abortRecheckGate.promise;
        }
        return verifyRealtimeAccess(db, principal, convIds, objectIds);
      },
    });
    abortBroker.setListenerReadyForTest(true);
    try {
      const reqAbort = new AbortController();
      const openPromise = abortBroker.handleStreamRequest(
        new Request("http://localhost/v1/realtime/events", {
          method: "GET",
          headers: {
            authorization: `Bearer ${readAgentToken}`,
            "x-nech-workspace-id": wsAId,
          },
          signal: reqAbort.signal,
        }),
      );
      await abortRecheckEntered.promise;
      reqAbort.abort();
      abortRecheckGate.resolve();
      const abortedRes = await openPromise;
      expect(abortedRes.status).toBe(503);
      expect(abortBroker.getStats().activeStreams).toBe(0);
    } finally {
      abortRecheckGate.resolve();
      await abortBroker.shutdown();
    }

    const shutdownRecheckEntered = Promise.withResolvers<void>();
    const shutdownRecheckGate = Promise.withResolvers<void>();
    let shutdownVerifyCalls = 0;
    const shutdownBroker = createRealtimeBroker({
      rlsDb,
      lookupStore,
      allowedOrigins: [ALLOWED_ORIGIN],
      verifyAccess: async (db, principal, convIds, objectIds) => {
        shutdownVerifyCalls += 1;
        if (shutdownVerifyCalls === 1) {
          shutdownBroker.injectNotification(
            JSON.stringify({
              t: "auth.participant",
              w: wsAId,
              p: readAgentPartId,
            }),
          );
        } else if (shutdownVerifyCalls === 2) {
          shutdownRecheckEntered.resolve();
          await shutdownRecheckGate.promise;
        }
        return verifyRealtimeAccess(db, principal, convIds, objectIds);
      },
    });
    shutdownBroker.setListenerReadyForTest(true);
    try {
      const openPromise = shutdownBroker.handleStreamRequest(
        new Request("http://localhost/v1/realtime/events", {
          method: "GET",
          headers: {
            authorization: `Bearer ${readAgentToken}`,
            "x-nech-workspace-id": wsAId,
          },
        }),
      );
      await shutdownRecheckEntered.promise;
      await shutdownBroker.shutdown();
      shutdownRecheckGate.resolve();
      const resAfterShutdown = await openPromise;
      expect(resAfterShutdown.status).toBe(503);
      expect(shutdownBroker.getStats().activeStreams).toBe(0);
    } finally {
      shutdownRecheckGate.resolve();
      await shutdownBroker.shutdown();
    }

    let fakeNowMs = Date.now();
    const expBroker = createRealtimeBroker({
      rlsDb,
      lookupStore,
      allowedOrigins: [ALLOWED_ORIGIN],
      maxStreamLifetimeMs: 100,
      now: () => new Date(fakeNowMs),
      verifyAccess: async (db, principal, convIds, objectIds) => {
        fakeNowMs += 500;
        return verifyRealtimeAccess(db, principal, convIds, objectIds);
      },
    });
    expBroker.setListenerReadyForTest(true);
    try {
      const expRes = await expBroker.handleStreamRequest(
        new Request("http://localhost/v1/realtime/events", {
          method: "GET",
          headers: {
            authorization: `Bearer ${readAgentToken}`,
            "x-nech-workspace-id": wsAId,
          },
        }),
      );
      expect(expRes.status).toBe(401);
      expect(expBroker.getStats().activeStreams).toBe(0);
    } finally {
      await expBroker.shutdown();
    }
  });

  test("[control:realtime-admin-revoke] [control:realtime-expiry-heartbeat] [control:realtime-max-lifetime] cuts off on SQL revocation, heartbeat credential expiry, and min(15m, jwt_exp)", async () => {
    const revPartId = randomUUID();
    const revConnId = randomUUID();
    const revCredId = randomUUID();
    const revToken = `nech_rev_agent_${randomUUID()}`;
    const contactPartId = randomUUID();
    const contactRowId = randomUUID();
    const contactCredId = randomUUID();
    const contactToken = `nech_rev_contact_${randomUUID()}`;
    const expPartId = randomUUID();
    const expConnId = randomUUID();
    const expCredId = randomUUID();
    const expToken = `nech_exp_agent_${randomUUID()}`;

    await admin`insert into public.participants (id, workspace_id, kind, role, display_name) values
      (${revPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', 'RevAgent'),
      (${contactPartId}::uuid, ${wsAId}::uuid, 'external_contact', 'contact', 'RevContact'),
      (${expPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', 'ExpAgent')`;
    await admin`insert into public.connections (id, workspace_id, participant_id, provider, transport, status) values
      (${revConnId}::uuid, ${wsAId}::uuid, ${revPartId}::uuid, 'chatgpt', 'mcp', 'active'),
      (${expConnId}::uuid, ${wsAId}::uuid, ${expPartId}::uuid, 'grok', 'webhook', 'active')`;
    await admin`insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes) values
      (${contactRowId}::uuid, ${wsAId}::uuid, ${contactPartId}::uuid, ${`rev-${contactRowId.slice(0, 8)}@example.test`}, array['messages:read']::text[])`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes, expires_at) values
      (${revCredId}::uuid, ${wsAId}::uuid, ${revPartId}::uuid, ${revConnId}::uuid, null, 'machine', ${hashBearerToken(revToken)}, array['messages:read']::text[], null),
      (${contactCredId}::uuid, ${wsAId}::uuid, ${contactPartId}::uuid, null, ${contactRowId}::uuid, 'external-contact', ${hashBearerToken(contactToken)}, array['messages:read']::text[], null),
      (${expCredId}::uuid, ${wsAId}::uuid, ${expPartId}::uuid, ${expConnId}::uuid, null, 'machine', ${hashBearerToken(expToken)}, array['messages:read']::text[], clock_timestamp() + interval '500 milliseconds')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence) values
      (${wsAId}::uuid, ${generalAId}::uuid, ${revPartId}::uuid, 'member', 'authorised', 0),
      (${wsAId}::uuid, ${generalAId}::uuid, ${contactPartId}::uuid, 'guest', 'authorised', 0),
      (${wsAId}::uuid, ${generalAId}::uuid, ${expPartId}::uuid, 'member', 'authorised', 0)`;

    const revRes = await app.fetch(
      new Request("http://localhost/v1/realtime/events", {
        method: "GET",
        headers: {
          authorization: `Bearer ${revToken}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    expect(revRes.status).toBe(200);
    const revCol = collectSseStream(revRes);
    await revCol.waitForEvent((e) => e.event === "ready");

    const contactRes = await app.fetch(
      new Request("http://localhost/v1/realtime/events", {
        method: "GET",
        headers: {
          authorization: `Bearer ${contactToken}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    expect(contactRes.status).toBe(200);
    const contactCol = collectSseStream(contactRes);
    await contactCol.waitForEvent((e) => e.event === "ready");

    await admin`update public.connections set status = 'revoked', revoked_at = clock_timestamp() where id = ${revConnId}::uuid`;
    await revCol.waitForEvent((e) => e.event === "revoked");
    await revCol.waitForClose();
    const revIndex = revCol.events.findIndex((e) => e.event === "revoked");
    expect(revCol.events.slice(revIndex + 1)).toHaveLength(0);

    await admin`update public.contacts set scopes = array[]::text[] where id = ${contactRowId}::uuid`;
    await contactCol.waitForEvent((e) => e.event === "revoked");
    await contactCol.waitForClose();
    const contactRevIndex = contactCol.events.findIndex(
      (e) => e.event === "revoked",
    );
    expect(contactCol.events.slice(contactRevIndex + 1)).toHaveLength(0);

    const fastBroker = createRealtimeBroker({
      rlsDb,
      lookupStore,
      allowedOrigins: [ALLOWED_ORIGIN],
      coalesceMs: 15,
      heartbeatMs: 80,
      maxStreamLifetimeMs: 10_000,
    });
    fastBroker.setListenerReadyForTest(true);
    try {
      const expRes = await fastBroker.handleStreamRequest(
        new Request("http://localhost/v1/realtime/events", {
          method: "GET",
          headers: {
            authorization: `Bearer ${expToken}`,
            "x-nech-workspace-id": wsAId,
          },
        }),
      );
      expect(expRes.status).toBe(200);
      const expCol = collectSseStream(expRes);
      await expCol.waitForEvent((e) => e.event === "ready");
      await expCol.waitForEvent((e) => e.event === "revoked", 2500);
      await expCol.waitForClose();

      const shortJwt = await signJwt(aliceUserId, 2);
      const shortTicketRes = await issueTicket(shortJwt, wsAId, {});
      expect(shortTicketRes.status).toBe(201);
      const shortStreamExp = Date.parse(
        String(shortTicketRes.body.streamExpiresAt),
      );
      expect(shortStreamExp).toBeLessThanOrEqual(Date.now() + 3500);

      const lifetimeRes = await fastBroker.handleStreamRequest(
        new Request("http://localhost/v1/realtime/events", {
          method: "GET",
          headers: {
            authorization: `Bearer ${String(shortTicketRes.body.ticket)}`,
            "x-nech-workspace-id": wsAId,
          },
        }),
      );
      expect(lifetimeRes.status).toBe(200);
      const lifeCol = collectSseStream(lifetimeRes);
      await lifeCol.waitForEvent((e) => e.event === "ready");
      const retryVal = await lifeCol.waitForRetry(3500);
      expect(retryVal).toBe("1000");
      await lifeCol.waitForClose();

      const truncPartId = randomUUID();
      const truncConnId = randomUUID();
      const truncCredId = randomUUID();
      const truncToken = `nech_trunc_agent_${randomUUID()}`;
      await admin`insert into public.participants (id, workspace_id, kind, role, display_name) values
        (${truncPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', 'TruncAgent')`;
      await admin`insert into public.connections (id, workspace_id, participant_id, provider, transport, status) values
        (${truncConnId}::uuid, ${wsAId}::uuid, ${truncPartId}::uuid, 'chatgpt', 'mcp', 'active')`;
      await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values
        (${truncCredId}::uuid, ${wsAId}::uuid, ${truncPartId}::uuid, ${truncConnId}::uuid, 'machine', ${hashBearerToken(truncToken)}, array['messages:read']::text[])`;

      const truncRes = await fastBroker.handleStreamRequest(
        new Request("http://localhost/v1/realtime/events", {
          method: "GET",
          headers: {
            authorization: `Bearer ${truncToken}`,
            "x-nech-workspace-id": wsAId,
          },
        }),
      );
      expect(truncRes.status).toBe(200);
      const truncCol = collectSseStream(truncRes);
      await truncCol.waitForEvent((e) => e.event === "ready");
      await admin`update private.credentials set revoked_at = clock_timestamp() where id = ${truncCredId}::uuid`;
      fastBroker.injectNotification(JSON.stringify({ t: "revoke_all" }));
      await truncCol.waitForEvent((e) => e.event === "revoked");
      await truncCol.waitForClose();
    } finally {
      await fastBroker.shutdown();
    }

    const racePartId = randomUUID();
    const raceConnId = randomUUID();
    const raceCredId = randomUUID();
    const raceToken = `nech_race_agent_${randomUUID()}`;
    await admin`insert into public.participants (id, workspace_id, kind, role, display_name) values
      (${racePartId}::uuid, ${wsAId}::uuid, 'agent', 'member', 'RaceAgent')`;
    await admin`insert into public.connections (id, workspace_id, participant_id, provider, transport, status) values
      (${raceConnId}::uuid, ${wsAId}::uuid, ${racePartId}::uuid, 'chatgpt', 'mcp', 'active')`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values
      (${raceCredId}::uuid, ${wsAId}::uuid, ${racePartId}::uuid, ${raceConnId}::uuid, 'machine', ${hashBearerToken(raceToken)}, array['messages:read']::text[])`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsAId}::uuid, ${generalAId}::uuid, ${racePartId}::uuid, 'member')`;

    let raceVerifyCount = 0;
    const flushVerifyEntered = Promise.withResolvers<void>();
    const releaseStaleVerify = Promise.withResolvers<void>();
    const raceBroker = createRealtimeBroker({
      rlsDb,
      lookupStore,
      allowedOrigins: [ALLOWED_ORIGIN],
      coalesceMs: 1,
      verifyAccess: async (db, principal, convIds, objectIds) => {
        raceVerifyCount += 1;
        const callNo = raceVerifyCount;
        const result = await verifyRealtimeAccess(
          db,
          principal,
          convIds,
          objectIds,
        );
        if (callNo === 2) {
          flushVerifyEntered.resolve();
          await releaseStaleVerify.promise;
        }
        return result;
      },
    });
    raceBroker.setListenerReadyForTest(true);
    try {
      const raceRes = await raceBroker.handleStreamRequest(
        new Request("http://localhost/v1/realtime/events", {
          method: "GET",
          headers: {
            authorization: `Bearer ${raceToken}`,
            "x-nech-workspace-id": wsAId,
          },
        }),
      );
      expect(raceRes.status).toBe(200);
      const raceCol = collectSseStream(raceRes);
      await raceCol.waitForEvent((e) => e.event === "ready");

      const leakMsgId = randomUUID();
      raceBroker.injectNotification(
        JSON.stringify({
          t: "message.created",
          w: wsAId,
          c: generalAId,
          m: leakMsgId,
          s: "999",
        }),
      );
      await flushVerifyEntered.promise;

      await admin`update public.participants set revoked_at = clock_timestamp() where id = ${racePartId}::uuid`;
      raceBroker.injectNotification(
        JSON.stringify({
          t: "auth.participant",
          w: wsAId,
          p: racePartId,
        }),
      );
      releaseStaleVerify.resolve();

      await raceCol.waitForEvent((e) => e.event === "revoked");
      await raceCol.waitForClose();
      expect(raceCol.events.some((e) => e.event === "message.created")).toBe(
        false,
      );
    } finally {
      releaseStaleVerify.resolve();
      await raceBroker.shutdown();
    }

    const memPartId = randomUUID();
    const memConnId = randomUUID();
    const memCredId = randomUUID();
    const memToken = `nech_mem_race_${randomUUID()}`;
    await admin`insert into public.participants (id, workspace_id, kind, role, display_name) values
      (${memPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', 'MemRaceAgent')`;
    await admin`insert into public.connections (id, workspace_id, participant_id, provider, transport, status) values
      (${memConnId}::uuid, ${wsAId}::uuid, ${memPartId}::uuid, 'chatgpt', 'mcp', 'active')`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values
      (${memCredId}::uuid, ${wsAId}::uuid, ${memPartId}::uuid, ${memConnId}::uuid, 'machine', ${hashBearerToken(memToken)}, array['messages:read']::text[])`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsAId}::uuid, ${generalAId}::uuid, ${memPartId}::uuid, 'member')`;

    let memVerifyCount = 0;
    const memVerifyEntered = Promise.withResolvers<void>();
    const memReleaseVerify = Promise.withResolvers<void>();
    const memBroker = createRealtimeBroker({
      rlsDb,
      lookupStore,
      allowedOrigins: [ALLOWED_ORIGIN],
      coalesceMs: 1,
      verifyAccess: async (db, principal, convIds, objectIds) => {
        memVerifyCount += 1;
        const callNo = memVerifyCount;
        const result = await verifyRealtimeAccess(
          db,
          principal,
          convIds,
          objectIds,
        );
        if (callNo === 2) {
          memVerifyEntered.resolve();
          await memReleaseVerify.promise;
        }
        return result;
      },
    });
    memBroker.setListenerReadyForTest(true);
    const memAbort = new AbortController();
    try {
      const memRes = await memBroker.handleStreamRequest(
        new Request("http://localhost/v1/realtime/events", {
          method: "GET",
          headers: {
            authorization: `Bearer ${memToken}`,
            "x-nech-workspace-id": wsAId,
          },
          signal: memAbort.signal,
        }),
      );
      expect(memRes.status).toBe(200);
      const memCol = collectSseStream(memRes);
      await memCol.waitForEvent((e) => e.event === "ready");
      memBroker.injectNotification(
        JSON.stringify({
          t: "message.created",
          w: wsAId,
          c: generalAId,
          m: randomUUID(),
          s: "1001",
        }),
      );
      await memVerifyEntered.promise;
      await admin`update public.conversation_members set revoked_at = clock_timestamp() where workspace_id = ${wsAId}::uuid and conversation_id = ${generalAId}::uuid and participant_id = ${memPartId}::uuid`;
      memBroker.injectNotification(
        JSON.stringify({
          t: "membership.changed",
          w: wsAId,
          c: generalAId,
          p: memPartId,
        }),
      );
      memReleaseVerify.resolve();
      await memCol.waitForEvent(
        (e) =>
          e.event === "resync" &&
          readStr(e.json, "reason") === "membership_changed",
      );
      expect(memCol.events.some((e) => e.event === "message.created")).toBe(
        false,
      );
      memAbort.abort();
      await memCol.cancel();
    } finally {
      memReleaseVerify.resolve();
      await memBroker.shutdown();
    }

    const bpMemPartId = randomUUID();
    const bpMemConnId = randomUUID();
    const bpMemCredId = randomUUID();
    const bpMemToken = `nech_bp_mem_${randomUUID()}`;
    const bpRevPartId = randomUUID();
    const bpRevConnId = randomUUID();
    const bpRevCredId = randomUUID();
    const bpRevToken = `nech_bp_rev_${randomUUID()}`;
    await admin`insert into public.participants (id, workspace_id, kind, role, display_name) values
      (${bpMemPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', 'BpMemAgent'),
      (${bpRevPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', 'BpRevAgent')`;
    await admin`insert into public.connections (id, workspace_id, participant_id, provider, transport, status) values
      (${bpMemConnId}::uuid, ${wsAId}::uuid, ${bpMemPartId}::uuid, 'chatgpt', 'mcp', 'active'),
      (${bpRevConnId}::uuid, ${wsAId}::uuid, ${bpRevPartId}::uuid, 'chatgpt', 'mcp', 'active')`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values
      (${bpMemCredId}::uuid, ${wsAId}::uuid, ${bpMemPartId}::uuid, ${bpMemConnId}::uuid, 'machine', ${hashBearerToken(bpMemToken)}, array['messages:read']::text[]),
      (${bpRevCredId}::uuid, ${wsAId}::uuid, ${bpRevPartId}::uuid, ${bpRevConnId}::uuid, 'machine', ${hashBearerToken(bpRevToken)}, array['messages:read']::text[])`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsAId}::uuid, ${generalAId}::uuid, ${bpMemPartId}::uuid, 'member'),
      (${wsAId}::uuid, ${generalAId}::uuid, ${bpRevPartId}::uuid, 'member')`;

    const bpBroker = createRealtimeBroker({
      rlsDb,
      lookupStore,
      allowedOrigins: [ALLOWED_ORIGIN],
      coalesceMs: 10,
      stallTimeoutMs: 5000,
    });
    bpBroker.setListenerReadyForTest(true);
    const bpMemAbort = new AbortController();
    try {
      const bpMemRes = await bpBroker.handleStreamRequest(
        new Request("http://localhost/v1/realtime/events", {
          method: "GET",
          headers: {
            authorization: `Bearer ${bpMemToken}`,
            "x-nech-workspace-id": wsAId,
          },
          signal: bpMemAbort.signal,
        }),
      );
      expect(bpMemRes.status).toBe(200);
      const bpRevRes = await bpBroker.handleStreamRequest(
        new Request("http://localhost/v1/realtime/events", {
          method: "GET",
          headers: {
            authorization: `Bearer ${bpRevToken}`,
            "x-nech-workspace-id": wsAId,
          },
        }),
      );
      expect(bpRevRes.status).toBe(200);

      for (let i = 0; i < 5; i += 1) {
        bpBroker.injectNotification(
          JSON.stringify({
            t: "message.created",
            w: wsAId,
            c: generalAId,
            m: randomUUID(),
            s: String(2000 + i),
          }),
        );
      }
      await Bun.sleep(60);

      await admin`update public.conversation_members set revoked_at = clock_timestamp() where workspace_id = ${wsAId}::uuid and conversation_id = ${generalAId}::uuid and participant_id = ${bpMemPartId}::uuid`;
      bpBroker.injectNotification(
        JSON.stringify({
          t: "membership.changed",
          w: wsAId,
          c: generalAId,
          p: bpMemPartId,
        }),
      );
      await Bun.sleep(60);

      const bpMemCol = collectSseStream(bpMemRes);
      await bpMemCol.waitForEvent(
        (e) =>
          e.event === "resync" &&
          readStr(e.json, "reason") === "membership_changed",
      );
      expect(
        bpMemCol.events.filter((e) => e.event === "message.created"),
      ).toHaveLength(0);
      bpMemAbort.abort();
      await bpMemCol.cancel();

      await admin`update public.participants set revoked_at = clock_timestamp() where id = ${bpRevPartId}::uuid`;
      bpBroker.injectNotification(
        JSON.stringify({
          t: "auth.participant",
          w: wsAId,
          p: bpRevPartId,
        }),
      );
      const bpRevCol = collectSseStream(bpRevRes);
      await bpRevCol.waitForEvent((e) => e.event === "revoked");
      await bpRevCol.waitForClose();
      expect(
        bpRevCol.events.filter((e) => e.event === "message.created"),
      ).toHaveLength(0);
    } finally {
      bpMemAbort.abort();
      await bpBroker.shutdown();
    }

    const credRevPartId = randomUUID();
    const credRevConnId = randomUUID();
    const credRevId = randomUUID();
    const credRevToken = `nech_cred_rev_${randomUUID()}`;
    const credScopePartId = randomUUID();
    const credScopeConnId = randomUUID();
    const credScopeId = randomUUID();
    const credScopeToken = `nech_cred_scope_${randomUUID()}`;
    const contactRevPartId = randomUUID();
    const contactRevRowId = randomUUID();
    const contactRevCredId = randomUUID();
    const contactRevToken = `nech_contact_rev_${randomUUID()}`;
    const partRevId = randomUUID();
    const partRevConnId = randomUUID();
    const partRevCredId = randomUUID();
    const partRevToken = `nech_part_rev_${randomUUID()}`;

    await admin`insert into public.participants (id, workspace_id, kind, role, display_name) values
      (${credRevPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', 'CredRev'),
      (${credScopePartId}::uuid, ${wsAId}::uuid, 'agent', 'member', 'CredScope'),
      (${contactRevPartId}::uuid, ${wsAId}::uuid, 'external_contact', 'contact', 'ContactRev'),
      (${partRevId}::uuid, ${wsAId}::uuid, 'agent', 'member', 'PartRev')`;
    await admin`insert into public.connections (id, workspace_id, participant_id, provider, transport, status) values
      (${credRevConnId}::uuid, ${wsAId}::uuid, ${credRevPartId}::uuid, 'chatgpt', 'mcp', 'active'),
      (${credScopeConnId}::uuid, ${wsAId}::uuid, ${credScopePartId}::uuid, 'chatgpt', 'mcp', 'active'),
      (${partRevConnId}::uuid, ${wsAId}::uuid, ${partRevId}::uuid, 'chatgpt', 'mcp', 'active')`;
    await admin`insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes) values
      (${contactRevRowId}::uuid, ${wsAId}::uuid, ${contactRevPartId}::uuid, ${`crev-${contactRevRowId.slice(0, 8)}@example.test`}, array['messages:read']::text[])`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes) values
      (${credRevId}::uuid, ${wsAId}::uuid, ${credRevPartId}::uuid, ${credRevConnId}::uuid, null, 'machine', ${hashBearerToken(credRevToken)}, array['messages:read']::text[]),
      (${credScopeId}::uuid, ${wsAId}::uuid, ${credScopePartId}::uuid, ${credScopeConnId}::uuid, null, 'machine', ${hashBearerToken(credScopeToken)}, array['messages:read']::text[]),
      (${contactRevCredId}::uuid, ${wsAId}::uuid, ${contactRevPartId}::uuid, null, ${contactRevRowId}::uuid, 'external-contact', ${hashBearerToken(contactRevToken)}, array['messages:read']::text[]),
      (${partRevCredId}::uuid, ${wsAId}::uuid, ${partRevId}::uuid, ${partRevConnId}::uuid, null, 'machine', ${hashBearerToken(partRevToken)}, array['messages:read']::text[])`;

    const openLive = async (token: string): Promise<SseStreamCollector> => {
      const res = await app.fetch(
        new Request("http://localhost/v1/realtime/events", {
          method: "GET",
          headers: {
            authorization: `Bearer ${token}`,
            "x-nech-workspace-id": wsAId,
          },
        }),
      );
      expect(res.status).toBe(200);
      const col = collectSseStream(res);
      await col.waitForEvent((e) => e.event === "ready");
      return col;
    };

    const [credRevCol, credScopeCol, contactRevCol, partRevCol] =
      await Promise.all([
        openLive(credRevToken),
        openLive(credScopeToken),
        openLive(contactRevToken),
        openLive(partRevToken),
      ]);

    await admin`update private.credentials set revoked_at = clock_timestamp() where id = ${credRevId}::uuid`;
    await credRevCol.waitForEvent((e) => e.event === "revoked");
    await credRevCol.waitForClose();

    await admin`update private.credentials set scopes = array['messages:send']::text[] where id = ${credScopeId}::uuid`;
    await credScopeCol.waitForEvent((e) => e.event === "revoked");
    await credScopeCol.waitForClose();

    await admin`update public.contacts set revoked_at = clock_timestamp() where id = ${contactRevRowId}::uuid`;
    await contactRevCol.waitForEvent((e) => e.event === "revoked");
    await contactRevCol.waitForClose();

    await admin`update public.participants set revoked_at = clock_timestamp() where id = ${partRevId}::uuid`;
    await partRevCol.waitForEvent((e) => e.event === "revoked");
    await partRevCol.waitForClose();
  });

  test("[control:sandbox-stream] a sandbox stream needs one selected conversation and stops on revocation", async () => {
    const token = generateSandboxToken();
    const id = randomUUID();
    await admin`insert into private.credentials(id,workspace_id,participant_id,connection_id,principal_kind,token_prefix,token_hash,scopes,allowed_conversation_ids,expires_at)
      values(${id},${wsAId},${readAgentPartId},${readAgentConnId},'machine','nech_sbx_',${token.tokenHash},array['messages:read'],array[${generalAId}::uuid],now()+interval '1 hour')`;
    const open = (query: string) =>
      broker.handleStreamRequest(
        new Request("http://localhost/v1/realtime/events" + query, {
          headers: {
            authorization: "Bearer " + token.rawToken,
            "x-nech-workspace-id": wsAId,
          },
        }),
      );
    expect((await open("")).status).toBe(403);
    expect((await open("?conversationId=" + privateAId)).ok).toBe(false);
    const response = await open("?conversationId=" + generalAId);
    expect(response.status).toBe(200);
    const stream = collectSseStream(response);
    await stream.waitForEvent((e) => e.event === "ready");
    await admin`update private.credentials set revoked_at=clock_timestamp() where id=${id}`;
    await stream.waitForEvent((e) => e.event === "revoked");
    await stream.waitForClose();
  });

  test("[control:realtime-truncate] removing every credential closes a live stream", async () => {
    const truncDbName = `nech_api_trunc_${randomUUID().replace(/-/g, "").slice(0, 10)}`;
    await admin.unsafe(`create database ${truncDbName}`);
    const truncAdminUrl = ADMIN_URL.replace(/\/postgres$/, `/${truncDbName}`);
    const truncRuntimeUrl = RUNTIME_URL.replace(
      /\/postgres$/,
      `/${truncDbName}`,
    );
    const truncAdmin = postgres(truncAdminUrl, { max: 2, onnotice: () => {} });
    const truncRlsDb = createRlsDb({ connectionString: truncRuntimeUrl });
    const truncStore = createPgCredentialLookupStore(truncRlsDb);
    const truncLiveBroker = createRealtimeBroker({
      rlsDb: truncRlsDb,
      lookupStore: truncStore,
      directDatabaseUrl: truncRuntimeUrl,
      allowedOrigins: [ALLOWED_ORIGIN],
      coalesceMs: 10,
    });
    try {
      await truncAdmin.unsafe("create schema if not exists extensions");
      const migrationsDir = join(
        import.meta.dir,
        "..",
        "..",
        "..",
        "packages",
        "supabase",
        "supabase",
        "migrations",
      );
      const migrations = readdirSync(migrationsDir)
        .filter((file) => file.endsWith(".sql"))
        .sort();
      await truncAdmin.unsafe(
        migrations
          .map((file) => readFileSync(join(migrationsDir, file), "utf8"))
          .join("\n"),
      );
      const tWsId = randomUUID();
      const tPartId = randomUUID();
      const tConnId = randomUUID();
      const tCredId = randomUUID();
      const tToken = `nech_live_trunc_${randomUUID()}`;
      await truncAdmin`insert into public.workspaces (id, slug, name) values (${tWsId}::uuid, 'live-trunc', 'Live Trunc')`;
      await truncAdmin`insert into public.participants (id, workspace_id, kind, role, display_name) values (${tPartId}::uuid, ${tWsId}::uuid, 'agent', 'member', 'LiveTrunc')`;
      await truncAdmin`insert into public.connections (id, workspace_id, participant_id, provider, transport, status) values (${tConnId}::uuid, ${tWsId}::uuid, ${tPartId}::uuid, 'chatgpt', 'mcp', 'active')`;
      await truncAdmin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values (${tCredId}::uuid, ${tWsId}::uuid, ${tPartId}::uuid, ${tConnId}::uuid, 'machine', ${hashBearerToken(tToken)}, array['messages:read']::text[])`;

      const started = await truncLiveBroker.start();
      expect(started.ok).toBe(true);
      const tRes = await truncLiveBroker.handleStreamRequest(
        new Request("http://localhost/v1/realtime/events", {
          method: "GET",
          headers: {
            authorization: `Bearer ${tToken}`,
            "x-nech-workspace-id": tWsId,
          },
        }),
      );
      expect(tRes.status).toBe(200);
      const tCol = collectSseStream(tRes);
      await tCol.waitForEvent((e) => e.event === "ready");
      await truncAdmin`truncate table private.credentials cascade`;
      await tCol.waitForEvent((e) => e.event === "revoked");
      await tCol.waitForClose();
    } finally {
      await truncLiveBroker.shutdown();
      await truncRlsDb.close();
      await truncAdmin.end({ timeout: 5 });
      await dropTempDatabase(admin, truncDbName);
    }
  });

  test("[control:realtime-listener-health] [control:realtime-listen-reconnect] returns 503 while listener is down and resyncs plus re-verifies surviving streams on PG reconnect", async () => {
    const reconBroker = createRealtimeBroker({
      rlsDb,
      lookupStore,
      directDatabaseUrl: RUNTIME_URL,
      allowedOrigins: [ALLOWED_ORIGIN],
      coalesceMs: 20,
    });
    const downTicket = await issueTicket(aliceJwt, wsAId, {});
    expect(downTicket.status).toBe(201);

    const beforeStart = await reconBroker.handleStreamRequest(
      new Request("http://localhost/v1/realtime/events", {
        method: "GET",
        headers: {
          authorization: `Bearer ${String(downTicket.body.ticket)}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    expect(beforeStart.status).toBe(503);
    expect(beforeStart.headers.get("retry-after")).toBe("2");

    const started = await reconBroker.start();
    expect(started.ok).toBe(true);

    try {
      const abort = new AbortController();
      const openRes = await reconBroker.handleStreamRequest(
        new Request("http://localhost/v1/realtime/events", {
          method: "GET",
          headers: {
            authorization: `Bearer ${String(downTicket.body.ticket)}`,
            "x-nech-workspace-id": wsAId,
          },
          signal: abort.signal,
        }),
      );
      expect(openRes.status).toBe(200);
      const col = collectSseStream(openRes);
      await col.waitForEvent((e) => e.event === "ready");

      const revDownPartId = randomUUID();
      const revDownConnId = randomUUID();
      const revDownCredId = randomUUID();
      const revDownToken = `nech_recon_rev_${randomUUID()}`;
      await admin`insert into public.participants (id, workspace_id, kind, role, display_name) values
        (${revDownPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', 'ReconRev')`;
      await admin`insert into public.connections (id, workspace_id, participant_id, provider, transport, status) values
        (${revDownConnId}::uuid, ${wsAId}::uuid, ${revDownPartId}::uuid, 'chatgpt', 'mcp', 'active')`;
      await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values
        (${revDownCredId}::uuid, ${wsAId}::uuid, ${revDownPartId}::uuid, ${revDownConnId}::uuid, 'machine', ${hashBearerToken(revDownToken)}, array['messages:read']::text[])`;

      const revDownRes = await reconBroker.handleStreamRequest(
        new Request("http://localhost/v1/realtime/events", {
          method: "GET",
          headers: {
            authorization: `Bearer ${revDownToken}`,
            "x-nech-workspace-id": wsAId,
          },
        }),
      );
      expect(revDownRes.status).toBe(200);
      const revDownCol = collectSseStream(revDownRes);
      await revDownCol.waitForEvent((e) => e.event === "ready");

      const pids = await admin<{ pid: number }[]>`
        select pid
          from pg_stat_activity
         where usename = 'nech_runtime'
           and datname = current_database()
           and query ilike '%listen%nech_realtime%'
      `;
      expect(pids.length).toBeGreaterThanOrEqual(1);
      for (const row of pids) {
        await admin`select pg_terminate_backend(${row.pid})`;
      }
      await admin`update private.credentials set revoked_at = clock_timestamp() where id = ${revDownCredId}::uuid`;

      await col.waitForEvent(
        (e) =>
          e.event === "resync" &&
          readStr(e.json, "reason") === "listener_reconnected",
        6000,
      );
      await revDownCol.waitForEvent((e) => e.event === "revoked", 6000);
      await revDownCol.waitForClose();

      const postSend = await app.fetch(
        new Request("http://localhost/v1/messages", {
          method: "POST",
          headers: {
            authorization: `Bearer ${aliceJwt}`,
            "x-nech-workspace-id": wsAId,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            conversationId: generalAId,
            idempotencyKey: `recon-msg-${randomUUID()}`,
            blocks: [{ type: "text", text: "Post-reconnect message" }],
          }),
        }),
      );
      expect(postSend.status).toBe(201);
      const postMsgId = readStr(await readJsonObject(postSend), "id");
      await col.waitForEvent(
        (e) =>
          e.event === "message.created" &&
          readStr(e.json, "messageId") === postMsgId,
      );

      abort.abort();
      await col.cancel();
    } finally {
      await reconBroker.shutdown();
    }
  });

  test("[control:realtime-limits] [control:realtime-stream-cleanup] [control:realtime-sse-framing] enforces stream caps, slot release, queue overflow resync, stall close, SSE headers, ping, and server.timeout(req, 0)", async () => {
    const capBroker = createRealtimeBroker({
      rlsDb,
      lookupStore,
      allowedOrigins: [ALLOWED_ORIGIN],
      maxStreamsPerPrincipal: 2,
      maxStreamsPerInstance: 3,
      maxQueueFrames: 2,
      coalesceMs: 10,
      pingMs: 60,
      stallTimeoutMs: 180,
      maxConcurrentVerifies: 2,
    });
    capBroker.setListenerReadyForTest(true);

    try {
      const cAbort0 = new AbortController();
      const cAbort1 = new AbortController();
      const cAbort2 = new AbortController();
      const s1 = await capBroker.handleStreamRequest(
        new Request("http://localhost/v1/realtime/events", {
          method: "GET",
          headers: {
            authorization: `Bearer ${readAgentToken}`,
            "x-nech-workspace-id": wsAId,
            origin: ALLOWED_ORIGIN,
          },
          signal: cAbort0.signal,
        }),
      );
      expect(s1.status).toBe(200);
      expect(s1.headers.get("content-type")).toBe(
        "text/event-stream; charset=utf-8",
      );
      expect(s1.headers.get("cache-control")).toBe("no-store, no-transform");
      expect(s1.headers.get("x-accel-buffering")).toBe("no");
      expect(s1.headers.get("connection")).toBeNull();
      expect(s1.headers.get("vary")).toBe("Origin");

      const c1 = collectSseStream(s1);
      await c1.waitForEvent((e) => e.event === "ready");
      await c1.waitForComment((comment) => comment === "ping");

      const s2 = await capBroker.handleStreamRequest(
        new Request("http://localhost/v1/realtime/events", {
          method: "GET",
          headers: {
            authorization: `Bearer ${readAgentToken}`,
            "x-nech-workspace-id": wsAId,
          },
          signal: cAbort1.signal,
        }),
      );
      expect(s2.status).toBe(200);
      const c2 = collectSseStream(s2);
      await c2.waitForEvent((e) => e.event === "ready");

      const overPrincipal = await capBroker.handleStreamRequest(
        new Request("http://localhost/v1/realtime/events", {
          method: "GET",
          headers: {
            authorization: `Bearer ${readAgentToken}`,
            "x-nech-workspace-id": wsAId,
          },
        }),
      );
      expect(overPrincipal.status).toBe(429);
      expect(overPrincipal.headers.get("retry-after")).toBe("5");

      const s3 = await capBroker.handleStreamRequest(
        new Request("http://localhost/v1/realtime/events", {
          method: "GET",
          headers: {
            authorization: `Bearer ${guestToken}`,
            "x-nech-workspace-id": wsAId,
          },
          signal: cAbort2.signal,
        }),
      );
      expect(s3.status).toBe(200);
      const c3 = collectSseStream(s3);
      await c3.waitForEvent((e) => e.event === "ready");

      const aliceTkt = await issueTicket(aliceJwt, wsAId, {});
      const overInstance = await capBroker.handleStreamRequest(
        new Request("http://localhost/v1/realtime/events", {
          method: "GET",
          headers: {
            authorization: `Bearer ${String(aliceTkt.body.ticket)}`,
            "x-nech-workspace-id": wsAId,
          },
        }),
      );
      expect(overInstance.status).toBe(503);
      expect(overInstance.headers.get("retry-after")).toBe("5");

      cAbort0.abort();
      await c1.cancel();
      expect(capBroker.getStats().activeStreams).toBe(2);

      const s4Abort = new AbortController();
      const s4 = await capBroker.handleStreamRequest(
        new Request("http://localhost/v1/realtime/events", {
          method: "GET",
          headers: {
            authorization: `Bearer ${readAgentToken}`,
            "x-nech-workspace-id": wsAId,
          },
          signal: s4Abort.signal,
        }),
      );
      expect(s4.status).toBe(200);
      for (let i = 0; i < 6; i += 1) {
        capBroker.injectNotification(
          JSON.stringify({
            t: "message.created",
            w: wsAId,
            c: generalAId,
            m: randomUUID(),
            s: String(i + 1),
          }),
        );
      }
      await Bun.sleep(260);
      expect(capBroker.getStats().activeStreams).toBe(2);
      expect(capBroker.getStats().peakConcurrentVerifies).toBeLessThanOrEqual(
        2,
      );

      s4Abort.abort();
      cAbort1.abort();
      cAbort2.abort();
      await Promise.all([c2.cancel(), c3.cancel()]);
      expect(capBroker.getStats().activeStreams).toBe(0);

      const overflowBroker = createRealtimeBroker({
        rlsDb,
        lookupStore,
        allowedOrigins: [ALLOWED_ORIGIN],
        maxQueueFrames: 2,
        coalesceMs: 60,
        stallTimeoutMs: 2000,
      });
      overflowBroker.setListenerReadyForTest(true);
      const ovAbort = new AbortController();
      try {
        const ovRes = await overflowBroker.handleStreamRequest(
          new Request("http://localhost/v1/realtime/events", {
            method: "GET",
            headers: {
              authorization: `Bearer ${readAgentToken}`,
              "x-nech-workspace-id": wsAId,
            },
            signal: ovAbort.signal,
          }),
        );
        expect(ovRes.status).toBe(200);
        const ovCol = collectSseStream(ovRes);
        await ovCol.waitForEvent((e) => e.event === "ready");
        await ovCol.waitForEvent(
          (e) =>
            e.event === "resync" && readStr(e.json, "reason") === "connected",
        );

        for (let i = 0; i < 8; i += 1) {
          overflowBroker.injectNotification(
            JSON.stringify({
              t: "message.created",
              w: wsAId,
              c: generalAId,
              m: randomUUID(),
              s: String(500 + i),
            }),
          );
        }
        await ovCol.waitForEvent(
          (e) =>
            e.event === "resync" &&
            readStr(e.json, "reason") === "queue_overflow",
          2000,
        );
        expect(
          ovCol.events.filter((e) => e.event === "message.created"),
        ).toHaveLength(0);
        ovAbort.abort();
        await ovCol.cancel();

        const pausedAbort = new AbortController();
        const pausedRes = await overflowBroker.handleStreamRequest(
          new Request("http://localhost/v1/realtime/events", {
            method: "GET",
            headers: {
              authorization: `Bearer ${readAgentToken}`,
              "x-nech-workspace-id": wsAId,
            },
            signal: pausedAbort.signal,
          }),
        );
        expect(pausedRes.status).toBe(200);
        for (let round = 0; round < 3; round += 1) {
          overflowBroker.injectNotification(
            JSON.stringify({
              t: "message.created",
              w: wsAId,
              c: generalAId,
              m: randomUUID(),
              s: String(600 + round),
            }),
          );
          await Bun.sleep(90);
        }
        const pausedCol = collectSseStream(pausedRes);
        await pausedCol.waitForEvent(
          (e) =>
            e.event === "resync" &&
            readStr(e.json, "reason") === "queue_overflow",
          2000,
        );
        pausedAbort.abort();
        await pausedCol.cancel();
      } finally {
        await overflowBroker.shutdown();
      }

      let semInFlight = 0;
      let semObservedPeak = 0;
      let semCallCount = 0;
      const semGate1 = Promise.withResolvers<void>();
      const semGate2 = Promise.withResolvers<void>();
      const semFirstEntered = Promise.withResolvers<void>();
      const semBroker = createRealtimeBroker({
        rlsDb,
        lookupStore,
        allowedOrigins: [ALLOWED_ORIGIN],
        maxConcurrentVerifies: 1,
        coalesceMs: 1,
        verifyAccess: async (db, principal, convIds, objectIds) => {
          semCallCount += 1;
          const callNo = semCallCount;
          semInFlight += 1;
          if (semInFlight > semObservedPeak) {
            semObservedPeak = semInFlight;
          }
          try {
            const res = await verifyRealtimeAccess(
              db,
              principal,
              convIds,
              objectIds,
            );
            if (callNo === 4) {
              semFirstEntered.resolve();
              await semGate1.promise;
            } else if (callNo >= 5) {
              await semGate2.promise;
            }
            return res;
          } finally {
            semInFlight -= 1;
          }
        },
      });
      semBroker.setListenerReadyForTest(true);
      const semAbortA = new AbortController();
      const semAbortB = new AbortController();
      const semAbortC = new AbortController();
      try {
        const srA = await semBroker.handleStreamRequest(
          new Request("http://localhost/v1/realtime/events", {
            method: "GET",
            headers: {
              authorization: `Bearer ${readAgentToken}`,
              "x-nech-workspace-id": wsAId,
            },
            signal: semAbortA.signal,
          }),
        );
        const srB = await semBroker.handleStreamRequest(
          new Request("http://localhost/v1/realtime/events", {
            method: "GET",
            headers: {
              authorization: `Bearer ${guestToken}`,
              "x-nech-workspace-id": wsAId,
            },
            signal: semAbortB.signal,
          }),
        );
        const tktC = await issueTicket(aliceJwt, wsAId, {});
        const srC = await semBroker.handleStreamRequest(
          new Request("http://localhost/v1/realtime/events", {
            method: "GET",
            headers: {
              authorization: `Bearer ${String(tktC.body.ticket)}`,
              "x-nech-workspace-id": wsAId,
            },
            signal: semAbortC.signal,
          }),
        );
        expect(srA.status).toBe(200);
        expect(srB.status).toBe(200);
        expect(srC.status).toBe(200);
        const scA = collectSseStream(srA);
        const scB = collectSseStream(srB);
        const scC = collectSseStream(srC);
        await Promise.all([
          scA.waitForEvent((e) => e.event === "ready"),
          scB.waitForEvent((e) => e.event === "ready"),
          scC.waitForEvent((e) => e.event === "ready"),
        ]);

        semBroker.injectNotification(
          JSON.stringify({
            t: "auth.participant",
            w: wsAId,
            p: readAgentPartId,
          }),
        );
        await semFirstEntered.promise;

        semBroker.injectNotification(
          JSON.stringify({
            t: "auth.participant",
            w: wsAId,
            p: guestPartId,
          }),
        );

        const bargeDone = semGate1.promise
          .then(() => undefined)
          .then(() => {
            semBroker.injectNotification(
              JSON.stringify({
                t: "auth.participant",
                w: wsAId,
                p: alicePartId,
              }),
            );
          });
        semGate1.resolve();
        await bargeDone;
        await Bun.sleep(20);
        semGate2.resolve();
        await Bun.sleep(40);

        expect(semObservedPeak).toBe(1);
        expect(semBroker.getStats().peakConcurrentVerifies).toBe(1);

        semAbortA.abort();
        semAbortB.abort();
        semAbortC.abort();
        await Promise.all([scA.cancel(), scB.cancel(), scC.cancel()]);
      } finally {
        semGate1.resolve();
        semGate2.resolve();
        semBroker.shutdown();
      }

      const timeoutCalls: {
        readonly path: string;
        readonly seconds: number;
      }[] = [];
      const handler = createBunApiFetchHandler(app);
      await handler(new Request("http://localhost/health"), {
        timeout: (req, seconds) => {
          timeoutCalls.push({ path: new URL(req.url).pathname, seconds });
        },
      });
      await handler(new Request("http://localhost/v1/realtime/events"), {
        timeout: (req, seconds) => {
          timeoutCalls.push({ path: new URL(req.url).pathname, seconds });
        },
      });
      expect(timeoutCalls).toEqual([
        { path: "/v1/realtime/events", seconds: 0 },
      ]);
    } finally {
      await capBroker.shutdown();
    }
  });

  test("[control:realtime-cors] [control:realtime-cors-preflight] [control:realtime-shutdown] [control:realtime-doors] enforces exact CORS, preflight without ticket consume, shutdown drain, prod pooler guard, and OpenAPI/tRPC/MCP boundaries", async () => {
    expect(parseRealtimeAllowedOrigins("*").ok).toBe(false);
    expect(parseRealtimeAllowedOrigins("http://localhost:3700/").ok).toBe(
      false,
    );
    expect(
      parseRealtimeAllowedOrigins("https://app.nech.dev, http://localhost:3700")
        .ok,
    ).toBe(true);

    expect(() =>
      createApiServerFromEnv({
        NODE_ENV: "production",
        DATABASE_URL: RUNTIME_URL,
      }),
    ).toThrow(/DATABASE_DIRECT_URL/);
    expect(() =>
      createApiServerFromEnv({
        NODE_ENV: "production",
        DATABASE_URL: RUNTIME_URL,
        DATABASE_DIRECT_URL:
          "postgresql://nech_runtime:pw@pooler.example:6543/postgres",
      }),
    ).toThrow(/6543/);

    const issued = await issueTicket(aliceJwt, wsAId, {});
    expect(issued.status).toBe(201);
    const ticket = String(issued.body.ticket);

    const badPreflight = await app.fetch(
      new Request("http://localhost/v1/realtime/events", {
        method: "OPTIONS",
        headers: { origin: "https://evil.example" },
      }),
    );
    expect(badPreflight.status).toBe(403);
    expect(badPreflight.headers.get("access-control-allow-origin")).toBeNull();
    expect(badPreflight.headers.get("vary")).toBe("Origin");

    const okPreflight = await app.fetch(
      new Request("http://localhost/v1/realtime/events", {
        method: "OPTIONS",
        headers: {
          origin: ALLOWED_ORIGIN,
          authorization: `Bearer ${ticket}`,
        },
      }),
    );
    expect(okPreflight.status).toBe(204);
    expect(okPreflight.headers.get("access-control-allow-origin")).toBe(
      ALLOWED_ORIGIN,
    );
    expect(
      okPreflight.headers.get("access-control-allow-credentials"),
    ).toBeNull();
    expect(okPreflight.headers.get("access-control-allow-headers")).toContain(
      "authorization",
    );
    expect(okPreflight.headers.get("access-control-allow-headers")).toContain(
      "x-nech-workspace-id",
    );
    expect(okPreflight.headers.get("access-control-max-age")).toBe("600");
    expect(okPreflight.headers.get("vary")).toBe("Origin");

    const badOriginGet = await app.fetch(
      new Request("http://localhost/v1/realtime/events", {
        method: "GET",
        headers: {
          origin: "https://evil.example",
          authorization: `Bearer ${ticket}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    expect(badOriginGet.status).toBe(403);
    expect(badOriginGet.headers.get("access-control-allow-origin")).toBeNull();
    expect(badOriginGet.headers.get("vary")).toBe("Origin");

    const shutdownBroker = createRealtimeBroker({
      rlsDb,
      lookupStore,
      allowedOrigins: [ALLOWED_ORIGIN],
    });
    shutdownBroker.setListenerReadyForTest(true);
    const okGet = await shutdownBroker.handleStreamRequest(
      new Request("http://localhost/v1/realtime/events", {
        method: "GET",
        headers: {
          origin: ALLOWED_ORIGIN,
          authorization: `Bearer ${ticket}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    expect(okGet.status).toBe(200);
    expect(okGet.headers.get("access-control-allow-origin")).toBe(
      ALLOWED_ORIGIN,
    );
    expect(okGet.headers.get("access-control-allow-credentials")).toBeNull();
    expect(okGet.headers.get("vary")).toBe("Origin");

    const shutCol = collectSseStream(okGet);
    await shutCol.waitForEvent((e) => e.event === "ready");
    await shutdownBroker.shutdown();
    await shutCol.waitForEvent((e) => e.event === "shutdown");
    await shutCol.waitForClose();
    expect(shutdownBroker.getStats().activeStreams).toBe(0);

    const postShutdown = await shutdownBroker.handleStreamRequest(
      new Request("http://localhost/v1/realtime/events", {
        method: "GET",
        headers: {
          authorization: `Bearer ${readAgentToken}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    expect(postShutdown.status).toBe(503);

    const noOriginAbort = new AbortController();
    const noOriginRes = await app.fetch(
      new Request("http://localhost/v1/realtime/events", {
        method: "GET",
        headers: {
          authorization: `Bearer ${readAgentToken}`,
          "x-nech-workspace-id": wsAId,
        },
        signal: noOriginAbort.signal,
      }),
    );
    expect(noOriginRes.status).toBe(200);
    expect(noOriginRes.headers.get("access-control-allow-origin")).toBeNull();
    noOriginAbort.abort();
    await collectSseStream(noOriginRes).cancel();

    const openApiRes = await app.fetch(
      new Request("http://localhost/openapi.json"),
    );
    expect(openApiRes.status).toBe(200);
    const openApi = await readJsonObject(openApiRes);
    const paths = isRecord(openApi.paths) ? openApi.paths : {};
    const ticketPath = isRecord(paths["/v1/realtime/tickets"])
      ? paths["/v1/realtime/tickets"]
      : {};
    const eventsPath = isRecord(paths["/v1/realtime/events"])
      ? paths["/v1/realtime/events"]
      : {};
    const ticketPost = isRecord(ticketPath.post) ? ticketPath.post : {};
    const ticketResponses = isRecord(ticketPost.responses)
      ? ticketPost.responses
      : {};
    const ticket201 = isRecord(ticketResponses["201"])
      ? ticketResponses["201"]
      : {};
    const ticket201Content = isRecord(ticket201.content)
      ? ticket201.content
      : {};
    expect(isRecord(ticket201Content["application/json"])).toBe(true);

    const eventsGet = isRecord(eventsPath.get) ? eventsPath.get : {};
    const eventsResponses = isRecord(eventsGet.responses)
      ? eventsGet.responses
      : {};
    const events200 = isRecord(eventsResponses["200"])
      ? eventsResponses["200"]
      : {};
    const events200Content = isRecord(events200.content)
      ? events200.content
      : {};
    expect(isRecord(events200Content["text/event-stream"])).toBe(true);

    const projectedDoors = listProjectedDoors(createAppRouter());
    expect(projectedDoors.length).toBeGreaterThan(0);
    expect(
      projectedDoors.some(
        (door) =>
          door.procedurePath.toLowerCase().includes("realtime") ||
          door.meta.rest.path.toLowerCase().includes("realtime") ||
          (door.meta.access === "participant" &&
            door.meta.mcp.name.toLowerCase().includes("realtime")),
      ),
    ).toBe(false);

    const mcpToolsRes = await app.fetch(
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: {
          authorization: `Bearer ${readAgentToken}`,
          "x-nech-workspace-id": wsAId,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/list",
          params: {},
        }),
      }),
    );
    expect(mcpToolsRes.status).toBe(200);
    const mcpToolsDoc = await readJsonObject(mcpToolsRes);
    const mcpResult = isRecord(mcpToolsDoc.result) ? mcpToolsDoc.result : {};
    const mcpTools = Array.isArray(mcpResult.tools) ? mcpResult.tools : [];
    expect(mcpTools.length).toBeGreaterThan(0);
    expect(
      mcpTools.some(
        (tool) =>
          isRecord(tool) &&
          typeof tool.name === "string" &&
          tool.name.toLowerCase().includes("realtime"),
      ),
    ).toBe(false);
  });

  test("[control:b08-sse-live-cutoff] clamps new and open machine SSE streams to shortened credentialExpiresAt without 30s drift, blocks post-cutoff frames, and closes immediately on re-rotation revoke", async () => {
    const createConnRes = await app.fetch(
      new Request("http://localhost/v1/connections", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${aliceJwt}`,
          "x-nech-workspace-id": wsAId,
        },
        body: JSON.stringify({
          displayName: "SSE Cutoff Agent",
          participantKind: "agent",
          transport: "rest",
          provider: "custom",
        }),
      }),
    );
    expect(createConnRes.status).toBe(201);
    const createdConn = await readJsonObject(createConnRes);
    const sseConnId = readStr(createdConn, "connectionId");
    const ssePartId = readStr(createdConn, "participantId");
    expect(sseConnId).toBeDefined();
    expect(ssePartId).toBeDefined();
    if (sseConnId === undefined || ssePartId === undefined) return;

    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values (${wsAId}::uuid, ${generalAId}::uuid, ${ssePartId}::uuid, 'member')
      on conflict (workspace_id, conversation_id, participant_id) do nothing`;

    const issueRes = await app.fetch(
      new Request("http://localhost/v1/connection-credentials", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${aliceJwt}`,
          "x-nech-workspace-id": wsAId,
        },
        body: JSON.stringify({
          connectionId: sseConnId,
          scopes: ["messages:read"],
        }),
      }),
    );
    expect(issueRes.status).toBe(201);
    const credA = await readJsonObject(issueRes);
    const credAId = readStr(credA, "credentialId");
    const tokenA = readStr(credA, "rawToken");
    expect(credAId).toBeDefined();
    expect(tokenA).toBeDefined();
    if (credAId === undefined || tokenA === undefined) return;

    const idleRes = await app.fetch(
      new Request("http://localhost/v1/realtime/events", {
        method: "GET",
        headers: {
          authorization: `Bearer ${tokenA}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    expect(idleRes.status).toBe(200);
    const idleStream = collectSseStream(idleRes);
    await idleStream.waitForEvent((evt) => evt.event === "ready");

    const startedRotateMs = Date.now();
    const rotateABRes = await app.fetch(
      new Request("http://localhost/v1/connection-credentials/rotate", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${aliceJwt}`,
          "x-nech-workspace-id": wsAId,
        },
        body: JSON.stringify({
          credentialId: credAId,
          overlapSeconds: 1,
        }),
      }),
    );
    expect(rotateABRes.status).toBe(201);
    const credB = await readJsonObject(rotateABRes);
    const credBId = readStr(credB, "newCredentialId");
    const tokenB = readStr(credB, "rawToken");
    expect(credBId).toBeDefined();
    expect(tokenB).toBeDefined();
    if (credBId === undefined || tokenB === undefined) return;

    await idleStream.waitForEvent((evt) => evt.event === "revoked", 6000);
    await idleStream.waitForClose(4000);
    expect(Date.now() - startedRotateMs).toBeLessThan(8000);

    const streamBRes = await app.fetch(
      new Request("http://localhost/v1/realtime/events", {
        method: "GET",
        headers: {
          authorization: `Bearer ${tokenB}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    expect(streamBRes.status).toBe(200);
    const streamB = collectSseStream(streamBRes);
    await streamB.waitForEvent((evt) => evt.event === "ready");

    const rotateBCRes = await app.fetch(
      new Request("http://localhost/v1/connection-credentials/rotate", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${aliceJwt}`,
          "x-nech-workspace-id": wsAId,
        },
        body: JSON.stringify({
          credentialId: credBId,
          overlapSeconds: 60,
        }),
      }),
    );
    expect(rotateBCRes.status).toBe(201);
    const credC = await readJsonObject(rotateBCRes);
    const credCId = readStr(credC, "newCredentialId");
    const tokenC = readStr(credC, "rawToken");
    expect(credCId).toBeDefined();
    expect(tokenC).toBeDefined();
    if (credCId === undefined || tokenC === undefined) return;

    const rotateCDRes = await app.fetch(
      new Request("http://localhost/v1/connection-credentials/rotate", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${aliceJwt}`,
          "x-nech-workspace-id": wsAId,
        },
        body: JSON.stringify({
          credentialId: credCId,
          overlapSeconds: 1,
        }),
      }),
    );
    expect(rotateCDRes.status).toBe(201);

    await streamB.waitForEvent((evt) => evt.event === "revoked", 5000);
    await streamB.waitForClose(4000);

    const streamCRes = await app.fetch(
      new Request("http://localhost/v1/realtime/events", {
        method: "GET",
        headers: {
          authorization: `Bearer ${tokenC}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    if (streamCRes.status === 200) {
      const streamC = collectSseStream(streamCRes);
      await streamC.waitForEvent((evt) => evt.event === "revoked", 5000);
      await streamC.waitForClose(4000);
      expect(
        streamC.events.filter((evt) => evt.event === "message.created").length,
      ).toBe(0);
    } else {
      expect(streamCRes.status).toBe(401);
    }

    const credD = await readJsonObject(rotateCDRes);
    const credDId = readStr(credD, "newCredentialId");
    const tokenD = readStr(credD, "rawToken");
    expect(credDId).toBeDefined();
    expect(tokenD).toBeDefined();
    if (credDId === undefined || tokenD === undefined) return;

    const missedNotifyBroker = createRealtimeBroker({
      rlsDb,
      lookupStore,
      allowedOrigins: [ALLOWED_ORIGIN],
      heartbeatMs: 120,
      coalesceMs: 10,
    });
    missedNotifyBroker.setListenerReadyForTest(true);
    try {
      const missedRes = await missedNotifyBroker.handleStreamRequest(
        new Request("http://localhost/v1/realtime/events", {
          method: "GET",
          headers: {
            authorization: `Bearer ${tokenD}`,
            "x-nech-workspace-id": wsAId,
          },
        }),
      );
      expect(missedRes.status).toBe(200);
      const missedStream = collectSseStream(missedRes);
      await missedStream.waitForEvent((evt) => evt.event === "ready");

      await admin`update private.credentials
        set expires_at = clock_timestamp() + interval '250 milliseconds'
        where id = ${credDId}::uuid`;

      await missedStream.waitForEvent((evt) => evt.event === "revoked", 4000);
      await missedStream.waitForClose(4000);

      missedNotifyBroker.injectNotification(
        JSON.stringify({
          t: "message.created",
          w: wsAId,
          c: generalAId,
          m: randomUUID(),
          s: "999999",
        }),
      );
      expect(
        missedStream.events.filter((evt) => evt.event === "message.created")
          .length,
      ).toBe(0);
    } finally {
      await missedNotifyBroker.shutdown();
    }

    const inFlightStartMs = Date.now();
    await admin`update private.credentials
      set expires_at = ${new Date(inFlightStartMs + 20_000)}
      where id = ${credDId}::uuid`;
    let inFlightNowMs = inFlightStartMs;
    let verifyCount = 0;
    const inFlightBroker = createRealtimeBroker({
      rlsDb,
      lookupStore,
      allowedOrigins: [ALLOWED_ORIGIN],
      coalesceMs: 10,
      heartbeatMs: 60_000,
      now: () => new Date(inFlightNowMs),
      verifyAccess: async (db, principal, convIds, objectIds) => {
        verifyCount += 1;
        const result = await verifyRealtimeAccess(
          db,
          principal,
          convIds,
          objectIds,
        );
        if (verifyCount === 2) {
          inFlightNowMs = inFlightStartMs + 25_000;
        }
        return result;
      },
    });
    inFlightBroker.setListenerReadyForTest(true);
    try {
      const inFlightRes = await inFlightBroker.handleStreamRequest(
        new Request("http://localhost/v1/realtime/events", {
          method: "GET",
          headers: {
            authorization: `Bearer ${tokenD}`,
            "x-nech-workspace-id": wsAId,
          },
        }),
      );
      expect(inFlightRes.status).toBe(200);
      const inFlightStream = collectSseStream(inFlightRes);
      await inFlightStream.waitForEvent((evt) => evt.event === "ready");
      inFlightBroker.injectNotification(
        JSON.stringify({
          t: "message.created",
          w: wsAId,
          c: generalAId,
          m: randomUUID(),
          s: "999998",
        }),
      );
      await inFlightStream.waitForClose(4000);
      expect(inFlightStream.events.some((evt) => evt.event === "revoked")).toBe(
        true,
      );
      expect(inFlightStream.retries).toEqual([]);
    } finally {
      await inFlightBroker.shutdown();
    }
  });
});
