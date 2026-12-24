import { randomBytes, randomUUID } from "node:crypto";
import { createSecretCipher, hashBearerToken } from "@nech/auth";
import { createPgCredentialLookupStore, createRlsDb } from "@nech/db";
import {
  createProcessRuntime,
  createRlsProcessLayer,
  isRecord,
} from "@nech/runtime";
import postgres from "postgres";
import {
  ADMIN_URL,
  RUNTIME_URL,
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "../../../../packages/db/tests/test-env";
import { createApiApp } from "../../src/main";

export const PRIVATE_TEXT = "The salary list is in the safe";
export const OLD_ADDRESS = "https://hooks.partner-company.com/old";

export type HumanRole = "owner" | "admin" | "member";
export interface Human {
  readonly id: string;
  readonly user: string;
}
export interface Ai {
  readonly ws: string;
  readonly participantId: string;
  readonly connectionId: string;
  readonly conversationId: string;
  readonly credentialId: string;
  readonly deliveryId: string;
}

export function record(value: unknown) {
  if (!isRecord(value)) throw new Error("expected a JSON object");
  return value;
}

export function field(value: unknown, key: string) {
  const text = record(value)[key];
  if (typeof text !== "string") throw new Error(`missing ${key}`);
  return text;
}

export function createAgentAccessFixture() {
  const admin = postgres(ADMIN_URL, { max: 4 });
  const db = createRlsDb({ connectionString: RUNTIME_URL, max: 6 });
  const lookups: string[] = [];
  const runtime = createProcessRuntime(
    createRlsProcessLayer(db, {
      secretCipher: createSecretCipher({
        activeKeyId: "access1",
        keys: new Map([["access1", randomBytes(32)]]),
      }),
      dnsLookup: async (hostname) => {
        lookups.push(hostname);
        return [{ address: "93.184.216.34", family: 4 }];
      },
    }),
  );
  const app = createApiApp({
    runtime,
    lookupStore: createPgCredentialLookupStore(db),
    jwtVerifier: createTestHumanJwtVerifier(),
    publicApiOrigin: "https://api.nech.example",
    webOrigin: "https://app.nech.example",
  });

  async function workspace() {
    const id = randomUUID();
    await admin`insert into public.workspaces (id, slug, name) values (${id}, ${`access-${id.slice(0, 8)}`}, 'Access')`;
    return id;
  }

  async function human(ws: string, role: HumanRole): Promise<Human> {
    const id = randomUUID();
    const user = randomUUID();
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values (${id}, ${ws}, 'human', ${role}, ${user}, ${`The ${role}`})`;
    return { id, user };
  }

  async function ai(
    ws: string,
    owner: Human | null,
    {
      kind = "agent",
      transport = "mcp",
    }: {
      readonly kind?: "agent" | "service";
      readonly transport?: "mcp" | "webhook";
    } = {},
  ): Promise<Ai> {
    const participantId = randomUUID();
    const connectionId = randomUUID();
    const conversationId = randomUUID();
    const credentialId = randomUUID();
    const deliveryId = randomUUID();
    const messageId = randomUUID();
    const outboxId = randomUUID();
    const author = owner?.id ?? (await human(ws, "member")).id;
    await admin`insert into public.participants (id, workspace_id, kind, role, display_name, owner_participant_id) values (${participantId}, ${ws}, ${kind}, 'member', 'Codex', ${owner?.id ?? null})`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider, destination_url) values (${connectionId}, ${ws}, ${participantId}, ${transport}, 'grok', ${transport === "webhook" ? OLD_ADDRESS : null})`;
    await admin`insert into public.conversations (id, workspace_id, kind, last_sequence) values (${conversationId}, ${ws}, 'private_channel', 1)`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values (${conversationId}, ${ws}, ${`secret-${conversationId.slice(0, 8)}`}, 'Secret', '')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values (${ws}, ${conversationId}, ${participantId}, 'member')`;
    await admin`insert into public.messages (id, workspace_id, conversation_id, sequence, sender_participant_id, idempotency_key, payload_hash, blocks) values (${messageId}, ${ws}, ${conversationId}, 1, ${author}, ${randomUUID()}, ${randomBytes(32).toString("hex")}, ${admin.json([{ type: "text", text: PRIVATE_TEXT }])})`;
    if (transport === "webhook") {
      await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, usage, token_prefix, token_hint, token_hash, scopes, created_by_participant_id) values (${credentialId}, ${ws}, ${participantId}, ${connectionId}, 'machine', 'bearer', 'nech_pat_', 'hint', ${hashBearerToken(randomUUID())}, ${["messages:read"]}, ${owner?.id ?? null})`;
      await admin`insert into public.outbox_events (id, workspace_id, conversation_id, message_id, event_type, status) values (${outboxId}, ${ws}, ${conversationId}, ${messageId}, 'message.appended', 'dead_letter')`;
      await admin`insert into public.deliveries (id, workspace_id, outbox_id, message_id, recipient_participant_id, connection_id, status, attempt, next_attempt_at, expires_at, last_failure_code, dead_letter_reason) values (${deliveryId}, ${ws}, ${outboxId}, ${messageId}, ${participantId}, ${connectionId}, 'dead_letter', 1, now(), now() + interval '1 hour', 'HTTP_5XX', 'MAX_ATTEMPTS')`;
    }
    return {
      ws,
      participantId,
      connectionId,
      conversationId,
      credentialId,
      deliveryId,
    };
  }

  function request(
    ws: string,
    person: Human,
    method: string,
    path: string,
    body?: unknown,
  ) {
    return app.request(path, {
      method,
      headers: {
        authorization: `Bearer ${signHumanTestJwt(person.user)}`,
        "x-nech-workspace-id": ws,
        "content-type": "application/json",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  return {
    admin,
    app,
    lookups,
    workspace,
    human,
    ai,
    request,
    close: async () => {
      await runtime.dispose();
      await db.close();
      await admin.end({ timeout: 5 });
    },
  };
}
