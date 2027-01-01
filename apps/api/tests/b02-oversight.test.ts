import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authenticateAdapterSender,
  computePkceS256Challenge,
  computeSha256Hex,
  hashBearerToken,
  parseAdapterBindingId,
  parseAdapterId,
  parseWorkspaceId,
  type AdapterLookupStore,
  type Result,
} from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  registerOAuthClient,
  type RlsDb,
} from "@nech/db";
import { ARTEFACT_BUCKET } from "@nech/domain";
import {
  createMemoryArtefactObjectStore,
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
import {
  createApiApp,
  createRealtimeBroker,
  type RealtimeBroker,
} from "../src";

const PUBLIC_API_ORIGIN = "http://127.0.0.1:3701";
const ALLOWED_ORIGIN = "http://localhost:3700";

function must<T>(result: Result<T, unknown>): T {
  if (!result.ok) {
    throw new Error(`unexpected failure: ${JSON.stringify(result.error)}`);
  }
  return result.value;
}

function asObj(value: unknown): Readonly<Record<string, unknown>> {
  if (!isRecord(value)) {
    throw new Error(`expected object, got ${JSON.stringify(value)}`);
  }
  return value;
}

function strField(value: unknown, key: string): string {
  const field = asObj(value)[key];
  if (typeof field !== "string") {
    throw new Error(`expected string field ${key}`);
  }
  return field;
}

function authHeaders(
  token: string,
  workspaceId: string,
): Record<string, string> {
  return {
    authorization: `Bearer ${token}`,
    "x-nech-workspace-id": workspaceId,
    "content-type": "application/json",
  };
}

interface ParsedSseEvent {
  readonly event: string;
  readonly json: unknown;
}

interface ManualSseReader {
  readonly readUntil: (
    predicate: (evt: ParsedSseEvent) => boolean,
    timeoutMs?: number,
  ) => Promise<ParsedSseEvent>;
  readonly drainAllFor: (durationMs: number) => Promise<ParsedSseEvent[]>;
  readonly cancel: () => Promise<void>;
}

function createManualSseReader(response: Response): ManualSseReader {
  const body = response.body;
  if (body === null) {
    throw new Error("SSE response body was null");
  }
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const queued: ParsedSseEvent[] = [];
  let buffer = "";
  let pendingRead: ReturnType<typeof reader.read> | null = null;

  const flushBlocks = (): void => {
    let idx = buffer.indexOf("\n\n");
    while (idx !== -1) {
      const block = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      idx = buffer.indexOf("\n\n");
      let eventName = "message";
      const dataLines: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) {
          eventName = line.slice("event:".length).trim();
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice("data:".length).trimStart());
        }
      }
      if (dataLines.length > 0) {
        const raw = dataLines.join("\n");
        let parsed: unknown = raw;
        try {
          parsed = JSON.parse(raw);
        } catch {
          parsed = raw;
        }
        queued.push({ event: eventName, json: parsed });
      }
    }
  };

  const readChunk = async (timeoutMs: number): Promise<boolean> => {
    const activeRead = pendingRead ?? (pendingRead = reader.read());
    const outcome = await Promise.race([
      activeRead.then((chunk) => ({ timedOut: false as const, chunk })),
      new Promise<{ readonly timedOut: true }>((resolve) =>
        setTimeout(() => resolve({ timedOut: true }), timeoutMs),
      ),
    ]);
    if (outcome.timedOut) return false;
    pendingRead = null;
    if (outcome.chunk.done) return false;
    buffer += decoder.decode(outcome.chunk.value, { stream: true });
    flushBlocks();
    return true;
  };

  return {
    async readUntil(predicate, timeoutMs = 4000): Promise<ParsedSseEvent> {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const idx = queued.findIndex(predicate);
        if (idx !== -1) {
          const found = queued.splice(idx, 1)[0];
          if (found !== undefined) return found;
        }
        const remaining = Math.max(10, deadline - Date.now());
        const got = await readChunk(remaining);
        if (!got) break;
      }
      const idx = queued.findIndex(predicate);
      if (idx !== -1) {
        const found = queued.splice(idx, 1)[0];
        if (found !== undefined) return found;
      }
      throw new Error(
        `timed out waiting for SSE event; queued=${JSON.stringify(queued)}`,
      );
    },
    async drainAllFor(durationMs: number): Promise<ParsedSseEvent[]> {
      const deadline = Date.now() + durationMs;
      while (Date.now() < deadline) {
        const remaining = Math.max(10, deadline - Date.now());
        const got = await readChunk(remaining);
        if (!got) break;
      }
      return queued.splice(0);
    },
    async cancel(): Promise<void> {
      await reader.cancel().catch(() => undefined);
    },
  };
}

describe("apps/api B02 Agent Oversight, member MCP OAuth, artefact download, and oversight SSE", () => {
  const admin = postgres(ADMIN_URL, {
    max: 6,
    prepare: false,
    onnotice: () => {},
  });
  let rlsDb: RlsDb;
  let runtime: NechProcessRuntime;
  let broker: RealtimeBroker;
  let app: ReturnType<typeof createApiApp>;
  const objectStore = createMemoryArtefactObjectStore();

  const wsId = randomUUID();
  const wsForeignId = randomUUID();
  const ownerUserId = randomUUID();
  const adminUserId = randomUUID();
  const memberAUserId = randomUUID();
  const memberBUserId = randomUUID();
  const foreignUserId = randomUUID();

  const ownerPartId = randomUUID();
  const adminPartId = randomUUID();
  const memberAPartId = randomUUID();
  const memberBPartId = randomUUID();
  const foreignPartId = randomUUID();

  const agentAPartId = randomUUID();
  const agentBPartId = randomUUID();
  const agentRevokablePartId = randomUUID();
  const agentChannelLeavePartId = randomUUID();
  const servicePartId = randomUUID();

  const connAgentAId = randomUUID();
  const connAgentBId = randomUUID();
  const connServiceId = randomUUID();
  const credAgentAId = randomUUID();
  const credAgentBId = randomUUID();
  let agentAToken = `nech_pat_${randomUUID().replaceAll("-", "")}`;
  const agentBToken = `nech_pat_${randomUUID().replaceAll("-", "")}`;

  const agentDmId = randomUUID();
  const memberChanId = randomUUID();
  const agentPrivChanId = randomUUID();
  const revokableDmId = randomUUID();
  const leaveChanId = randomUUID();
  const foreignDmId = randomUUID();

  let rootMsgId = "";
  let replyMsgId = "";
  let deletedMsgId = "";
  let redactedMsgId = "";
  let prerequisiteId = "";

  let approvalId = "";
  let convMemoryId = "";
  const publicArtefactId = randomUUID();
  const publicArtefactVersionId = randomUUID();
  const restrictedOtherArtefactId = randomUUID();
  const restrictedOtherVersionId = randomUUID();
  const restrictedViewerArtefactId = randomUUID();
  const restrictedViewerVersionId = randomUUID();

  const publicBytes = Buffer.from("oversight-public-payload-b02", "utf8");
  const restrictedViewerBytes = Buffer.from(
    "oversight-viewer-restricted-payload-b02",
    "utf8",
  );
  const restrictedOtherBytes = Buffer.from(
    "oversight-other-restricted-payload-b02",
    "utf8",
  );

  let ownerJwt: string;
  let adminJwt: string;
  let memberAJwt: string;
  let memberBJwt: string;
  let foreignJwt: string;
  let oauthClientId: string;

  beforeAll(async () => {
    rlsDb = createRlsDb({ connectionString: RUNTIME_URL, max: 12 });
    const lookupStore = createPgCredentialLookupStore(rlsDb);
    const jwtVerifier = createTestHumanJwtVerifier();

    runtime = createProcessRuntime(
      createRlsProcessLayer(rlsDb, { artefactObjectStore: objectStore }),
    );
    broker = createRealtimeBroker({
      rlsDb,
      lookupStore,
      directDatabaseUrl: RUNTIME_URL,
      allowedOrigins: [ALLOWED_ORIGIN],
      coalesceMs: 20,
      heartbeatMs: 60_000,
      pingMs: 60_000,
    });
    must(await broker.start());

    app = createApiApp({
      runtime,
      lookupStore,
      jwtVerifier,
      realtimeBroker: broker,
      publicApiOrigin: PUBLIC_API_ORIGIN,
      realtimeAllowedOrigins: [ALLOWED_ORIGIN],
    });

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsId}, ${"b02-api-" + wsId.slice(0, 8)}, 'B02 API WS'),
      (${wsForeignId}, ${"b02-for-" + wsForeignId.slice(0, 8)}, 'B02 Foreign WS')`;

    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name, handle) values
      (${ownerPartId}, ${wsId}, 'human', 'owner', ${ownerUserId}, 'Owner Human', 'owner-human'),
      (${adminPartId}, ${wsId}, 'human', 'admin', ${adminUserId}, 'Admin Human', 'admin-human'),
      (${memberAPartId}, ${wsId}, 'human', 'member', ${memberAUserId}, 'Member Alpha', 'member-alpha'),
      (${memberBPartId}, ${wsId}, 'human', 'member', ${memberBUserId}, 'Member Beta', 'member-beta'),
      (${foreignPartId}, ${wsForeignId}, 'human', 'owner', ${foreignUserId}, 'Foreign Human', 'foreign-human')`;

    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name, handle, owner_participant_id) values
      (${agentAPartId}, ${wsId}, 'agent', 'member', null, 'Agent Alpha', 'agent-alpha', ${memberAPartId}),
      (${agentBPartId}, ${wsId}, 'agent', 'member', null, 'Agent Beta', 'agent-beta', ${memberBPartId}),
      (${agentRevokablePartId}, ${wsId}, 'agent', 'member', null, 'Agent Revokable', 'agent-revokable', ${memberAPartId}),
      (${agentChannelLeavePartId}, ${wsId}, 'agent', 'member', null, 'Agent Leaver', 'agent-leaver', ${memberAPartId}),
      (${servicePartId}, ${wsId}, 'service', 'member', null, 'Service Ops', 'service-ops', ${ownerPartId})`;

    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider, created_by_participant_id) values
      (${connAgentAId}, ${wsId}, ${agentAPartId}, 'mcp', 'chatgpt', ${memberAPartId}),
      (${connAgentBId}, ${wsId}, ${agentBPartId}, 'mcp', 'chatgpt', ${memberBPartId}),
      (${connServiceId}, ${wsId}, ${servicePartId}, 'rest', 'custom', ${ownerPartId})`;

    const allScopes = [
      "messages:read",
      "messages:send",
      "requests:read",
      "requests:write",
      "artefacts:read",
      "artefacts:write",
      "handoffs:read",
      "handoffs:write",
      "knowledge:read",
      "knowledge:write",
      "memory:read",
      "memory:write",
      "approvals:read",
      "approvals:write",
    ];
    await admin`insert into private.credentials (
      id, workspace_id, connection_id, participant_id, token_prefix, token_hash, token_hint, scopes, principal_kind
    ) values
      (${credAgentAId}, ${wsId}, ${connAgentAId}, ${agentAPartId}, 'nech_pat_',
       ${hashBearerToken(agentAToken)}, ${agentAToken.slice(-4)}, ${allScopes}, 'machine'),
      (${credAgentBId}, ${wsId}, ${connAgentBId}, ${agentBPartId}, 'nech_pat_',
       ${hashBearerToken(agentBToken)}, ${agentBToken.slice(-4)}, ${allScopes}, 'machine')`;

    const dmPairAB = [agentAPartId, agentBPartId].sort().join(":");
    const dmPairRev = [agentRevokablePartId, agentBPartId].sort().join(":");
    await admin`insert into public.conversations (id, workspace_id, kind, dm_pair_key) values
      (${agentDmId}, ${wsId}, 'dm', ${dmPairAB}),
      (${memberChanId}, ${wsId}, 'private_channel', null),
      (${agentPrivChanId}, ${wsId}, 'private_channel', null),
      (${revokableDmId}, ${wsId}, 'dm', ${dmPairRev}),
      (${leaveChanId}, ${wsId}, 'private_channel', null),
      (${foreignDmId}, ${wsForeignId}, 'private_channel', null)`;

    await admin`insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values
      (${memberChanId}, ${wsId}, 'member-room', 'Member Room', 'Member room'),
      (${agentPrivChanId}, ${wsId}, 'agent-room', 'Agent Room', 'Owned agent channel'),
      (${leaveChanId}, ${wsId}, 'leave-room', 'Leave Room', 'Removal cutoff test'),
      (${foreignDmId}, ${wsForeignId}, 'foreign-room', 'Foreign Room', 'Foreign workspace')`;

    await admin`update public.channels set group_path = 'ops/billing'
      where workspace_id = ${wsId} and conversation_id = ${agentPrivChanId}`;

    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsId}, ${agentDmId}, ${agentAPartId}, 'member'),
      (${wsId}, ${agentDmId}, ${agentBPartId}, 'member'),
      (${wsId}, ${memberChanId}, ${memberAPartId}, 'owner'),
      (${wsId}, ${memberChanId}, ${agentAPartId}, 'member'),
      (${wsId}, ${agentPrivChanId}, ${agentAPartId}, 'member'),
      (${wsId}, ${agentPrivChanId}, ${memberBPartId}, 'owner'),
      (${wsId}, ${revokableDmId}, ${agentRevokablePartId}, 'member'),
      (${wsId}, ${revokableDmId}, ${agentBPartId}, 'member'),
      (${wsId}, ${leaveChanId}, ${agentChannelLeavePartId}, 'member'),
      (${wsId}, ${leaveChanId}, ${ownerPartId}, 'owner'),
      (${wsForeignId}, ${foreignDmId}, ${foreignPartId}, 'owner')`;

    ownerJwt = await signHumanTestJwt(ownerUserId);
    adminJwt = await signHumanTestJwt(adminUserId);
    memberAJwt = await signHumanTestJwt(memberAUserId);
    memberBJwt = await signHumanTestJwt(memberBUserId);
    foreignJwt = await signHumanTestJwt(foreignUserId);

    const apiJson = async (
      path: string,
      method: "POST" | "PATCH" | "DELETE",
      token: string,
      body?: unknown,
    ): Promise<Readonly<Record<string, unknown>>> => {
      const res = await app.fetch(
        new Request(`http://localhost${path}`, {
          method,
          headers: authHeaders(token, wsId),
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        }),
      );
      const parsed = asObj(await res.json());
      if (!res.ok) {
        throw new Error(
          `seed ${method} ${path} failed (${res.status}): ${JSON.stringify(parsed)}`,
        );
      }
      return parsed;
    };

    const rootCreated = await apiJson("/v1/messages", "POST", agentAToken, {
      conversationId: agentDmId,
      idempotencyKey: `root-${randomUUID()}`,
      blocks: [{ type: "text", text: "Oversight alpha quantum beacon v1" }],
    });
    rootMsgId = strField(rootCreated, "id");

    await apiJson("/v1/messages", "PATCH", agentAToken, {
      conversationId: agentDmId,
      messageId: rootMsgId,
      expectedRevision: 0,
      blocks: [{ type: "text", text: "Oversight alpha quantum beacon v2" }],
    });

    const replyCreated = await apiJson("/v1/messages", "POST", agentBToken, {
      conversationId: agentDmId,
      threadRootMessageId: rootMsgId,
      idempotencyKey: `reply-${randomUUID()}`,
      blocks: [{ type: "text", text: "Agent Beta thread reply quantum" }],
    });
    replyMsgId = strField(replyCreated, "id");

    const delCreated = await apiJson("/v1/messages", "POST", agentAToken, {
      conversationId: agentDmId,
      idempotencyKey: `del-${randomUUID()}`,
      blocks: [{ type: "text", text: "Deleted message secret v1" }],
    });
    deletedMsgId = strField(delCreated, "id");
    await apiJson("/v1/messages", "PATCH", agentAToken, {
      conversationId: agentDmId,
      messageId: deletedMsgId,
      expectedRevision: 0,
      blocks: [{ type: "text", text: "Deleted message secret v2" }],
    });
    await apiJson(
      `/v1/messages?conversationId=${agentDmId}&messageId=${deletedMsgId}`,
      "DELETE",
      agentAToken,
    );

    const reqCreated = await apiJson("/v1/requests", "POST", agentAToken, {
      conversationId: agentDmId,
      assigneeParticipantId: agentBPartId,
      title: "Reconcile invoices",
      body: "Check Q4 ledger",
      idempotencyKey: `req-${randomUUID()}`,
    });
    prerequisiteId = strField(asObj(reqCreated.request), "id");
    const reqForRedact = await apiJson("/v1/requests", "POST", agentBToken, {
      conversationId: agentDmId,
      assigneeParticipantId: agentAPartId,
      title: "Redacted quantum request",
      dependsOnRequestIds: [prerequisiteId],
      body: "Redacted quantum secret body",
      idempotencyKey: `req-redact-${randomUUID()}`,
    });
    redactedMsgId = strField(reqForRedact, "messageId");
    await apiJson(`/v1/messages/${redactedMsgId}/redact`, "POST", ownerJwt, {
      reason: "confidential",
    });

    await apiJson("/v1/handoffs", "POST", agentAToken, {
      conversationId: agentDmId,
      recipientParticipantId: agentBPartId,
      requestId: strField(asObj(reqCreated.request), "id"),
      title: "Hand off batch run",
      objective: "Complete batch settlement",
      summary: "Hand off batch run",
      expectedResult: "Settled ledger",
      idempotencyKey: `ho-${randomUUID()}`,
    });

    const approvalCreated = await apiJson(
      "/v1/approvals",
      "POST",
      agentAToken,
      {
        conversationId: agentPrivChanId,
        requiredApproverParticipantId: memberBPartId,
        action: "deploy.staging",
        parameters: { env: "staging" },
        reason: "Need approval",
        consequences: "Deploys staging build",
        idempotencyKey: `app-${randomUUID()}`,
      },
    );
    approvalId = strField(approvalCreated, "approvalId");

    await apiJson("/v1/knowledge/requests", "POST", agentAToken, {
      conversationId: agentDmId,
      recipientParticipantId: agentBPartId,
      question: "Where is the runbook?",
      purpose: "Ops lookup",
      idempotencyKey: `kr-${randomUUID()}`,
    });

    const convMemCreated = await apiJson("/v1/memories", "POST", agentAToken, {
      scope: "conversation",
      conversationId: agentDmId,
      kind: "fact",
      title: "Shared DM fact",
      summary: "Shared DM fact summary",
      body: "Visible in oversight entities",
      idempotencyKey: `mem-c-${randomUUID()}`,
    });
    convMemoryId = strField(asObj(convMemCreated.record), "id");

    await apiJson("/v1/memories", "POST", agentBToken, {
      scope: "personal",
      kind: "fact",
      title: "Private Agent B personal secret",
      summary: "Private summary",
      body: "Must never appear in Member A oversight",
      idempotencyKey: `mem-p-${randomUUID()}`,
    });

    await apiJson("/v1/messages", "POST", memberAJwt, {
      conversationId: memberChanId,
      idempotencyKey: `member-msg-${randomUUID()}`,
      blocks: [{ type: "text", text: "Member room message" }],
    });

    const pubKey = `${wsId}/${publicArtefactId}/${publicArtefactVersionId}`;
    const restOtherKey = `${wsId}/${restrictedOtherArtefactId}/${restrictedOtherVersionId}`;
    const restViewerKey = `${wsId}/${restrictedViewerArtefactId}/${restrictedViewerVersionId}`;
    must(
      await objectStore.putObject({
        bucket: ARTEFACT_BUCKET,
        objectKey: pubKey,
        bytes: publicBytes,
        contentType: "text/plain",
      }),
    );
    must(
      await objectStore.putObject({
        bucket: ARTEFACT_BUCKET,
        objectKey: restOtherKey,
        bytes: restrictedOtherBytes,
        contentType: "text/plain",
      }),
    );
    must(
      await objectStore.putObject({
        bucket: ARTEFACT_BUCKET,
        objectKey: restViewerKey,
        bytes: restrictedViewerBytes,
        contentType: "text/plain",
      }),
    );

    await admin`insert into public.artefacts (
      id, workspace_id, conversation_id, created_by_participant_id,
      title, latest_version_number, restricted_to_participant_id
    ) values
      (${publicArtefactId}, ${wsId}, ${agentDmId}, ${agentAPartId}, 'Public Report', 1, null),
      (${restrictedOtherArtefactId}, ${wsId}, ${agentDmId}, ${agentBPartId}, 'Secret For Agent B', 1, ${agentBPartId}),
      (${restrictedViewerArtefactId}, ${wsId}, ${agentDmId}, ${agentAPartId}, 'Secret For Member A', 1, ${memberAPartId})`;

    await admin`insert into public.artefact_versions (
      id, workspace_id, conversation_id, artefact_id, version_number, storage_bucket, storage_object_key,
      filename, declared_mime_type, detected_mime_type, size_bytes, sha256,
      scan_status, scanned_at, uploaded_by_participant_id, idempotency_key, payload_hash
    ) values
      (${publicArtefactVersionId}, ${wsId}, ${agentDmId}, ${publicArtefactId}, 1, ${ARTEFACT_BUCKET}, ${pubKey},
       'report.txt', 'text/plain', 'text/plain', ${publicBytes.length}, ${computeSha256Hex(publicBytes)},
       'clean', now(), ${agentAPartId}, ${`av-pub-${randomUUID()}`}, ${"1".repeat(64)}),
      (${restrictedOtherVersionId}, ${wsId}, ${agentDmId}, ${restrictedOtherArtefactId}, 1, ${ARTEFACT_BUCKET}, ${restOtherKey},
       'other-secret.txt', 'text/plain', 'text/plain', ${restrictedOtherBytes.length}, ${computeSha256Hex(restrictedOtherBytes)},
       'clean', now(), ${agentBPartId}, ${`av-ro-${randomUUID()}`}, ${"2".repeat(64)}),
      (${restrictedViewerVersionId}, ${wsId}, ${agentDmId}, ${restrictedViewerArtefactId}, 1, ${ARTEFACT_BUCKET}, ${restViewerKey},
       'viewer-secret.txt', 'text/plain', 'text/plain', ${restrictedViewerBytes.length}, ${computeSha256Hex(restrictedViewerBytes)},
       'clean', now(), ${agentAPartId}, ${`av-rv-${randomUUID()}`}, ${"3".repeat(64)})`;

    const regClient = must(
      await registerOAuthClient(rlsDb, {
        clientName: "B02 Member OAuth Client",
        redirectUris: ["https://member-client.example.com/cb"],
        grantTypes: ["authorization_code", "refresh_token"],
        responseTypes: ["code"],
        scopes: ["messages:read", "messages:send"],
      }),
    );
    if (regClient._tag !== "Registered") {
      throw new Error(`OAuth client registration failed: ${regClient.reason}`);
    }
    oauthClientId = regClient.client.clientId;
  });

  afterAll(async () => {
    await broker.shutdown();
    await runtime.dispose();
    await rlsDb.close();
    await admin.end({ timeout: 5 });
  });

  test("[control:oversight-agent-group] a private channel keeps its group for the agent owner outside the channel", async () => {
    const response = await app.fetch(
      new Request(
        `http://localhost/v1/oversight/conversations?agentParticipantId=${agentAPartId}&includeMemberConversations=true`,
        { headers: authHeaders(memberAJwt, wsId) },
      ),
    );
    expect(response.status).toBe(200);
    expect(asObj(await response.json()).conversations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          conversationId: agentPrivChanId,
          accessScope: "agent_owner",
          groupPath: "ops/billing",
        }),
        expect.objectContaining({ conversationId: agentDmId, groupPath: null }),
      ]),
    );
  });

  test("[control:b02-doors] [control:ov-audit-bypass] 7 human oversight doors enforce owner-only reads, REST/tRPC parity, zero MCP exposure, audit dedup without bypass, ownership transfer, and Read-Only Lock access", async () => {
    const memberAHeaders = authHeaders(memberAJwt, wsId);
    const ownerHeaders = authHeaders(ownerJwt, wsId);
    const adminHeaders = authHeaders(adminJwt, wsId);
    const agentHeaders = authHeaders(agentAToken, wsId);

    const listRest = await app.fetch(
      new Request(
        `http://localhost/v1/oversight/conversations?kind=dm&agentParticipantId=${agentAPartId}`,
        { method: "GET", headers: memberAHeaders },
      ),
    );
    expect(listRest.status).toBe(200);
    const listRestBody = asObj(await listRest.json());
    const listTrpc = await app.fetch(
      new Request(
        `http://localhost/trpc/oversight.listConversations?input=${encodeURIComponent(
          JSON.stringify({ kind: "dm", agentParticipantId: agentAPartId }),
        )}`,
        { method: "GET", headers: memberAHeaders },
      ),
    );
    expect(listTrpc.status).toBe(200);
    const listTrpcBody = asObj(asObj(asObj(await listTrpc.json()).result).data);
    expect(listTrpcBody).toEqual(listRestBody);
    const convs = listRestBody.conversations;
    expect(Array.isArray(convs) && convs.length).toBe(1);
    expect(Array.isArray(convs) && asObj(convs[0]).conversationId).toBe(
      agentDmId,
    );
    expect(Array.isArray(convs) && asObj(convs[0]).accessScope).toBe(
      "agent_owner",
    );

    const ownerList = await app.fetch(
      new Request("http://localhost/v1/oversight/conversations", {
        method: "GET",
        headers: ownerHeaders,
      }),
    );
    expect(ownerList.status).toBe(200);
    expect(asObj(await ownerList.json()).conversations).toEqual([]);

    const ownerProbe = await app.fetch(
      new Request(`http://localhost/v1/oversight/conversations/${agentDmId}`, {
        method: "GET",
        headers: ownerHeaders,
      }),
    );
    expect(ownerProbe.status).toBe(404);

    const foreignProbe = await app.fetch(
      new Request(
        `http://localhost/v1/oversight/conversations/${foreignDmId}`,
        {
          method: "GET",
          headers: memberAHeaders,
        },
      ),
    );
    expect(foreignProbe.status).toBe(404);

    const foreignOwnerProbe = await app.fetch(
      new Request(`http://localhost/v1/oversight/conversations/${agentDmId}`, {
        method: "GET",
        headers: authHeaders(foreignJwt, wsForeignId),
      }),
    );
    expect(foreignOwnerProbe.status).toBe(404);

    const agentBlocked = await app.fetch(
      new Request(`http://localhost/v1/oversight/conversations/${agentDmId}`, {
        method: "GET",
        headers: agentHeaders,
      }),
    );
    expect(agentBlocked.status).toBe(403);

    const mcpList = await app.fetch(
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: {
          ...memberAHeaders,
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
    expect(mcpList.status).toBe(200);
    const mcpTools = asObj(asObj(await mcpList.json()).result).tools;
    expect(Array.isArray(mcpTools)).toBe(true);
    if (Array.isArray(mcpTools)) {
      expect(
        mcpTools.some(
          (tool) =>
            isRecord(tool) &&
            typeof tool.name === "string" &&
            tool.name.includes("oversight"),
        ),
      ).toBe(false);
    }

    const bypassRest = await app.fetch(
      new Request(
        `http://localhost/v1/oversight/conversations/${agentDmId}?recordAudit=false`,
        { method: "GET", headers: memberAHeaders },
      ),
    );
    expect(bypassRest.status).toBe(400);
    expect(asObj(asObj(await bypassRest.json()).error).code).toBe(
      "INVALID_INPUT",
    );

    const bypassTrpc = await app.fetch(
      new Request(
        `http://localhost/trpc/oversight.getConversation?input=${encodeURIComponent(
          JSON.stringify({ conversationId: agentDmId, recordAudit: false }),
        )}`,
        { method: "GET", headers: memberAHeaders },
      ),
    );
    expect(bypassTrpc.status).toBe(400);

    const getRes = await app.fetch(
      new Request(`http://localhost/v1/oversight/conversations/${agentDmId}`, {
        method: "GET",
        headers: memberAHeaders,
      }),
    );
    expect(getRes.status).toBe(200);
    expect(asObj(asObj(await getRes.json()).conversation).conversationId).toBe(
      agentDmId,
    );

    const msgsRes = await app.fetch(
      new Request(
        `http://localhost/v1/oversight/conversations/${agentDmId}/messages`,
        { method: "GET", headers: memberAHeaders },
      ),
    );
    expect(msgsRes.status).toBe(200);
    const msgsBody = asObj(await msgsRes.json());
    expect(msgsBody.accessScope).toBe("agent_owner");
    expect(Array.isArray(msgsBody.messages)).toBe(true);
    if (Array.isArray(msgsBody.messages)) {
      const ids = msgsBody.messages.map((m) => strField(m, "id"));
      for (const message of msgsBody.messages)
        expect(asObj(message).labels).toEqual([]);
      expect(ids).toContain(rootMsgId);
      expect(ids).toContain(deletedMsgId);
      expect(ids).toContain(redactedMsgId);
    }

    const threadRes = await app.fetch(
      new Request(
        `http://localhost/v1/oversight/conversations/${agentDmId}/threads/${rootMsgId}`,
        { method: "GET", headers: memberAHeaders },
      ),
    );
    expect(threadRes.status).toBe(200);
    const threadBody = asObj(await threadRes.json());
    expect(asObj(threadBody.root).id).toBe(rootMsgId);
    expect(asObj(threadBody.root).labels).toEqual([]);
    expect(
      Array.isArray(threadBody.replies) && threadBody.replies[0],
    ).toMatchObject({
      id: replyMsgId,
      labels: [],
    });

    const revRes = await app.fetch(
      new Request(
        `http://localhost/v1/oversight/conversations/${agentDmId}/messages/${rootMsgId}/revisions`,
        { method: "GET", headers: memberAHeaders },
      ),
    );
    expect(revRes.status).toBe(200);
    const revBody = asObj(await revRes.json());
    expect(revBody.revisionCount).toBe(1);
    expect(Array.isArray(revBody.revisions) && revBody.revisions.length).toBe(
      1,
    );

    const deletedRevRes = await app.fetch(
      new Request(
        `http://localhost/v1/oversight/conversations/${agentDmId}/messages/${deletedMsgId}/revisions`,
        { method: "GET", headers: memberAHeaders },
      ),
    );
    expect(deletedRevRes.status).toBe(404);

    const entitiesRes = await app.fetch(
      new Request(
        `http://localhost/v1/oversight/conversations/${agentDmId}/entities`,
        { method: "GET", headers: memberAHeaders },
      ),
    );
    expect(entitiesRes.status).toBe(200);
    const entitiesBody = asObj(await entitiesRes.json());
    expect(entitiesBody.requests).toContainEqual(
      expect.objectContaining({
        ready: false,
        dependsOnRequestIds: [prerequisiteId],
        waitingOnRequestIds: [prerequisiteId],
      }),
    );
    expect(
      Array.isArray(entitiesBody.requests) && entitiesBody.requests.length,
    ).toBe(2);
    expect(
      Array.isArray(entitiesBody.handoffs) && entitiesBody.handoffs.length,
    ).toBe(1);
    expect(
      Array.isArray(entitiesBody.knowledgeRequests) &&
        entitiesBody.knowledgeRequests.length,
    ).toBe(1);
    const privEntitiesRes = await app.fetch(
      new Request(
        `http://localhost/v1/oversight/conversations/${agentPrivChanId}/entities`,
        { method: "GET", headers: memberAHeaders },
      ),
    );
    expect(privEntitiesRes.status).toBe(200);
    const privEntitiesBody = asObj(await privEntitiesRes.json());
    expect(
      Array.isArray(privEntitiesBody.approvals) &&
        privEntitiesBody.approvals.length,
    ).toBe(1);
    const memories = entitiesBody.memories;
    expect(Array.isArray(memories) && memories.length).toBe(1);
    expect(Array.isArray(memories) && asObj(memories[0]).id).toBe(convMemoryId);
    const artefacts = entitiesBody.artefacts;
    expect(Array.isArray(artefacts) && artefacts.length).toBe(3);
    if (Array.isArray(artefacts)) {
      const byArtId = new Map(
        artefacts.map((item) => [strField(item, "id"), asObj(item)]),
      );
      expect(byArtId.get(publicArtefactId)?.restricted).toBe(false);
      expect(byArtId.get(publicArtefactId)?.canDownload).toBe(true);
      expect(byArtId.get(restrictedOtherArtefactId)?.restricted).toBe(true);
      expect(byArtId.get(restrictedOtherArtefactId)?.canDownload).toBe(false);
      expect(byArtId.get(restrictedViewerArtefactId)?.restricted).toBe(true);
      expect(byArtId.get(restrictedViewerArtefactId)?.canDownload).toBe(true);
    }

    const searchQuery = "quantum-audit-sentinel-xyz";
    const searchRes = await app.fetch(
      new Request(
        `http://localhost/v1/oversight/search?query=${encodeURIComponent("quantum")}`,
        { method: "GET", headers: memberAHeaders },
      ),
    );
    expect(searchRes.status).toBe(200);
    const searchBody = asObj(await searchRes.json());
    const hits = searchBody.hits;
    expect(Array.isArray(hits)).toBe(true);
    if (Array.isArray(hits)) {
      const hitIds = hits.map((h) => strField(h, "messageId"));
      expect(hitIds).toContain(rootMsgId);
      expect(hitIds).toContain(replyMsgId);
      expect(hitIds).not.toContain(redactedMsgId);
      expect(hitIds).not.toContain(deletedMsgId);
    }

    const sentinelSearch = await app.fetch(
      new Request(
        `http://localhost/v1/oversight/search?query=${encodeURIComponent(searchQuery)}`,
        { method: "GET", headers: memberAHeaders },
      ),
    );
    expect(sentinelSearch.status).toBe(200);

    const adminAgentProbeSearch = await app.fetch(
      new Request(
        `http://localhost/v1/oversight/search?query=quantum&agentParticipantId=${agentAPartId}`,
        { method: "GET", headers: adminHeaders },
      ),
    );
    expect(adminAgentProbeSearch.status).toBe(404);

    const adminAgentProbeList = await app.fetch(
      new Request(
        `http://localhost/v1/oversight/conversations?agentParticipantId=${agentAPartId}`,
        { method: "GET", headers: adminHeaders },
      ),
    );
    expect(adminAgentProbeList.status).toBe(404);

    const adminEmptySearch = await app.fetch(
      new Request(`http://localhost/v1/oversight/search?query=quantum`, {
        method: "GET",
        headers: adminHeaders,
      }),
    );
    expect(adminEmptySearch.status).toBe(200);
    expect(asObj(await adminEmptySearch.json()).hits).toEqual([]);

    const adminSearchAudits = await admin<{ readonly count: number }[]>`
      select count(*)::int as count
      from public.audit_events
      where workspace_id = ${wsId}::uuid
        and event_type = 'oversight.search_executed'
        and actor_participant_id = ${adminPartId}::uuid`;
    expect(adminSearchAudits[0]?.count).toBe(0);

    const memberOwnOpen = await app.fetch(
      new Request(
        `http://localhost/v1/oversight/conversations/${memberChanId}`,
        { method: "GET", headers: memberAHeaders },
      ),
    );
    expect(memberOwnOpen.status).toBe(200);
    expect(
      asObj(asObj(await memberOwnOpen.json()).conversation).accessScope,
    ).toBe("member");

    const viewAudits = await admin<
      {
        readonly entity_id: string | null;
        readonly actor_participant_id: string | null;
      }[]
    >`
      select entity_id::text as entity_id, actor_participant_id::text as actor_participant_id
      from public.audit_events
      where workspace_id = ${wsId}::uuid
        and event_type = 'oversight.conversation_viewed'
      order by occurred_at asc`;
    expect([...viewAudits]).toEqual([
      { entity_id: agentDmId, actor_participant_id: memberAPartId },
      { entity_id: agentPrivChanId, actor_participant_id: memberAPartId },
    ]);

    const searchAudits = await admin<{ readonly metadata: unknown }[]>`
      select metadata
      from public.audit_events
      where workspace_id = ${wsId}::uuid
        and event_type = 'oversight.search_executed'`;
    expect(searchAudits.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(searchAudits)).not.toContain(searchQuery);
    expect(JSON.stringify(searchAudits)).not.toContain("quantum");

    await admin`update public.billing_subscriptions set plan = 'personal', status = 'trialing', trial_ends_at = now() - interval '1 second' where workspace_id = ${wsId}::uuid`;
    try {
      const lockedGet = await app.fetch(
        new Request(
          `http://localhost/v1/oversight/conversations/${agentPrivChanId}`,
          { method: "GET", headers: memberAHeaders },
        ),
      );
      expect(lockedGet.status).toBe(200);
      expect(asObj(await lockedGet.json()).conversation).toMatchObject({
        groupPath: "ops/billing",
      });
    } finally {
      await admin`update public.billing_subscriptions set plan = 'beta', status = 'beta_active', trial_ends_at = null where workspace_id = ${wsId}::uuid`;
    }

    const transferRes = await app.fetch(
      new Request("http://localhost/v1/participants/admin-profile", {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          participantId: agentAPartId,
          ownerParticipantId: adminPartId,
        }),
      }),
    );
    expect(transferRes.status).toBe(200);
    expect(
      asObj(asObj(await transferRes.json()).participant).ownerParticipantId,
    ).toBe(adminPartId);

    const oldOwnerAfterTransfer = await app.fetch(
      new Request(`http://localhost/v1/oversight/conversations/${agentDmId}`, {
        method: "GET",
        headers: memberAHeaders,
      }),
    );
    expect(oldOwnerAfterTransfer.status).toBe(404);

    const newOwnerAfterTransfer = await app.fetch(
      new Request(`http://localhost/v1/oversight/conversations/${agentDmId}`, {
        method: "GET",
        headers: adminHeaders,
      }),
    );
    expect(newOwnerAfterTransfer.status).toBe(200);

    const ownerUpdatedAudits = await admin<{ readonly id: string }[]>`
      select id::text as id
      from public.audit_events
      where workspace_id = ${wsId}::uuid
        and event_type = 'participant.owner_updated'
        and entity_id = ${agentAPartId}::uuid`;
    expect(ownerUpdatedAudits.length).toBeGreaterThanOrEqual(1);

    const transferBack = await app.fetch(
      new Request("http://localhost/v1/participants/admin-profile", {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          participantId: agentAPartId,
          ownerParticipantId: memberAPartId,
        }),
      }),
    );
    expect(transferBack.status).toBe(200);
    expect(
      (
        await app.fetch(
          new Request("http://localhost/v1/participants/me", {
            headers: authHeaders(agentAToken, wsId),
          }),
        )
      ).status,
    ).toBe(401);
    const issued = await app.fetch(
      new Request("http://localhost/v1/connection-credentials", {
        method: "POST",
        headers: memberAHeaders,
        body: JSON.stringify({
          connectionId: connAgentAId,
          scopes: ["messages:read", "messages:send"],
        }),
      }),
    );
    expect(issued.status).toBe(201);
    const { rawToken } = asObj(await issued.json());
    if (typeof rawToken !== "string") throw new Error("missing rawToken");
    agentAToken = rawToken;
  }, 30_000);

  test("[control:b02-member-oauth] active members self-serve owned agent MCP connections and OAuth while staying blocked from admin transports, other owners, signing secrets, and query params on JSON doors", async () => {
    const memberAHeaders = authHeaders(memberAJwt, wsId);
    const memberBHeaders = authHeaders(memberBJwt, wsId);

    const badQueryCreate = await app.fetch(
      new Request("http://localhost/v1/connections?extra=1", {
        method: "POST",
        headers: memberAHeaders,
        body: JSON.stringify({
          displayName: "Bad Query Bot",
          participantKind: "agent",
          transport: "mcp",
          provider: "chatgpt",
        }),
      }),
    );
    expect(badQueryCreate.status).toBe(400);

    const createRes = await app.fetch(
      new Request("http://localhost/v1/connections", {
        method: "POST",
        headers: memberAHeaders,
        body: JSON.stringify({
          displayName: "Member Self-Service MCP Bot",
          participantKind: "agent",
          transport: "mcp",
          provider: "chatgpt",
        }),
      }),
    );
    expect(createRes.status).toBe(201);
    const created = asObj(await createRes.json());
    const createdConnId = strField(created, "connectionId");
    expect(created.ownerParticipantId).toBe(memberAPartId);

    const memberListRes = await app.fetch(
      new Request("http://localhost/v1/connections", {
        method: "GET",
        headers: memberAHeaders,
      }),
    );
    expect(memberListRes.status).toBe(200);
    const listedConns = asObj(await memberListRes.json()).connections;
    expect(Array.isArray(listedConns)).toBe(true);
    if (Array.isArray(listedConns)) {
      const ids = listedConns.map((c) => strField(c, "connectionId"));
      expect(ids).toContain(createdConnId);
      expect(ids).not.toContain(connServiceId);
      for (const item of listedConns) {
        expect(asObj(item).activeOutboundSecretCount).toBe(0);
        expect(asObj(item).activeInboundSecretCount).toBe(0);
      }
    }

    const forbiddenService = await app.fetch(
      new Request("http://localhost/v1/connections", {
        method: "POST",
        headers: memberAHeaders,
        body: JSON.stringify({
          displayName: "Forbidden Service",
          participantKind: "service",
          transport: "mcp",
          provider: "chatgpt",
        }),
      }),
    );
    expect(forbiddenService.status).toBe(403);

    const allowedRest = await app.fetch(
      new Request("http://localhost/v1/connections", {
        method: "POST",
        headers: memberAHeaders,
        body: JSON.stringify({
          displayName: "Member Self-Service REST Bot",
          participantKind: "agent",
          transport: "rest",
          provider: "custom",
        }),
      }),
    );
    expect(allowedRest.status).toBe(201);
    const createdRestConnId = strField(
      asObj(await allowedRest.json()),
      "connectionId",
    );

    const ownedSigningSecrets = await app.fetch(
      new Request(
        `http://localhost/v1/connection-signing-secrets?connectionId=${createdConnId}`,
        { method: "GET", headers: memberAHeaders },
      ),
    );
    expect(ownedSigningSecrets.status).toBe(200);

    const forbiddenSigningSecrets = await app.fetch(
      new Request(
        `http://localhost/v1/connection-signing-secrets?connectionId=${connServiceId}`,
        { method: "GET", headers: memberAHeaders },
      ),
    );
    expect(forbiddenSigningSecrets.status).toBe(403);

    await app.fetch(
      new Request(
        `http://localhost/v1/connections?connectionId=${createdRestConnId}`,
        { method: "DELETE", headers: memberAHeaders },
      ),
    );

    const verifier =
      "member-pkce-verifier-0123456789abcdefghijklmnopqrstuvwxyz";
    const challenge = computePkceS256Challenge(verifier);

    const badQueryApprove = await app.fetch(
      new Request("http://localhost/v1/oauth/approve?foo=bar", {
        method: "POST",
        headers: memberAHeaders,
        body: JSON.stringify({
          clientId: oauthClientId,
          redirectUri: "https://member-client.example.com/cb",
          resource: `${PUBLIC_API_ORIGIN}/mcp`,
          codeChallenge: challenge,
          codeChallengeMethod: "S256",
          scopes: ["messages:read"],
          target: { mode: "existing", connectionId: createdConnId },
        }),
      }),
    );
    expect(badQueryApprove.status).toBe(400);

    const otherMemberApprove = await app.fetch(
      new Request("http://localhost/v1/oauth/approve", {
        method: "POST",
        headers: memberBHeaders,
        body: JSON.stringify({
          clientId: oauthClientId,
          redirectUri: "https://member-client.example.com/cb",
          resource: `${PUBLIC_API_ORIGIN}/mcp`,
          codeChallenge: challenge,
          codeChallengeMethod: "S256",
          scopes: ["messages:read"],
          target: { mode: "existing", connectionId: createdConnId },
        }),
      }),
    );
    expect(otherMemberApprove.status).toBe(403);

    const approveRes = await app.fetch(
      new Request("http://localhost/v1/oauth/approve", {
        method: "POST",
        headers: memberAHeaders,
        body: JSON.stringify({
          clientId: oauthClientId,
          redirectUri: "https://member-client.example.com/cb",
          resource: `${PUBLIC_API_ORIGIN}/mcp`,
          codeChallenge: challenge,
          codeChallengeMethod: "S256",
          scopes: ["messages:read"],
          target: { mode: "existing", connectionId: createdConnId },
        }),
      }),
    );
    expect(approveRes.status).toBe(201);
    expect(approveRes.headers.get("referrer-policy")).toBe("no-referrer");
    const code = strField(await approveRes.json(), "code");

    const tokenRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          client_id: oauthClientId,
          redirect_uri: "https://member-client.example.com/cb",
          code_verifier: verifier,
          resource: `${PUBLIC_API_ORIGIN}/mcp`,
        }),
      }),
    );
    expect(tokenRes.status).toBe(200);
    const accessToken = strField(await tokenRes.json(), "access_token");
    expect(accessToken.startsWith("nech_mcp_")).toBe(true);

    const listCredsRes = await app.fetch(
      new Request(
        `http://localhost/v1/connection-credentials?connectionId=${createdConnId}`,
        { method: "GET", headers: memberAHeaders },
      ),
    );
    expect(listCredsRes.status).toBe(200);
    const creds = asObj(await listCredsRes.json()).credentials;
    expect(Array.isArray(creds) && creds.length).toBe(1);
    const mcpCredId = Array.isArray(creds)
      ? strField(creds[0], "credentialId")
      : "";

    const otherMemberListCreds = await app.fetch(
      new Request(
        `http://localhost/v1/connection-credentials?connectionId=${createdConnId}`,
        { method: "GET", headers: memberBHeaders },
      ),
    );
    expect(otherMemberListCreds.status).toBe(403);

    const missingListCreds = await app.fetch(
      new Request(
        `http://localhost/v1/connection-credentials?connectionId=${randomUUID()}`,
        { method: "GET", headers: memberAHeaders },
      ),
    );
    expect(missingListCreds.status).toBe(404);

    const otherMemberRevokeCred = await app.fetch(
      new Request(
        `http://localhost/v1/connection-credentials?credentialId=${mcpCredId}`,
        { method: "DELETE", headers: memberBHeaders },
      ),
    );
    expect(otherMemberRevokeCred.status).toBe(403);
    expect(asObj(asObj(await otherMemberRevokeCred.json()).error).message).toBe(
      "workspace admin or agent owner authority required to revoke credentials",
    );

    const revokeCredRes = await app.fetch(
      new Request(
        `http://localhost/v1/connection-credentials?credentialId=${mcpCredId}`,
        { method: "DELETE", headers: memberAHeaders },
      ),
    );
    expect(revokeCredRes.status).toBe(200);

    const revokeConnRes = await app.fetch(
      new Request(
        `http://localhost/v1/connections?connectionId=${createdConnId}`,
        { method: "DELETE", headers: memberAHeaders },
      ),
    );
    expect(revokeConnRes.status).toBe(200);
  }, 30_000);

  test("[control:b02-artefact-download] GET /v1/oversight/artefacts/:artefactId/download enforces human JWT, HEAD 405, query-auth 401, restricted 403, sandbox headers, Read-Only Lock, and download audit", async () => {
    const memberAHeaders = authHeaders(memberAJwt, wsId);
    const ownerHeaders = authHeaders(ownerJwt, wsId);
    const agentHeaders = authHeaders(agentAToken, wsId);

    const headRes = await app.fetch(
      new Request(
        `http://localhost/v1/oversight/artefacts/${publicArtefactId}/download`,
        { method: "HEAD", headers: memberAHeaders },
      ),
    );
    expect(headRes.status).toBe(405);
    expect(headRes.headers.get("allow")).toBe("GET");

    const postRes = await app.fetch(
      new Request(
        `http://localhost/v1/oversight/artefacts/${publicArtefactId}/download`,
        { method: "POST", headers: memberAHeaders },
      ),
    );
    expect(postRes.status).toBe(405);

    for (const method of ["PUT", "PATCH", "DELETE"] as const) {
      const methodRes = await app.fetch(
        new Request(
          `http://localhost/v1/oversight/artefacts/${publicArtefactId}/download`,
          { method, headers: memberAHeaders },
        ),
      );
      expect(methodRes.status).toBe(405);
      expect(methodRes.headers.get("allow")).toBe("GET");
    }

    const badIdRes = await app.fetch(
      new Request(
        "http://localhost/v1/oversight/artefacts/not-a-uuid/download",
        {
          method: "GET",
          headers: memberAHeaders,
        },
      ),
    );
    expect(badIdRes.status).toBe(400);

    const bypassDownloadRes = await app.fetch(
      new Request(
        `http://localhost/v1/oversight/artefacts/${publicArtefactId}/download?recordAudit=false`,
        { method: "GET", headers: memberAHeaders },
      ),
    );
    expect(bypassDownloadRes.status).toBe(400);

    const memberChannelRestrictedId = randomUUID();
    const memberChannelRestrictedVersionId = randomUUID();
    await admin`insert into public.artefacts (id, workspace_id, conversation_id, created_by_participant_id, title, latest_version_number, restricted_to_participant_id)
      values (${memberChannelRestrictedId}::uuid, ${wsId}::uuid, ${memberChanId}::uuid, ${ownerPartId}::uuid, 'Member Hidden File', 1, ${ownerPartId}::uuid)`;
    await admin`insert into public.artefact_versions (id, workspace_id, conversation_id, artefact_id, version_number, uploaded_by_participant_id, filename, declared_mime_type, detected_mime_type, size_bytes, sha256, storage_bucket, storage_object_key, scan_status, scanned_at, idempotency_key, payload_hash)
      values (${memberChannelRestrictedVersionId}::uuid, ${wsId}::uuid, ${memberChanId}::uuid, ${memberChannelRestrictedId}::uuid, 1, ${ownerPartId}::uuid, 'hidden.txt', 'text/plain', 'text/plain', ${restrictedOtherBytes.length}, ${computeSha256Hex(restrictedOtherBytes)}, ${ARTEFACT_BUCKET}, ${`${wsId}/${memberChannelRestrictedId}/${memberChannelRestrictedVersionId}`}, 'clean', now(), ${"b02-mch-res-" + memberChannelRestrictedVersionId}, ${"a".repeat(64)})`;
    const memberRestrictedDownload = await app.fetch(
      new Request(
        `http://localhost/v1/oversight/artefacts/${memberChannelRestrictedId}/download`,
        { method: "GET", headers: memberAHeaders },
      ),
    );
    expect(memberRestrictedDownload.status).toBe(404);

    for (const status of [
      "pending",
      "scanning",
      "quarantined",
      "scan_failed",
    ] as const) {
      const scanArtId = randomUUID();
      const scanVerId = randomUUID();
      await admin`insert into public.artefacts (id, workspace_id, conversation_id, created_by_participant_id, title, latest_version_number)
        values (${scanArtId}::uuid, ${wsId}::uuid, ${agentDmId}::uuid, ${agentAPartId}::uuid, ${"Scan " + status}, 1)`;
      await admin`insert into public.artefact_versions (id, workspace_id, conversation_id, artefact_id, version_number, uploaded_by_participant_id, filename, declared_mime_type, detected_mime_type, size_bytes, sha256, storage_bucket, storage_object_key, scan_status, scan_verdict, scan_engine, scanned_at, scan_lease_token, scan_lease_expires_at, idempotency_key, payload_hash)
        values (${scanVerId}::uuid, ${wsId}::uuid, ${agentDmId}::uuid, ${scanArtId}::uuid, 1, ${agentAPartId}::uuid, ${status + ".txt"}, 'text/plain', 'text/plain', ${publicBytes.length}, ${computeSha256Hex(publicBytes)}, ${ARTEFACT_BUCKET}, ${`${wsId}/${scanArtId}/${scanVerId}`}, ${status}, ${status === "quarantined" || status === "scan_failed" ? status : null}, ${status === "quarantined" || status === "scan_failed" ? "local-scanner" : null}, ${status === "pending" || status === "scanning" ? null : new Date()}, ${status === "scanning" ? randomUUID() : null}, ${status === "scanning" ? new Date(Date.now() + 60_000) : null}, ${"b02-scan-" + status + "-" + scanVerId}, ${"b".repeat(64)})`;
      const blockedScanRes = await app.fetch(
        new Request(
          `http://localhost/v1/oversight/artefacts/${scanArtId}/download`,
          { method: "GET", headers: memberAHeaders },
        ),
      );
      expect(blockedScanRes.status).toBe(409);
    }

    const adapterLookup: AdapterLookupStore = {
      async resolveAdapterSender() {
        return {
          ok: true,
          value: {
            workspaceId: must(parseWorkspaceId(wsId)),
            participantId: memberAPartId,
            bindingId: must(parseAdapterBindingId(randomUUID())),
            userId: memberAUserId,
          },
        };
      },
      async lookupAdapterDeliveryForWorker() {
        return { ok: true, value: undefined };
      },
    };
    const adapterHuman = must(
      await authenticateAdapterSender(
        adapterLookup,
        must(parseAdapterId(randomUUID())),
        { kind: "email", email: "member-a@example.org" },
      ),
    );
    const adapterDownload = await runtime.runOversightDownloadArtefact(
      adapterHuman,
      { artefactId: publicArtefactId },
    );
    expect(adapterDownload.ok).toBe(false);
    if (!adapterDownload.ok) {
      expect(adapterDownload.error._tag).toBe("Forbidden");
    }

    const queryAuthRes = await app.fetch(
      new Request(
        `http://localhost/v1/oversight/artefacts/${publicArtefactId}/download?token=secret`,
        { method: "GET", headers: memberAHeaders },
      ),
    );
    expect(queryAuthRes.status).toBe(401);

    const agentDownload = await app.fetch(
      new Request(
        `http://localhost/v1/oversight/artefacts/${publicArtefactId}/download`,
        { method: "GET", headers: agentHeaders },
      ),
    );
    expect(agentDownload.status).toBe(403);

    const nonOwnerDownload = await app.fetch(
      new Request(
        `http://localhost/v1/oversight/artefacts/${publicArtefactId}/download`,
        { method: "GET", headers: ownerHeaders },
      ),
    );
    expect(nonOwnerDownload.status).toBe(404);

    const restrictedOtherRes = await app.fetch(
      new Request(
        `http://localhost/v1/oversight/artefacts/${restrictedOtherArtefactId}/download`,
        { method: "GET", headers: memberAHeaders },
      ),
    );
    expect(restrictedOtherRes.status).toBe(403);

    const restrictedViewerRes = await app.fetch(
      new Request(
        `http://localhost/v1/oversight/artefacts/${restrictedViewerArtefactId}/download`,
        { method: "GET", headers: memberAHeaders },
      ),
    );
    expect(restrictedViewerRes.status).toBe(200);
    expect(Buffer.from(await restrictedViewerRes.arrayBuffer())).toEqual(
      restrictedViewerBytes,
    );

    await admin`update public.billing_subscriptions set plan = 'personal', status = 'trialing', trial_ends_at = now() - interval '1 second' where workspace_id = ${wsId}::uuid`;
    try {
      const okRes = await app.fetch(
        new Request(
          `http://localhost/v1/oversight/artefacts/${publicArtefactId}/download?version=1`,
          { method: "GET", headers: memberAHeaders },
        ),
      );
      expect(okRes.status).toBe(200);
      expect(okRes.headers.get("content-security-policy")).toBe("sandbox");
      expect(okRes.headers.get("x-content-type-options")).toBe("nosniff");
      expect(okRes.headers.get("cache-control")).toBe("no-store, private");
      expect(okRes.headers.get("referrer-policy")).toBe("no-referrer");
      expect(okRes.headers.get("cross-origin-resource-policy")).toBe(
        "same-origin",
      );
      expect(okRes.headers.get("x-nech-sha256")).toBe(
        computeSha256Hex(publicBytes),
      );
      expect(okRes.headers.get("x-nech-artefact-version")).toBe("1");
      expect(Buffer.from(await okRes.arrayBuffer())).toEqual(publicBytes);
    } finally {
      await admin`update public.billing_subscriptions set plan = 'beta', status = 'beta_active', trial_ends_at = null where workspace_id = ${wsId}::uuid`;
    }

    const downloadAudits = await admin<{ readonly entity_id: string | null }[]>`
      select entity_id::text as entity_id
      from public.audit_events
      where workspace_id = ${wsId}::uuid
        and event_type = 'oversight.artefact_downloaded'
        and actor_participant_id = ${memberAPartId}::uuid`;
    const auditedIds = downloadAudits.map((row) => row.entity_id);
    expect(auditedIds).toContain(publicArtefactId);
    expect(auditedIds).toContain(restrictedViewerArtefactId);
    expect(auditedIds).not.toContain(restrictedOtherArtefactId);
  }, 30_000);

  test("[control:ov-sse-cutoff] [control:ov-sse-privacy] oversight SSE rejects conversationId, delivers owned-agent messages and approvals, drops restricted event.p frames, and purges outboundQueue on ownership transfer, revocation, and channel removal", async () => {
    const memberAHeaders = authHeaders(memberAJwt, wsId);
    const adminHeaders = authHeaders(adminJwt, wsId);
    const agentHeaders = authHeaders(agentAToken, wsId);

    const scopedOversightTicket = await app.fetch(
      new Request("http://localhost/v1/realtime/tickets", {
        method: "POST",
        headers: memberAHeaders,
        body: JSON.stringify({
          conversationId: agentDmId,
          includeOversight: true,
        }),
      }),
    );
    expect(scopedOversightTicket.status).toBe(400);

    const machineOversightTicket = await app.fetch(
      new Request("http://localhost/v1/realtime/tickets", {
        method: "POST",
        headers: agentHeaders,
        body: JSON.stringify({ includeOversight: true }),
      }),
    );
    expect(machineOversightTicket.status).toBe(403);

    const adapterTicketLookup: AdapterLookupStore = {
      async resolveAdapterSender() {
        return {
          ok: true,
          value: {
            workspaceId: must(parseWorkspaceId(wsId)),
            participantId: memberAPartId,
            bindingId: must(parseAdapterBindingId(randomUUID())),
            userId: memberAUserId,
          },
        };
      },
      async lookupAdapterDeliveryForWorker() {
        return { ok: true, value: undefined };
      },
    };
    const adapterHumanForTicket = must(
      await authenticateAdapterSender(
        adapterTicketLookup,
        must(parseAdapterId(randomUUID())),
        { kind: "email", email: "member-a@example.org" },
      ),
    );
    const adapterOversightTicket = await runtime.runIssueStreamTicket(
      adapterHumanForTicket,
      { includeOversight: true },
    );
    expect(adapterOversightTicket.ok).toBe(false);
    if (!adapterOversightTicket.ok) {
      expect(adapterOversightTicket.error._tag).toBe("Forbidden");
    }

    const queryRejectTicketRes = await app.fetch(
      new Request("http://localhost/v1/realtime/tickets", {
        method: "POST",
        headers: memberAHeaders,
        body: JSON.stringify({ includeOversight: true }),
      }),
    );
    expect(queryRejectTicketRes.status).toBe(201);
    const queryRejectTicketBody = asObj(await queryRejectTicketRes.json());
    expect(queryRejectTicketBody.includeOversight).toBe(true);
    const queryRejectStream = await app.fetch(
      new Request(
        `http://localhost/v1/realtime/events?conversationId=${agentDmId}`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${strField(queryRejectTicketBody, "ticket")}`,
            "x-nech-workspace-id": wsId,
            origin: ALLOWED_ORIGIN,
          },
        },
      ),
    );
    expect(queryRejectStream.status).toBe(400);

    const liveTicketRes = await app.fetch(
      new Request("http://localhost/v1/realtime/tickets", {
        method: "POST",
        headers: memberAHeaders,
        body: JSON.stringify({ includeOversight: true }),
      }),
    );
    expect(liveTicketRes.status).toBe(201);
    const liveTicket = strField(await liveTicketRes.json(), "ticket");
    const streamRes = await app.fetch(
      new Request("http://localhost/v1/realtime/events", {
        method: "GET",
        headers: {
          authorization: `Bearer ${liveTicket}`,
          "x-nech-workspace-id": wsId,
          origin: ALLOWED_ORIGIN,
        },
      }),
    );
    expect(streamRes.status).toBe(200);
    const reader = createManualSseReader(streamRes);

    try {
      await reader.readUntil((evt) => evt.event === "ready");
      await reader.readUntil((evt) => evt.event === "resync");

      const liveMsgId = randomUUID();
      broker.injectNotification(
        JSON.stringify({
          t: "message.created",
          w: wsId,
          c: agentDmId,
          m: liveMsgId,
          s: "5",
        }),
      );
      const msgEvt = await reader.readUntil(
        (evt) =>
          evt.event === "message.created" &&
          asObj(evt.json).messageId === liveMsgId,
      );
      expect(asObj(msgEvt.json).conversationId).toBe(agentDmId);

      broker.injectNotification(
        JSON.stringify({
          t: "approval.updated",
          w: wsId,
          c: agentPrivChanId,
          v: approvalId,
        }),
      );
      const approvalEvt = await reader.readUntil(
        (evt) =>
          evt.event === "approval.updated" &&
          asObj(evt.json).approvalId === approvalId,
      );
      expect(asObj(approvalEvt.json).conversationId).toBe(agentPrivChanId);

      const otherPersonalMemId = randomUUID();
      const restrictedOtherArtId = randomUUID();
      const restrictedOtherHandoffId = randomUUID();
      const visibleArtId = randomUUID();
      broker.injectNotification(
        JSON.stringify({
          t: "memory.updated",
          w: wsId,
          s: "p",
          p: agentBPartId,
          m: otherPersonalMemId,
        }),
      );
      broker.injectNotification(
        JSON.stringify({
          t: "artefact.updated",
          w: wsId,
          c: agentDmId,
          a: restrictedOtherArtId,
          p: agentBPartId,
        }),
      );
      broker.injectNotification(
        JSON.stringify({
          t: "handoff.updated",
          w: wsId,
          c: agentDmId,
          h: restrictedOtherHandoffId,
          p: agentBPartId,
        }),
      );
      broker.injectNotification(
        JSON.stringify({
          t: "read_cursor.updated",
          w: wsId,
          c: agentDmId,
          p: agentAPartId,
        }),
      );
      broker.injectNotification(
        JSON.stringify({
          t: "artefact.updated",
          w: wsId,
          c: agentDmId,
          a: visibleArtId,
          p: memberAPartId,
        }),
      );
      await reader.readUntil(
        (evt) =>
          evt.event === "artefact.updated" &&
          asObj(evt.json).artefactId === visibleArtId,
      );
      const privacyRest = await reader.drainAllFor(120);
      const privacyDump = JSON.stringify(privacyRest);
      expect(privacyDump).not.toContain(otherPersonalMemId);
      expect(privacyDump).not.toContain(restrictedOtherArtId);
      expect(privacyDump).not.toContain(restrictedOtherHandoffId);
      expect(privacyDump).not.toContain("read_cursor.updated");
    } finally {
      await reader.cancel();
    }

    const openBackpressuredOversightStream =
      async (): Promise<ManualSseReader> => {
        const ticketRes = await app.fetch(
          new Request("http://localhost/v1/realtime/tickets", {
            method: "POST",
            headers: memberAHeaders,
            body: JSON.stringify({ includeOversight: true }),
          }),
        );
        expect(ticketRes.status).toBe(201);
        const ticket = strField(await ticketRes.json(), "ticket");
        const res = await app.fetch(
          new Request("http://localhost/v1/realtime/events", {
            method: "GET",
            headers: {
              authorization: `Bearer ${ticket}`,
              "x-nech-workspace-id": wsId,
              origin: ALLOWED_ORIGIN,
            },
          }),
        );
        expect(res.status).toBe(200);
        const r = createManualSseReader(res);
        await r.readUntil((evt) => evt.event === "ready");
        await r.readUntil((evt) => evt.event === "resync");
        return r;
      };

    const transferReader = await openBackpressuredOversightStream();
    try {
      const fillerId1 = randomUUID();
      const queuedTransferMsgId = randomUUID();
      const transferLiveSentinelId = randomUUID();
      broker.injectNotification(
        JSON.stringify({
          t: "message.created",
          w: wsId,
          c: agentDmId,
          m: fillerId1,
          s: "6",
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 60));
      broker.injectNotification(
        JSON.stringify({
          t: "message.created",
          w: wsId,
          c: agentDmId,
          m: queuedTransferMsgId,
          s: "7",
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 60));

      const transferRes = await app.fetch(
        new Request("http://localhost/v1/participants/admin-profile", {
          method: "POST",
          headers: adminHeaders,
          body: JSON.stringify({
            participantId: agentAPartId,
            ownerParticipantId: adminPartId,
          }),
        }),
      );
      expect(transferRes.status).toBe(200);
      await new Promise((resolve) => setTimeout(resolve, 100));

      const postTransferMsgId = randomUUID();
      broker.injectNotification(
        JSON.stringify({
          t: "message.created",
          w: wsId,
          c: agentDmId,
          m: postTransferMsgId,
          s: "8",
        }),
      );
      broker.injectNotification(
        JSON.stringify({
          t: "message.created",
          w: wsId,
          c: memberChanId,
          m: transferLiveSentinelId,
          s: "80",
        }),
      );
      const afterTransfer: unknown[] = [];
      const seenFiller = await transferReader.readUntil((evt) => {
        afterTransfer.push(evt);
        return (
          evt.event === "message.created" &&
          asObj(evt.json).messageId === transferLiveSentinelId
        );
      });
      expect(asObj(seenFiller.json).messageId).toBe(transferLiveSentinelId);
      const afterTransferDump = JSON.stringify(afterTransfer);
      expect(afterTransferDump).toContain(fillerId1);
      expect(afterTransferDump).not.toContain(queuedTransferMsgId);
      expect(afterTransferDump).not.toContain(postTransferMsgId);
    } finally {
      await transferReader.cancel();
    }

    const revokeReader = await openBackpressuredOversightStream();
    try {
      const revokeFillId = randomUUID();
      const queuedRevokeMsgId = randomUUID();
      const revokeLiveSentinelId = randomUUID();
      broker.injectNotification(
        JSON.stringify({
          t: "message.created",
          w: wsId,
          c: revokableDmId,
          m: revokeFillId,
          s: "81",
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 60));
      broker.injectNotification(
        JSON.stringify({
          t: "message.created",
          w: wsId,
          c: revokableDmId,
          m: queuedRevokeMsgId,
          s: "82",
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 60));

      const revokeRes = await app.fetch(
        new Request(
          `http://localhost/v1/participants/agents?participantId=${agentRevokablePartId}`,
          { method: "DELETE", headers: adminHeaders },
        ),
      );
      expect(revokeRes.status).toBe(200);
      await new Promise((resolve) => setTimeout(resolve, 100));
      const postRevokeMsgId = randomUUID();
      broker.injectNotification(
        JSON.stringify({
          t: "message.created",
          w: wsId,
          c: revokableDmId,
          m: postRevokeMsgId,
          s: "9",
        }),
      );
      broker.injectNotification(
        JSON.stringify({
          t: "message.created",
          w: wsId,
          c: memberChanId,
          m: revokeLiveSentinelId,
          s: "83",
        }),
      );
      const afterRevoke: unknown[] = [];
      const seenRevokeSentinel = await revokeReader.readUntil((evt) => {
        afterRevoke.push(evt);
        return (
          evt.event === "message.created" &&
          asObj(evt.json).messageId === revokeLiveSentinelId
        );
      });
      expect(asObj(seenRevokeSentinel.json).messageId).toBe(
        revokeLiveSentinelId,
      );
      const afterRevokeDump = JSON.stringify(afterRevoke);
      expect(afterRevokeDump).toContain(revokeFillId);
      expect(afterRevokeDump).not.toContain(queuedRevokeMsgId);
      expect(afterRevokeDump).not.toContain(postRevokeMsgId);
    } finally {
      await revokeReader.cancel();
    }

    const leaveReader = await openBackpressuredOversightStream();
    try {
      const leaveFillId = randomUUID();
      const queuedLeaveMsgId = randomUUID();
      const leaveLiveSentinelId = randomUUID();
      broker.injectNotification(
        JSON.stringify({
          t: "message.created",
          w: wsId,
          c: leaveChanId,
          m: leaveFillId,
          s: "10",
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 60));
      broker.injectNotification(
        JSON.stringify({
          t: "message.created",
          w: wsId,
          c: leaveChanId,
          m: queuedLeaveMsgId,
          s: "11",
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 60));

      const removeMemberRes = await app.fetch(
        new Request(
          `http://localhost/v1/channel-members?conversationId=${leaveChanId}&participantId=${agentChannelLeavePartId}`,
          {
            method: "DELETE",
            headers: authHeaders(ownerJwt, wsId),
          },
        ),
      );
      expect(removeMemberRes.status).toBe(200);
      await new Promise((resolve) => setTimeout(resolve, 100));

      const postLeaveMsgId = randomUUID();
      broker.injectNotification(
        JSON.stringify({
          t: "message.created",
          w: wsId,
          c: leaveChanId,
          m: postLeaveMsgId,
          s: "12",
        }),
      );
      broker.injectNotification(
        JSON.stringify({
          t: "message.created",
          w: wsId,
          c: memberChanId,
          m: leaveLiveSentinelId,
          s: "84",
        }),
      );
      const afterLeave: unknown[] = [];
      const seenLeaveSentinel = await leaveReader.readUntil((evt) => {
        afterLeave.push(evt);
        return (
          evt.event === "message.created" &&
          asObj(evt.json).messageId === leaveLiveSentinelId
        );
      });
      expect(asObj(seenLeaveSentinel.json).messageId).toBe(leaveLiveSentinelId);
      const afterLeaveDump = JSON.stringify(afterLeave);
      expect(afterLeaveDump).toContain(leaveFillId);
      expect(afterLeaveDump).not.toContain(queuedLeaveMsgId);
      expect(afterLeaveDump).not.toContain(postLeaveMsgId);
    } finally {
      await leaveReader.cancel();
    }
  }, 30_000);
});
