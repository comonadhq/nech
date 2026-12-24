import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { matchEarlierApproval } from "@nech/contracts";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  type RlsDb,
} from "@nech/db";
import {
  createProcessRuntime,
  createRlsProcessLayer,
  isRecord,
  listConnectionApprovalsContract,
  type NechProcessRuntime,
} from "@nech/runtime";
import postgres from "postgres";
import {
  ADMIN_URL,
  RUNTIME_URL,
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "../../../packages/db/tests/test-env";
import { createApiApp } from "../src/main";

const LOOPBACK = "http://127.0.0.1:4111/callback";
const API_ORIGIN = "https://api.nech.example";
const RESOURCE = `${API_ORIGIN}/mcp`;

function record(value: unknown) {
  if (!isRecord(value)) throw new Error("expected a JSON object");
  return value;
}

function field(value: unknown, key: string) {
  const text = record(value)[key];
  if (typeof text !== "string") throw new Error(`missing ${key}`);
  return text;
}

describe("GET /v1/connection-approvals", () => {
  let admin: postgres.Sql;
  let db: RlsDb;
  let runtime: NechProcessRuntime;
  let app: ReturnType<typeof createApiApp>;

  beforeAll(() => {
    admin = postgres(ADMIN_URL, { max: 4 });
    db = createRlsDb({ connectionString: RUNTIME_URL, max: 6 });
    runtime = createProcessRuntime(createRlsProcessLayer(db));
    app = createApiApp({
      runtime,
      lookupStore: createPgCredentialLookupStore(db),
      jwtVerifier: createTestHumanJwtVerifier(),
      publicApiOrigin: API_ORIGIN,
      webOrigin: "https://app.nech.example",
    });
  });
  afterAll(async () => {
    await runtime.dispose();
    await db.close();
    await admin.end({ timeout: 5 });
  });

  async function workspace() {
    const ws = randomUUID();
    await admin`insert into public.workspaces (id, slug, name) values (${ws}, ${`b18-${ws.slice(0, 8)}`}, 'B18')`;
    return ws;
  }
  async function human(ws: string, role: string, user: string = randomUUID()) {
    const id = randomUUID();
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values (${id}, ${ws}, 'human', ${role}, ${user}, 'Human')`;
    return { id, user };
  }
  async function agent(ws: string, owner: string | null, name = "Bot") {
    const id = randomUUID();
    await admin`insert into public.participants (id, workspace_id, kind, role, display_name, owner_participant_id) values (${id}, ${ws}, 'agent', 'member', ${name}, ${owner})`;
    return id;
  }
  async function connection(
    ws: string,
    participant: string,
    transport = "mcp",
  ) {
    const id = randomUUID();
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider, destination_url) values (${id}, ${ws}, ${participant}, ${transport}, 'claude-code', ${transport === "webhook" ? "https://hooks.example.com/x" : null})`;
    return id;
  }
  async function client(name: string) {
    const id = randomUUID();
    await admin`insert into private.oauth_clients (id, client_name, redirect_uris, scopes) values (${id}, ${name}, ${[LOOPBACK]}, ${["messages:read"]})`;
    return id;
  }
  async function approve(input: {
    ws: string;
    connection: string;
    by: string;
    client: string;
    at: string;
    redirect?: string;
    consumed?: string;
    family?: boolean;
  }) {
    await admin`insert into private.oauth_authorization_codes
      (code_hash, client_id, workspace_id, connection_id, approved_by_participant_id, redirect_uri, resource, code_challenge, scopes, created_at, expires_at, consumed_at, exchanged_family_id)
      values (${randomBytes(32).toString("hex")}, ${input.client}, ${input.ws}, ${input.connection}, ${input.by}, ${input.redirect ?? LOOPBACK}, ${RESOURCE}, ${randomBytes(32).toString("base64url")}, ${["messages:read", "knowledge:read"]}, ${input.at}::timestamptz, ${input.at}::timestamptz + interval '60 seconds', ${input.consumed ?? null}, ${input.family === true ? randomUUID() : null})`;
  }
  function humanHeaders(ws: string, user: string) {
    return {
      authorization: `Bearer ${signHumanTestJwt(user)}`,
      "x-nech-workspace-id": ws,
      "content-type": "application/json",
    };
  }
  function read(ws: string, user: string) {
    return app.request("/v1/connection-approvals", {
      headers: humanHeaders(ws, user),
    });
  }
  async function approvals(ws: string, user: string) {
    const response = await read(ws, user);
    expect(response.status).toBe(200);
    const decoded = await listConnectionApprovalsContract.outputStandardSchema[
      "~standard"
    ].validate(await response.json());
    if (decoded.issues) throw new Error("approvals do not match the contract");
    return decoded.value;
  }
  async function names(ws: string, user: string) {
    return (await approvals(ws, user)).approvals.map((row) => row.clientName);
  }
  async function base() {
    const ws = await workspace();
    const owner = await human(ws, "owner");
    const bot = await agent(ws, owner.id);
    const conn = await connection(ws, bot);
    const own = await client("Own Client");
    await approve({
      ws,
      connection: conn,
      by: owner.id,
      client: own,
      at: "2026-12-01T10:00:00Z",
    });
    return { ws, owner, bot, conn, own };
  }

  test("[control:b18-own-approvals-only] another member, an admin and the same person in another Workspace read no approval of this person", async () => {
    const f = await base();
    const member = await human(f.ws, "member");
    const adminUser = await human(f.ws, "admin");
    const otherWs = await workspace();
    await human(otherWs, "owner", f.owner.user);
    await approve({
      ws: f.ws,
      connection: f.conn,
      by: adminUser.id,
      client: await client("Admin Client"),
      at: "2026-12-03T10:00:00Z",
    });

    expect(await names(f.ws, f.owner.user)).toEqual(["Own Client"]);
    expect(await names(f.ws, member.user)).toEqual([]);
    expect(await names(f.ws, adminUser.user)).toEqual([]);
    expect(await names(otherWs, f.owner.user)).toEqual([]);
  });

  test("[control:b18-approvals-no-token] a token of an AI cannot read the approvals of its owner", async () => {
    const f = await base();
    const issued = await app.request("/v1/connection-credentials", {
      method: "POST",
      headers: humanHeaders(f.ws, f.owner.user),
      body: JSON.stringify({
        connectionId: f.conn,
        scopes: ["messages:read", "knowledge:read"],
      }),
    });
    expect(issued.status).toBe(201);
    const rawToken = field(await issued.json(), "rawToken");
    expect(rawToken).toStartWith("nech_pat_");
    const machine = await app.request("/v1/connection-approvals", {
      headers: {
        authorization: `Bearer ${rawToken}`,
        "x-nech-workspace-id": f.ws,
      },
    });
    expect(machine.status).toBe(403);
    expect(await machine.json()).toMatchObject({
      error: { code: "FORBIDDEN" },
    });
  });

  test("[control:b18-approvals-current-owner] a new owner, a revoked connection and a revoked AI end the access to an approval", async () => {
    const transferred = await base();
    const heir = await human(transferred.ws, "member");
    await admin`update public.participants set owner_participant_id = ${heir.id} where id = ${transferred.bot}`;
    expect(await names(transferred.ws, transferred.owner.user)).toEqual([]);
    expect(await names(transferred.ws, heir.user)).toEqual([]);

    const closed = await base();
    await admin`update public.connections set status = 'revoked', revoked_at = now() where id = ${closed.conn}`;
    expect(await names(closed.ws, closed.owner.user)).toEqual([]);

    const removed = await base();
    await admin`update public.participants set revoked_at = now() where id = ${removed.bot}`;
    expect(await names(removed.ws, removed.owner.user)).toEqual([]);
  });

  test("[control:b18-approval-states] approved, exchanged, failed and expired codes each report only the recorded sign-in", async () => {
    const f = await base();
    const waiting = new Date(Date.now() - 1000);
    const states = [
      { name: "Approved", at: waiting.toISOString() },
      {
        name: "Exchanged",
        at: "2026-12-04T10:00:00.000Z",
        consumed: "2026-12-04T10:00:05.000Z",
        family: true,
      },
      {
        name: "Failed",
        at: "2026-12-03T10:00:00.000Z",
        consumed: "2026-12-03T10:00:05.000Z",
      },
      { name: "Expired", at: "2026-12-02T10:00:00.000Z" },
    ];
    for (const { name, ...state } of states) {
      await approve({
        ws: f.ws,
        connection: f.conn,
        by: f.owner.id,
        client: await client(name),
        ...state,
      });
    }
    const body = await approvals(f.ws, f.owner.user);
    expect(
      body.approvals.slice(0, 4).map((row) => ({
        name: row.clientName,
        approvedAt: row.approvedAt,
        signedInAt: row.signedInAt,
        codeExpiresAt: row.codeExpiresAt,
        open: Date.parse(row.codeExpiresAt) > Date.parse(body.observedAt),
      })),
    ).toEqual([
      {
        name: "Approved",
        approvedAt: waiting.toISOString(),
        signedInAt: null,
        codeExpiresAt: new Date(waiting.getTime() + 60_000).toISOString(),
        open: true,
      },
      {
        name: "Exchanged",
        approvedAt: "2026-12-04T10:00:00.000Z",
        signedInAt: "2026-12-04T10:00:05.000Z",
        codeExpiresAt: "2026-12-04T10:01:00.000Z",
        open: false,
      },
      {
        name: "Failed",
        approvedAt: "2026-12-03T10:00:00.000Z",
        signedInAt: null,
        codeExpiresAt: "2026-12-03T10:01:00.000Z",
        open: false,
      },
      {
        name: "Expired",
        approvedAt: "2026-12-02T10:00:00.000Z",
        signedInAt: null,
        codeExpiresAt: "2026-12-02T10:01:00.000Z",
        open: false,
      },
    ]);
  });

  test("[control:b18-reuse-keeps-one-agent] a second sign-in of the same client reuses the AI, also when the plan limit is full", async () => {
    const ws = await workspace();
    const owner = await human(ws, "owner");
    const general = randomUUID();
    await admin`insert into public.conversations (id, workspace_id, kind) values (${general}, ${ws}, 'public_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values (${general}, ${ws}, 'general', 'General', 'General')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values (${ws}, ${general}, ${owner.id}, 'owner')`;

    const post = (path: string, body: unknown) =>
      app.request(path, {
        method: "POST",
        headers: humanHeaders(ws, owner.user),
        body: JSON.stringify(body),
      });
    const register = async () => {
      const response = await app.request("/oauth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_name: "Claude Code",
          redirect_uris: ["http://127.0.0.1/callback"],
          token_endpoint_auth_method: "none",
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
        }),
      });
      expect(response.status).toBe(201);
      return field(await response.json(), "client_id");
    };
    const allow = async (
      clientId: string,
      redirectUri: string,
      target: Readonly<Record<string, string>>,
    ) => {
      const verifier = randomBytes(32).toString("base64url");
      const response = await post("/v1/oauth/approve", {
        clientId,
        redirectUri,
        codeChallenge: createHash("sha256")
          .update(verifier)
          .digest("base64url"),
        codeChallengeMethod: "S256",
        scopes: ["messages:read", "knowledge:read", "knowledge:write"],
        target,
      });
      return { response, verifier };
    };
    const signIn = async (
      clientId: string,
      redirectUri: string,
      target: Readonly<Record<string, string>>,
    ) => {
      const { response, verifier } = await allow(clientId, redirectUri, target);
      expect(response.status).toBe(201);
      const granted: unknown = await response.json();
      const exchanged = await app.request("/oauth/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: clientId,
          code: field(granted, "code"),
          redirect_uri: redirectUri,
          code_verifier: verifier,
        }).toString(),
      });
      expect(exchanged.status).toBe(200);
      return {
        connectionId: field(granted, "connectionId"),
        accessToken: field(await exchanged.json(), "access_token"),
      };
    };
    const activeAgents = async () =>
      (
        await admin`select id from public.participants where workspace_id = ${ws} and kind in ('agent', 'service') and revoked_at is null`
      ).map((row) => row.id);
    const whoami = async (accessToken: string) => {
      const response = await app.request("/mcp", {
        method: "POST",
        headers: {
          authorization: `Bearer ${accessToken}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "whoami", arguments: {} },
        }),
      });
      expect(response.status).toBe(200);
      const result = record(record(await response.json()).result);
      return field(
        record(result.structuredContent).participant,
        "participantId",
      );
    };
    const create = {
      mode: "create",
      displayName: "Claude Code",
      participantKind: "agent",
      provider: "claude-code",
    };

    expect(await activeAgents()).toEqual([]);
    const firstClient = await register();
    const first = await signIn(
      firstClient,
      "http://127.0.0.1:49111/callback",
      create,
    );
    const [agentId, ...others] = await activeAgents();
    expect(others).toEqual([]);

    await admin`update public.usage_limits set max_active_agents = 1 where workspace_id = ${ws}`;
    const secondClient = await register();
    expect(secondClient).not.toBe(firstClient);
    const secondRedirect = "http://127.0.0.1:49222/callback";
    const match = matchEarlierApproval(
      {
        clientIdUri: null,
        clientName: "Claude Code",
        redirectUri: secondRedirect,
      },
      (await approvals(ws, owner.user)).approvals,
    );
    if (match.kind !== "same_client") throw new Error("expected a match");
    expect(match.approval.connectionId).toBe(first.connectionId);
    expect(match.approval.signedInAt).not.toBeNull();
    const second = await signIn(secondClient, secondRedirect, {
      mode: "existing",
      connectionId: match.approval.connectionId,
    });
    expect(second.connectionId).toBe(first.connectionId);
    expect(await activeAgents()).toEqual([agentId]);
    expect(await whoami(first.accessToken)).toBe(agentId);
    expect(await whoami(second.accessToken)).toBe(agentId);

    const third = await allow(await register(), secondRedirect, create);
    expect(third.response.status).toBe(402);
    expect(await third.response.json()).toMatchObject({
      error: { code: "QUOTA_EXCEEDED" },
    });
    expect(await activeAgents()).toEqual([agentId]);
    expect(
      (await approvals(ws, owner.user)).approvals.map((row) => row.redirectUri),
    ).toEqual([secondRedirect]);
  });

  test("[control:b18-approvals-shape] an approval shows its client, its AI and the recorded sign-in", async () => {
    const f = await base();
    await approve({
      ws: f.ws,
      connection: f.conn,
      by: f.owner.id,
      client: f.own,
      at: "2026-12-02T10:00:00Z",
      redirect: "http://127.0.0.1:59999/callback",
      consumed: "2026-12-02T10:00:05Z",
      family: true,
    });
    const before = Date.now();
    const body = await approvals(f.ws, f.owner.user);
    expect(body.approvals).toEqual([
      {
        connectionId: f.conn,
        participantId: f.bot,
        participantDisplayName: "Bot",
        provider: "claude-code",
        clientName: "Own Client",
        clientIdUri: null,
        redirectUri: "http://127.0.0.1:59999/callback",
        scopes: ["messages:read", "knowledge:read"],
        approvedAt: "2026-12-02T10:00:00.000Z",
        signedInAt: "2026-12-02T10:00:05.000Z",
        codeExpiresAt: "2026-12-02T10:01:00.000Z",
      },
    ]);
    expect(Date.parse(body.observedAt)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(body.observedAt)).toBeLessThanOrEqual(Date.now());
  });

  test("[control:b18-approvals-destination] only the port of a loopback redirect is ignored and the newest rows come first", async () => {
    const f = await base();
    const uris = [
      "http://127.0.0.1/callback",
      "http://localhost:4111/callback",
      "http://localhost:4222/callback",
      "http://[::1]:4111/callback",
      "http://[::1]:4222/callback",
      "https://a.example.com/callback",
      "https://a.example.com:8443/callback",
    ];
    for (const [index, redirect] of uris.entries()) {
      await approve({
        ws: f.ws,
        connection: f.conn,
        by: f.owner.id,
        client: f.own,
        redirect,
        at: `2026-12-02T10:0${index}:00Z`,
      });
    }
    expect(
      (await approvals(f.ws, f.owner.user)).approvals.map(
        (row) => row.redirectUri,
      ),
    ).toEqual([
      "https://a.example.com:8443/callback",
      "https://a.example.com/callback",
      "http://[::1]:4222/callback",
      "http://localhost:4222/callback",
      "http://127.0.0.1/callback",
    ]);
  });

  test("[control:b18-approvals-revoked-client] a revoked client is excluded", async () => {
    const f = await base();
    await admin`update private.oauth_clients set revoked_at = now() where id = ${f.own}`;
    expect(await names(f.ws, f.owner.user)).toEqual([]);
  });

  test("[control:b18-approvals-transport] a Connection that is not MCP is excluded", async () => {
    const f = await base();
    await approve({
      ws: f.ws,
      connection: await connection(f.ws, f.bot, "webhook"),
      by: f.owner.id,
      client: await client("Hook Client"),
      at: "2026-12-03T10:00:00Z",
    });
    expect(await names(f.ws, f.owner.user)).toEqual(["Own Client"]);
  });

  test("[control:b18-approvals-limit] the read returns the 200 newest approvals", async () => {
    const f = await base();
    await admin`insert into private.oauth_authorization_codes
      (code_hash, client_id, workspace_id, connection_id, approved_by_participant_id, redirect_uri, resource, code_challenge, scopes, created_at, expires_at)
      select encode(sha256((${f.conn}::text || g)::bytea), 'hex'), ${f.own}, ${f.ws}, ${f.conn}, ${f.owner.id}, 'https://a' || g || '.example.com/cb', ${RESOURCE}, ${"a".repeat(43)}, array['messages:read'], timestamptz '2026-12-02' + g * interval '1 minute', timestamptz '2026-12-02' + g * interval '1 minute' + interval '60 seconds'
      from generate_series(1, 201) g`;
    const rows = (await approvals(f.ws, f.owner.user)).approvals;
    expect(rows.length).toBe(200);
    expect(rows[0]?.redirectUri).toBe("https://a201.example.com/cb");
    expect(rows[199]?.redirectUri).toBe("https://a2.example.com/cb");
  });

  async function asTenant(settings: Record<string, string>) {
    const sql = postgres(RUNTIME_URL, { max: 1 });
    try {
      return await sql.begin(async (tx) => {
        for (const [key, value] of Object.entries(settings)) {
          await tx`select set_config(${`nech.${key}`}, ${value}, true)`;
        }
        await tx`set local role nech_tenant`;
        return (
          await tx`select client_name from private.list_own_client_approvals_in_tx()`
        ).map((row) => row.client_name);
      });
    } finally {
      await sql.end();
    }
  }

  test("[control:b18-approvals-principal] the database gives rows only to an active human with a JWT", async () => {
    const f = await base();
    const adapter = randomUUID();
    await admin`insert into public.adapters (id, workspace_id, kind, display_name, telegram_bot_username, created_by_participant_id, updated_by_participant_id) values (${adapter}, ${f.ws}, 'telegram', 'T', 'nech_test_bot', ${f.owner.id}, ${f.owner.id})`;
    await admin`insert into public.adapter_bindings (workspace_id, adapter_id, participant_id, kind, telegram_user_id, telegram_chat_id, verified_at) values (${f.ws}, ${adapter}, ${f.owner.id}, 'telegram', 5, 5, now())`;
    const jwt = {
      workspace_id: f.ws,
      participant_id: f.owner.id,
      user_id: f.owner.user,
      principal_kind: "human",
      auth_mode: "human-jwt",
    };
    expect(await asTenant(jwt)).toEqual(["Own Client"]);
    expect(await asTenant({ ...jwt, auth_mode: "adapter" })).toEqual([]);
    expect(
      await asTenant({
        workspace_id: f.ws,
        participant_id: f.bot,
        principal_kind: "machine",
        auth_mode: "machine-credential",
      }),
    ).toEqual([]);
    expect(await asTenant({ ...jwt, principal_kind: "machine" })).toEqual([]);
    expect(await asTenant({ ...jwt, user_id: randomUUID() })).toEqual([]);
    expect(await asTenant({})).toEqual([]);
  });
});
