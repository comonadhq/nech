import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  authenticateHumanJwt,
  authorizeWorkerOutbox,
  createSecretCipher,
  hashBearerToken,
  parseConnectionId,
  parseOutboxId,
  parseSecretKeyRing,
  parseWorkspaceId,
  PARTICIPANT_SCOPES,
} from "@nech/auth";
import {
  claimDelivery,
  createPgCredentialLookupStore,
  createRlsDb,
  expandOutbox,
  loadDeliveryPayloadInTx,
  setConnectionSecret,
  withRlsTransaction,
  type RlsDb,
} from "@nech/db";
import {
  buildDeliveryWebhookBody,
  createProcessRuntime,
  createRlsProcessLayer,
  isRecord,
  type DeliveryEnqueueNotification,
  type NechProcessRuntime,
} from "@nech/runtime";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import postgres from "postgres";
import { createApiApp, createJoseJwtVerifier } from "../src";
import {
  mapAuthFailureToApiError,
  mapDomainFailureToApiError,
} from "../src/errors";
import { QuotaExceeded } from "@nech/domain";
import { RateLimited } from "@nech/application";
import { ContactWebhookManagedByContact } from "@nech/domain";

const ADMIN_URL =
  process.env.NECH_TEST_ADMIN_DB_URL ??
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres";
const RUNTIME_URL =
  process.env.NECH_TEST_RUNTIME_DB_URL ??
  "postgresql://nech_runtime:nech_local_runtime@127.0.0.1:55322/postgres";
const WORKER_RUNTIME_URL =
  process.env.NECH_TEST_WORKER_DB_URL ??
  "postgresql://nech_worker_runtime:nech_local_worker_runtime@127.0.0.1:55322/postgres";
const TEST_ISSUER = "http://127.0.0.1:55321/auth/v1";
const TEST_AUDIENCE = "authenticated";

function parseJson(text: string): unknown {
  return JSON.parse(text);
}

async function waitForCount(
  read: () => number,
  expected: number,
  timeoutMs = 2_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (read() >= expected) return;
    await Bun.sleep(15);
  }
}

describe("apps/api B11 Requests 13 doors, committed lazy expiry, 10 scopes, delivery notifications, and webhook payloads", () => {
  const admin = postgres(ADMIN_URL, {
    max: 4,
    prepare: false,
    onnotice: () => {},
  });
  const wsAId = randomUUID();
  const wsBId = randomUUID();
  const ownerUserId = randomUUID();
  const nonMemberAdminUserId = randomUUID();
  const requesterUserId = randomUUID();
  const assigneeUserId = randomUUID();
  const otherUserId = randomUUID();

  const ownerPartId = randomUUID();
  const nonMemberAdminPartId = randomUUID();
  const requesterPartId = randomUUID();
  const assigneePartId = randomUUID();
  const writeOnlyAgentPartId = randomUUID();
  const webhookAgentPartId = randomUUID();
  const preB11AgentPartId = randomUUID();
  const otherPartId = randomUUID();

  const writeOnlyConnId = randomUUID();
  const webhookConnId = randomUUID();
  const preB11ConnId = randomUUID();
  const mcpConnId = randomUUID();
  const mcpAgentPartId = randomUUID();

  const convMainId = randomUUID();
  const convPrivateId = randomUUID();
  const convOtherId = randomUUID();

  const writeOnlyToken = `nech_pat_${randomBytes(18).toString("hex")}`;
  const preB11Token = `nech_pat_${randomBytes(18).toString("hex")}`;
  const assigneeToken = `nech_pat_${randomBytes(18).toString("hex")}`;

  let runtimeDb: RlsDb;
  let workerDb: RlsDb;
  let processRuntime: NechProcessRuntime;
  let app: ReturnType<typeof createApiApp>;
  let ownerJwt: string;
  let nonMemberAdminJwt: string;
  let requesterJwt: string;
  let assigneeJwt: string;
  let otherJwt: string;
  const deliveryNotifications: DeliveryEnqueueNotification[] = [];

  beforeAll(async () => {
    runtimeDb = createRlsDb({ connectionString: RUNTIME_URL, max: 8 });
    workerDb = createRlsDb({ connectionString: WORKER_RUNTIME_URL, max: 4 });
    processRuntime = createProcessRuntime(createRlsProcessLayer(runtimeDb), {
      deliveryNotifier: async (notification) => {
        deliveryNotifications.push(notification);
      },
    });

    const { publicKey, privateKey } = await generateKeyPair("ES256");
    const jwk = await exportJWK(publicKey);
    jwk.kid = "nech-b11-es256";

    const signJwt = (sub: string) =>
      new SignJWT({ role: "authenticated" })
        .setProtectedHeader({ alg: "ES256", kid: "nech-b11-es256" })
        .setSubject(sub)
        .setIssuer(TEST_ISSUER)
        .setAudience(TEST_AUDIENCE)
        .setExpirationTime("1h")
        .sign(privateKey);

    ownerJwt = await signJwt(ownerUserId);
    nonMemberAdminJwt = await signJwt(nonMemberAdminUserId);
    requesterJwt = await signJwt(requesterUserId);
    assigneeJwt = await signJwt(assigneeUserId);
    otherJwt = await signJwt(otherUserId);

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsAId}::uuid, ${`b11-api-a-${wsAId.slice(0, 8)}`}, 'B11 API Workspace A'),
      (${wsBId}::uuid, ${`b11-api-b-${wsBId.slice(0, 8)}`}, 'B11 API Workspace B')`;

    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${ownerPartId}::uuid, ${wsAId}::uuid, 'human', 'owner', ${ownerUserId}::uuid, 'Owner A'),
      (${nonMemberAdminPartId}::uuid, ${wsAId}::uuid, 'human', 'admin', ${nonMemberAdminUserId}::uuid, 'NonMember Admin'),
      (${requesterPartId}::uuid, ${wsAId}::uuid, 'human', 'member', ${requesterUserId}::uuid, 'Requester A'),
      (${assigneePartId}::uuid, ${wsAId}::uuid, 'human', 'member', ${assigneeUserId}::uuid, 'Assignee A'),
      (${writeOnlyAgentPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'RequestsWriteOnly Agent'),
      (${webhookAgentPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'Webhook Receiver Agent'),
      (${preB11AgentPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'PreB11 Agent'),
      (${mcpAgentPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'MCP Agent'),
      (${otherPartId}::uuid, ${wsBId}::uuid, 'human', 'owner', ${otherUserId}::uuid, 'Other Owner')`;
    await admin`update public.participants set owner_participant_id = ${ownerPartId}::uuid where workspace_id = ${wsAId}::uuid and id = ${webhookAgentPartId}::uuid`;

    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider, status, destination_url) values
      (${writeOnlyConnId}::uuid, ${wsAId}::uuid, ${writeOnlyAgentPartId}::uuid, 'rest', 'custom', 'active', null),
      (${webhookConnId}::uuid, ${wsAId}::uuid, ${webhookAgentPartId}::uuid, 'webhook', 'custom', 'active', 'https://hooks.example.test/b11-api'),
      (${preB11ConnId}::uuid, ${wsAId}::uuid, ${preB11AgentPartId}::uuid, 'mcp', 'chatgpt', 'active', null),
      (${mcpConnId}::uuid, ${wsAId}::uuid, ${mcpAgentPartId}::uuid, 'mcp', 'chatgpt', 'active', null)`;

    const webhookToken = `nech_pat_${randomBytes(16).toString("hex")}`;
    await admin`insert into private.credentials (workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values
      (${wsAId}::uuid, ${writeOnlyAgentPartId}::uuid, ${writeOnlyConnId}::uuid, 'machine', ${hashBearerToken(writeOnlyToken)}, array['requests:write']),
      (${wsAId}::uuid, ${webhookAgentPartId}::uuid, ${webhookConnId}::uuid, 'machine', ${hashBearerToken(webhookToken)}, array['messages:read', 'requests:read']),
      (${wsAId}::uuid, ${preB11AgentPartId}::uuid, ${preB11ConnId}::uuid, 'machine', ${hashBearerToken(preB11Token)}, array['messages:read', 'messages:send']),
      (${wsAId}::uuid, ${mcpAgentPartId}::uuid, ${mcpConnId}::uuid, 'machine', ${hashBearerToken(assigneeToken)}, array['messages:read', 'messages:send', 'requests:read', 'requests:write'])`;

    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${convMainId}::uuid, ${wsAId}::uuid, 'public_channel'),
      (${convPrivateId}::uuid, ${wsAId}::uuid, 'private_channel'),
      (${convOtherId}::uuid, ${wsBId}::uuid, 'public_channel')`;

    await admin`insert into public.channels (conversation_id, workspace_id, slug, name) values
      (${convMainId}::uuid, ${wsAId}::uuid, 'general', 'General'),
      (${convPrivateId}::uuid, ${wsAId}::uuid, 'secret-ops', 'Secret Ops'),
      (${convOtherId}::uuid, ${wsBId}::uuid, 'general', 'Other General')`;
    await admin`insert into public.policies (workspace_id, scope, conversation_id, updated_by_participant_id, wake_mode)
    values (${wsAId}, 'channel', ${convMainId}, ${ownerPartId}, 'all_messages')`;

    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsAId}::uuid, ${convMainId}::uuid, ${ownerPartId}::uuid, 'owner'),
      (${wsAId}::uuid, ${convMainId}::uuid, ${requesterPartId}::uuid, 'member'),
      (${wsAId}::uuid, ${convMainId}::uuid, ${assigneePartId}::uuid, 'member'),
      (${wsAId}::uuid, ${convMainId}::uuid, ${writeOnlyAgentPartId}::uuid, 'member'),
      (${wsAId}::uuid, ${convMainId}::uuid, ${webhookAgentPartId}::uuid, 'member'),
      (${wsAId}::uuid, ${convMainId}::uuid, ${preB11AgentPartId}::uuid, 'member'),
      (${wsAId}::uuid, ${convMainId}::uuid, ${mcpAgentPartId}::uuid, 'member'),
      (${wsAId}::uuid, ${convPrivateId}::uuid, ${requesterPartId}::uuid, 'owner'),
      (${wsAId}::uuid, ${convPrivateId}::uuid, ${assigneePartId}::uuid, 'member'),
      (${wsBId}::uuid, ${convOtherId}::uuid, ${otherPartId}::uuid, 'owner')`;

    const jwtVerifier = createJoseJwtVerifier({
      mode: "jwks",
      jwks: { keys: [jwk] },
      issuer: TEST_ISSUER,
      audience: TEST_AUDIENCE,
    });
    const lookupStore = createPgCredentialLookupStore(runtimeDb);
    const wsABrand = parseWorkspaceId(wsAId);
    const whConnBrand = parseConnectionId(webhookConnId);
    const keyRing = parseSecretKeyRing({
      NECH_SECRET_KEYS: `b11api:${randomBytes(32).toString("base64")}`,
      NECH_SECRET_ACTIVE_KEY_ID: "b11api",
    });
    if (!wsABrand.ok || !whConnBrand.ok || !keyRing.ok) {
      throw new Error("failed to build B11 webhook secret fixture");
    }
    const ownerAuth = await authenticateHumanJwt(
      jwtVerifier,
      lookupStore,
      ownerJwt,
      wsABrand.value,
    );
    if (!ownerAuth.ok) {
      throw new Error("failed to authenticate owner for B11 secret fixture");
    }
    const secretSet = await setConnectionSecret(
      runtimeDb,
      ownerAuth.value,
      createSecretCipher(keyRing.value),
      {
        connectionId: whConnBrand.value,
        purpose: "outbound_sign",
      },
    );
    if (!secretSet.ok) {
      throw new Error(
        `failed to seed outbound_sign secret: ${secretSet.error._tag}`,
      );
    }

    app = createApiApp({
      runtime: processRuntime,
      lookupStore,
      jwtVerifier,
    });
  });

  afterAll(async () => {
    await processRuntime.dispose();
    await workerDb.close();
    await runtimeDb.close();
    await admin.end({ timeout: 5 });
  });

  function headers(token: string, workspaceId = wsAId): Record<string, string> {
    return {
      authorization: `Bearer ${token}`,
      "x-nech-workspace-id": workspaceId,
      "content-type": "application/json",
    };
  }

  test("[control:b11-doors-parity] [control:b11-read-compat] [control:b11-webhook-payload] exercises all 13 request doors across REST, tRPC, and real MCP SDK Client with immediate delivery notifications and webhook payload validation", async () => {
    const startNotifyCount = deliveryNotifications.length;
    const createKey = `api-full-${randomUUID()}`;
    const createRes = await app.fetch(
      new Request("http://localhost/v1/requests", {
        method: "POST",
        headers: headers(requesterJwt),
        body: JSON.stringify({
          conversationId: convMainId,
          assigneeParticipantId: mcpAgentPartId,
          title: "Deploy release candidate",
          body: "Run smoke checks and report output",
          input: { target: "staging" },
          requiresReview: true,
          expiresInSeconds: 3600,
          idempotencyKey: createKey,
        }),
      }),
    );
    expect(createRes.status).toBe(201);
    const createdBody = parseJson(await createRes.text());
    expect(isRecord(createdBody)).toBe(true);
    if (!isRecord(createdBody) || !isRecord(createdBody.request)) return;
    const requestId = String(createdBody.request.id);
    const originMessageId = String(createdBody.messageId);
    expect(createdBody.replayed).toBe(false);
    await waitForCount(
      () => deliveryNotifications.length,
      startNotifyCount + 1,
    );
    expect(deliveryNotifications.length).toBe(startNotifyCount + 1);

    const replayNotifyBefore = deliveryNotifications.length;
    const replayRes = await app.fetch(
      new Request("http://localhost/v1/requests", {
        method: "POST",
        headers: headers(requesterJwt),
        body: JSON.stringify({
          conversationId: convMainId,
          assigneeParticipantId: mcpAgentPartId,
          title: "Deploy release candidate",
          body: "Run smoke checks and report output",
          input: { target: "staging" },
          requiresReview: true,
          expiresInSeconds: 3600,
          idempotencyKey: createKey,
        }),
      }),
    );
    expect(replayRes.status).toBe(201);
    const replayedBody = parseJson(await replayRes.text());
    expect(isRecord(replayedBody) && replayedBody.replayed).toBe(true);
    await Bun.sleep(30);
    expect(deliveryNotifications.length).toBe(replayNotifyBefore);

    const createdOutbox = deliveryNotifications[startNotifyCount];
    expect(createdOutbox).toBeDefined();
    if (createdOutbox !== undefined) {
      const wsBrand = parseWorkspaceId(wsAId);
      const obBrand = parseOutboxId(createdOutbox.outboxId);
      expect(wsBrand.ok && obBrand.ok).toBe(true);
      if (wsBrand.ok && obBrand.ok) {
        const workerLookup = createPgCredentialLookupStore(workerDb);
        const wAuth = await authorizeWorkerOutbox(
          workerLookup,
          wsBrand.value,
          obBrand.value,
        );
        expect(wAuth.ok).toBe(true);
        if (wAuth.ok) {
          await expandOutbox(workerDb, wAuth.value, obBrand.value);
          const claimed = await claimDelivery(
            workerDb,
            wAuth.value,
            obBrand.value,
          );
          expect(claimed.ok && claimed.value.kind === "claimed").toBe(true);
          if (claimed.ok && claimed.value.kind === "claimed") {
            const { delivery } = claimed.value;
            const payload = await withRlsTransaction(
              workerDb,
              wAuth.value,
              (tx) =>
                loadDeliveryPayloadInTx(
                  tx,
                  delivery.deliveryId,
                  delivery.leaseToken,
                ),
            );
            expect(payload.ok && payload.value?.mode === "full").toBe(true);
            if (payload.ok && payload.value?.mode === "full") {
              const built = buildDeliveryWebhookBody(
                wsBrand.value,
                payload.value.record,
              );
              expect(built.ok).toBe(true);
              if (built.ok) {
                const parsedHook = parseJson(built.rawBody);
                expect(
                  isRecord(parsedHook) &&
                    parsedHook.type === "message.appended" &&
                    isRecord(parsedHook.data) &&
                    isRecord(parsedHook.data.message) &&
                    parsedHook.data.message.kind === "request" &&
                    parsedHook.data.message.requestId === requestId &&
                    Array.isArray(parsedHook.data.message.blocks) &&
                    parsedHook.data.message.blocks.length === 2,
                ).toBe(true);
              }
            }
          }
        }
      }
    }

    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (req) => app.fetch(req),
    });
    const transport = new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${server.port}/mcp`),
      {
        requestInit: {
          headers: {
            authorization: `Bearer ${assigneeToken}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      },
    );
    const mcpClient = new Client({ name: "b11-test-client", version: "1.0.0" });
    try {
      await mcpClient.connect(transport);
      const listed = await mcpClient.listTools();
      const toolNames = listed.tools.map((t) => t.name);
      expect(toolNames).toContain("send_request");
      expect(toolNames).toContain("accept_request");
      expect(toolNames).toContain("respond_to_request");
      expect(toolNames).not.toContain("requests_admin_cancel");

      const accepted = await mcpClient.callTool({
        name: "accept_request",
        arguments: {
          requestId,
          idempotencyKey: `mcp-accept-${randomUUID()}`,
        },
      });
      expect(accepted.isError).not.toBe(true);

      const asked = await mcpClient.callTool({
        name: "ask_request_input",
        arguments: {
          requestId,
          idempotencyKey: `mcp-ask-${randomUUID()}`,
          question: "Which commit SHA?",
        },
      });
      expect(asked.isError).not.toBe(true);

      const providedRes = await app.fetch(
        new Request("http://localhost/v1/requests/provide-input", {
          method: "POST",
          headers: headers(requesterJwt),
          body: JSON.stringify({
            requestId,
            idempotencyKey: `rest-provide-${randomUUID()}`,
            answer: "Use HEAD commit",
          }),
        }),
      );
      expect(providedRes.status).toBe(200);

      const respondRes = await app.fetch(
        new Request("http://localhost/v1/requests/respond", {
          method: "POST",
          headers: headers(assigneeToken),
          body: JSON.stringify({
            requestId,
            idempotencyKey: `rest-resp1-${randomUUID()}`,
            text: "First pass done",
            data: { checks: 10 },
          }),
        }),
      );
      expect(respondRes.status).toBe(201);

      const returnRes = await app.fetch(
        new Request("http://localhost/v1/requests/return", {
          method: "POST",
          headers: headers(requesterJwt),
          body: JSON.stringify({
            requestId,
            idempotencyKey: `rest-return-${randomUUID()}`,
            feedback: "Add latency metric",
            expiresInSeconds: 1800,
          }),
        }),
      );
      expect(returnRes.status).toBe(200);

      const respond2 = await mcpClient.callTool({
        name: "respond_to_request",
        arguments: {
          requestId,
          idempotencyKey: `mcp-resp2-${randomUUID()}`,
          text: "Added latency p99 = 12ms",
          data: { p99Ms: 12 },
        },
      });
      expect(respond2.isError).not.toBe(true);

      const completeRes = await app.fetch(
        new Request("http://localhost/v1/requests/complete", {
          method: "POST",
          headers: headers(requesterJwt),
          body: JSON.stringify({
            requestId,
            idempotencyKey: `rest-complete-${randomUUID()}`,
            note: "Ship it",
          }),
        }),
      );
      expect(completeRes.status).toBe(200);

      const statusRes = await app.fetch(
        new Request(
          `http://localhost/v1/requests/status?requestId=${encodeURIComponent(requestId)}`,
          {
            method: "GET",
            headers: headers(assigneeToken),
          },
        ),
      );
      expect(statusRes.status).toBe(200);
      const statusBody = parseJson(await statusRes.text());
      expect(
        isRecord(statusBody) &&
          isRecord(statusBody.request) &&
          statusBody.request.status === "completed" &&
          Array.isArray(statusBody.responses) &&
          statusBody.responses.length === 2,
      ).toBe(true);

      const listRes = await app.fetch(
        new Request(
          `http://localhost/v1/requests?role=assignee&status=terminal&conversationId=${encodeURIComponent(convMainId)}&limit=10`,
          {
            method: "GET",
            headers: headers(assigneeToken),
          },
        ),
      );
      expect(listRes.status).toBe(200);
      const listBody = parseJson(await listRes.text());
      expect(
        isRecord(listBody) &&
          Array.isArray(listBody.requests) &&
          listBody.requests.some(
            (item) => isRecord(item) && item.id === requestId,
          ),
      ).toBe(true);

      const shellRes = await app.fetch(
        new Request(
          "http://localhost/v1/workspace-shell?channelSlug=general&messageLimit=20",
          {
            method: "GET",
            headers: headers(requesterJwt),
          },
        ),
      );
      expect(shellRes.status).toBe(200);
      const shellBody = parseJson(await shellRes.text());
      expect(
        isRecord(shellBody) &&
          Array.isArray(shellBody.messages) &&
          shellBody.messages.some(
            (m) =>
              isRecord(m) &&
              m.id === originMessageId &&
              m.kind === "request" &&
              m.requestId === requestId,
          ),
      ).toBe(true);

      const threadRes = await app.fetch(
        new Request(
          `http://localhost/v1/messages/thread?conversationId=${encodeURIComponent(convMainId)}&threadRootMessageId=${encodeURIComponent(originMessageId)}`,
          {
            method: "GET",
            headers: headers(requesterJwt),
          },
        ),
      );
      expect(threadRes.status).toBe(200);
      const threadBody = parseJson(await threadRes.text());
      expect(
        isRecord(threadBody) &&
          Array.isArray(threadBody.replies) &&
          threadBody.replies.length === 7,
      ).toBe(true);
    } finally {
      await mcpClient.close();
      await server.stop(true);
    }

    const declineTarget = await app.fetch(
      new Request("http://localhost/v1/requests", {
        method: "POST",
        headers: headers(requesterJwt),
        body: JSON.stringify({
          conversationId: convMainId,
          assigneeParticipantId: assigneePartId,
          title: "Decline check",
          body: "Will be declined",
          idempotencyKey: `dec-c-${randomUUID()}`,
        }),
      }),
    );
    const decParsed = parseJson(await declineTarget.text());
    const decId =
      isRecord(decParsed) && isRecord(decParsed.request)
        ? String(decParsed.request.id)
        : "";
    const decRes = await app.fetch(
      new Request("http://localhost/v1/requests/decline", {
        method: "POST",
        headers: headers(assigneeJwt),
        body: JSON.stringify({
          requestId: decId,
          idempotencyKey: `dec-a-${randomUUID()}`,
          reason: "Out of scope",
        }),
      }),
    );
    expect(decRes.status).toBe(200);

    const failTarget = await app.fetch(
      new Request("http://localhost/v1/requests", {
        method: "POST",
        headers: headers(requesterJwt),
        body: JSON.stringify({
          conversationId: convMainId,
          assigneeParticipantId: assigneePartId,
          title: "Fail check",
          body: "Will be accepted then failed",
          idempotencyKey: `fail-c-${randomUUID()}`,
        }),
      }),
    );
    const failParsed = parseJson(await failTarget.text());
    const failId =
      isRecord(failParsed) && isRecord(failParsed.request)
        ? String(failParsed.request.id)
        : "";
    await app.fetch(
      new Request("http://localhost/v1/requests/accept", {
        method: "POST",
        headers: headers(assigneeJwt),
        body: JSON.stringify({
          requestId: failId,
          idempotencyKey: `fail-acc-${randomUUID()}`,
        }),
      }),
    );
    const failRes = await app.fetch(
      new Request("http://localhost/v1/requests/fail", {
        method: "POST",
        headers: headers(assigneeJwt),
        body: JSON.stringify({
          requestId: failId,
          idempotencyKey: `fail-a-${randomUUID()}`,
          reason: "Upstream error",
        }),
      }),
    );
    expect(failRes.status).toBe(200);

    const cancelTarget = await app.fetch(
      new Request("http://localhost/v1/requests", {
        method: "POST",
        headers: headers(requesterJwt),
        body: JSON.stringify({
          conversationId: convPrivateId,
          assigneeParticipantId: assigneePartId,
          title: "Private non-member admin cancel",
          body: "Verify 0 notifications for non-member admin cancel",
          idempotencyKey: `adm-priv-${randomUUID()}`,
        }),
      }),
    );
    const privParsed = parseJson(await cancelTarget.text());
    const privReqId =
      isRecord(privParsed) && isRecord(privParsed.request)
        ? String(privParsed.request.id)
        : "";
    await waitForCount(
      () => deliveryNotifications.length,
      startNotifyCount + 14,
    );
    expect(deliveryNotifications.length).toBe(startNotifyCount + 14);
    const notifyBeforeAdminCancel = deliveryNotifications.length;
    const adminCancelRes = await app.fetch(
      new Request("http://localhost/v1/requests/admin-cancel", {
        method: "POST",
        headers: headers(nonMemberAdminJwt),
        body: JSON.stringify({
          requestId: privReqId,
          idempotencyKey: `nm-adm-${randomUUID()}`,
          reason: "Governance stop",
        }),
      }),
    );
    expect(adminCancelRes.status).toBe(200);
    const adminCancelBody = parseJson(await adminCancelRes.text());
    expect(
      isRecord(adminCancelBody) &&
        adminCancelBody.requestId === privReqId &&
        adminCancelBody.status === "cancelled" &&
        adminCancelBody.replayed === false &&
        !("messageId" in adminCancelBody),
    ).toBe(true);
    await Bun.sleep(30);
    expect(deliveryNotifications.length).toBe(notifyBeforeAdminCancel);

    const participantCancelTarget = await app.fetch(
      new Request("http://localhost/v1/requests", {
        method: "POST",
        headers: headers(requesterJwt),
        body: JSON.stringify({
          conversationId: convMainId,
          assigneeParticipantId: assigneePartId,
          title: "Participant cancel target",
          body: "Will be cancelled by requester",
          idempotencyKey: `pc-c-${randomUUID()}`,
        }),
      }),
    );
    const pcParsed = parseJson(await participantCancelTarget.text());
    const pcId =
      isRecord(pcParsed) && isRecord(pcParsed.request)
        ? String(pcParsed.request.id)
        : "";
    const pcRes = await app.fetch(
      new Request("http://localhost/v1/requests/cancel", {
        method: "POST",
        headers: headers(requesterJwt),
        body: JSON.stringify({
          requestId: pcId,
          idempotencyKey: `pc-a-${randomUUID()}`,
          reason: "No longer needed",
        }),
      }),
    );
    expect(pcRes.status).toBe(200);
  });

  test("[control:b11-errors] [control:b11-scopes] enforces committed lazy expiry 409 REQUEST_EXPIRED across doors, forged request_ref rejection, immutability, requests:write without messages:send, and 14-scope OAuth DCR", async () => {
    const writeOnlyCreate = await app.fetch(
      new Request("http://localhost/v1/requests", {
        method: "POST",
        headers: headers(writeOnlyToken),
        body: JSON.stringify({
          conversationId: convMainId,
          assigneeParticipantId: assigneePartId,
          title: "Write-only scope request",
          body: "Created without messages:send scope",
          idempotencyKey: `wo-${randomUUID()}`,
        }),
      }),
    );
    expect(writeOnlyCreate.status).toBe(201);
    const woBody = parseJson(await writeOnlyCreate.text());
    const woReqId =
      isRecord(woBody) && isRecord(woBody.request)
        ? String(woBody.request.id)
        : "";
    const woMsgId = isRecord(woBody) ? String(woBody.messageId) : "";

    const preB11Attempt = await app.fetch(
      new Request("http://localhost/v1/requests", {
        method: "POST",
        headers: headers(preB11Token),
        body: JSON.stringify({
          conversationId: convMainId,
          assigneeParticipantId: assigneePartId,
          title: "Pre-B11 denied",
          body: "Should fail 403",
          idempotencyKey: `pre-${randomUUID()}`,
        }),
      }),
    );
    expect(preB11Attempt.status).toBe(403);

    const forgedBlockRes = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: headers(requesterJwt),
        body: JSON.stringify({
          conversationId: convMainId,
          idempotencyKey: `forge-${randomUUID()}`,
          blocks: [
            {
              type: "request_ref",
              requestId: woReqId,
              action: "create",
              status: "requested",
            },
          ],
        }),
      }),
    );
    expect(forgedBlockRes.status).toBe(400);

    const authorReqRes = await app.fetch(
      new Request("http://localhost/v1/requests", {
        method: "POST",
        headers: headers(requesterJwt),
        body: JSON.stringify({
          conversationId: convMainId,
          assigneeParticipantId: assigneePartId,
          title: "Author edit immutability check",
          body: "Requester cannot edit own request message",
          idempotencyKey: `author-imm-${randomUUID()}`,
        }),
      }),
    );
    expect(authorReqRes.status).toBe(201);
    const authorReqBody = parseJson(await authorReqRes.text());
    const authorMsgId = isRecord(authorReqBody)
      ? String(authorReqBody.messageId)
      : "";

    const editRequestMsg = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "PATCH",
        headers: headers(requesterJwt),
        body: JSON.stringify({
          conversationId: convMainId,
          messageId: authorMsgId,
          blocks: [{ type: "text", text: "attempt author edit" }],
        }),
      }),
    );
    expect(editRequestMsg.status).toBe(409);
    const editErrBody = parseJson(await editRequestMsg.text());
    expect(
      isRecord(editErrBody) &&
        isRecord(editErrBody.error) &&
        editErrBody.error.code === "CONFLICT",
    ).toBe(true);

    const deleteRequestMsg = await app.fetch(
      new Request(
        `http://localhost/v1/messages?conversationId=${encodeURIComponent(convMainId)}&messageId=${encodeURIComponent(woMsgId)}`,
        {
          method: "DELETE",
          headers: headers(ownerJwt),
        },
      ),
    );
    expect(deleteRequestMsg.status).toBe(409);
    const delBody = parseJson(await deleteRequestMsg.text());
    expect(
      isRecord(delBody) &&
        isRecord(delBody.error) &&
        delBody.error.code === "CONFLICT",
    ).toBe(true);

    const crossWsRes = await app.fetch(
      new Request(
        `http://localhost/v1/requests/status?requestId=${encodeURIComponent(woReqId)}`,
        {
          method: "GET",
          headers: headers(otherJwt, wsBId),
        },
      ),
    );
    expect(crossWsRes.status).toBe(404);
    const crossBody = parseJson(await crossWsRes.text());
    expect(
      isRecord(crossBody) &&
        isRecord(crossBody.error) &&
        crossBody.error.code === "REQUEST_UNAVAILABLE",
    ).toBe(true);

    const crossWsTrpc = await app.fetch(
      new Request(
        `http://localhost/trpc/requests.status?input=${encodeURIComponent(JSON.stringify({ requestId: woReqId }))}`,
        {
          method: "GET",
          headers: headers(otherJwt, wsBId),
        },
      ),
    );
    expect(crossWsTrpc.status).toBe(404);
    const crossTrpcBody = parseJson(await crossWsTrpc.text());
    expect(
      isRecord(crossTrpcBody) &&
        isRecord(crossTrpcBody.error) &&
        isRecord(crossTrpcBody.error.data) &&
        isRecord(crossTrpcBody.error.data.apiError) &&
        crossTrpcBody.error.data.apiError.code === "REQUEST_UNAVAILABLE",
    ).toBe(true);

    const crossWsMcp = await app.fetch(
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: {
          ...headers(otherJwt, wsBId),
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 901,
          method: "tools/call",
          params: {
            name: "get_request_status",
            arguments: { requestId: woReqId },
          },
        }),
      }),
    );
    expect(crossWsMcp.status).toBe(200);
    const crossMcpBody = parseJson(await crossWsMcp.text());
    const crossMcpFirst =
      isRecord(crossMcpBody) &&
      isRecord(crossMcpBody.result) &&
      Array.isArray(crossMcpBody.result.content)
        ? crossMcpBody.result.content[0]
        : undefined;
    const crossMcpErr =
      isRecord(crossMcpFirst) && typeof crossMcpFirst.text === "string"
        ? parseJson(crossMcpFirst.text)
        : undefined;
    expect(
      isRecord(crossMcpBody) &&
        isRecord(crossMcpBody.result) &&
        crossMcpBody.result.isError === true &&
        crossMcpBody.result.structuredContent === undefined &&
        isRecord(crossMcpErr) &&
        isRecord(crossMcpErr.error) &&
        crossMcpErr.error.code === "REQUEST_UNAVAILABLE",
    ).toBe(true);

    await admin`
      update public.requests
         set expires_at = created_at + interval '1 microsecond'
       where id = ${woReqId}::uuid`;

    const lazyRest = await app.fetch(
      new Request("http://localhost/v1/requests/accept", {
        method: "POST",
        headers: headers(assigneeJwt),
        body: JSON.stringify({
          requestId: woReqId,
          idempotencyKey: `lazy-rest-${randomUUID()}`,
        }),
      }),
    );
    expect(lazyRest.status).toBe(409);
    const lazyRestBody = parseJson(await lazyRest.text());
    expect(
      isRecord(lazyRestBody) &&
        isRecord(lazyRestBody.error) &&
        lazyRestBody.error.code === "REQUEST_EXPIRED",
    ).toBe(true);

    const dbExpired = await admin<{ readonly status: string }[]>`
      select status from public.requests where id = ${woReqId}::uuid`;
    expect(dbExpired[0]?.status).toBe("expired");

    const lazyTrpc = await app.fetch(
      new Request("http://localhost/trpc/requests.accept", {
        method: "POST",
        headers: headers(assigneeJwt),
        body: JSON.stringify({
          requestId: woReqId,
          idempotencyKey: `lazy-trpc-${randomUUID()}`,
        }),
      }),
    );
    expect(lazyTrpc.status).toBe(409);
    const lazyTrpcBody = parseJson(await lazyTrpc.text());
    expect(
      isRecord(lazyTrpcBody) &&
        isRecord(lazyTrpcBody.error) &&
        isRecord(lazyTrpcBody.error.data) &&
        isRecord(lazyTrpcBody.error.data.apiError) &&
        lazyTrpcBody.error.data.apiError.code === "REQUEST_EXPIRED",
    ).toBe(true);

    const lazyMcp = await app.fetch(
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: {
          ...headers(assigneeJwt),
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 902,
          method: "tools/call",
          params: {
            name: "accept_request",
            arguments: {
              requestId: woReqId,
              idempotencyKey: `lazy-mcp-${randomUUID()}`,
            },
          },
        }),
      }),
    );
    expect(lazyMcp.status).toBe(200);
    const lazyMcpBody = parseJson(await lazyMcp.text());
    const lazyMcpFirst =
      isRecord(lazyMcpBody) &&
      isRecord(lazyMcpBody.result) &&
      Array.isArray(lazyMcpBody.result.content)
        ? lazyMcpBody.result.content[0]
        : undefined;
    const lazyMcpErr =
      isRecord(lazyMcpFirst) && typeof lazyMcpFirst.text === "string"
        ? parseJson(lazyMcpFirst.text)
        : undefined;
    expect(
      isRecord(lazyMcpBody) &&
        isRecord(lazyMcpBody.result) &&
        lazyMcpBody.result.isError === true &&
        lazyMcpBody.result.structuredContent === undefined &&
        isRecord(lazyMcpErr) &&
        isRecord(lazyMcpErr.error) &&
        lazyMcpErr.error.code === "REQUEST_EXPIRED",
    ).toBe(true);

    const dcrRes = await app.fetch(
      new Request("http://localhost/oauth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_name: "B11 10-Scope Client",
          redirect_uris: ["http://127.0.0.1:49999/callback"],
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
          scope: PARTICIPANT_SCOPES.join(" "),
        }),
      }),
    );
    expect(dcrRes.status).toBe(201);
    const dcrBody = parseJson(await dcrRes.text());
    expect(
      isRecord(dcrBody) && dcrBody.scope === PARTICIPANT_SCOPES.join(" "),
    ).toBe(true);
  });
});

test("B17 maps inactive contacts, capacity limits and contact-managed webhooks to distinct API errors", () => {
  for (const [status, code] of [
    ["pending_approval", "CONTACT_PENDING_APPROVAL"],
    ["blocked", "CONTACT_BLOCKED"],
  ] as const) {
    expect(
      mapAuthFailureToApiError({ _tag: "ContactInactive", status }),
    ).toMatchObject({ code, httpStatus: 403, trpcCode: "FORBIDDEN" });
  }
  for (const [retryAfterMs, retryAfterSeconds] of [
    [1, 1],
    [1000, 1],
    [1001, 2],
  ] as const) {
    const auth = mapAuthFailureToApiError({
      _tag: "RateLimited",
      retryAfterMs,
    });
    expect(auth).toMatchObject({
      code: "RATE_LIMITED",
      httpStatus: 429,
      trpcCode: "TOO_MANY_REQUESTS",
      retryAfterSeconds,
    });
    expect(
      mapDomainFailureToApiError(new RateLimited({ retryAfterMs })),
    ).toEqual(auth);
  }
  expect(
    mapDomainFailureToApiError(
      new QuotaExceeded({
        refusal: {
          kind: "dimension",
          dimension: "contacts",
          used: null,
          limit: null,
        },
      }),
    ),
  ).toMatchObject({
    code: "QUOTA_EXCEEDED",
    httpStatus: 402,
    trpcCode: "PAYMENT_REQUIRED",
  });
  expect(
    mapDomainFailureToApiError(
      new ContactWebhookManagedByContact({
        reason: "contact_webhook_managed_by_contact",
      }),
    ),
  ).toMatchObject({ code: "CONFLICT", httpStatus: 409, trpcCode: "CONFLICT" });
});
