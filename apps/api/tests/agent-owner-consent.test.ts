import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  type RlsDb,
} from "@nech/db";
import {
  createProcessRuntime,
  createRlsProcessLayer,
  isRecord,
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

const REDIRECT = "http://127.0.0.1:4111/callback";
const API_ORIGIN = "https://api.nech.example";
const PRIVATE_TEXT = "The salary list is in the safe";

type Role = "owner" | "admin" | "member";
type Kind = "agent" | "service";
interface Human {
  readonly id: string;
  readonly user: string;
}

function record(value: unknown) {
  if (!isRecord(value)) throw new Error("expected a JSON object");
  return value;
}

function field(value: unknown, key: string) {
  const text = record(value)[key];
  if (typeof text !== "string") throw new Error(`missing ${key}`);
  return text;
}

describe("who can allow a client on an AI", () => {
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
    const id = randomUUID();
    await admin`insert into public.workspaces (id, slug, name) values (${id}, ${`consent-${id.slice(0, 8)}`}, 'Consent')`;
    return id;
  }
  async function human(ws: string, role: Role): Promise<Human> {
    const id = randomUUID();
    const user = randomUUID();
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values (${id}, ${ws}, 'human', ${role}, ${user}, ${`The ${role}`})`;
    return { id, user };
  }
  async function aiInPrivateChannel(
    ws: string,
    owner: Human | null,
    kind: Kind = "agent",
  ) {
    const participantId = randomUUID();
    const connectionId = randomUUID();
    const conversationId = randomUUID();
    await admin`insert into public.participants (id, workspace_id, kind, role, display_name, owner_participant_id) values (${participantId}, ${ws}, ${kind}, 'member', 'Codex', ${owner?.id ?? null})`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values (${connectionId}, ${ws}, ${participantId}, 'mcp', 'codex')`;
    await admin`insert into public.conversations (id, workspace_id, kind, last_sequence) values (${conversationId}, ${ws}, 'private_channel', 1)`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values (${conversationId}, ${ws}, ${`secret-${conversationId.slice(0, 8)}`}, 'Secret', '')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values (${ws}, ${conversationId}, ${participantId}, 'member')`;
    await admin`insert into public.messages (workspace_id, conversation_id, sequence, sender_participant_id, idempotency_key, payload_hash, blocks) values (${ws}, ${conversationId}, 1, ${participantId}, ${randomUUID()}, ${randomBytes(32).toString("hex")}, ${admin.json([{ type: "text", text: PRIVATE_TEXT }])})`;
    return { ws, participantId, connectionId, conversationId };
  }
  type Ai = Awaited<ReturnType<typeof aiInPrivateChannel>>;

  async function client() {
    const id = randomUUID();
    await admin`insert into private.oauth_clients (id, client_name, redirect_uris, scopes) values (${id}, 'Codex', ${[REDIRECT]}, ${["messages:read"]})`;
    return id;
  }
  function humanHeaders(ws: string, person: Human) {
    return {
      authorization: `Bearer ${signHumanTestJwt(person.user)}`,
      "x-nech-workspace-id": ws,
      "content-type": "application/json",
    };
  }
  async function readsAsHuman(ai: Ai, person: Human) {
    const response = await app.request(
      `/v1/messages?conversationId=${ai.conversationId}`,
      { headers: humanHeaders(ai.ws, person) },
    );
    return response.status;
  }
  async function readsAsClient(ai: Ai, accessToken: string) {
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
        params: {
          name: "messages_list",
          arguments: { conversationId: ai.conversationId },
        },
      }),
    });
    return (await response.text()).includes(PRIVATE_TEXT);
  }
  async function stored(ai: Ai) {
    const [counts] = await admin`
      select
        (select count(*)::int from public.connections where workspace_id = ${ai.ws}) as connections,
        (select count(*)::int from private.oauth_authorization_codes where workspace_id = ${ai.ws}) as codes,
        (select count(*)::int from private.credentials where workspace_id = ${ai.ws}) as credentials,
        (select count(*)::int from private.oauth_refresh_tokens where workspace_id = ${ai.ws}) as refresh_tokens`;
    return { ...record(counts) };
  }
  const NOTHING_NEW = {
    connections: 1,
    codes: 0,
    credentials: 0,
    refresh_tokens: 0,
  };

  const TARGETS = {
    "an existing Connection": {
      refusedAction: "allow a client on it",
      select: (ai: Ai) => ({ mode: "existing", connectionId: ai.connectionId }),
    },
    "a new Connection on the same AI": {
      refusedAction: "add a Connection to it",
      select: (ai: Ai) => ({
        mode: "existing-participant",
        participantId: ai.participantId,
        provider: "codex",
      }),
    },
  } as const;
  type TargetName = keyof typeof TARGETS;
  const TARGET_NAMES = [
    "an existing Connection",
    "a new Connection on the same AI",
  ] as const satisfies readonly TargetName[];

  async function allowAndRead(
    ai: Ai,
    person: Human,
    target: TargetName = "an existing Connection",
  ) {
    const clientId = await client();
    const verifier = randomBytes(32).toString("base64url");
    const approved = await app.request("/v1/oauth/approve", {
      method: "POST",
      headers: humanHeaders(ai.ws, person),
      body: JSON.stringify({
        clientId,
        redirectUri: REDIRECT,
        codeChallenge: createHash("sha256")
          .update(verifier)
          .digest("base64url"),
        codeChallengeMethod: "S256",
        scopes: ["messages:read"],
        target: TARGETS[target].select(ai),
      }),
    });
    if (approved.status !== 201) {
      return {
        allow: approved.status,
        refusal: record(record(await approved.json()).error).message,
        clientReadsPrivateText: false,
      };
    }
    const exchanged = await app.request("/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: clientId,
        code: field(await approved.json(), "code"),
        redirect_uri: REDIRECT,
        code_verifier: verifier,
      }).toString(),
    });
    expect(exchanged.status).toBe(200);
    return {
      allow: approved.status,
      clientReadsPrivateText: await readsAsClient(
        ai,
        field(await exchanged.json(), "access_token"),
      ),
    };
  }
  const refusedFor = (action: string) => ({
    allow: 403,
    refusal: `Only the owner of an AI can ${action}. If this AI has no owner, an owner or admin of the Workspace can set one. For a service, only an owner or admin of the Workspace can do this.`,
    clientReadsPrivateText: false,
  });
  const REFUSED = refusedFor("allow a client on it");
  const ALLOWED = { allow: 201, clientReadsPrivateText: true };

  for (const role of ["owner", "admin"] as const) {
    for (const target of TARGET_NAMES) {
      test(`[control:consent-foreign-ai-refused] a Workspace ${role} cannot allow a client on ${target} of a different person`, async () => {
        const ws = await workspace();
        const person = await human(ws, "member");
        const manager = await human(ws, role);
        const ai = await aiInPrivateChannel(ws, person);
        expect(await readsAsHuman(ai, manager)).toBe(404);

        expect(await allowAndRead(ai, manager, target)).toEqual(
          refusedFor(TARGETS[target].refusedAction),
        );
        expect(await stored(ai)).toEqual(NOTHING_NEW);
      });
    }
  }

  for (const role of ["owner", "admin", "member"] as const) {
    for (const target of TARGET_NAMES) {
      test(`[control:consent-own-ai-allowed] an Agent Owner with the role ${role} can allow a client on ${target}`, async () => {
        const ws = await workspace();
        const person = await human(ws, role);
        const ai = await aiInPrivateChannel(ws, person);
        expect(await allowAndRead(ai, person, target)).toEqual(ALLOWED);
      });
    }
  }

  test("[control:consent-service-managed] an owner and an admin can allow a client on a service of a different person, and a member cannot", async () => {
    const ws = await workspace();
    const creator = await human(ws, "admin");
    const service = await aiInPrivateChannel(ws, creator, "service");
    const outcomes = [];
    for (const role of ["owner", "admin", "member"] as const) {
      outcomes.push(await allowAndRead(service, await human(ws, role)));
    }
    expect(outcomes).toEqual([ALLOWED, ALLOWED, REFUSED]);
  });

  test("[control:consent-no-owner-refused] nobody can allow a client on an AI with no Agent Owner until an admin gives it one, and an Audit Event records that step", async () => {
    const ws = await workspace();
    const manager = await human(ws, "admin");
    const person = await human(ws, "member");
    const ai = await aiInPrivateChannel(ws, null);
    for (const caller of [await human(ws, "owner"), manager, person]) {
      expect(await allowAndRead(ai, caller)).toEqual(REFUSED);
    }
    expect(await stored(ai)).toEqual(NOTHING_NEW);

    const assigned = await app.request("/v1/participants/admin-profile", {
      method: "POST",
      headers: humanHeaders(ws, manager),
      body: JSON.stringify({
        participantId: ai.participantId,
        expectedRevision: 0,
        ownerParticipantId: person.id,
      }),
    });
    expect(assigned.status).toBe(200);
    expect(
      (
        await admin`select actor_participant_id, metadata from public.audit_events where workspace_id = ${ws} and event_type = 'participant.owner_updated'`
      ).map((row) => ({ ...row })),
    ).toEqual([
      {
        actor_participant_id: manager.id,
        metadata: expect.objectContaining({
          previousOwnerParticipantId: null,
          ownerParticipantId: person.id,
        }),
      },
    ]);
    expect(await allowAndRead(ai, manager)).toEqual(REFUSED);
    expect(await allowAndRead(ai, person)).toEqual(ALLOWED);
  });
});
