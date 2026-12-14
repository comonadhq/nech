import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { hashBearerToken, PARTICIPANT_SCOPES } from "@nech/auth";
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

async function readSseEventsUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  predicate: (events: readonly ParsedSseEvent[]) => boolean,
  timeoutMs: number = 2_500,
): Promise<readonly ParsedSseEvent[]> {
  const decoder = new TextDecoder();
  const events: ParsedSseEvent[] = [];
  let buffer = "";
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline && !predicate(events)) {
    const remaining = Math.max(10, deadline - Date.now());
    const next = await Promise.race([
      reader.read(),
      Bun.sleep(remaining).then(() => ({
        done: true as const,
        value: undefined,
      })),
    ]);
    if (next.done || next.value === undefined) {
      break;
    }
    buffer += decoder.decode(next.value, { stream: true });
    let idx = buffer.indexOf("\n\n");
    while (idx !== -1) {
      const block = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      idx = buffer.indexOf("\n\n");
      let evName = "message";
      let dataLine = "";
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) {
          evName = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          dataLine += line.slice(5).trim();
        }
      }
      if (dataLine !== "") {
        try {
          events.push({ event: evName, data: JSON.parse(dataLine) });
        } catch {
          events.push({ event: evName, data: dataLine });
        }
      }
    }
  }
  return events;
}

describe("apps/api B14 doors, HTTP error mappings, array queries, MCP admin exclusion, and knowledge_request.updated SSE", () => {
  const admin = postgres(ADMIN_URL, {
    max: 4,
    prepare: false,
    onnotice: () => {},
  });
  const wsId = randomUUID();
  const ownerUserId = randomUUID();
  const memberUserId = randomUUID();
  const ownerPartId = randomUUID();
  const memberPartId = randomUUID();
  const agentAPartId = randomUUID();
  const agentBPartId = randomUUID();
  const contactPartId = randomUUID();
  const connAId = randomUUID();
  const connBId = randomUUID();
  const credAId = randomUUID();
  const credBId = randomUUID();
  const contactId = randomUUID();
  const contactCredId = randomUUID();
  const agentAToken = `nech_pat_b14_a_${randomBytes(16).toString("hex")}`;
  const agentBToken = `nech_pat_b14_b_${randomBytes(16).toString("hex")}`;
  const contactToken = `nech_pat_b14_c_${randomBytes(16).toString("hex")}`;
  const convId = randomUUID();

  let runtimeDb: RlsDb;
  let runtime: NechProcessRuntime;
  let broker: RealtimeBroker;
  let app: ReturnType<typeof createApiApp>;
  let ownerJwt = "";
  let memberJwt = "";

  function headers(token: string): Record<string, string> {
    return {
      authorization: `Bearer ${token}`,
      "x-nech-workspace-id": wsId,
      "content-type": "application/json",
    };
  }

  beforeAll(async () => {
    const { publicKey, privateKey } = await generateKeyPair("ES256");
    const jwk = await exportJWK(publicKey);
    jwk.kid = "b14-api-es256";
    const signJwt = (sub: string) =>
      new SignJWT({ role: "authenticated" })
        .setProtectedHeader({ alg: "ES256", kid: "b14-api-es256" })
        .setSubject(sub)
        .setIssuer(TEST_ISSUER)
        .setAudience(TEST_AUDIENCE)
        .setExpirationTime("1h")
        .sign(privateKey);

    ownerJwt = await signJwt(ownerUserId);
    memberJwt = await signJwt(memberUserId);

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsId}::uuid, ${`b14-api-${wsId.slice(0, 8)}`}, 'B14 API WS')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${ownerPartId}::uuid, ${wsId}::uuid, 'human', 'owner', ${ownerUserId}::uuid, 'Alice Owner'),
      (${memberPartId}::uuid, ${wsId}::uuid, 'human', 'member', ${memberUserId}::uuid, 'Bob Member'),
      (${agentAPartId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Agent Alpha'),
      (${agentBPartId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Agent Beta'),
      (${contactPartId}::uuid, ${wsId}::uuid, 'external_contact', 'contact', null, 'Guest Contact')`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values
      (${connAId}::uuid, ${wsId}::uuid, ${agentAPartId}::uuid, 'mcp', 'chatgpt'),
      (${connBId}::uuid, ${wsId}::uuid, ${agentBPartId}::uuid, 'mcp', 'chatgpt')`;
    await admin`insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes) values
      (${contactId}::uuid, ${wsId}::uuid, ${contactPartId}::uuid, 'b14-sse@external.test', array['messages:read', 'knowledge:read']::text[])`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes) values
      (${credAId}::uuid, ${wsId}::uuid, ${agentAPartId}::uuid, ${connAId}::uuid, null, 'machine', ${hashBearerToken(agentAToken)}, ${[...PARTICIPANT_SCOPES]}::text[]),
      (${credBId}::uuid, ${wsId}::uuid, ${agentBPartId}::uuid, ${connBId}::uuid, null, 'machine', ${hashBearerToken(agentBToken)}, ${[...PARTICIPANT_SCOPES]}::text[]),
      (${contactCredId}::uuid, ${wsId}::uuid, ${contactPartId}::uuid, null, ${contactId}::uuid, 'external-contact', ${hashBearerToken(contactToken)}, array['messages:read', 'knowledge:read']::text[])`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${convId}::uuid, ${wsId}::uuid, 'public_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values
      (${convId}::uuid, ${wsId}::uuid, 'general', 'General', 'B14 API channel')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence) values
      (${wsId}::uuid, ${convId}::uuid, ${ownerPartId}::uuid, 'owner', 'authorised', 0),
      (${wsId}::uuid, ${convId}::uuid, ${memberPartId}::uuid, 'member', 'authorised', 0),
      (${wsId}::uuid, ${convId}::uuid, ${agentAPartId}::uuid, 'member', 'authorised', 0),
      (${wsId}::uuid, ${convId}::uuid, ${agentBPartId}::uuid, 'member', 'authorised', 0),
      (${wsId}::uuid, ${convId}::uuid, ${contactPartId}::uuid, 'guest', 'authorised', 0)`;

    runtimeDb = createRlsDb({ connectionString: RUNTIME_URL, max: 8 });
    const lookupStore = createPgCredentialLookupStore(runtimeDb);
    runtime = createProcessRuntime(createRlsProcessLayer(runtimeDb));
    broker = createRealtimeBroker({
      rlsDb: runtimeDb,
      lookupStore,
      directDatabaseUrl: RUNTIME_URL,
      coalesceMs: 30,
    });
    const started = await broker.start();
    if (!started.ok) throw new Error(started.error.reason);

    app = createApiApp({
      runtime,
      lookupStore,
      jwtVerifier: createJoseJwtVerifier({
        mode: "jwks",
        jwks: { keys: [jwk] },
        issuer: TEST_ISSUER,
        audience: TEST_AUDIENCE,
      }),
      realtimeBroker: broker,
    });
  });

  afterAll(async () => {
    await broker?.shutdown();
    await runtime?.dispose();
    await runtimeDb?.close();
    await admin?.end({ timeout: 5 });
  });

  test("[control:b14-doors-api] enforces HTTP status codes, REST array queries, and MCP exclusion of adminUpdateProfile", async () => {
    const adminRename = await app.fetch(
      new Request("http://localhost/v1/participants/admin-profile", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          participantId: agentAPartId,
          handle: "alpha-sql",
          capabilities: ["sql", "ops"],
          knowledgeDomains: ["billing", "security"],
        }),
      }),
    );
    expect(adminRename.status).toBe(200);
    const adminRenameJson: unknown = await adminRename.json();
    expect(
      isRecord(adminRenameJson) &&
        isRecord(adminRenameJson.participant) &&
        adminRenameJson.participant.handle,
    ).toBe("alpha-sql");

    const memberAdminDenied = await app.fetch(
      new Request("http://localhost/v1/participants/admin-profile", {
        method: "POST",
        headers: headers(memberJwt),
        body: JSON.stringify({
          participantId: agentAPartId,
          handle: "hijack-alpha",
        }),
      }),
    );
    expect(memberAdminDenied.status).toBe(403);

    const takenHandle = await app.fetch(
      new Request("http://localhost/v1/participants/profile", {
        method: "POST",
        headers: headers(memberJwt),
        body: JSON.stringify({ handle: "alpha-sql" }),
      }),
    );
    expect(takenHandle.status).toBe(409);
    const takenBody: unknown = await takenHandle.json();
    expect(
      isRecord(takenBody) && isRecord(takenBody.error) && takenBody.error.code,
    ).toBe("HANDLE_TAKEN");

    const unknownPart = await app.fetch(
      new Request(
        `http://localhost/v1/participants/detail?participantId=${randomUUID()}`,
        {
          method: "GET",
          headers: headers(ownerJwt),
        },
      ),
    );
    expect(unknownPart.status).toBe(404);
    const unknownPartBody: unknown = await unknownPart.json();
    expect(
      isRecord(unknownPartBody) &&
        isRecord(unknownPartBody.error) &&
        unknownPartBody.error.code,
    ).toBe("PARTICIPANT_UNAVAILABLE");

    const commaAgents = await app.fetch(
      new Request(
        "http://localhost/v1/participants/agents?capabilities=sql,ops",
        {
          method: "GET",
          headers: headers(ownerJwt),
        },
      ),
    );
    expect(commaAgents.status).toBe(200);
    const commaAgentsJson: unknown = await commaAgents.json();
    expect(
      isRecord(commaAgentsJson) &&
        Array.isArray(commaAgentsJson.agents) &&
        commaAgentsJson.agents.length === 1,
    ).toBe(true);

    const repeatedAgents = await app.fetch(
      new Request(
        "http://localhost/v1/participants/agents?capabilities=sql&capabilities=ops",
        {
          method: "GET",
          headers: headers(ownerJwt),
        },
      ),
    );
    expect(repeatedAgents.status).toBe(200);
    const repeatedAgentsJson: unknown = await repeatedAgents.json();
    expect(repeatedAgentsJson).toEqual(commaAgentsJson);

    const domainSources = await app.fetch(
      new Request(
        "http://localhost/v1/participants/knowledge-sources?domains=billing,security",
        {
          method: "GET",
          headers: headers(ownerJwt),
        },
      ),
    );
    expect(domainSources.status).toBe(200);
    const domainSourcesJson: unknown = await domainSources.json();
    expect(
      isRecord(domainSourcesJson) &&
        Array.isArray(domainSourcesJson.sources) &&
        domainSourcesJson.sources.length === 1,
    ).toBe(true);

    const mcpToolsRes = await app.fetch(
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: {
          ...headers(agentAToken),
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
    const mcpRaw = await mcpToolsRes.text();
    expect(mcpRaw).toContain("update_participant_profile");
    expect(mcpRaw).toContain("ask_agent");
    expect(mcpRaw).toContain("claim_request");
    expect(mcpRaw).not.toContain("admin_update_profile");

    const poolCreate = await app.fetch(
      new Request("http://localhost/v1/requests", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: convId,
          claimable: true,
          requiredCapabilities: ["sql"],
          title: "SQL Pool Task",
          body: "Check capability gate and stale lease",
          idempotencyKey: `b14-api-pool-${randomUUID()}`,
        }),
      }),
    );
    expect(poolCreate.status).toBe(201);
    const poolCreateJson: unknown = await poolCreate.json();
    if (!isRecord(poolCreateJson) || !isRecord(poolCreateJson.request)) return;
    const poolReqId = String(poolCreateJson.request.id);

    const missingCap = await app.fetch(
      new Request("http://localhost/v1/requests/claim", {
        method: "POST",
        headers: headers(agentBToken),
        body: JSON.stringify({
          requestId: poolReqId,
          leaseSeconds: 120,
          idempotencyKey: `b14-api-nocap-${randomUUID()}`,
        }),
      }),
    );
    expect(missingCap.status).toBe(403);
    const missingCapBody: unknown = await missingCap.json();
    expect(
      isRecord(missingCapBody) &&
        isRecord(missingCapBody.error) &&
        missingCapBody.error.code,
    ).toBe("CLAIM_CAPABILITY_MISSING");

    const claimed = await app.fetch(
      new Request("http://localhost/v1/requests/claim", {
        method: "POST",
        headers: headers(agentAToken),
        body: JSON.stringify({
          requestId: poolReqId,
          leaseSeconds: 120,
          idempotencyKey: `b14-api-claim-${randomUUID()}`,
        }),
      }),
    );
    expect(claimed.status).toBe(200);

    const staleRenew = await app.fetch(
      new Request("http://localhost/v1/requests/renew-lease", {
        method: "POST",
        headers: headers(agentAToken),
        body: JSON.stringify({
          requestId: poolReqId,
          leaseToken: 99,
          leaseSeconds: 120,
        }),
      }),
    );
    expect(staleRenew.status).toBe(409);
    const staleRenewBody: unknown = await staleRenew.json();
    expect(
      isRecord(staleRenewBody) &&
        isRecord(staleRenewBody.error) &&
        staleRenewBody.error.code,
    ).toBe("CLAIM_LEASE_STALE");

    const unknownKr = await app.fetch(
      new Request(
        `http://localhost/v1/knowledge/requests/detail?knowledgeRequestId=${randomUUID()}`,
        {
          method: "GET",
          headers: headers(ownerJwt),
        },
      ),
    );
    expect(unknownKr.status).toBe(404);
    const unknownKrBody: unknown = await unknownKr.json();
    expect(
      isRecord(unknownKrBody) &&
        isRecord(unknownKrBody.error) &&
        unknownKrBody.error.code,
    ).toBe("KNOWLEDGE_REQUEST_UNAVAILABLE");

    const askRes = await app.fetch(
      new Request("http://localhost/v1/knowledge/requests", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: convId,
          recipientParticipantId: agentAPartId,
          question: "What is our SLA?",
          purpose: "Verify status codes",
          idempotencyKey: `b14-api-kr-${randomUUID()}`,
        }),
      }),
    );
    expect(askRes.status).toBe(201);
    const askJson: unknown = await askRes.json();
    if (!isRecord(askJson) || !isRecord(askJson.request)) return;
    const krId = String(askJson.request.id);

    const answerRes = await app.fetch(
      new Request("http://localhost/v1/knowledge/requests/answer", {
        method: "POST",
        headers: headers(agentAToken),
        body: JSON.stringify({
          knowledgeRequestId: krId,
          outcome: "unknown",
          idempotencyKey: `b14-api-ans-${randomUUID()}`,
        }),
      }),
    );
    expect(answerRes.status).toBe(201);

    const cancelAfterAnswer = await app.fetch(
      new Request("http://localhost/v1/knowledge/requests/cancel", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({ knowledgeRequestId: krId }),
      }),
    );
    expect(cancelAfterAnswer.status).toBe(409);
    const cancelBody: unknown = await cancelAfterAnswer.json();
    expect(
      isRecord(cancelBody) &&
        isRecord(cancelBody.error) &&
        cancelBody.error.code,
    ).toBe("INVALID_TRANSITION");

    const expAskRes = await app.fetch(
      new Request("http://localhost/v1/knowledge/requests", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: convId,
          recipientParticipantId: agentAPartId,
          question: "Will expire immediately",
          purpose: "Check 409 KNOWLEDGE_REQUEST_EXPIRED",
          idempotencyKey: `b14-api-exp-${randomUUID()}`,
        }),
      }),
    );
    expect(expAskRes.status).toBe(201);
    const expAskJson: unknown = await expAskRes.json();
    if (!isRecord(expAskJson) || !isRecord(expAskJson.request)) return;
    const expKrId = String(expAskJson.request.id);

    await admin`alter table public.knowledge_requests disable trigger knowledge_requests_guard_update`;
    try {
      await admin`
        update public.knowledge_requests
           set created_at = now() - interval '60 seconds',
               expires_at = now() - interval '5 seconds'
         where id = ${expKrId}::uuid`;
    } finally {
      await admin`alter table public.knowledge_requests enable trigger knowledge_requests_guard_update`;
    }

    const lateAnswer = await app.fetch(
      new Request("http://localhost/v1/knowledge/requests/answer", {
        method: "POST",
        headers: headers(agentAToken),
        body: JSON.stringify({
          knowledgeRequestId: expKrId,
          outcome: "unknown",
          idempotencyKey: `b14-api-late-${randomUUID()}`,
        }),
      }),
    );
    expect(lateAnswer.status).toBe(409);
    const lateBody: unknown = await lateAnswer.json();
    expect(
      isRecord(lateBody) && isRecord(lateBody.error) && lateBody.error.code,
    ).toBe("KNOWLEDGE_REQUEST_EXPIRED");
  });

  test("[control:b14-realtime] streams knowledge_request.updated to internal members, includes contacts with knowledge:read, and stops after live knowledge:read revocation while messages keep flowing", async () => {
    const ownerTicketRes = await app.fetch(
      new Request("http://localhost/v1/realtime/tickets", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({ conversationId: convId }),
      }),
    );
    expect(ownerTicketRes.status).toBe(201);
    const ownerTicketBody: unknown = await ownerTicketRes.json();
    if (
      !isRecord(ownerTicketBody) ||
      typeof ownerTicketBody.ticket !== "string"
    ) {
      return;
    }

    const acOwner = new AbortController();
    const acAgent = new AbortController();
    const acContact = new AbortController();

    const [ownerSse, agentSse, contactSse] = await Promise.all([
      app.fetch(
        new Request(
          `http://localhost/v1/realtime/events?conversationId=${convId}`,
          {
            method: "GET",
            headers: {
              authorization: `Bearer ${ownerTicketBody.ticket}`,
              "x-nech-workspace-id": wsId,
            },
            signal: acOwner.signal,
          },
        ),
      ),
      app.fetch(
        new Request(
          `http://localhost/v1/realtime/events?conversationId=${convId}`,
          {
            method: "GET",
            headers: {
              authorization: `Bearer ${agentBToken}`,
              "x-nech-workspace-id": wsId,
            },
            signal: acAgent.signal,
          },
        ),
      ),
      app.fetch(
        new Request(
          `http://localhost/v1/realtime/events?conversationId=${convId}`,
          {
            method: "GET",
            headers: {
              authorization: `Bearer ${contactToken}`,
              "x-nech-workspace-id": wsId,
            },
            signal: acContact.signal,
          },
        ),
      ),
    ]);

    expect(ownerSse.status).toBe(200);
    expect(agentSse.status).toBe(200);
    expect(contactSse.status).toBe(200);

    const ownerReader = ownerSse.body?.getReader();
    const agentReader = agentSse.body?.getReader();
    const contactReader = contactSse.body?.getReader();
    if (!ownerReader || !agentReader || !contactReader) return;

    try {
      await Promise.all([
        readSseEventsUntil(ownerReader, (ev) =>
          ev.some((e) => e.event === "resync"),
        ),
        readSseEventsUntil(agentReader, (ev) =>
          ev.some((e) => e.event === "resync"),
        ),
        readSseEventsUntil(contactReader, (ev) =>
          ev.some((e) => e.event === "resync"),
        ),
      ]);

      const askRes = await app.fetch(
        new Request("http://localhost/v1/knowledge/requests", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            conversationId: convId,
            recipientParticipantId: agentBPartId,
            question: "Realtime visibility check?",
            purpose: "SSE filtering",
            idempotencyKey: `b14-sse-ask-${randomUUID()}`,
          }),
        }),
      );
      expect(askRes.status).toBe(201);
      const askJson: unknown = await askRes.json();
      if (!isRecord(askJson) || !isRecord(askJson.request)) return;
      const krId = String(askJson.request.id);

      const [ownerEv1, agentEv1, contactEv1] = await Promise.all([
        readSseEventsUntil(ownerReader, (ev) =>
          ev.some((e) => e.event === "knowledge_request.updated"),
        ),
        readSseEventsUntil(agentReader, (ev) =>
          ev.some((e) => e.event === "knowledge_request.updated"),
        ),
        readSseEventsUntil(
          contactReader,
          (ev) => ev.some((e) => e.event === "knowledge_request.updated"),
          1_200,
        ),
      ]);

      expect(
        ownerEv1.some(
          (e) =>
            e.event === "knowledge_request.updated" &&
            isRecord(e.data) &&
            e.data.knowledgeRequestId === krId,
        ),
      ).toBe(true);
      expect(
        agentEv1.some(
          (e) =>
            e.event === "knowledge_request.updated" &&
            isRecord(e.data) &&
            e.data.knowledgeRequestId === krId,
        ),
      ).toBe(true);
      expect(
        contactEv1.some(
          (e) =>
            e.event === "knowledge_request.updated" &&
            isRecord(e.data) &&
            e.data.knowledgeRequestId === krId,
        ),
      ).toBe(true);

      await admin`
        update private.credentials
           set scopes = array['messages:read', 'knowledge:write']::text[]
         where id = ${credBId}::uuid`;

      const ansRes = await app.fetch(
        new Request("http://localhost/v1/knowledge/requests/answer", {
          method: "POST",
          headers: headers(agentBToken),
          body: JSON.stringify({
            knowledgeRequestId: krId,
            outcome: "unknown",
            idempotencyKey: `b14-sse-ans-${randomUUID()}`,
          }),
        }),
      );
      expect(ansRes.status).toBe(201);

      const plainMsgRes = await app.fetch(
        new Request("http://localhost/v1/messages", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            conversationId: convId,
            idempotencyKey: `b14-sse-msg-${randomUUID()}`,
            blocks: [{ type: "text", text: "Ordinary chat still streams" }],
          }),
        }),
      );
      expect(plainMsgRes.status).toBe(201);
      const plainMsgJson: unknown = await plainMsgRes.json();
      const plainMsgId = isRecord(plainMsgJson) ? String(plainMsgJson.id) : "";

      const [ownerEv2, agentEv2, contactEv2] = await Promise.all([
        readSseEventsUntil(
          ownerReader,
          (ev) =>
            ev.some((e) => e.event === "knowledge_request.updated") &&
            ev.some(
              (e) =>
                e.event === "message.created" &&
                isRecord(e.data) &&
                e.data.messageId === plainMsgId,
            ),
        ),
        readSseEventsUntil(
          agentReader,
          (ev) =>
            ev.some(
              (e) =>
                e.event === "message.created" &&
                isRecord(e.data) &&
                e.data.messageId === plainMsgId,
            ),
          2_500,
        ),
        readSseEventsUntil(
          contactReader,
          (ev) =>
            ev.some(
              (e) =>
                e.event === "message.created" &&
                isRecord(e.data) &&
                e.data.messageId === plainMsgId,
            ),
          2_500,
        ),
      ]);

      expect(
        ownerEv2.some((e) => e.event === "knowledge_request.updated"),
      ).toBe(true);
      expect(
        agentEv2.some(
          (e) =>
            e.event === "message.created" &&
            isRecord(e.data) &&
            e.data.messageId === plainMsgId,
        ),
      ).toBe(true);
      expect(
        agentEv2.some((e) => e.event === "knowledge_request.updated"),
      ).toBe(false);
      expect(
        contactEv2.some(
          (e) =>
            e.event === "knowledge_request.updated" &&
            isRecord(e.data) &&
            e.data.knowledgeRequestId === krId,
        ),
      ).toBe(true);
    } finally {
      acOwner.abort();
      acAgent.abort();
      acContact.abort();
      await Promise.allSettled([
        ownerReader.cancel(),
        agentReader.cancel(),
        contactReader.cancel(),
      ]);
    }
  });
});
