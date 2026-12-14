import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  hashBearerToken,
  PARTICIPANT_SCOPES,
  type ConversationId,
  type ParticipantPrincipal,
} from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  verifyRealtimeAccess,
  type RlsDb,
  type StorageFailure,
  type VerifiedRealtimeAccess,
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
  createJoseJwtVerifier,
  createRealtimeBroker,
  type RealtimeBroker,
} from "../src";

const ADMIN_URL =
  process.env.NECH_TEST_ADMIN_DB_URL ??
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres";
const RUNTIME_URL =
  process.env.NECH_TEST_RUNTIME_DB_URL ??
  "postgresql://nech_runtime:nech_local_runtime@127.0.0.1:55322/postgres";
const TEST_ISSUER = "http://127.0.0.1:55321/auth/v1";
const TEST_AUDIENCE = "authenticated";

interface ParsedSseEvent {
  readonly event: string;
  readonly data: unknown;
}

function collectSse(response: Response): {
  readonly events: ParsedSseEvent[];
  readonly waitFor: (
    predicate: (events: readonly ParsedSseEvent[]) => boolean,
    timeoutMs?: number,
  ) => Promise<readonly ParsedSseEvent[]>;
  readonly cancel: () => Promise<void>;
} {
  const events: ParsedSseEvent[] = [];
  const reader = response.body?.getReader();
  if (reader === undefined) {
    throw new Error("expected SSE response body");
  }
  const decoder = new TextDecoder();
  let buffer = "";
  let closed = false;
  let waiters: (() => void)[] = [];

  const notify = (): void => {
    const current = waiters;
    waiters = [];
    for (const w of current) w();
  };

  const pump = (async () => {
    try {
      while (!closed) {
        const chunk = await reader.read();
        if (chunk.done || chunk.value === undefined) break;
        buffer += decoder.decode(chunk.value, { stream: true });
        let idx = buffer.indexOf("\n\n");
        while (idx !== -1) {
          const block = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          idx = buffer.indexOf("\n\n");
          let evName = "message";
          let dataLine = "";
          for (const line of block.split("\n")) {
            if (line.startsWith("event:")) evName = line.slice(6).trim();
            else if (line.startsWith("data:")) dataLine += line.slice(5).trim();
          }
          if (dataLine !== "") {
            try {
              events.push({ event: evName, data: JSON.parse(dataLine) });
            } catch {
              events.push({ event: evName, data: dataLine });
            }
            notify();
          }
        }
      }
    } catch {
      closed = true;
    } finally {
      closed = true;
      notify();
    }
  })();

  return {
    events,
    async waitFor(predicate, timeoutMs = 2500) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline && !predicate(events) && !closed) {
        await Promise.race([
          new Promise<void>((resolve) => {
            waiters.push(resolve);
          }),
          Bun.sleep(Math.max(10, deadline - Date.now())),
        ]);
      }
      return events;
    },
    async cancel() {
      closed = true;
      await reader.cancel().catch(() => {});
      await pump.catch(() => {});
    },
  };
}

describe("apps/api B15 Memory doors, human doors, write scopes, search filters, and memory.updated Realtime", () => {
  const admin = postgres(ADMIN_URL, {
    max: 6,
    prepare: false,
    onnotice: () => {},
  });

  const wsId = randomUUID();
  const otherWsId = randomUUID();
  const ownerUserId = randomUUID();
  const adminUserId = randomUUID();
  const memberUserId = randomUUID();
  const ownerPartId = randomUUID();
  const adminPartId = randomUUID();
  const memberPartId = randomUUID();
  const fullAgentPartId = randomUUID();
  const writeOnlyPartId = randomUUID();
  const readOnlyPartId = randomUUID();
  const twoScopePartId = randomUUID();
  const msgOnlyPartId = randomUUID();
  const memReadOnlyPartId = randomUUID();
  const contactPartId = randomUUID();

  const fullConnId = randomUUID();
  const writeOnlyConnId = randomUUID();
  const readOnlyConnId = randomUUID();
  const twoScopeConnId = randomUUID();
  const msgOnlyConnId = randomUUID();
  const memReadOnlyConnId = randomUUID();
  const contactId = randomUUID();

  const fullAgentCredId = randomUUID();
  const fullAgentToken = `nech_pat_b15_full_${randomBytes(12).toString("hex")}`;
  const writeOnlyToken = `nech_pat_b15_wo_${randomBytes(12).toString("hex")}`;
  const readOnlyToken = `nech_pat_b15_ro_${randomBytes(12).toString("hex")}`;
  const twoScopeToken = `nech_pat_b15_2s_${randomBytes(12).toString("hex")}`;
  const msgOnlyToken = `nech_pat_b15_mo_${randomBytes(12).toString("hex")}`;
  const memReadOnlyToken = `nech_pat_b15_mr_${randomBytes(12).toString("hex")}`;
  const contactToken = `nech_pat_b15_ct_${randomBytes(12).toString("hex")}`;

  const mainConvId = randomUUID();
  const secondConvId = randomUUID();

  let runtimeDb: RlsDb;
  let lookupStore: ReturnType<typeof createPgCredentialLookupStore>;
  let runtime: NechProcessRuntime;
  let broker: RealtimeBroker;
  let app: ReturnType<typeof createApiApp>;
  let ownerJwt = "";
  let adminJwt = "";
  let memberJwt = "";

  function headers(
    token: string,
    workspaceId: string = wsId,
  ): Record<string, string> {
    return {
      authorization: `Bearer ${token}`,
      "x-nech-workspace-id": workspaceId,
      "content-type": "application/json",
    };
  }

  async function callTrpc(
    token: string,
    procedure: string,
    input: unknown,
    method: "GET" | "POST" = "POST",
  ): Promise<{ readonly status: number; readonly body: unknown }> {
    const url =
      method === "GET"
        ? `http://localhost/trpc/${procedure}?input=${encodeURIComponent(JSON.stringify(input))}`
        : `http://localhost/trpc/${procedure}`;
    const res = await app.fetch(
      new Request(url, {
        method,
        headers: headers(token),
        ...(method === "POST" ? { body: JSON.stringify(input) } : {}),
      }),
    );
    return { status: res.status, body: await res.json() };
  }

  async function callMcp(
    token: string,
    method: "tools/list" | "tools/call",
    params: Record<string, unknown>,
  ): Promise<{ readonly status: number; readonly body: unknown }> {
    const res = await app.fetch(
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: {
          ...headers(token),
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: randomUUID(),
          method,
          params,
        }),
      }),
    );
    return { status: res.status, body: await res.json() };
  }

  beforeAll(async () => {
    const { publicKey, privateKey } = await generateKeyPair("ES256");
    const jwk = await exportJWK(publicKey);
    jwk.kid = "b15-api-es256";
    const signJwt = (sub: string) =>
      new SignJWT({ role: "authenticated" })
        .setProtectedHeader({ alg: "ES256", kid: "b15-api-es256" })
        .setSubject(sub)
        .setIssuer(TEST_ISSUER)
        .setAudience(TEST_AUDIENCE)
        .setExpirationTime("1h")
        .sign(privateKey);

    ownerJwt = await signJwt(ownerUserId);
    adminJwt = await signJwt(adminUserId);
    memberJwt = await signJwt(memberUserId);

    const jwtVerifier = createJoseJwtVerifier({
      mode: "jwks",
      issuer: TEST_ISSUER,
      audience: TEST_AUDIENCE,
      jwks: { keys: [jwk] },
    });

    await admin`
      insert into public.workspaces (id, slug, name) values
        (${wsId}::uuid, ${`b15-api-${wsId.slice(0, 8)}`}, 'B15 API Workspace'),
        (${otherWsId}::uuid, ${`b15-other-${otherWsId.slice(0, 8)}`}, 'B15 Other Workspace')
    `;

    await admin`
      insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
        (${ownerPartId}::uuid, ${wsId}::uuid, 'human', 'owner', ${ownerUserId}::uuid, 'Owner'),
        (${adminPartId}::uuid, ${wsId}::uuid, 'human', 'admin', ${adminUserId}::uuid, 'Admin'),
        (${memberPartId}::uuid, ${wsId}::uuid, 'human', 'member', ${memberUserId}::uuid, 'Member'),
        (${fullAgentPartId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Full Agent'),
        (${writeOnlyPartId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Write Only Agent'),
        (${readOnlyPartId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Read Only Agent'),
        (${twoScopePartId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Two Scope Agent'),
        (${msgOnlyPartId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Msg Only Agent'),
        (${memReadOnlyPartId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Mem Read Only Agent'),
        (${contactPartId}::uuid, ${wsId}::uuid, 'external_contact', 'contact', null, 'Guest Contact')
    `;

    await admin`
      insert into public.connections (id, workspace_id, participant_id, transport, provider, destination_url) values
        (${fullConnId}::uuid, ${wsId}::uuid, ${fullAgentPartId}::uuid, 'mcp', 'chatgpt', null),
        (${writeOnlyConnId}::uuid, ${wsId}::uuid, ${writeOnlyPartId}::uuid, 'mcp', 'chatgpt', null),
        (${readOnlyConnId}::uuid, ${wsId}::uuid, ${readOnlyPartId}::uuid, 'mcp', 'chatgpt', null),
        (${twoScopeConnId}::uuid, ${wsId}::uuid, ${twoScopePartId}::uuid, 'mcp', 'chatgpt', null),
        (${msgOnlyConnId}::uuid, ${wsId}::uuid, ${msgOnlyPartId}::uuid, 'mcp', 'chatgpt', null),
        (${memReadOnlyConnId}::uuid, ${wsId}::uuid, ${memReadOnlyPartId}::uuid, 'mcp', 'chatgpt', null)
    `;

    await admin`
      insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes) values
        (${contactId}::uuid, ${wsId}::uuid, ${contactPartId}::uuid, 'b15-api-guest@external.test', array['messages:read', 'messages:send']::text[])
    `;

    await admin`
      insert into private.credentials (
        id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes
      ) values
        (${fullAgentCredId}::uuid, ${wsId}::uuid, ${fullAgentPartId}::uuid, ${fullConnId}::uuid, null, 'machine', ${hashBearerToken(fullAgentToken)}, ${[...PARTICIPANT_SCOPES]}::text[]),
        (${randomUUID()}::uuid, ${wsId}::uuid, ${writeOnlyPartId}::uuid, ${writeOnlyConnId}::uuid, null, 'machine', ${hashBearerToken(writeOnlyToken)}, array['memory:write']::text[]),
        (${randomUUID()}::uuid, ${wsId}::uuid, ${readOnlyPartId}::uuid, ${readOnlyConnId}::uuid, null, 'machine', ${hashBearerToken(readOnlyToken)}, array['memory:read']::text[]),
        (${randomUUID()}::uuid, ${wsId}::uuid, ${twoScopePartId}::uuid, ${twoScopeConnId}::uuid, null, 'machine', ${hashBearerToken(twoScopeToken)}, array['memory:read', 'memory:write']::text[]),
        (${randomUUID()}::uuid, ${wsId}::uuid, ${msgOnlyPartId}::uuid, ${msgOnlyConnId}::uuid, null, 'machine', ${hashBearerToken(msgOnlyToken)}, array['messages:read']::text[]),
        (${randomUUID()}::uuid, ${wsId}::uuid, ${memReadOnlyPartId}::uuid, ${memReadOnlyConnId}::uuid, null, 'machine', ${hashBearerToken(memReadOnlyToken)}, array['memory:read']::text[]),
        (${randomUUID()}::uuid, ${wsId}::uuid, ${contactPartId}::uuid, null, ${contactId}::uuid, 'external-contact', ${hashBearerToken(contactToken)}, array['messages:read', 'messages:send']::text[])
    `;

    await admin`
      insert into public.conversations (id, workspace_id, kind, dm_pair_key) values
        (${mainConvId}::uuid, ${wsId}::uuid, 'public_channel', null),
        (${secondConvId}::uuid, ${wsId}::uuid, 'private_channel', null)
    `;
    await admin`
      insert into public.channels (conversation_id, workspace_id, slug, name) values
        (${mainConvId}::uuid, ${wsId}::uuid, 'main', 'Main'),
        (${secondConvId}::uuid, ${wsId}::uuid, 'second', 'Second')
    `;
    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence) values
        (${wsId}::uuid, ${mainConvId}::uuid, ${ownerPartId}::uuid, 'owner', 'authorised', 0),
        (${wsId}::uuid, ${mainConvId}::uuid, ${adminPartId}::uuid, 'member', 'authorised', 0),
        (${wsId}::uuid, ${mainConvId}::uuid, ${memberPartId}::uuid, 'member', 'authorised', 0),
        (${wsId}::uuid, ${mainConvId}::uuid, ${fullAgentPartId}::uuid, 'member', 'authorised', 0),
        (${wsId}::uuid, ${mainConvId}::uuid, ${writeOnlyPartId}::uuid, 'member', 'authorised', 0),
        (${wsId}::uuid, ${mainConvId}::uuid, ${readOnlyPartId}::uuid, 'member', 'authorised', 0),
        (${wsId}::uuid, ${mainConvId}::uuid, ${twoScopePartId}::uuid, 'member', 'authorised', 0),
        (${wsId}::uuid, ${mainConvId}::uuid, ${msgOnlyPartId}::uuid, 'member', 'authorised', 0),
        (${wsId}::uuid, ${mainConvId}::uuid, ${memReadOnlyPartId}::uuid, 'member', 'authorised', 0),
        (${wsId}::uuid, ${mainConvId}::uuid, ${contactPartId}::uuid, 'guest', 'authorised', 0),
        (${wsId}::uuid, ${secondConvId}::uuid, ${ownerPartId}::uuid, 'owner', 'authorised', 0),
        (${wsId}::uuid, ${secondConvId}::uuid, ${memberPartId}::uuid, 'member', 'authorised', 0),
        (${wsId}::uuid, ${secondConvId}::uuid, ${fullAgentPartId}::uuid, 'member', 'authorised', 0)
    `;

    runtimeDb = createRlsDb({ connectionString: RUNTIME_URL, max: 12 });
    lookupStore = createPgCredentialLookupStore(runtimeDb);
    runtime = createProcessRuntime(createRlsProcessLayer(runtimeDb));
    broker = createRealtimeBroker({
      rlsDb: runtimeDb,
      lookupStore,
      directDatabaseUrl: RUNTIME_URL,
      coalesceMs: 15,
    });
    const started = await broker.start();
    if (!started.ok) {
      throw new Error(started.error.reason);
    }

    app = createApiApp({
      runtime,
      lookupStore,
      jwtVerifier,
      realtimeBroker: broker,
    });
  });

  afterAll(async () => {
    await broker.shutdown();
    await runtime.dispose();
    await runtimeDb.close();
    await admin.end();
  });

  test("[control:b15-human-door] [control:b15-doors-api] human-only confirm and reject doors succeed for humans on REST and tRPC, reject agents with 403, and are excluded from MCP", async () => {
    const createRes = await app.fetch(
      new Request("http://localhost/v1/memories", {
        method: "POST",
        headers: headers(fullAgentToken),
        body: JSON.stringify({
          scope: "conversation",
          conversationId: mainConvId,
          kind: "decision",
          requestedStatus: "active",
          title: "Agent proposed decision",
          summary: null,
          body: "Must be human confirmed",
          tags: ["door-test"],
          knowledgeDomains: ["api"],
          sources: [],
          idempotencyKey: `hd-create-${randomUUID()}`,
        }),
      }),
    );
    expect(createRes.status).toBe(201);
    const createdBody = await createRes.json();
    expect(isRecord(createdBody) && isRecord(createdBody.record)).toBe(true);
    if (!isRecord(createdBody) || !isRecord(createdBody.record)) return;
    const memId = String(createdBody.record.id);
    expect(createdBody.record.status).toBe("proposed");

    const agentConfirmRest = await app.fetch(
      new Request("http://localhost/v1/memories/confirm", {
        method: "POST",
        headers: headers(fullAgentToken),
        body: JSON.stringify({
          memoryId: memId,
          expectedVersion: 1,
          expectedReplacedVersion: null,
          idempotencyKey: `hd-ac-rest-${randomUUID()}`,
        }),
      }),
    );
    expect(agentConfirmRest.status).toBe(403);
    const agentConfirmErr = await agentConfirmRest.json();
    expect(agentConfirmErr).toMatchObject({
      error: { code: "FORBIDDEN" },
    });

    const agentConfirmTrpc = await callTrpc(
      fullAgentToken,
      "memories.confirm",
      {
        memoryId: memId,
        expectedVersion: 1,
        expectedReplacedVersion: null,
        idempotencyKey: `hd-ac-trpc-${randomUUID()}`,
      },
    );
    expect(agentConfirmTrpc.status).toBe(403);

    const mcpList = await callMcp(ownerJwt, "tools/list", {});
    expect(mcpList.status).toBe(200);
    const listText = JSON.stringify(mcpList.body);
    expect(listText).not.toContain("confirm_memory");
    expect(listText).not.toContain("reject_memory");

    const mcpDirectConfirm = await callMcp(ownerJwt, "tools/call", {
      name: "confirm_memory",
      arguments: {
        memoryId: memId,
        expectedVersion: 1,
        expectedReplacedVersion: null,
        idempotencyKey: `hd-mcp-${randomUUID()}`,
      },
    });
    expect(JSON.stringify(mcpDirectConfirm.body)).toContain("INVALID_INPUT");

    const humanConfirmRest = await app.fetch(
      new Request("http://localhost/v1/memories/confirm", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          memoryId: memId,
          expectedVersion: 1,
          expectedReplacedVersion: null,
          idempotencyKey: `hd-hc-rest-${randomUUID()}`,
        }),
      }),
    );
    expect(humanConfirmRest.status).toBe(200);
    const confirmedBody = await humanConfirmRest.json();
    expect(
      isRecord(confirmedBody) &&
        isRecord(confirmedBody.record) &&
        confirmedBody.record.status === "active",
    ).toBe(true);

    const staleUpdate = await app.fetch(
      new Request("http://localhost/v1/memories/update", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          memoryId: memId,
          expectedVersion: 1,
          title: "Stale edit",
          idempotencyKey: `hd-stale-${randomUUID()}`,
        }),
      }),
    );
    expect(staleUpdate.status).toBe(409);
    const staleBody = await staleUpdate.json();
    expect(staleBody).toMatchObject({
      error: {
        code: "MEMORY_VERSION_CONFLICT",
        details: { memoryId: memId, currentVersion: 2 },
      },
    });

    const missingGet = await app.fetch(
      new Request(
        `http://localhost/v1/memories/detail?memoryId=${randomUUID()}`,
        {
          method: "GET",
          headers: headers(ownerJwt),
        },
      ),
    );
    expect(missingGet.status).toBe(404);
    expect(await missingGet.json()).toMatchObject({
      error: { code: "MEMORY_UNAVAILABLE" },
    });

    const create2 = await app.fetch(
      new Request("http://localhost/v1/memories", {
        method: "POST",
        headers: headers(fullAgentToken),
        body: JSON.stringify({
          scope: "conversation",
          conversationId: mainConvId,
          kind: "decision",
          requestedStatus: "active",
          title: "Decision to reject",
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
          sources: [],
          idempotencyKey: `hd-rej-c-${randomUUID()}`,
        }),
      }),
    );
    expect(create2.status).toBe(201);
    const c2Body = await create2.json();
    if (!isRecord(c2Body) || !isRecord(c2Body.record)) return;
    const mem2Id = String(c2Body.record.id);

    const rejectTrpc = await callTrpc(ownerJwt, "memories.reject", {
      memoryId: mem2Id,
      expectedVersion: 1,
      note: "Not agreed",
      idempotencyKey: `hd-rej-ok-${randomUUID()}`,
    });
    expect(rejectTrpc.status).toBe(200);
  });

  test("[control:b15-write-scopes] enforces alsoRequires memory:read on all memory write doors and messages:read on extract across REST, tRPC, and MCP", async () => {
    const msgRes = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: mainConvId,
          idempotencyKey: `ws-msg-${randomUUID()}`,
          blocks: [{ type: "text", text: "Fact: Write scope source" }],
        }),
      }),
    );
    expect(msgRes.status).toBe(201);
    const msgBody = await msgRes.json();
    if (!isRecord(msgBody)) return;
    const msgId = String(msgBody.id);

    const countRows = async () => {
      const [r, v, u] = await Promise.all([
        admin<
          { readonly c: string }[]
        >`select count(*)::text as c from public.memory_records where workspace_id = ${wsId}::uuid`,
        admin<
          { readonly c: string }[]
        >`select count(*)::text as c from public.memory_versions where workspace_id = ${wsId}::uuid`,
        admin<
          { readonly c: string }[]
        >`select count(*)::text as c from private.ai_usage_events where workspace_id = ${wsId}::uuid`,
      ]);
      return {
        r: Number(r[0]?.c ?? "0"),
        v: Number(v[0]?.c ?? "0"),
        u: Number(u[0]?.c ?? "0"),
      };
    };

    const seedRes = await app.fetch(
      new Request("http://localhost/v1/memories", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          scope: "conversation",
          conversationId: mainConvId,
          kind: "fact",
          requestedStatus: "active",
          title: "Seed for scope checks",
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
          sources: [],
          idempotencyKey: `ws-seed-${randomUUID()}`,
        }),
      }),
    );
    expect(seedRes.status).toBe(201);
    const seedBody = await seedRes.json();
    if (!isRecord(seedBody) || !isRecord(seedBody.record)) return;
    const seedMemId = String(seedBody.record.id);

    const beforeDenied = await countRows();
    for (const deniedToken of [writeOnlyToken, readOnlyToken] as const) {
      const restCreate = await app.fetch(
        new Request("http://localhost/v1/memories", {
          method: "POST",
          headers: headers(deniedToken),
          body: JSON.stringify({
            scope: "conversation",
            conversationId: mainConvId,
            kind: "fact",
            requestedStatus: "active",
            title: "Denied create",
            summary: null,
            body: null,
            tags: [],
            knowledgeDomains: [],
            sources: [],
            idempotencyKey: `ws-den-c-${randomUUID()}`,
          }),
        }),
      );
      expect(restCreate.status).toBe(403);

      const trpcUpdate = await callTrpc(deniedToken, "memories.update", {
        memoryId: seedMemId,
        expectedVersion: 1,
        title: "Denied update",
        idempotencyKey: `ws-den-u-${randomUUID()}`,
      });
      expect(trpcUpdate.status).toBe(403);

      const mcpDispute = await callMcp(deniedToken, "tools/call", {
        name: "dispute_memory",
        arguments: {
          memoryId: seedMemId,
          expectedVersion: 1,
          reason: "Denied dispute",
          idempotencyKey: `ws-den-d-${randomUUID()}`,
        },
      });
      expect(JSON.stringify(mcpDispute.body)).toContain("FORBIDDEN");

      const restExtract = await app.fetch(
        new Request("http://localhost/v1/memories/extract", {
          method: "POST",
          headers: headers(deniedToken),
          body: JSON.stringify({
            conversationId: mainConvId,
            scope: "conversation",
            messageIds: [msgId],
            idempotencyKey: `ws-den-e-${randomUUID()}`,
          }),
        }),
      );
      expect(restExtract.status).toBe(403);
    }
    expect(await countRows()).toEqual(beforeDenied);

    const twoScopeList = await callMcp(twoScopeToken, "tools/list", {});
    const twoTools =
      isRecord(twoScopeList.body) &&
      isRecord(twoScopeList.body.result) &&
      Array.isArray(twoScopeList.body.result.tools)
        ? twoScopeList.body.result.tools
            .map((t) =>
              isRecord(t) && typeof t.name === "string" ? t.name : "",
            )
            .filter((n) => n.includes("memor"))
        : [];
    expect(twoTools).toHaveLength(11);
    expect(twoTools).not.toContain("extract_memory_candidates");

    const twoCreate = await app.fetch(
      new Request("http://localhost/v1/memories", {
        method: "POST",
        headers: headers(twoScopeToken),
        body: JSON.stringify({
          scope: "conversation",
          conversationId: mainConvId,
          kind: "fact",
          requestedStatus: "active",
          title: "Two scope allowed",
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
          sources: [],
          idempotencyKey: `ws-2s-c-${randomUUID()}`,
        }),
      }),
    );
    expect(twoCreate.status).toBe(201);

    const twoExtract = await app.fetch(
      new Request("http://localhost/v1/memories/extract", {
        method: "POST",
        headers: headers(twoScopeToken),
        body: JSON.stringify({
          conversationId: mainConvId,
          scope: "conversation",
          messageIds: [msgId],
          idempotencyKey: `ws-2s-e-${randomUUID()}`,
        }),
      }),
    );
    expect(twoExtract.status).toBe(403);

    const threeScopeList = await callMcp(fullAgentToken, "tools/list", {});
    const threeTools =
      isRecord(threeScopeList.body) &&
      isRecord(threeScopeList.body.result) &&
      Array.isArray(threeScopeList.body.result.tools)
        ? threeScopeList.body.result.tools
            .map((t) =>
              isRecord(t) && typeof t.name === "string" ? t.name : "",
            )
            .filter((n) => n.includes("memor"))
        : [];
    expect(threeTools).toHaveLength(12);
    expect(threeTools).toContain("extract_memory_candidates");

    const threeExtract = await app.fetch(
      new Request("http://localhost/v1/memories/extract", {
        method: "POST",
        headers: headers(fullAgentToken),
        body: JSON.stringify({
          conversationId: mainConvId,
          scope: "conversation",
          messageIds: [msgId],
          idempotencyKey: `ws-3s-e-${randomUUID()}`,
        }),
      }),
    );
    expect(threeExtract.status).toBe(201);

    const faultKey = `ws-fault-${randomUUID()}`;
    let injectEncodingFault = true;
    const faultApp = createApiApp({
      runtime: {
        ...runtime,
        async runCreateMemory(principal, input) {
          const result = await runtime.runCreateMemory(principal, input);
          if (injectEncodingFault) {
            injectEncodingFault = false;
            throw new Error("simulated post-commit encoding fault");
          }
          return result;
        },
      },
      lookupStore,
      jwtVerifier: createJoseJwtVerifier({
        mode: "jwks",
        issuer: TEST_ISSUER,
        audience: TEST_AUDIENCE,
        jwks: { keys: [] },
      }),
    });
    const faultBody = JSON.stringify({
      scope: "conversation",
      conversationId: mainConvId,
      kind: "fact",
      requestedStatus: "active",
      title: "Faulted encode then replay",
      summary: null,
      body: null,
      tags: [],
      knowledgeDomains: [],
      sources: [],
      idempotencyKey: faultKey,
    });
    const firstFaultRes = await faultApp.fetch(
      new Request("http://localhost/v1/memories", {
        method: "POST",
        headers: headers(fullAgentToken),
        body: faultBody,
      }),
    );
    expect(firstFaultRes.status).toBe(500);
    const receiptRows = await admin<{ readonly c: string }[]>`
      select count(*)::text as c
      from public.memory_versions
      where workspace_id = ${wsId}::uuid
        and idempotency_key = ${faultKey}
    `;
    expect(Number(receiptRows[0]?.c ?? "0")).toBe(1);
    const retryAfterFault = await faultApp.fetch(
      new Request("http://localhost/v1/memories", {
        method: "POST",
        headers: headers(fullAgentToken),
        body: faultBody,
      }),
    );
    expect(retryAfterFault.status).toBe(201);
    const replayJson = await retryAfterFault.json();
    expect(isRecord(replayJson) && replayJson.replayed === true).toBe(true);
  });

  test("[control:b15-search-filters] enforces identical search filter semantics across REST, tRPC, and MCP", async () => {
    const token = `flt${randomUUID().replaceAll("-", "").slice(0, 8)}`;
    const cRes = await app.fetch(
      new Request("http://localhost/v1/memories", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          scope: "workspace",
          kind: "fact",
          requestedStatus: "active",
          title: `Filter match ${token}`,
          summary: null,
          body: null,
          tags: ["alpha", "beta"],
          knowledgeDomains: ["infra"],
          sources: [],
          idempotencyKey: `flt-c-${randomUUID()}`,
        }),
      }),
    );
    expect(cRes.status).toBe(201);

    const restComma = await app.fetch(
      new Request(
        `http://localhost/v1/memories/search?text=${token}&tags=alpha,beta`,
        { method: "GET", headers: headers(fullAgentToken) },
      ),
    );
    const restRepeated = await app.fetch(
      new Request(
        `http://localhost/v1/memories/search?text=${token}&tags=alpha&tags=beta`,
        { method: "GET", headers: headers(fullAgentToken) },
      ),
    );
    const trpcTags = await callTrpc(
      fullAgentToken,
      "memories.search",
      { text: token, tags: ["alpha", "beta"] },
      "GET",
    );
    const mcpTags = await callMcp(fullAgentToken, "tools/call", {
      name: "search_memories",
      arguments: { text: token, tags: ["alpha", "beta"] },
    });
    expect(restComma.status).toBe(200);
    expect(restRepeated.status).toBe(200);
    expect(trpcTags.status).toBe(200);
    expect(mcpTags.status).toBe(200);
    const commaJson = await restComma.json();
    const repJson = await restRepeated.json();
    expect(commaJson).toEqual(repJson);

    const restEmpty = await app.fetch(
      new Request(
        `http://localhost/v1/memories/search?text=${token}&statuses=`,
        { method: "GET", headers: headers(fullAgentToken) },
      ),
    );
    const trpcEmpty = await callTrpc(
      fullAgentToken,
      "memories.search",
      { text: token, statuses: [] },
      "GET",
    );
    const mcpEmpty = await callMcp(fullAgentToken, "tools/call", {
      name: "search_memories",
      arguments: { text: token, statuses: [] },
    });
    expect(restEmpty.status).toBe(400);
    expect(trpcEmpty.status).toBe(400);
    expect(JSON.stringify(mcpEmpty.body)).toContain("INVALID_INPUT");

    const restBadEnum = await app.fetch(
      new Request(
        `http://localhost/v1/memories/search?text=${token}&kinds=bogus`,
        { method: "GET", headers: headers(fullAgentToken) },
      ),
    );
    const trpcBadEnum = await callTrpc(
      fullAgentToken,
      "memories.search",
      { text: token, kinds: ["bogus"] },
      "GET",
    );
    expect(restBadEnum.status).toBe(400);
    expect(trpcBadEnum.status).toBe(400);

    const overLongText = "a".repeat(257);
    const restOverLong = await app.fetch(
      new Request(`http://localhost/v1/memories/search?text=${overLongText}`, {
        method: "GET",
        headers: headers(fullAgentToken),
      }),
    );
    const trpcOverLong = await callTrpc(
      fullAgentToken,
      "memories.search",
      { text: overLongText },
      "GET",
    );
    expect(restOverLong.status).toBe(400);
    expect(trpcOverLong.status).toBe(400);
  });

  test("[control:b15-realtime] enforces 7-principal memory.updated visibility, scope gating, and M18 queued pull re-check during in-flight heartbeat", async () => {
    const memReadOnlyStream = await app.fetch(
      new Request("http://localhost/v1/realtime/events", {
        method: "GET",
        headers: headers(memReadOnlyToken),
      }),
    );
    expect(memReadOnlyStream.status).toBe(403);
    expect(await memReadOnlyStream.json()).toMatchObject({
      error: { code: "FORBIDDEN", message: "missing messages:read scope" },
    });

    const issueHumanStream = async (jwt: string) => {
      const ticketRes = await app.fetch(
        new Request("http://localhost/v1/realtime/tickets", {
          method: "POST",
          headers: headers(jwt),
          body: JSON.stringify({}),
        }),
      );
      expect(ticketRes.status).toBe(201);
      const tBody = await ticketRes.json();
      if (!isRecord(tBody) || typeof tBody.ticket !== "string") {
        throw new Error("missing stream ticket");
      }
      const abort = new AbortController();
      const res = await app.fetch(
        new Request("http://localhost/v1/realtime/events", {
          method: "GET",
          headers: {
            authorization: `Bearer ${tBody.ticket}`,
            "x-nech-workspace-id": wsId,
          },
          signal: abort.signal,
        }),
      );
      expect(res.status).toBe(200);
      const col = collectSse(res);
      await col.waitFor((evts) => evts.some((e) => e.event === "ready"));
      return { col, abort };
    };

    const openBearerStream = async (tok: string) => {
      const abort = new AbortController();
      const res = await app.fetch(
        new Request("http://localhost/v1/realtime/events", {
          method: "GET",
          headers: headers(tok),
          signal: abort.signal,
        }),
      );
      expect(res.status).toBe(200);
      const col = collectSse(res);
      await col.waitFor((evts) => evts.some((e) => e.event === "ready"));
      return { col, abort };
    };

    const ownerStream = await issueHumanStream(ownerJwt);
    const adminStream = await issueHumanStream(adminJwt);
    const memberStream = await issueHumanStream(memberJwt);
    const fullAgentStream = await openBearerStream(fullAgentToken);
    const msgOnlyStream = await openBearerStream(msgOnlyToken);
    const contactStream = await openBearerStream(contactToken);

    try {
      const personalRes = await app.fetch(
        new Request("http://localhost/v1/memories", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            scope: "personal",
            kind: "fact",
            requestedStatus: "active",
            title: "Owner personal realtime",
            summary: null,
            body: null,
            tags: [],
            knowledgeDomains: [],
            sources: [],
            idempotencyKey: `rt-pers-${randomUUID()}`,
          }),
        }),
      );
      expect(personalRes.status).toBe(201);
      const pBody = await personalRes.json();
      const pMemId =
        isRecord(pBody) && isRecord(pBody.record)
          ? String(pBody.record.id)
          : "";

      await ownerStream.col.waitFor((evts) =>
        evts.some(
          (e) =>
            e.event === "memory.updated" &&
            isRecord(e.data) &&
            e.data.memoryId === pMemId,
        ),
      );

      const secondConvMem = await app.fetch(
        new Request("http://localhost/v1/memories", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            scope: "conversation",
            conversationId: secondConvId,
            kind: "fact",
            requestedStatus: "active",
            title: "Second channel realtime",
            summary: null,
            body: null,
            tags: [],
            knowledgeDomains: [],
            sources: [],
            idempotencyKey: `rt-sec-${randomUUID()}`,
          }),
        }),
      );
      expect(secondConvMem.status).toBe(201);
      const sBody = await secondConvMem.json();
      const sMemId =
        isRecord(sBody) && isRecord(sBody.record)
          ? String(sBody.record.id)
          : "";

      const wsMem = await app.fetch(
        new Request("http://localhost/v1/memories", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            scope: "workspace",
            kind: "fact",
            requestedStatus: "active",
            title: "Workspace realtime",
            summary: null,
            body: null,
            tags: [],
            knowledgeDomains: [],
            sources: [],
            idempotencyKey: `rt-ws-${randomUUID()}`,
          }),
        }),
      );
      expect(wsMem.status).toBe(201);
      const wBody = await wsMem.json();
      const wMemId =
        isRecord(wBody) && isRecord(wBody.record)
          ? String(wBody.record.id)
          : "";

      const sentinelMsg = await app.fetch(
        new Request("http://localhost/v1/messages", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            conversationId: mainConvId,
            idempotencyKey: `rt-sent-${randomUUID()}`,
            blocks: [{ type: "text", text: "Realtime flush sentinel" }],
          }),
        }),
      );
      expect(sentinelMsg.status).toBe(201);
      const sentBody = await sentinelMsg.json();
      const sentMsgId = isRecord(sentBody) ? String(sentBody.id) : "";

      const otherWsMemId = randomUUID();
      broker.injectNotification(
        JSON.stringify({
          t: "memory.updated",
          w: otherWsId,
          m: otherWsMemId,
          s: "w",
        }),
      );

      for (const s of [
        ownerStream,
        adminStream,
        memberStream,
        fullAgentStream,
        msgOnlyStream,
        contactStream,
      ] as const) {
        await s.col.waitFor((evts) =>
          evts.some(
            (e) =>
              e.event === "message.created" &&
              isRecord(e.data) &&
              e.data.messageId === sentMsgId,
          ),
        );
      }

      const memIdsOf = (evts: readonly ParsedSseEvent[]): string[] =>
        evts
          .filter((e) => e.event === "memory.updated" && isRecord(e.data))
          .map((e) => (isRecord(e.data) ? String(e.data.memoryId) : ""));

      expect(memIdsOf(ownerStream.col.events)).toContain(pMemId);
      expect(memIdsOf(ownerStream.col.events)).toContain(sMemId);
      expect(memIdsOf(ownerStream.col.events)).toContain(wMemId);
      expect(memIdsOf(ownerStream.col.events)).not.toContain(otherWsMemId);

      expect(memIdsOf(adminStream.col.events)).not.toContain(pMemId);
      expect(memIdsOf(adminStream.col.events)).not.toContain(sMemId);
      expect(memIdsOf(adminStream.col.events)).toContain(wMemId);

      expect(memIdsOf(memberStream.col.events)).not.toContain(pMemId);
      expect(memIdsOf(memberStream.col.events)).toContain(sMemId);
      expect(memIdsOf(memberStream.col.events)).toContain(wMemId);

      expect(memIdsOf(fullAgentStream.col.events)).not.toContain(pMemId);
      expect(memIdsOf(fullAgentStream.col.events)).toContain(sMemId);
      expect(memIdsOf(fullAgentStream.col.events)).toContain(wMemId);

      expect(memIdsOf(msgOnlyStream.col.events)).toHaveLength(0);
      expect(memIdsOf(contactStream.col.events)).toHaveLength(0);
    } finally {
      for (const s of [
        ownerStream,
        adminStream,
        memberStream,
        fullAgentStream,
        msgOnlyStream,
        contactStream,
      ] as const) {
        s.abort.abort();
        await s.col.cancel();
      }
    }

    const runM18BackpressureRace = async (
      mode:
        "conv-revoke-with-hb" | "scope-revoke-with-hb" | "scope-revoke-no-hb",
    ): Promise<void> => {
      const m18PartId = randomUUID();
      const m18ConnId = randomUUID();
      const m18CredId = randomUUID();
      const m18Token = `nech_pat_m18_${randomBytes(12).toString("hex")}`;
      await admin`
        insert into public.participants (id, workspace_id, kind, role, user_id, display_name)
        values (${m18PartId}::uuid, ${wsId}::uuid, 'agent', 'member', null, ${`M18 ${mode}`})
      `;
      await admin`
        insert into public.connections (id, workspace_id, participant_id, transport, provider, destination_url)
        values (${m18ConnId}::uuid, ${wsId}::uuid, ${m18PartId}::uuid, 'mcp', 'chatgpt', null)
      `;
      await admin`
        insert into private.credentials (
          id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes
        ) values (
          ${m18CredId}::uuid, ${wsId}::uuid, ${m18PartId}::uuid, ${m18ConnId}::uuid,
          null, 'machine', ${hashBearerToken(m18Token)},
          array['messages:read', 'memory:read']::text[]
        )
      `;
      await admin`
        insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
          (${wsId}::uuid, ${mainConvId}::uuid, ${m18PartId}::uuid, 'member'),
          (${wsId}::uuid, ${secondConvId}::uuid, ${m18PartId}::uuid, 'member')
      `;

      let pauseNextHeartbeat = false;
      const hbReadActive = Promise.withResolvers<void>();
      const releaseHb = Promise.withResolvers<void>();
      const queuedVerified = Promise.withResolvers<void>();
      let verifyCount = 0;

      const m18Broker = createRealtimeBroker({
        rlsDb: runtimeDb,
        lookupStore,
        coalesceMs: 10,
        heartbeatMs: mode === "scope-revoke-no-hb" ? 60_000 : 40,
        verifyAccess: async (
          db: RlsDb,
          principal: ParticipantPrincipal,
          conversationIds: readonly ConversationId[],
        ): Promise<
          import("@nech/auth").Result<VerifiedRealtimeAccess, StorageFailure>
        > => {
          verifyCount += 1;
          const result = await verifyRealtimeAccess(
            db,
            principal,
            conversationIds,
          );
          if (verifyCount === 2) {
            queuedVerified.resolve();
          } else if (pauseNextHeartbeat) {
            pauseNextHeartbeat = false;
            hbReadActive.resolve();
            await releaseHb.promise;
          }
          return result;
        },
      });
      m18Broker.setListenerReadyForTest(true);

      const abort = new AbortController();
      try {
        const res = await m18Broker.handleStreamRequest(
          new Request("http://localhost/v1/realtime/events", {
            method: "GET",
            headers: headers(m18Token),
            signal: abort.signal,
          }),
        );
        expect(res.status).toBe(200);
        const reader = res.body?.getReader();
        if (reader === undefined) throw new Error("missing stream body");

        const secretMemId = randomUUID();
        m18Broker.injectNotification(
          JSON.stringify({
            t: "memory.updated",
            w: wsId,
            m: secretMemId,
            s: "c",
            c: secondConvId,
          }),
        );
        await queuedVerified.promise;
        await Bun.sleep(20);

        if (mode !== "scope-revoke-no-hb") {
          pauseNextHeartbeat = true;
          await hbReadActive.promise;
        }

        if (mode === "conv-revoke-with-hb") {
          await admin`
            update public.conversation_members
            set revoked_at = now()
            where workspace_id = ${wsId}::uuid
              and conversation_id = ${secondConvId}::uuid
              and participant_id = ${m18PartId}::uuid
          `;
        } else {
          await admin`
            update private.credentials
            set scopes = array['messages:read']::text[]
            where id = ${m18CredId}::uuid
          `;
        }

        const decoder = new TextDecoder();
        const collected: ParsedSseEvent[] = [];
        let buf = "";
        const parseChunk = (bytes: Uint8Array): void => {
          buf += decoder.decode(bytes, { stream: true });
          let idx = buf.indexOf("\n\n");
          while (idx !== -1) {
            const block = buf.slice(0, idx);
            buf = buf.slice(idx + 2);
            idx = buf.indexOf("\n\n");
            let ev = "message";
            let data = "";
            for (const line of block.split("\n")) {
              if (line.startsWith("event:")) ev = line.slice(6).trim();
              else if (line.startsWith("data:")) data += line.slice(5).trim();
            }
            if (data !== "") {
              try {
                collected.push({ event: ev, data: JSON.parse(data) });
              } catch {
                collected.push({ event: ev, data });
              }
            }
          }
        };

        const firstChunk = await reader.read();
        if (!firstChunk.done && firstChunk.value !== undefined) {
          parseChunk(firstChunk.value);
        }
        const pullPromise = reader.read();
        await Bun.sleep(25);
        if (mode !== "scope-revoke-no-hb") {
          releaseHb.resolve();
        }

        const followMsgId = randomUUID();
        m18Broker.injectNotification(
          JSON.stringify({
            t: "message.created",
            w: wsId,
            c: mainConvId,
            m: followMsgId,
            s: "1",
          }),
        );

        const secondChunk = await pullPromise;
        if (!secondChunk.done && secondChunk.value !== undefined) {
          parseChunk(secondChunk.value);
        }

        const deadline = Date.now() + 2500;
        while (
          Date.now() < deadline &&
          !collected.some(
            (e) =>
              e.event === "message.created" &&
              isRecord(e.data) &&
              e.data.messageId === followMsgId,
          )
        ) {
          const next = await Promise.race([
            reader.read(),
            Bun.sleep(100).then(() => ({
              done: false as const,
              value: undefined,
            })),
          ]);
          if (next.done) break;
          if (next.value !== undefined) parseChunk(next.value);
        }

        expect(
          collected.some(
            (e) =>
              e.event === "message.created" &&
              isRecord(e.data) &&
              e.data.messageId === followMsgId,
          ),
        ).toBe(true);
        expect(
          collected.some(
            (e) =>
              e.event === "memory.updated" &&
              isRecord(e.data) &&
              e.data.memoryId === secretMemId,
          ),
        ).toBe(false);

        abort.abort();
        await reader.cancel().catch(() => {});
      } finally {
        releaseHb.resolve();
        await m18Broker.shutdown();
      }
    };

    await runM18BackpressureRace("conv-revoke-with-hb");
    await runM18BackpressureRace("scope-revoke-with-hb");
    await runM18BackpressureRace("scope-revoke-no-hb");
  }, 20000);

  test("extracts replacement hints against active neighbours whose titles contain leading-hyphen tokens", async () => {
    const seedUtc = await app.fetch(
      new Request("http://localhost/v1/memories", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          scope: "conversation",
          conversationId: mainConvId,
          kind: "fact",
          requestedStatus: "active",
          title: "UTC offset is -5 hours",
          summary: null,
          body: "Fact: UTC offset is -5 hours",
          tags: [],
          knowledgeDomains: [],
          sources: [],
          idempotencyKey: `dash-utc-seed-${randomUUID()}`,
        }),
      }),
    );
    expect(seedUtc.status).toBe(201);
    const seedUtcBody = await seedUtc.json();
    const seedUtcId =
      isRecord(seedUtcBody) && isRecord(seedUtcBody.record)
        ? String(seedUtcBody.record.id)
        : "";

    const seedForce = await app.fetch(
      new Request("http://localhost/v1/memories", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          scope: "conversation",
          conversationId: mainConvId,
          kind: "instruction",
          requestedStatus: "active",
          title: "Always deploy with --force flag",
          summary: null,
          body: "Always deploy with --force flag",
          tags: [],
          knowledgeDomains: [],
          sources: [],
          idempotencyKey: `dash-force-seed-${randomUUID()}`,
        }),
      }),
    );
    expect(seedForce.status).toBe(201);
    const seedForceBody = await seedForce.json();
    const seedForceId =
      isRecord(seedForceBody) && isRecord(seedForceBody.record)
        ? String(seedForceBody.record.id)
        : "";

    const msgRes = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: mainConvId,
          idempotencyKey: `dash-msg-${randomUUID()}`,
          blocks: [
            {
              type: "text",
              text: "Fact: UTC offset is -4 hours\nNever deploy with --force flag",
            },
          ],
        }),
      }),
    );
    expect(msgRes.status).toBe(201);
    const msgBody = await msgRes.json();
    const msgId = isRecord(msgBody) ? String(msgBody.id) : "";

    const extractRes = await app.fetch(
      new Request("http://localhost/v1/memories/extract", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: mainConvId,
          scope: "conversation",
          messageIds: [msgId],
          idempotencyKey: `dash-ext-${randomUUID()}`,
        }),
      }),
    );
    expect(extractRes.status).toBe(201);
    const extractBody = await extractRes.json();
    expect(isRecord(extractBody)).toBe(true);
    const records =
      isRecord(extractBody) && Array.isArray(extractBody.records)
        ? extractBody.records
        : [];
    const byTitle = new Map<string, string | null>();
    for (const rec of records) {
      if (isRecord(rec) && typeof rec.title === "string") {
        byTitle.set(
          rec.title,
          typeof rec.replacesMemoryId === "string"
            ? rec.replacesMemoryId
            : null,
        );
      }
    }
    expect(byTitle.get("UTC offset is -4 hours")).toBe(seedUtcId);
    expect(byTitle.get("Never deploy with --force flag")).toBe(seedForceId);
  });

  test("verifies once per burst on active streams and once on backpressured queue resume", async () => {
    let verifyCount = 0;
    const burstBroker = createRealtimeBroker({
      rlsDb: runtimeDb,
      lookupStore,
      coalesceMs: 15,
      heartbeatMs: 60_000,
      verifyAccess: async (
        db: RlsDb,
        principal: ParticipantPrincipal,
        conversationIds: readonly ConversationId[],
      ) => {
        verifyCount += 1;
        return verifyRealtimeAccess(db, principal, conversationIds);
      },
    });
    burstBroker.setListenerReadyForTest(true);

    const activeAbort = new AbortController();
    const pausedAbort = new AbortController();
    try {
      const activeRes = await burstBroker.handleStreamRequest(
        new Request("http://localhost/v1/realtime/events", {
          method: "GET",
          headers: headers(fullAgentToken),
          signal: activeAbort.signal,
        }),
      );
      expect(activeRes.status).toBe(200);
      const activeCol = collectSse(activeRes);
      await activeCol.waitFor(
        (evts) =>
          evts.some((e) => e.event === "ready") &&
          evts.some((e) => e.event === "resync"),
      );

      verifyCount = 0;
      const msgIds: string[] = [];
      for (let i = 0; i < 40; i += 1) {
        const id = randomUUID();
        msgIds.push(id);
        burstBroker.injectNotification(
          JSON.stringify({
            t: "message.created",
            w: wsId,
            c: mainConvId,
            m: id,
            s: String(100 + i),
          }),
        );
      }
      await activeCol.waitFor(
        (evts) =>
          evts.filter((e) => e.event === "message.created").length === 40,
      );
      expect(verifyCount).toBe(1);

      verifyCount = 0;
      for (let i = 0; i < 40; i += 1) {
        burstBroker.injectNotification(
          JSON.stringify({
            t: "memory.updated",
            w: wsId,
            m: randomUUID(),
            s: "c",
            c: mainConvId,
          }),
        );
      }
      await activeCol.waitFor(
        (evts) =>
          evts.filter((e) => e.event === "memory.updated").length === 40,
      );
      expect(verifyCount).toBe(1);

      activeAbort.abort();
      await activeCol.cancel();

      const pausedRes = await burstBroker.handleStreamRequest(
        new Request("http://localhost/v1/realtime/events", {
          method: "GET",
          headers: headers(fullAgentToken),
          signal: pausedAbort.signal,
        }),
      );
      expect(pausedRes.status).toBe(200);

      verifyCount = 0;
      for (let i = 0; i < 40; i += 1) {
        burstBroker.injectNotification(
          JSON.stringify({
            t: "memory.updated",
            w: wsId,
            m: randomUUID(),
            s: "c",
            c: mainConvId,
          }),
        );
      }
      const waitQueuedDeadline = Date.now() + 2000;
      while (verifyCount < 1 && Date.now() < waitQueuedDeadline) {
        await Bun.sleep(10);
      }
      await Bun.sleep(25);
      expect(verifyCount).toBe(1);

      const pausedCol = collectSse(pausedRes);
      await pausedCol.waitFor(
        (evts) =>
          evts.filter((e) => e.event === "memory.updated").length === 40,
      );
      expect(verifyCount).toBe(2);

      pausedAbort.abort();
      await pausedCol.cancel();
    } finally {
      activeAbort.abort();
      pausedAbort.abort();
      await burstBroker.shutdown();
    }
  }, 15000);

  test("rejects memory extraction whose combined message text exceeds 200,000 code points with 400 INVALID_INPUT", async () => {
    const overBlocks = Array.from({ length: 13 }, () => ({
      type: "text" as const,
      text: "aaaa ".repeat(3_200),
    }));
    const overMsgRes = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: mainConvId,
          idempotencyKey: `ext-over-msg-${randomUUID()}`,
          blocks: overBlocks,
        }),
      }),
    );
    expect(overMsgRes.status).toBe(201);
    const overMsgBody = await overMsgRes.json();
    const overMsgId = isRecord(overMsgBody) ? String(overMsgBody.id) : "";

    const overExtract = await app.fetch(
      new Request("http://localhost/v1/memories/extract", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: mainConvId,
          scope: "conversation",
          messageIds: [overMsgId],
          idempotencyKey: `ext-over-cap-${randomUUID()}`,
        }),
      }),
    );
    expect(overExtract.status).toBe(400);
    expect(await overExtract.json()).toMatchObject({
      error: { code: "INVALID_INPUT" },
    });

    const okBlocks = Array.from({ length: 12 }, (_, idx) => ({
      type: "text" as const,
      text:
        idx === 0
          ? `Fact: Boundary extract fits cap\n${"bbbb ".repeat(3_190)}`
          : "bbbb ".repeat(3_200),
    }));
    const okMsgRes = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: mainConvId,
          idempotencyKey: `ext-ok-msg-${randomUUID()}`,
          blocks: okBlocks,
        }),
      }),
    );
    expect(okMsgRes.status).toBe(201);
    const okMsgBody = await okMsgRes.json();
    const okMsgId = isRecord(okMsgBody) ? String(okMsgBody.id) : "";

    const okExtract = await app.fetch(
      new Request("http://localhost/v1/memories/extract", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: mainConvId,
          scope: "conversation",
          messageIds: [okMsgId],
          idempotencyKey: `ext-ok-cap-${randomUUID()}`,
        }),
      }),
    );
    expect(okExtract.status).toBe(201);
  });

  test("resolves conflict neighbours across combining-mark scripts, Turkish dotted I, Greek capitals, and NFD accents", async () => {
    const scripts: readonly {
      readonly label: string;
      readonly token: string;
    }[] = [
      { label: "Hindi", token: "बैकअप" },
      { label: "Tamil", token: "காப்புப்பிரதி" },
      { label: "Thai", token: "สำรองข้อมูล" },
      { label: "Arabic", token: "احْتِيَاطِيٌّ" },
      { label: "Turkish", token: "İstanbul" },
      { label: "Greek", token: "ΑΝΤΙΓΡΑΦΩΝ" },
      { label: "NFD", token: "cafe\u0301" },
    ];

    const seedByTitle = new Map<string, string>();
    for (const s of scripts) {
      const seedRes = await app.fetch(
        new Request("http://localhost/v1/memories", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            scope: "conversation",
            conversationId: mainConvId,
            kind: "instruction",
            requestedStatus: "active",
            title: `Always ${s.token}`,
            summary: null,
            body: `Always ${s.token}`,
            tags: [],
            knowledgeDomains: [],
            sources: [],
            idempotencyKey: `script-seed-${s.label}-${randomUUID()}`,
          }),
        }),
      );
      expect(seedRes.status).toBe(201);
      const seedBody = await seedRes.json();
      const seedId =
        isRecord(seedBody) && isRecord(seedBody.record)
          ? String(seedBody.record.id)
          : "";
      seedByTitle.set(`Never ${s.token}`, seedId);
    }

    const msgRes = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: mainConvId,
          idempotencyKey: `script-msg-${randomUUID()}`,
          blocks: [
            {
              type: "text",
              text: scripts.map((s) => `Never ${s.token}`).join("\n"),
            },
          ],
        }),
      }),
    );
    expect(msgRes.status).toBe(201);
    const msgBody = await msgRes.json();
    const msgId = isRecord(msgBody) ? String(msgBody.id) : "";

    const extractRes = await app.fetch(
      new Request("http://localhost/v1/memories/extract", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: mainConvId,
          scope: "conversation",
          messageIds: [msgId],
          idempotencyKey: `script-ext-${randomUUID()}`,
        }),
      }),
    );
    expect(extractRes.status).toBe(201);
    const extractBody = await extractRes.json();
    const records =
      isRecord(extractBody) && Array.isArray(extractBody.records)
        ? extractBody.records
        : [];
    const replacesByTitle = new Map<string, string | null>();
    for (const rec of records) {
      if (isRecord(rec) && typeof rec.title === "string") {
        replacesByTitle.set(
          rec.title,
          typeof rec.replacesMemoryId === "string"
            ? rec.replacesMemoryId
            : null,
        );
      }
    }
    for (const s of scripts) {
      const title = `Never ${s.token}`;
      expect(replacesByTitle.get(title)).toBe(seedByTitle.get(title));
    }
  });

  test("refreshes lastDrainAt when pull starts a resume access check so stallTimer does not close a resuming stream", async () => {
    let verifyCalls = 0;
    const queuedReady = Promise.withResolvers<void>();
    const stallBroker = createRealtimeBroker({
      rlsDb: runtimeDb,
      lookupStore,
      coalesceMs: 10,
      heartbeatMs: 60_000,
      stallTimeoutMs: 400,
      verifyAccess: async (
        db: RlsDb,
        principal: ParticipantPrincipal,
        conversationIds: readonly ConversationId[],
      ) => {
        verifyCalls += 1;
        if (verifyCalls >= 3) {
          await Bun.sleep(140);
        }
        const res = await verifyRealtimeAccess(db, principal, conversationIds);
        if (verifyCalls === 2) {
          queuedReady.resolve();
        }
        return res;
      },
    });
    stallBroker.setListenerReadyForTest(true);

    const abort = new AbortController();
    try {
      const openedAt = Date.now();
      const res = await stallBroker.handleStreamRequest(
        new Request("http://localhost/v1/realtime/events", {
          method: "GET",
          headers: headers(fullAgentToken),
          signal: abort.signal,
        }),
      );
      expect(res.status).toBe(200);

      const expectedIds: string[] = [];
      for (let i = 0; i < 10; i += 1) {
        const memId = randomUUID();
        expectedIds.push(memId);
        stallBroker.injectNotification(
          JSON.stringify({
            t: "memory.updated",
            w: wsId,
            m: memId,
            s: "c",
            c: mainConvId,
          }),
        );
      }
      await queuedReady.promise;

      const waitUntilResumeMs = Math.max(0, 340 - (Date.now() - openedAt));
      if (waitUntilResumeMs > 0) {
        await Bun.sleep(waitUntilResumeMs);
      }

      const col = collectSse(res);
      await col.waitFor(
        (evts) =>
          evts.filter((e) => e.event === "memory.updated").length === 10,
        2500,
      );
      const deliveredIds = col.events
        .filter((e) => e.event === "memory.updated" && isRecord(e.data))
        .map((e) => (isRecord(e.data) ? String(e.data.memoryId) : ""));
      expect(deliveredIds).toEqual(expectedIds);

      abort.abort();
      await col.cancel();
    } finally {
      abort.abort();
      await stallBroker.shutdown();
    }
  }, 15000);

  test("rejects U+0000 NUL characters in memory search and create doors with 400 INVALID_INPUT instead of 503", async () => {
    const restSearch = await app.fetch(
      new Request("http://localhost/v1/memories/search?text=hello%00world", {
        method: "GET",
        headers: headers(fullAgentToken),
      }),
    );
    expect(restSearch.status).toBe(400);
    expect(await restSearch.json()).toMatchObject({
      error: { code: "INVALID_INPUT" },
    });

    const trpcSearch = await callTrpc(
      fullAgentToken,
      "memories.search",
      { text: "hello\u0000world" },
      "GET",
    );
    expect(trpcSearch.status).toBe(400);

    const mcpSearch = await callMcp(fullAgentToken, "tools/call", {
      name: "search_memories",
      arguments: { text: "hello\u0000world" },
    });
    expect(JSON.stringify(mcpSearch.body)).toContain("INVALID_INPUT");
    expect(JSON.stringify(mcpSearch.body)).not.toContain("STORAGE_UNAVAILABLE");

    const restCreate = await app.fetch(
      new Request("http://localhost/v1/memories", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          scope: "workspace",
          kind: "fact",
          requestedStatus: "active",
          title: "Bad\u0000title",
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
          sources: [],
          idempotencyKey: `nul-create-${randomUUID()}`,
        }),
      }),
    );
    expect(restCreate.status).toBe(400);
    expect(await restCreate.json()).toMatchObject({
      error: { code: "INVALID_INPUT" },
    });

    const restCreateBody = await app.fetch(
      new Request("http://localhost/v1/memories", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          scope: "workspace",
          kind: "fact",
          requestedStatus: "active",
          title: "Good title",
          summary: null,
          body: "Bad\u0000body",
          tags: [],
          knowledgeDomains: [],
          sources: [],
          idempotencyKey: `nul-body-${randomUUID()}`,
        }),
      }),
    );
    expect(restCreateBody.status).toBe(400);
    expect(await restCreateBody.json()).toMatchObject({
      error: { code: "INVALID_INPUT" },
    });
  });

  test("rejects lone UTF-16 surrogates in memory URL sources and NUL or lone surrogates in handoff memory notes with 400 INVALID_INPUT", async () => {
    const restUrlLone = await app.fetch(
      new Request("http://localhost/v1/memories", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          scope: "workspace",
          kind: "fact",
          requestedStatus: "active",
          title: "Lone surrogate source url",
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
          sources: [{ kind: "url", url: "https://example.com/\ud800" }],
          idempotencyKey: `lone-url-rest-${randomUUID()}`,
        }),
      }),
    );
    expect(restUrlLone.status).toBe(400);
    expect(await restUrlLone.json()).toMatchObject({
      error: { code: "INVALID_INPUT" },
    });

    const mcpUrlLone = await callMcp(fullAgentToken, "tools/call", {
      name: "create_memory",
      arguments: {
        scope: "workspace",
        kind: "fact",
        requestedStatus: "active",
        title: "Lone surrogate source url mcp",
        sources: [{ kind: "url", url: "https://example.com/\udc00" }],
        idempotencyKey: `lone-url-mcp-${randomUUID()}`,
      },
    });
    expect(JSON.stringify(mcpUrlLone.body)).toContain("INVALID_INPUT");
    expect(JSON.stringify(mcpUrlLone.body)).not.toContain(
      "STORAGE_UNAVAILABLE",
    );

    const seedRes = await app.fetch(
      new Request("http://localhost/v1/memories", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          scope: "workspace",
          kind: "fact",
          requestedStatus: "active",
          title: "Seed memory for handoff note test",
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
          sources: [],
          idempotencyKey: `ho-note-seed-${randomUUID()}`,
        }),
      }),
    );
    expect(seedRes.status).toBe(201);
    const seedBody = await seedRes.json();
    const seedId =
      isRecord(seedBody) && isRecord(seedBody.record)
        ? String(seedBody.record.id)
        : "";

    for (const badNote of ["bad\u0000note", "bad\ud800note"]) {
      const restHandoff = await app.fetch(
        new Request("http://localhost/v1/handoffs", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            conversationId: mainConvId,
            recipientParticipantId: memberPartId,
            title: "Handoff memory note validation",
            objective: "Check invalid unicode rejection",
            summary: "Summary text",
            expectedResult: "Expected text",
            memories: [{ memoryId: seedId, note: badNote }],
            idempotencyKey: `ho-bad-note-${randomUUID()}`,
          }),
        }),
      );
      expect(restHandoff.status).toBe(400);
      expect(await restHandoff.json()).toMatchObject({
        error: { code: "INVALID_INPUT" },
      });
    }
  });

  test("detects conflicts across mixed-case Greek final sigma and Turkish dotted I in both directions", async () => {
    const pairs: readonly {
      readonly label: string;
      readonly seedToken: string;
      readonly extractToken: string;
    }[] = [
      {
        label: "greek-lower-to-upper",
        seedToken: "κόσμος",
        extractToken: "ΚΌΣΜΟΣ",
      },
      {
        label: "greek-upper-to-lower",
        seedToken: "ΣΤΌΧΟΣ",
        extractToken: "στόχος",
      },
      {
        label: "turkish-nfc-to-nfd",
        seedToken: "İskenderun",
        extractToken: "I\u0307skenderun",
      },
      {
        label: "turkish-nfd-to-nfc",
        seedToken: "I\u0307zmir",
        extractToken: "İzmir",
      },
    ];

    const seedByExtractTitle = new Map<string, string>();
    for (const pair of pairs) {
      const seedRes = await app.fetch(
        new Request("http://localhost/v1/memories", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            scope: "conversation",
            conversationId: mainConvId,
            kind: "instruction",
            requestedStatus: "active",
            title: `Always ${pair.seedToken}`,
            summary: null,
            body: `Always ${pair.seedToken}`,
            tags: [],
            knowledgeDomains: [],
            sources: [],
            idempotencyKey: `case-seed-${pair.label}-${randomUUID()}`,
          }),
        }),
      );
      expect(seedRes.status).toBe(201);
      const seedBody = await seedRes.json();
      const seedId =
        isRecord(seedBody) && isRecord(seedBody.record)
          ? String(seedBody.record.id)
          : "";
      seedByExtractTitle.set(`Never ${pair.extractToken}`, seedId);
    }

    const msgRes = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: mainConvId,
          idempotencyKey: `case-msg-${randomUUID()}`,
          blocks: [
            {
              type: "text",
              text: pairs.map((p) => `Never ${p.extractToken}`).join("\n"),
            },
          ],
        }),
      }),
    );
    expect(msgRes.status).toBe(201);
    const msgBody = await msgRes.json();
    const msgId = isRecord(msgBody) ? String(msgBody.id) : "";

    const extractRes = await app.fetch(
      new Request("http://localhost/v1/memories/extract", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: mainConvId,
          scope: "conversation",
          messageIds: [msgId],
          idempotencyKey: `case-ext-${randomUUID()}`,
        }),
      }),
    );
    expect(extractRes.status).toBe(201);
    const extractBody = await extractRes.json();
    const records =
      isRecord(extractBody) && Array.isArray(extractBody.records)
        ? extractBody.records
        : [];
    const replacesByTitle = new Map<string, string | null>();
    for (const rec of records) {
      if (isRecord(rec) && typeof rec.title === "string") {
        replacesByTitle.set(
          rec.title,
          typeof rec.replacesMemoryId === "string"
            ? rec.replacesMemoryId
            : null,
        );
      }
    }
    for (const pair of pairs) {
      const title = `Never ${pair.extractToken}`;
      expect(replacesByTitle.get(title)).toBe(seedByExtractTitle.get(title));
    }
  });

  test("normalizes mixed Greek sigma, mixed Turkish dotted I, and Unicode 16 case forms identically in search index and query", async () => {
    const isolatedPairs: readonly {
      readonly label: string;
      readonly seedToken: string;
      readonly extractToken: string;
    }[] = [
      {
        label: "gr-mixed-1",
        seedToken: "κόσμος-ΦΩΣ",
        extractToken: "ΚΌΣΜΟΣ-φως",
      },
      {
        label: "gr-mixed-2",
        seedToken: "ΚΌΣΜΟΣ-φως",
        extractToken: "κόσμος-ΦΩΣ",
      },
      {
        label: "tr-mixed-1",
        seedToken: "İYI\u0307",
        extractToken: "İYİ",
      },
      {
        label: "tr-mixed-2",
        seedToken: "İYİ",
        extractToken: "İYI\u0307",
      },
      {
        label: "u16-cap-to-low",
        seedToken: "x\uA7CBy",
        extractToken: "x\u0264y",
      },
      {
        label: "u16-low-to-cap",
        seedToken: "x\u0264y",
        extractToken: "x\uA7CBy",
      },
    ];

    for (const pair of isolatedPairs) {
      const chRes = await app.fetch(
        new Request("http://localhost/v1/channels", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            slug: `norm-${pair.label}-${randomUUID().slice(0, 6)}`,
            name: `Norm ${pair.label}`,
            kind: "private_channel",
            memberParticipantIds: [],
          }),
        }),
      );
      expect(chRes.status).toBe(201);
      const chBody = await chRes.json();
      const convId = isRecord(chBody) ? String(chBody.conversationId) : "";

      const seedRes = await app.fetch(
        new Request("http://localhost/v1/memories", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            scope: "conversation",
            conversationId: convId,
            kind: "instruction",
            requestedStatus: "active",
            title: `Always ${pair.seedToken}`,
            summary: null,
            body: `Always ${pair.seedToken}`,
            tags: [],
            knowledgeDomains: [],
            sources: [],
            idempotencyKey: `norm-seed-${pair.label}-${randomUUID()}`,
          }),
        }),
      );
      expect(seedRes.status).toBe(201);
      const seedBody = await seedRes.json();
      const seedId =
        isRecord(seedBody) && isRecord(seedBody.record)
          ? String(seedBody.record.id)
          : "";

      const searchRes = await app.fetch(
        new Request(
          `http://localhost/v1/memories/search?text=${encodeURIComponent(pair.extractToken)}&scope=conversation&conversationId=${encodeURIComponent(convId)}`,
          {
            method: "GET",
            headers: headers(ownerJwt),
          },
        ),
      );
      expect(searchRes.status).toBe(200);
      const searchBody = await searchRes.json();
      const hits =
        isRecord(searchBody) && Array.isArray(searchBody.hits)
          ? searchBody.hits
          : [];
      expect(
        hits.some(
          (h) => isRecord(h) && isRecord(h.record) && h.record.id === seedId,
        ),
      ).toBe(true);

      const msgRes = await app.fetch(
        new Request("http://localhost/v1/messages", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            conversationId: convId,
            idempotencyKey: `norm-msg-${pair.label}-${randomUUID()}`,
            blocks: [{ type: "text", text: `Never ${pair.extractToken}` }],
          }),
        }),
      );
      expect(msgRes.status).toBe(201);
      const msgBody = await msgRes.json();
      const msgId = isRecord(msgBody) ? String(msgBody.id) : "";

      const extractRes = await app.fetch(
        new Request("http://localhost/v1/memories/extract", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            conversationId: convId,
            scope: "conversation",
            messageIds: [msgId],
            idempotencyKey: `norm-ext-${pair.label}-${randomUUID()}`,
          }),
        }),
      );
      expect(extractRes.status).toBe(201);
      const extractBody = await extractRes.json();
      const firstRec =
        isRecord(extractBody) &&
        Array.isArray(extractBody.records) &&
        isRecord(extractBody.records[0])
          ? extractBody.records[0]
          : null;
      expect(firstRec?.replacesMemoryId).toBe(seedId);
    }
  });

  test("preserves trailing title words during conflict neighbour search without variant displacement", async () => {
    const chRes = await app.fetch(
      new Request("http://localhost/v1/channels", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          slug: `trail-${randomUUID().slice(0, 6)}`,
          name: "Trailing Word Preservation",
          kind: "private_channel",
          memberParticipantIds: [],
        }),
      }),
    );
    expect(chRes.status).toBe(201);
    const chBody = await chRes.json();
    const convId = isRecord(chBody) ? String(chBody.conversationId) : "";

    const seedRes = await app.fetch(
      new Request("http://localhost/v1/memories", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          scope: "conversation",
          conversationId: convId,
          kind: "instruction",
          requestedStatus: "active",
          title: "Always deploy",
          summary: null,
          body: "Always deploy",
          tags: [],
          knowledgeDomains: [],
          sources: [],
          idempotencyKey: `trail-seed-${randomUUID()}`,
        }),
      }),
    );
    expect(seedRes.status).toBe(201);
    const seedBody = await seedRes.json();
    const seedId =
      isRecord(seedBody) && isRecord(seedBody.record)
        ? String(seedBody.record.id)
        : "";

    const extractTitle = `Never İ${"x".repeat(118)} deploy`;
    const msgRes = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: convId,
          idempotencyKey: `trail-msg-${randomUUID()}`,
          blocks: [{ type: "text", text: extractTitle }],
        }),
      }),
    );
    expect(msgRes.status).toBe(201);
    const msgBody = await msgRes.json();
    const msgId = isRecord(msgBody) ? String(msgBody.id) : "";

    const extractRes = await app.fetch(
      new Request("http://localhost/v1/memories/extract", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: convId,
          scope: "conversation",
          messageIds: [msgId],
          idempotencyKey: `trail-ext-${randomUUID()}`,
        }),
      }),
    );
    expect(extractRes.status).toBe(201);
    const extractBody = await extractRes.json();
    const firstRec =
      isRecord(extractBody) &&
      Array.isArray(extractBody.records) &&
      isRecord(extractBody.records[0])
        ? extractBody.records[0]
        : null;
    expect(firstRec?.replacesMemoryId).toBe(seedId);

    const ch2Res = await app.fetch(
      new Request("http://localhost/v1/channels", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          slug: `trail-exact-${randomUUID().slice(0, 6)}`,
          name: "Trailing Exact Match",
          kind: "private_channel",
          memberParticipantIds: [],
        }),
      }),
    );
    expect(ch2Res.status).toBe(201);
    const ch2Body = await ch2Res.json();
    const conv2Id = isRecord(ch2Body) ? String(ch2Body.conversationId) : "";

    const seed2Title = `Always I\u0307${"x".repeat(118)} deploy`;
    const seed2Res = await app.fetch(
      new Request("http://localhost/v1/memories", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          scope: "conversation",
          conversationId: conv2Id,
          kind: "instruction",
          requestedStatus: "active",
          title: seed2Title,
          summary: null,
          body: seed2Title,
          tags: [],
          knowledgeDomains: [],
          sources: [],
          idempotencyKey: `trail-seed2-${randomUUID()}`,
        }),
      }),
    );
    expect(seed2Res.status).toBe(201);
    const seed2Body = await seed2Res.json();
    const seed2Id =
      isRecord(seed2Body) && isRecord(seed2Body.record)
        ? String(seed2Body.record.id)
        : "";

    const msg2Res = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: conv2Id,
          idempotencyKey: `trail-msg2-${randomUUID()}`,
          blocks: [{ type: "text", text: extractTitle }],
        }),
      }),
    );
    expect(msg2Res.status).toBe(201);
    const msg2Body = await msg2Res.json();
    const msg2Id = isRecord(msg2Body) ? String(msg2Body.id) : "";

    const ext2Res = await app.fetch(
      new Request("http://localhost/v1/memories/extract", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: conv2Id,
          scope: "conversation",
          messageIds: [msg2Id],
          idempotencyKey: `trail-ext2-${randomUUID()}`,
        }),
      }),
    );
    expect(ext2Res.status).toBe(201);
    const ext2Body = await ext2Res.json();
    const firstRec2 =
      isRecord(ext2Body) &&
      Array.isArray(ext2Body.records) &&
      isRecord(ext2Body.records[0])
        ? ext2Body.records[0]
        : null;
    expect(firstRec2?.replacesMemoryId).toBe(seed2Id);
  });

  test("matches decomposed uppercase and lowercase accented pairs that only precompose in lowercase", async () => {
    const pairs: readonly {
      readonly label: string;
      readonly seedToken: string;
      readonly extractToken: string;
    }[] = [
      { label: "j-caron-u2l", seedToken: "J\u030C", extractToken: "j\u030C" },
      { label: "j-caron-l2u", seedToken: "j\u030C", extractToken: "J\u030C" },
      { label: "h-line-u2l", seedToken: "H\u0331", extractToken: "h\u0331" },
      { label: "t-diaer-u2l", seedToken: "T\u0308", extractToken: "t\u0308" },
      { label: "w-ring-u2l", seedToken: "W\u030A", extractToken: "w\u030A" },
      { label: "y-ring-u2l", seedToken: "Y\u030A", extractToken: "y\u030A" },
    ];

    for (const pair of pairs) {
      const chRes = await app.fetch(
        new Request("http://localhost/v1/channels", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            slug: `nfd-${pair.label}-${randomUUID().slice(0, 6)}`,
            name: `NFD ${pair.label}`,
            kind: "private_channel",
            memberParticipantIds: [],
          }),
        }),
      );
      expect(chRes.status).toBe(201);
      const chBody = await chRes.json();
      const convId = isRecord(chBody) ? String(chBody.conversationId) : "";

      const seedRes = await app.fetch(
        new Request("http://localhost/v1/memories", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            scope: "conversation",
            conversationId: convId,
            kind: "instruction",
            requestedStatus: "active",
            title: `Always ${pair.seedToken}`,
            summary: null,
            body: `Always ${pair.seedToken}`,
            tags: [],
            knowledgeDomains: [],
            sources: [],
            idempotencyKey: `nfd-seed-${pair.label}-${randomUUID()}`,
          }),
        }),
      );
      expect(seedRes.status).toBe(201);
      const seedBody = await seedRes.json();
      const seedId =
        isRecord(seedBody) && isRecord(seedBody.record)
          ? String(seedBody.record.id)
          : "";

      const searchRes = await app.fetch(
        new Request(
          `http://localhost/v1/memories/search?text=${encodeURIComponent(pair.extractToken)}&scope=conversation&conversationId=${encodeURIComponent(convId)}`,
          {
            method: "GET",
            headers: headers(ownerJwt),
          },
        ),
      );
      expect(searchRes.status).toBe(200);
      const searchBody = await searchRes.json();
      const hits =
        isRecord(searchBody) && Array.isArray(searchBody.hits)
          ? searchBody.hits
          : [];
      expect(
        hits.some(
          (h) => isRecord(h) && isRecord(h.record) && h.record.id === seedId,
        ),
      ).toBe(true);

      const msgRes = await app.fetch(
        new Request("http://localhost/v1/messages", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            conversationId: convId,
            idempotencyKey: `nfd-msg-${pair.label}-${randomUUID()}`,
            blocks: [{ type: "text", text: `Never ${pair.extractToken}` }],
          }),
        }),
      );
      expect(msgRes.status).toBe(201);
      const msgBody = await msgRes.json();
      const msgId = isRecord(msgBody) ? String(msgBody.id) : "";

      const extractRes = await app.fetch(
        new Request("http://localhost/v1/memories/extract", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            conversationId: convId,
            scope: "conversation",
            messageIds: [msgId],
            idempotencyKey: `nfd-ext-${pair.label}-${randomUUID()}`,
          }),
        }),
      );
      expect(extractRes.status).toBe(201);
      const extractBody = await extractRes.json();
      const firstRec =
        isRecord(extractBody) &&
        Array.isArray(extractBody.records) &&
        isRecord(extractBody.records[0])
          ? extractBody.records[0]
          : null;
      expect(firstRec?.replacesMemoryId).toBe(seedId);
    }
  });

  test("matches a shorter equivalent token when an earlier decomposed form exceeded the 256-code-point budget", async () => {
    const chRes = await app.fetch(
      new Request("http://localhost/v1/channels", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          slug: `dedupe-${randomUUID().slice(0, 6)}`,
          name: "Shorter Form Boundary",
          kind: "private_channel",
          memberParticipantIds: [],
        }),
      }),
    );
    expect(chRes.status).toBe(201);
    const chBody = await chRes.json();
    const convId = isRecord(chBody) ? String(chBody.conversationId) : "";

    const seedRes = await app.fetch(
      new Request("http://localhost/v1/memories", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          scope: "conversation",
          conversationId: convId,
          kind: "instruction",
          requestedStatus: "active",
          title: "Always İzmir",
          summary: null,
          body: "Always İzmir",
          tags: [],
          knowledgeDomains: [],
          sources: [],
          idempotencyKey: `dedupe-seed-${randomUUID()}`,
        }),
      }),
    );
    expect(seedRes.status).toBe(201);
    const seedBody = await seedRes.json();
    const seedId =
      isRecord(seedBody) && isRecord(seedBody.record)
        ? String(seedBody.record.id)
        : "";

    const paddedNums = Array.from(
      { length: 25 },
      (_, idx) => `k${String(idx + 1).padStart(2, "0")}`,
    ).join(" ");
    const extractTitle = `Never gate000 ${paddedNums} I\u0307zmir İzmir`;
    const msgRes = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: convId,
          idempotencyKey: `dedupe-msg-${randomUUID()}`,
          blocks: [{ type: "text", text: extractTitle }],
        }),
      }),
    );
    expect(msgRes.status).toBe(201);
    const msgBody = await msgRes.json();
    const msgId = isRecord(msgBody) ? String(msgBody.id) : "";

    const extractRes = await app.fetch(
      new Request("http://localhost/v1/memories/extract", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: convId,
          scope: "conversation",
          messageIds: [msgId],
          idempotencyKey: `dedupe-ext-${randomUUID()}`,
        }),
      }),
    );
    expect(extractRes.status).toBe(201);
    const extractBody = await extractRes.json();
    const firstRec =
      isRecord(extractBody) &&
      Array.isArray(extractBody.records) &&
      isRecord(extractBody.records[0])
        ? extractBody.records[0]
        : null;
    expect(firstRec?.replacesMemoryId).toBe(seedId);
  });

  test("extracts replacement hints across mixed precomposed and decomposed Unicode forms", async () => {
    const pairs: readonly {
      readonly label: string;
      readonly seedToken: string;
      readonly extractToken: string;
    }[] = [
      {
        label: "j-caron-nfd-nfc",
        seedToken: "J\u030C",
        extractToken: "\u01F0",
      },
      {
        label: "j-caron-nfc-nfd",
        seedToken: "\u01F0",
        extractToken: "J\u030C",
      },
      { label: "h-line-nfd-nfc", seedToken: "H\u0331", extractToken: "\u1E96" },
      {
        label: "latin-nfd-nfc",
        seedToken: "cafe\u0301",
        extractToken: "café",
      },
      {
        label: "hangul-nfc-nfd",
        seedToken: "\uAC00",
        extractToken: "\u1100\u1161",
      },
    ];

    for (const pair of pairs) {
      const chRes = await app.fetch(
        new Request("http://localhost/v1/channels", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            slug: `uform-${pair.label}-${randomUUID().slice(0, 6)}`,
            name: `UForm ${pair.label}`,
            kind: "private_channel",
            memberParticipantIds: [],
          }),
        }),
      );
      expect(chRes.status).toBe(201);
      const chBody = await chRes.json();
      const convId = isRecord(chBody) ? String(chBody.conversationId) : "";

      const seedRes = await app.fetch(
        new Request("http://localhost/v1/memories", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            scope: "conversation",
            conversationId: convId,
            kind: "instruction",
            requestedStatus: "active",
            title: `Always ${pair.seedToken}`,
            summary: null,
            body: `Always ${pair.seedToken}`,
            tags: [],
            knowledgeDomains: [],
            sources: [],
            idempotencyKey: `uform-seed-${pair.label}-${randomUUID()}`,
          }),
        }),
      );
      expect(seedRes.status).toBe(201);
      const seedBody = await seedRes.json();
      const seedId =
        isRecord(seedBody) && isRecord(seedBody.record)
          ? String(seedBody.record.id)
          : "";

      const msgRes = await app.fetch(
        new Request("http://localhost/v1/messages", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            conversationId: convId,
            idempotencyKey: `uform-msg-${pair.label}-${randomUUID()}`,
            blocks: [{ type: "text", text: `Never ${pair.extractToken}` }],
          }),
        }),
      );
      expect(msgRes.status).toBe(201);
      const msgBody = await msgRes.json();
      const msgId = isRecord(msgBody) ? String(msgBody.id) : "";

      const extractRes = await app.fetch(
        new Request("http://localhost/v1/memories/extract", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            conversationId: convId,
            scope: "conversation",
            messageIds: [msgId],
            idempotencyKey: `uform-ext-${pair.label}-${randomUUID()}`,
          }),
        }),
      );
      expect(extractRes.status).toBe(201);
      const extractBody = await extractRes.json();
      const firstRec =
        isRecord(extractBody) &&
        Array.isArray(extractBody.records) &&
        isRecord(extractBody.records[0])
          ? extractBody.records[0]
          : null;
      expect(firstRec?.replacesMemoryId).toBe(seedId);
    }
  });

  test("deduplicates equivalent Unicode spellings in neighbour queries so trailing deploy keeps its replacement hint", async () => {
    const k24 = Array.from(
      { length: 24 },
      (_, idx) => `k${String(idx + 1).padStart(2, "0")}`,
    ).join(" ");
    const k23 = Array.from(
      { length: 23 },
      (_, idx) => `k${String(idx + 1).padStart(2, "0")}`,
    ).join(" ");
    const cases: readonly { readonly label: string; readonly title: string }[] =
      [
        {
          label: "j-caron-dup",
          title: `Never gate000 ${k24} J\u030C \u01F0 deploy`,
        },
        {
          label: "hangul-dup",
          title: `Never gate000 ${k24} \u1100\u1161 \uAC00 deploy`,
        },
        {
          label: "latin-dup",
          title: `Never gate000 ${k23} cafe\u0301 café deploy`,
        },
      ];

    for (const c of cases) {
      const chRes = await app.fetch(
        new Request("http://localhost/v1/channels", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            slug: `ndup-${c.label}-${randomUUID().slice(0, 6)}`,
            name: `NDup ${c.label}`,
            kind: "private_channel",
            memberParticipantIds: [],
          }),
        }),
      );
      expect(chRes.status).toBe(201);
      const chBody = await chRes.json();
      const convId = isRecord(chBody) ? String(chBody.conversationId) : "";

      const seedRes = await app.fetch(
        new Request("http://localhost/v1/memories", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            scope: "conversation",
            conversationId: convId,
            kind: "instruction",
            requestedStatus: "active",
            title: "Always deploy",
            summary: null,
            body: "Always deploy",
            tags: [],
            knowledgeDomains: [],
            sources: [],
            idempotencyKey: `ndup-seed-${c.label}-${randomUUID()}`,
          }),
        }),
      );
      expect(seedRes.status).toBe(201);
      const seedBody = await seedRes.json();
      const seedId =
        isRecord(seedBody) && isRecord(seedBody.record)
          ? String(seedBody.record.id)
          : "";

      const msgRes = await app.fetch(
        new Request("http://localhost/v1/messages", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            conversationId: convId,
            idempotencyKey: `ndup-msg-${c.label}-${randomUUID()}`,
            blocks: [{ type: "text", text: c.title }],
          }),
        }),
      );
      expect(msgRes.status).toBe(201);
      const msgBody = await msgRes.json();
      const msgId = isRecord(msgBody) ? String(msgBody.id) : "";

      const extractRes = await app.fetch(
        new Request("http://localhost/v1/memories/extract", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            conversationId: convId,
            scope: "conversation",
            messageIds: [msgId],
            idempotencyKey: `ndup-ext-${c.label}-${randomUUID()}`,
          }),
        }),
      );
      expect(extractRes.status).toBe(201);
      const extractBody = await extractRes.json();
      const firstRec =
        isRecord(extractBody) &&
        Array.isArray(extractBody.records) &&
        isRecord(extractBody.records[0])
          ? extractBody.records[0]
          : null;
      expect(firstRec?.replacesMemoryId).toBe(seedId);
    }
  });

  test("preserves polarity across NFC and NFD accented words containing English polarity prefixes", async () => {
    const directions: readonly {
      readonly label: string;
      readonly seedTitle: string;
      readonly dupTitle: string;
      readonly contraTitle: string;
    }[] = [
      {
        label: "nfc-seed",
        seedTitle: "Always archive notícias",
        dupTitle: "Always archive noti\u0301cias",
        contraTitle: "Never archive noti\u0301cias",
      },
      {
        label: "nfd-seed",
        seedTitle: "Always archive noti\u0301cias",
        dupTitle: "Always archive notícias",
        contraTitle: "Never archive notícias",
      },
    ];

    for (const dir of directions) {
      const chRes = await app.fetch(
        new Request("http://localhost/v1/channels", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            slug: `pol-${dir.label}-${randomUUID().slice(0, 6)}`,
            name: `Pol ${dir.label}`,
            kind: "private_channel",
            memberParticipantIds: [],
          }),
        }),
      );
      expect(chRes.status).toBe(201);
      const chBody = await chRes.json();
      const convId = isRecord(chBody) ? String(chBody.conversationId) : "";

      const seedRes = await app.fetch(
        new Request("http://localhost/v1/memories", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            scope: "conversation",
            conversationId: convId,
            kind: "instruction",
            requestedStatus: "active",
            title: dir.seedTitle,
            summary: null,
            body: dir.seedTitle,
            tags: [],
            knowledgeDomains: [],
            sources: [],
            idempotencyKey: `pol-seed-${dir.label}-${randomUUID()}`,
          }),
        }),
      );
      expect(seedRes.status).toBe(201);
      const seedBody = await seedRes.json();
      const seedId =
        isRecord(seedBody) && isRecord(seedBody.record)
          ? String(seedBody.record.id)
          : "";

      const dupMsgRes = await app.fetch(
        new Request("http://localhost/v1/messages", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            conversationId: convId,
            idempotencyKey: `pol-dup-msg-${dir.label}-${randomUUID()}`,
            blocks: [{ type: "text", text: dir.dupTitle }],
          }),
        }),
      );
      expect(dupMsgRes.status).toBe(201);
      const dupMsgBody = await dupMsgRes.json();
      const dupMsgId = isRecord(dupMsgBody) ? String(dupMsgBody.id) : "";

      const dupExtRes = await app.fetch(
        new Request("http://localhost/v1/memories/extract", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            conversationId: convId,
            scope: "conversation",
            messageIds: [dupMsgId],
            idempotencyKey: `pol-dup-ext-${dir.label}-${randomUUID()}`,
          }),
        }),
      );
      expect(dupExtRes.status).toBe(201);
      const dupExtBody = await dupExtRes.json();
      const dupRec =
        isRecord(dupExtBody) &&
        Array.isArray(dupExtBody.records) &&
        isRecord(dupExtBody.records[0])
          ? dupExtBody.records[0]
          : null;
      expect(dupRec?.replacesMemoryId).toBeNull();

      const contraMsgRes = await app.fetch(
        new Request("http://localhost/v1/messages", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            conversationId: convId,
            idempotencyKey: `pol-con-msg-${dir.label}-${randomUUID()}`,
            blocks: [{ type: "text", text: dir.contraTitle }],
          }),
        }),
      );
      expect(contraMsgRes.status).toBe(201);
      const contraMsgBody = await contraMsgRes.json();
      const contraMsgId = isRecord(contraMsgBody)
        ? String(contraMsgBody.id)
        : "";

      const contraExtRes = await app.fetch(
        new Request("http://localhost/v1/memories/extract", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            conversationId: convId,
            scope: "conversation",
            messageIds: [contraMsgId],
            idempotencyKey: `pol-con-ext-${dir.label}-${randomUUID()}`,
          }),
        }),
      );
      expect(contraExtRes.status).toBe(201);
      const contraExtBody = await contraExtRes.json();
      const contraRec =
        isRecord(contraExtBody) &&
        Array.isArray(contraExtBody.records) &&
        isRecord(contraExtBody.records[0])
          ? contraExtBody.records[0]
          : null;
      expect(contraRec?.replacesMemoryId).toBe(seedId);
    }
  });

  test("folds consecutive combining dots above idempotently in search, deduplication, and conflict replacement", async () => {
    const chRes = await app.fetch(
      new Request("http://localhost/v1/channels", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          slug: `dots-${randomUUID().slice(0, 6)}`,
          name: "Consecutive Dots Idempotence",
          kind: "private_channel",
          memberParticipantIds: [],
        }),
      }),
    );
    expect(chRes.status).toBe(201);
    const chBody = await chRes.json();
    const convId = isRecord(chBody) ? String(chBody.conversationId) : "";

    const seedRes = await app.fetch(
      new Request("http://localhost/v1/memories", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          scope: "conversation",
          conversationId: convId,
          kind: "instruction",
          requestedStatus: "active",
          title: "Always İzmir",
          summary: null,
          body: "Always İzmir",
          tags: [],
          knowledgeDomains: [],
          sources: [],
          idempotencyKey: `dots-seed-${randomUUID()}`,
        }),
      }),
    );
    expect(seedRes.status).toBe(201);
    const seedBody = await seedRes.json();
    const seedId =
      isRecord(seedBody) && isRecord(seedBody.record)
        ? String(seedBody.record.id)
        : "";

    const searchRes = await app.fetch(
      new Request(
        `http://localhost/v1/memories/search?text=${encodeURIComponent("İ\u0307zmir")}&scope=conversation&conversationId=${encodeURIComponent(convId)}`,
        {
          method: "GET",
          headers: headers(ownerJwt),
        },
      ),
    );
    expect(searchRes.status).toBe(200);
    const searchBody = await searchRes.json();
    const hits =
      isRecord(searchBody) && Array.isArray(searchBody.hits)
        ? searchBody.hits
        : [];
    expect(
      hits.some(
        (h) => isRecord(h) && isRecord(h.record) && h.record.id === seedId,
      ),
    ).toBe(true);

    const msgRes = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: convId,
          idempotencyKey: `dots-msg-${randomUUID()}`,
          blocks: [
            { type: "text", text: "Never İ\u0307zmir\nNever i\u0307zmir" },
          ],
        }),
      }),
    );
    expect(msgRes.status).toBe(201);
    const msgBody = await msgRes.json();
    const msgId = isRecord(msgBody) ? String(msgBody.id) : "";

    const extractRes = await app.fetch(
      new Request("http://localhost/v1/memories/extract", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: convId,
          scope: "conversation",
          messageIds: [msgId],
          idempotencyKey: `dots-ext-${randomUUID()}`,
        }),
      }),
    );
    expect(extractRes.status).toBe(201);
    const extractBody = await extractRes.json();
    const records =
      isRecord(extractBody) && Array.isArray(extractBody.records)
        ? extractBody.records
        : [];
    expect(records).toHaveLength(1);
    const firstRec = isRecord(records[0]) ? records[0] : null;
    expect(firstRec?.replacesMemoryId).toBe(seedId);
  });

  test("treats repeated and non-breaking spaces in multi-word negation identically across both line orders", async () => {
    const chRes = await app.fetch(
      new Request("http://localhost/v1/channels", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          slug: `ws-neg-${randomUUID().slice(0, 6)}`,
          name: "Whitespace Negation Parity",
          kind: "private_channel",
          memberParticipantIds: [],
        }),
      }),
    );
    expect(chRes.status).toBe(201);
    const chBody = await chRes.json();
    const convId = isRecord(chBody) ? String(chBody.conversationId) : "";

    const seedRes = await app.fetch(
      new Request("http://localhost/v1/memories", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          scope: "conversation",
          conversationId: convId,
          kind: "instruction",
          requestedStatus: "active",
          title: "No longer support",
          summary: null,
          body: "No longer support",
          tags: [],
          knowledgeDomains: [],
          sources: [],
          idempotencyKey: `ws-neg-seed-${randomUUID()}`,
        }),
      }),
    );
    expect(seedRes.status).toBe(201);

    const payloads = [
      "Instruction: No  longer support",
      "Instruction: No\u00A0longer support",
      "Instruction: No longer support\nInstruction: No  longer support",
      "Instruction: No  longer support\nInstruction: No longer support",
      "Instruction: No\u00A0longer support\nInstruction: No longer support",
    ];

    for (const [idx, text] of payloads.entries()) {
      const msgRes = await app.fetch(
        new Request("http://localhost/v1/messages", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            conversationId: convId,
            idempotencyKey: `ws-neg-msg-${idx}-${randomUUID()}`,
            blocks: [{ type: "text", text }],
          }),
        }),
      );
      expect(msgRes.status).toBe(201);
      const msgBody = await msgRes.json();
      const msgId = isRecord(msgBody) ? String(msgBody.id) : "";

      const extractRes = await app.fetch(
        new Request("http://localhost/v1/memories/extract", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            conversationId: convId,
            scope: "conversation",
            messageIds: [msgId],
            idempotencyKey: `ws-neg-ext-${idx}-${randomUUID()}`,
          }),
        }),
      );
      expect(extractRes.status).toBe(201);
      const extractBody = await extractRes.json();
      const records =
        isRecord(extractBody) && Array.isArray(extractBody.records)
          ? extractBody.records
          : [];
      expect(records).toHaveLength(1);
      const firstRec = isRecord(records[0]) ? records[0] : null;
      expect(firstRec?.replacesMemoryId).toBeNull();
    }
  });
});
