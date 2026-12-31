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
import {
  newestNoticeOf,
  noticeQueue,
} from "../../../packages/runtime/tests/notices";
import { createApiApp, createJoseJwtVerifier } from "../src";
import {
  mapAuthFailureToApiError,
  mapDomainFailureToApiError,
} from "../src/errors";
import { QuotaExceeded } from "@nech/domain";
import { RateLimited } from "@nech/application";
import { ContactWebhookManagedByContact } from "@nech/domain";
import { stackSetting } from "../../../tooling/stack-settings";

const ADMIN_URL = stackSetting("NECH_TEST_ADMIN_DB_URL");
const RUNTIME_URL = stackSetting("NECH_TEST_RUNTIME_DB_URL");
const WORKER_RUNTIME_URL = stackSetting("NECH_TEST_WORKER_DB_URL");
const TEST_ISSUER = "http://127.0.0.1:55321/auth/v1";
const TEST_AUDIENCE = "authenticated";

function parseJson(text: string): unknown {
  return JSON.parse(text);
}

describe("apps/api Request operations, committed lazy expiry, scopes, delivery notifications, and webhook payloads", () => {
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
  const deliveryNotices = noticeQueue<DeliveryEnqueueNotification>();

  beforeAll(async () => {
    runtimeDb = createRlsDb({ connectionString: RUNTIME_URL, max: 8 });
    workerDb = createRlsDb({ connectionString: WORKER_RUNTIME_URL, max: 4 });
    processRuntime = createProcessRuntime(createRlsProcessLayer(runtimeDb), {
      deliveryNotifier: async (notice) => deliveryNotices.push(notice),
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

  test("[control:b11-doors-parity] [control:b11-read-compat] [control:b11-webhook-payload] exercises request operations across REST, tRPC, and real MCP SDK Client with immediate delivery notifications and webhook payload validation", async () => {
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
    if (!isRecord(createdBody) || !isRecord(createdBody.request))
      throw new Error("the answer has no request");
    const requestId = String(createdBody.request.id);
    const originMessageId = String(createdBody.messageId);
    expect(createdBody.replayed).toBe(false);
    const createdOutbox = await deliveryNotices.next();
    expect<unknown>(createdOutbox).toEqual(
      await newestNoticeOf(admin, originMessageId),
    );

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
      expect(toolNames).toContain("requests_create_batch");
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
      const step = {
        title: "Trip",
        body: "Check dates",
        assigneeParticipantId: assigneePartId,
      };
      const plan = {
        name: "requests_create_batch",
        arguments: {
          conversationId: convMainId,
          idempotencyKey: randomUUID(),
          items: [
            { ...step, stepKey: "send", dependsOnStepKeys: ["check"] },
            { ...step, stepKey: "check" },
          ],
        },
      };
      for (const replayed of [false, true]) {
        const reply = await mcpClient.callTool(plan);
        expect(reply.isError).not.toBe(true);
        expect(reply.structuredContent).toMatchObject({
          replayed,
          requests: [{ ready: false }, { ready: true }],
        });
      }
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
    const noticesAfterReplay = await deliveryNotices.take(15);
    expect<unknown>(noticesAfterReplay.at(-1)).toEqual(
      await newestNoticeOf(admin, isRecord(privParsed) && privParsed.messageId),
    );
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
    expect<unknown>(await deliveryNotices.next()).toEqual(
      await newestNoticeOf(admin, isRecord(pcParsed) && pcParsed.messageId),
    );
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
  const postRequest = (
    path: string,
    token: string,
    body: Record<string, unknown>,
  ) =>
    app.request("/v1/requests" + path, {
      method: "POST",
      headers: headers(token),
      body: JSON.stringify({ idempotencyKey: randomUUID(), ...body }),
    });
  const readWork = async (path: string) => {
    const response = await app.request("/v1/requests" + path, {
      headers: headers(requesterJwt),
    });
    expect(response.status).toBe(200);
    return parseJson(await response.text());
  };

  test("[control:request-plan] a plan rolls back together, replays in caller order and waits for every completion", async () => {
    const item = {
      title: "Trip",
      body: "Check",
      assigneeParticipantId: assigneePartId,
    };
    const payload = {
      conversationId: convMainId,
      idempotencyKey: randomUUID(),
      items: [
        { ...item, stepKey: "send", dependsOnStepKeys: ["train", "hotel"] },
        { ...item, stepKey: "train" },
        { ...item, stepKey: "hotel", requiresReview: true },
      ],
    };
    const count = () =>
      admin`select count(*) from public.messages where conversation_id=${convMainId}`;
    const before = await count();
    expect(
      (
        await postRequest("/batch", requesterJwt, {
          ...payload,
          items: [
            ...payload.items,
            { ...item, stepKey: "bad", assigneeParticipantId: otherPartId },
          ],
        })
      ).status,
    ).toBe(400);
    expect(await count()).toEqual(before);
    expect((await postRequest("/batch", preB11Token, payload)).status).toBe(
      403,
    );
    const [a, b] = await Promise.all([
      postRequest("/batch", requesterJwt, payload),
      postRequest("/batch", requesterJwt, payload),
    ]);
    const data = parseJson(await a.text()),
      replay = parseJson(await b.text());
    expect([a.status, b.status], JSON.stringify(data)).toEqual([201, 201]);
    if (!isRecord(data) || !Array.isArray(data.requests) || !isRecord(replay))
      throw new Error("missing plan");
    expect(replay.requests).toEqual(data.requests);
    expect([data.replayed, replay.replayed].sort()).toEqual([false, true]);
    const ids = data.requests.map((r: unknown) => {
      if (!isRecord(r) || typeof r.id !== "string")
        throw new Error("missing request");
      return r.id;
    });
    const [send, train, hotel] = ids;
    if (!send || !train || !hotel) throw new Error("missing step");
    expect(data.requests[0]).toMatchObject({
      ready: false,
      waitingOnRequestIds: [train, hotel].sort(),
      dependsOnRequestIds: [train, hotel].sort(),
    });
    expect(
      (
        await postRequest("/batch", requesterJwt, {
          ...payload,
          items: payload.items.slice(1),
        })
      ).status,
    ).toBe(409);
    const ready = () =>
      readWork("?role=requester&readyOnly=true&conversationId=" + convMainId);
    const status = () => readWork("/status?requestId=" + send);
    for (const action of ["accept", "respond"])
      expect(
        (
          await postRequest("/" + action, assigneeJwt, {
            requestId: send,
            ...(action === "respond" ? { text: "Too early" } : {}),
          })
        ).status,
      ).toBe(409);
    const dependency = {
      conversationId: convMainId,
      ...item,
      dependsOnRequestIds: [send],
      idempotencyKey: randomUUID(),
    };
    expect((await postRequest("", writeOnlyToken, dependency)).status).toBe(
      403,
    );
    const sent = await app.request("/trpc/requests.send", {
      method: "POST",
      headers: headers(requesterJwt),
      body: JSON.stringify(dependency),
    });
    expect(sent.status).toBe(200);
    expect(await sent.json()).toMatchObject({
      result: { data: { request: { waitingOnRequestIds: [send] } } },
    });
    const pool = await postRequest("", requesterJwt, {
      conversationId: convMainId,
      title: "Book",
      body: "Tickets",
      claimable: true,
      dependsOnRequestIds: [send],
    });
    const created = parseJson(await pool.text());
    expect(created).toMatchObject({
      request: { ready: false, waitingOnRequestIds: [send] },
    });
    if (!isRecord(created) || !isRecord(created.request))
      throw new Error("missing pool");
    const requestId = created.request.id;
    expect(
      (await postRequest("/claim", assigneeJwt, { requestId })).status,
    ).toBe(409);
    expect(
      (
        await postRequest("", requesterJwt, {
          conversationId: convPrivateId,
          ...item,
          dependsOnRequestIds: [send],
        })
      ).status,
    ).toBe(400);
    for (const id of [hotel, train])
      expect(
        (
          await postRequest("/respond", assigneeJwt, {
            requestId: id,
            text: "Confirmed",
          })
        ).status,
      ).toBe(201);
    expect(await status()).toMatchObject({
      request: { ready: false, waitingOnRequestIds: [hotel] },
    });
    expect(await ready()).toMatchObject({
      requests: expect.not.arrayContaining([
        expect.objectContaining({ id: send }),
      ]),
    });
    expect(
      (await postRequest("/complete", requesterJwt, { requestId: hotel }))
        .status,
    ).toBe(200);
    expect(await status()).toMatchObject({
      request: { ready: true, waitingOnRequestIds: [] },
    });
    expect(await ready()).toMatchObject({
      requests: expect.arrayContaining([
        expect.objectContaining({ id: send, ready: true }),
      ]),
    });
    expect(
      (
        await postRequest("/respond", assigneeJwt, {
          requestId: send,
          text: "Sent",
        })
      ).status,
    ).toBe(201);
    expect(
      (await postRequest("/cancel", requesterJwt, { requestId })).status,
    ).toBe(200);
  });

  test("[control:request-release] a worker with only write access can release a claimed step without learning its prerequisites", async () => {
    const base = { conversationId: convMainId, title: "Travel", body: "Dates" };
    const first = await postRequest("", requesterJwt, {
      ...base,
      assigneeParticipantId: assigneePartId,
    });
    const data = parseJson(await first.text());
    if (!isRecord(data) || !isRecord(data.request))
      throw new Error("missing step");
    const previous = data.request.id;
    expect(
      (
        await postRequest("/respond", assigneeJwt, {
          requestId: previous,
          text: "Tuesday",
        })
      ).status,
    ).toBe(201);
    const next = await postRequest("", requesterJwt, {
      ...base,
      claimable: true,
      dependsOnRequestIds: [previous],
    });
    const created = parseJson(await next.text());
    if (!isRecord(created) || !isRecord(created.request))
      throw new Error("missing linked step");
    const requestId = created.request.id;
    for (const action of ["claim", "release"]) {
      const response = await postRequest("/" + action, writeOnlyToken, {
        requestId,
        ...(action === "release" ? { leaseToken: 1 } : {}),
      });
      const text = await response.text();
      expect(response.status, action + text).toBe(200);
      expect(text).not.toContain(String(previous));
    }
    expect(
      (await postRequest("/cancel", requesterJwt, { requestId })).status,
    ).toBe(200);
  });

  test("[control:request-edit-hold] an edit releases the lease until the requester resumes work", async () => {
    const conversationId = convMainId;
    const message = (text: string) => ({
      conversationId,
      blocks: [{ type: "text", text }],
    });
    const root = parseJson(
      await (
        await app.request("/v1/messages", {
          method: "POST",
          headers: headers(ownerJwt),
          body: JSON.stringify({
            ...message("Tuesday"),
            idempotencyKey: randomUUID(),
          }),
        })
      ).text(),
    );
    if (!isRecord(root) || typeof root.id !== "string")
      throw new Error("missing root");
    const edit = async (text: string) =>
      app.request("/v1/messages", {
        method: "PATCH",
        headers: headers(ownerJwt),
        body: JSON.stringify({ ...message(text), messageId: root.id }),
      });
    const send = async (token: string, review = false) => {
      const response = await postRequest("", token, {
        conversationId,
        title: "Book",
        body: "Train",
        threadRootMessageId: root.id,
        ...(review
          ? { assigneeParticipantId: assigneePartId, requiresReview: true }
          : { claimable: true }),
      });
      const data = parseJson(await response.text());
      if (
        !isRecord(data) ||
        !isRecord(data.request) ||
        typeof data.request.id !== "string"
      )
        throw new Error("missing request");
      return data.request.id;
    };
    const requestId = await send(requesterJwt);
    const own = await send(ownerJwt);
    const waiting = await send(requesterJwt);
    const submitted = await send(requesterJwt, true);
    expect(
      (
        await postRequest("/respond", assigneeJwt, {
          requestId: submitted,
          text: "Tuesday",
        })
      ).status,
    ).toBe(201);
    expect(
      (await postRequest("/claim", assigneeJwt, { requestId })).status,
    ).toBe(200);
    const edited = await edit("Wednesday");
    expect(edited.status, await edited.text()).toBe(200);
    const status = async (id: string) => readWork("/status?requestId=" + id);
    for (const id of [waiting, submitted]) {
      expect(await status(id)).toMatchObject({
        request: { status: "needs_input", awaiting: "requester" },
      });
      expect(
        (
          await postRequest("/provide-input", requesterJwt, {
            requestId: id,
            answer: "Wednesday is fine",
          })
        ).status,
      ).toBe(200);
      expect(await status(id)).toMatchObject({
        request: { status: "requested", ready: true },
      });
      expect(
        (await postRequest("/cancel", requesterJwt, { requestId: id })).status,
      ).toBe(200);
    }
    expect(await status(own)).toMatchObject({
      request: { status: "requested" },
    });
    expect(await status(requestId)).toMatchObject({
      request: { status: "needs_input", awaiting: "requester", lease: null },
      transitions: expect.arrayContaining([
        expect.objectContaining({
          note: "Held because another participant edited the task message.",
        }),
      ]),
    });
    const stale = () =>
      postRequest("/respond", assigneeJwt, {
        requestId,
        text: "Done",
        leaseToken: 1,
      });
    expect((await stale()).status).toBe(409);
    const resumed = await postRequest("/provide-input", requesterJwt, {
      requestId,
      answer: "Wednesday is fine",
    });
    expect(resumed.status, await resumed.text()).toBe(200);
    expect(await status(requestId)).toMatchObject({ request: { ready: true } });
    expect(
      (await postRequest("/claim", assigneeJwt, { requestId })).status,
    ).toBe(200);
    expect((await stale()).status).toBe(409);
    expect(
      (
        await postRequest("/respond", assigneeJwt, {
          requestId,
          text: "Done",
          leaseToken: 2,
        })
      ).status,
    ).toBe(201);
    expect((await edit("Thursday")).status).toBe(200);
    expect(await status(requestId)).toMatchObject({
      request: { status: "completed" },
    });
    expect(
      (await postRequest("/cancel", ownerJwt, { requestId: own })).status,
    ).toBe(200);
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
