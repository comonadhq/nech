import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  authenticateHumanJwt,
  createHs256JwtVerifier,
  createSecretCipher,
  parseConnectionId,
  parseSecretKeyRing,
  parseWorkspaceId,
  type ConnectionId,
  type HumanPrincipal,
  type SecretCipher,
} from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createPgWebhookBindingLookupStore,
  createRlsDb,
  type RlsDb,
} from "@nech/db";
import { StorageUnavailable } from "@nech/domain";
import {
  createInMemoryReplayStore,
  deriveWebhookIdempotencyKey,
  signStandardWebhook,
  type WebhookProvider,
} from "@nech/protocols";
import {
  createProcessRuntime,
  createRlsProcessLayer,
  type NechProcessRuntime,
} from "@nech/runtime";
import { SignJWT } from "jose";
import postgres from "postgres";
import { runProviderProbes } from "../../../tooling/probe-providers";
import {
  createApiApp,
  createApiServerFromEnv,
  createDbWebhookBindingRegistry,
  createJoseJwtVerifier,
  MAX_WEBHOOK_BODY_BYTES,
  type WebhookBindingRegistry,
  type WebhookDecryptErrorInfo,
} from "../src";

const ADMIN_URL =
  process.env.NECH_TEST_ADMIN_DB_URL ??
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres";
const RUNTIME_URL =
  process.env.NECH_TEST_RUNTIME_DB_URL ??
  "postgresql://nech_runtime:nech_local_runtime@127.0.0.1:55322/postgres";

describe("apps/api dedicated ChatGPT and Grok webhook routes", () => {
  const admin = postgres(ADMIN_URL, { max: 2, prepare: false });
  const wsAId = randomUUID();
  const wsBId = randomUUID();
  const ownerUserId = randomUUID();
  const partChatGptId = randomUUID();
  const partGrokId = randomUUID();
  const partHumanAId = randomUUID();
  const connChatGptId = randomUUID();
  const connChatGpt2Id = randomUUID();
  const connGrokId = randomUUID();
  const convAId = randomUUID();
  const convA2Id = randomUUID();
  const convBId = randomUUID();
  const key1B64 = randomBytes(32).toString("base64");
  const key2B64 = randomBytes(32).toString("base64");
  const hsSecret = "unused-local-webhook-test-secret-32b";
  const chatGptSecret = "whsec_Y2hhdGdwdF9zZW50aW5lbF93ZWJob29rX3NlY3JldA==";
  const chatGpt2Secret = "whsec_Y2hhdGdwdDJfc2VudGluZWxfd2ViaG9va19zZWNyZXQ=";
  const grokSecret = "whsec_Z3Jva19zZW50aW5lbF93ZWJob29rX3NlY3JldF8xMjM=";

  let runtimeDb: RlsDb;
  let secretCipher: SecretCipher;
  let processRuntime: NechProcessRuntime;
  let lookupStore: ReturnType<typeof createPgCredentialLookupStore>;
  let ownerPrincipal: HumanPrincipal;
  let webhookRegistry: WebhookBindingRegistry;
  let app: ReturnType<typeof createApiApp>;
  let chatGptConnId: ConnectionId;
  let chatGpt2ConnId: ConnectionId;
  let grokConnId: ConnectionId;

  beforeAll(async () => {
    const parsedRing = parseSecretKeyRing({
      NECH_SECRET_KEYS: `k1:${key1B64},k2:${key2B64}`,
      NECH_SECRET_ACTIVE_KEY_ID: "k1",
    });
    if (!parsedRing.ok) {
      throw new Error(parsedRing.error.reason);
    }
    secretCipher = createSecretCipher(parsedRing.value);
    runtimeDb = createRlsDb({ connectionString: RUNTIME_URL, max: 6 });
    processRuntime = createProcessRuntime(
      createRlsProcessLayer(runtimeDb, { secretCipher }),
    );

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsAId}::uuid, ${`wh-a-${wsAId.slice(0, 8)}`}, 'Webhook Workspace A'),
      (${wsBId}::uuid, ${`wh-b-${wsBId.slice(0, 8)}`}, 'Webhook Workspace B')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${partHumanAId}::uuid, ${wsAId}::uuid, 'human', 'owner', ${ownerUserId}::uuid, 'Alice'),
      (${partChatGptId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'ChatGPT Bot'),
      (${partGrokId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'Grok Bot')`;
    await admin`update public.participants set owner_participant_id = ${partHumanAId}::uuid where workspace_id = ${wsAId}::uuid and id in (${partChatGptId}::uuid, ${partGrokId}::uuid)`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values
      (${connChatGptId}::uuid, ${wsAId}::uuid, ${partChatGptId}::uuid, 'mcp', 'chatgpt'),
      (${connChatGpt2Id}::uuid, ${wsAId}::uuid, ${partChatGptId}::uuid, 'mcp', 'chatgpt'),
      (${connGrokId}::uuid, ${wsAId}::uuid, ${partGrokId}::uuid, 'webhook', 'grok')`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${convAId}::uuid, ${wsAId}::uuid, 'public_channel'),
      (${convA2Id}::uuid, ${wsAId}::uuid, 'public_channel'),
      (${convBId}::uuid, ${wsBId}::uuid, 'public_channel')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsAId}::uuid, ${convAId}::uuid, ${partHumanAId}::uuid, 'owner'),
      (${wsAId}::uuid, ${convAId}::uuid, ${partChatGptId}::uuid, 'member'),
      (${wsAId}::uuid, ${convAId}::uuid, ${partGrokId}::uuid, 'member'),
      (${wsAId}::uuid, ${convA2Id}::uuid, ${partHumanAId}::uuid, 'owner'),
      (${wsAId}::uuid, ${convA2Id}::uuid, ${partChatGptId}::uuid, 'member'),
      (${wsAId}::uuid, ${convA2Id}::uuid, ${partGrokId}::uuid, 'member')`;

    const wsA = parseWorkspaceId(wsAId);
    const connCgpt = parseConnectionId(connChatGptId);
    const connCgpt2 = parseConnectionId(connChatGpt2Id);
    const connGrok = parseConnectionId(connGrokId);
    if (!wsA.ok || !connCgpt.ok || !connCgpt2.ok || !connGrok.ok) {
      throw new Error("failed to parse webhook test IDs");
    }
    chatGptConnId = connCgpt.value;
    chatGpt2ConnId = connCgpt2.value;
    grokConnId = connGrok.value;
    lookupStore = createPgCredentialLookupStore(runtimeDb);
    const ownerJwt = await new SignJWT({ role: "authenticated" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(ownerUserId)
      .setIssuer("http://127.0.0.1:55321/auth/v1")
      .setAudience("authenticated")
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode(hsSecret));
    const ownerAuth = await authenticateHumanJwt(
      createHs256JwtVerifier({
        secret: hsSecret,
        issuer: "http://127.0.0.1:55321/auth/v1",
        audience: "authenticated",
      }),
      lookupStore,
      ownerJwt,
      wsA.value,
    );
    if (!ownerAuth.ok) {
      throw new Error("failed to authenticate owner principal");
    }
    ownerPrincipal = ownerAuth.value;

    const [setCgpt, setCgpt2, setGrok] = await Promise.all([
      processRuntime.runSetSigningSecret(ownerPrincipal, {
        connectionId: connChatGptId,
        purpose: "inbound_verify",
        secret: chatGptSecret,
      }),
      processRuntime.runSetSigningSecret(ownerPrincipal, {
        connectionId: connChatGpt2Id,
        purpose: "inbound_verify",
        secret: chatGpt2Secret,
      }),
      processRuntime.runSetSigningSecret(ownerPrincipal, {
        connectionId: connGrokId,
        purpose: "inbound_verify",
        secret: grokSecret,
      }),
    ]);
    if (!setCgpt.ok || !setCgpt2.ok || !setGrok.ok) {
      throw new Error("failed to store encrypted webhook signing secrets");
    }

    webhookRegistry = createDbWebhookBindingRegistry(
      createPgWebhookBindingLookupStore(runtimeDb),
      secretCipher,
    );

    app = createApiApp({
      runtime: processRuntime,
      lookupStore,
      jwtVerifier: createJoseJwtVerifier({
        mode: "hs256",
        hs256Secret: hsSecret,
        issuer: "http://127.0.0.1:55321/auth/v1",
        audience: "authenticated",
      }),
      webhookRegistry,
      webhookReplayStore: createInMemoryReplayStore(),
    });
  });

  afterAll(async () => {
    await processRuntime.dispose();
    await runtimeDb.close();
    await admin.end({ timeout: 5 });
  });

  test("[control:webhook-routes-auth] [control:webhook-routes-replay] [control:webhook-rollback-replay] [control:secret-redaction-webhooks] ChatGPT and Grok routes commit valid bound callbacks once, support retries after transient failure, and reject invalid, stale, mismatched, and duplicate deliveries with 0 leaked sentinels", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const cases: readonly {
      readonly provider: WebhookProvider;
      readonly connectionId: ConnectionId;
      readonly secret: string;
      readonly eventType: "mcp.message.created" | "grok.message.received";
    }[] = [
      {
        provider: "chatgpt",
        connectionId: chatGptConnId,
        secret: chatGptSecret,
        eventType: "mcp.message.created",
      },
      {
        provider: "grok",
        connectionId: grokConnId,
        secret: grokSecret,
        eventType: "grok.message.received",
      },
    ];

    for (const item of cases) {
      const url = `http://localhost/webhooks/${item.provider}/${item.connectionId}`;
      const eventId = `evt_${item.provider}_${randomUUID()}`;
      const body = JSON.stringify({
        eventId,
        eventType: item.eventType,
        connectionId: item.connectionId,
        workspaceId: wsAId,
        conversationId: convAId,
        text: `Signed callback for ${item.provider}`,
      });

      const badSigRes = await app.fetch(
        new Request(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "webhook-id": eventId,
            "webhook-timestamp": String(nowSec),
            "webhook-signature": "v1,aW52YWxpZHNpZ25hdHVyZQ==",
          },
          body,
        }),
      );
      expect(badSigRes.status).toBe(401);
      expect(await badSigRes.text()).not.toContain(item.secret);

      const staleTs = nowSec - 900;
      const staleRes = await app.fetch(
        new Request(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "webhook-id": eventId,
            "webhook-timestamp": String(staleTs),
            "webhook-signature": signStandardWebhook(
              item.secret,
              eventId,
              staleTs,
              body,
            ),
          },
          body,
        }),
      );
      expect(staleRes.status).toBe(401);
      expect(await staleRes.text()).not.toContain(item.secret);

      const wrongWsEventId = `evt_wrongws_${randomUUID()}`;
      const wrongWsBody = JSON.stringify({
        eventId: wrongWsEventId,
        eventType: item.eventType,
        connectionId: item.connectionId,
        workspaceId: wsBId,
        conversationId: convBId,
        text: "Cross-workspace webhook attempt",
      });
      const wrongWsRes = await app.fetch(
        new Request(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "webhook-id": wrongWsEventId,
            "webhook-timestamp": String(nowSec),
            "webhook-signature": signStandardWebhook(
              item.secret,
              wrongWsEventId,
              nowSec,
              wrongWsBody,
            ),
          },
          body: wrongWsBody,
        }),
      );
      expect(wrongWsRes.status).toBe(403);
      expect(await wrongWsRes.text()).not.toContain(item.secret);

      const validHeaders = {
        "content-type": "application/json",
        "webhook-id": eventId,
        "webhook-timestamp": String(nowSec),
        "webhook-signature": signStandardWebhook(
          item.secret,
          eventId,
          nowSec,
          body,
        ),
      };
      const firstRes = await app.fetch(
        new Request(url, { method: "POST", headers: validHeaders, body }),
      );
      expect(firstRes.status).toBe(201);
      const firstText = await firstRes.text();
      expect(firstText).not.toContain(item.secret);
      const firstJson: unknown = JSON.parse(firstText);
      expect(firstJson).toMatchObject({
        conversationId: convAId,
        replayed: false,
      });

      const dupRes = await app.fetch(
        new Request(url, { method: "POST", headers: validHeaders, body }),
      );
      expect(dupRes.status).toBe(409);
      expect(await dupRes.text()).not.toContain(item.secret);

      const [countRow] = await admin<{ count: string }[]>`
        select count(*)::text as count
        from public.messages
        where workspace_id = ${wsAId}::uuid
          and idempotency_key = ${deriveWebhookIdempotencyKey(item.provider, item.connectionId, eventId)}`;
      expect(countRow?.count).toBe("1");
    }

    const genericEventId = `evt_generic_${randomUUID()}`;
    const genericBody = JSON.stringify({
      eventId: genericEventId,
      eventType: "grok.message.received",
      connectionId: connGrokId,
      workspaceId: wsAId,
      conversationId: convAId,
      text: "Generic /webhooks/:connectionId callback",
    });
    const genericRes = await app.fetch(
      new Request(`http://localhost/webhooks/${connGrokId}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "webhook-id": genericEventId,
          "webhook-timestamp": String(nowSec),
          "webhook-signature": signStandardWebhook(
            grokSecret,
            genericEventId,
            nowSec,
            genericBody,
          ),
        },
        body: genericBody,
      }),
    );
    expect(genericRes.status).toBe(201);

    let failOnce = true;
    const flakyRuntime: NechProcessRuntime = {
      ...processRuntime,
      runPostMessage: async (principal, rawInput, options) => {
        if (failOnce) {
          failOnce = false;
          return {
            ok: false,
            error: new StorageUnavailable({ reason: "transient outage" }),
          };
        }
        return processRuntime.runPostMessage(principal, rawInput, options);
      },
    };
    const flakyApp = createApiApp({
      runtime: flakyRuntime,
      lookupStore,
      jwtVerifier: createJoseJwtVerifier({
        mode: "hs256",
        hs256Secret: "unused-local-webhook-test-secret-32b",
        issuer: "http://127.0.0.1:55321/auth/v1",
        audience: "authenticated",
      }),
      webhookRegistry,
      webhookReplayStore: createInMemoryReplayStore(),
    });
    const retryEventId = `evt_retry_${randomUUID()}`;
    const retryBody = JSON.stringify({
      eventId: retryEventId,
      eventType: "mcp.message.created",
      connectionId: connChatGptId,
      workspaceId: wsAId,
      conversationId: convAId,
      text: "Retry after transient 503",
    });
    const retryHeaders = {
      "content-type": "application/json",
      "webhook-id": retryEventId,
      "webhook-timestamp": String(nowSec),
      "webhook-signature": signStandardWebhook(
        chatGptSecret,
        retryEventId,
        nowSec,
        retryBody,
      ),
    };
    const firstAttempt = await flakyApp.fetch(
      new Request(`http://localhost/webhooks/chatgpt/${connChatGptId}`, {
        method: "POST",
        headers: retryHeaders,
        body: retryBody,
      }),
    );
    expect(firstAttempt.status).toBe(503);

    const secondAttempt = await flakyApp.fetch(
      new Request(`http://localhost/webhooks/chatgpt/${connChatGptId}`, {
        method: "POST",
        headers: retryHeaders,
        body: retryBody,
      }),
    );
    expect(secondAttempt.status).toBe(201);

    const restartedApp = createApiApp({
      runtime: processRuntime,
      lookupStore,
      jwtVerifier: createJoseJwtVerifier({
        mode: "hs256",
        hs256Secret: "unused-local-webhook-test-secret-32b",
        issuer: "http://127.0.0.1:55321/auth/v1",
        audience: "authenticated",
      }),
      webhookRegistry,
      webhookReplayStore: createInMemoryReplayStore(),
    });
    const postRestartRes = await restartedApp.fetch(
      new Request(`http://localhost/webhooks/chatgpt/${connChatGptId}`, {
        method: "POST",
        headers: retryHeaders,
        body: retryBody,
      }),
    );
    expect(postRestartRes.status).toBe(409);
    expect(await postRestartRes.json()).toEqual({
      error: {
        code: "IDEMPOTENCY_CONFLICT",
        message: "duplicate webhook event rejected",
      },
    });
    const [retryCountRow] = await admin<{ count: string }[]>`
      select count(*)::text as count
      from public.messages
      where workspace_id = ${wsAId}::uuid
        and idempotency_key = ${deriveWebhookIdempotencyKey("chatgpt", chatGptConnId, retryEventId)}`;
    expect(retryCountRow?.count).toBe("1");

    const restartedCrossConvApp = createApiApp({
      runtime: processRuntime,
      lookupStore,
      jwtVerifier: createJoseJwtVerifier({
        mode: "hs256",
        hs256Secret: "unused-local-webhook-test-secret-32b",
        issuer: "http://127.0.0.1:55321/auth/v1",
        audience: "authenticated",
      }),
      webhookRegistry,
      webhookReplayStore: createInMemoryReplayStore(),
    });
    const crossConvBody = JSON.stringify({
      eventId: retryEventId,
      eventType: "mcp.message.created",
      connectionId: connChatGptId,
      workspaceId: wsAId,
      conversationId: convA2Id,
      text: "Replayed event targeting another conversation after restart",
    });
    const crossConvRes = await restartedCrossConvApp.fetch(
      new Request(`http://localhost/webhooks/chatgpt/${connChatGptId}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "webhook-id": retryEventId,
          "webhook-timestamp": String(nowSec),
          "webhook-signature": signStandardWebhook(
            chatGptSecret,
            retryEventId,
            nowSec,
            crossConvBody,
          ),
        },
        body: crossConvBody,
      }),
    );
    expect(crossConvRes.status).toBe(409);
    expect(await crossConvRes.json()).toEqual({
      error: {
        code: "IDEMPOTENCY_CONFLICT",
        message: "duplicate webhook event rejected",
      },
    });
    const [crossConvCountRow] = await admin<{ count: string }[]>`
      select count(*)::text as count
      from public.messages
      where workspace_id = ${wsAId}::uuid
        and idempotency_key = ${deriveWebhookIdempotencyKey("chatgpt", chatGptConnId, retryEventId)}`;
    expect(crossConvCountRow?.count).toBe("1");

    const raceEventId = `evt_race_${randomUUID()}`;
    const raceBodyA = JSON.stringify({
      eventId: raceEventId,
      eventType: "mcp.message.created",
      connectionId: connChatGptId,
      workspaceId: wsAId,
      conversationId: convAId,
      text: "Concurrent webhook target A",
    });
    const raceBodyB = JSON.stringify({
      eventId: raceEventId,
      eventType: "mcp.message.created",
      connectionId: connChatGptId,
      workspaceId: wsAId,
      conversationId: convA2Id,
      text: "Concurrent webhook target B",
    });
    const raceApp1 = createApiApp({
      runtime: processRuntime,
      lookupStore,
      jwtVerifier: createJoseJwtVerifier({
        mode: "hs256",
        hs256Secret: "unused-local-webhook-test-secret-32b",
        issuer: "http://127.0.0.1:55321/auth/v1",
        audience: "authenticated",
      }),
      webhookRegistry,
      webhookReplayStore: createInMemoryReplayStore(),
    });
    const raceApp2 = createApiApp({
      runtime: processRuntime,
      lookupStore,
      jwtVerifier: createJoseJwtVerifier({
        mode: "hs256",
        hs256Secret: "unused-local-webhook-test-secret-32b",
        issuer: "http://127.0.0.1:55321/auth/v1",
        audience: "authenticated",
      }),
      webhookRegistry,
      webhookReplayStore: createInMemoryReplayStore(),
    });
    const [raceRes1, raceRes2] = await Promise.all([
      raceApp1.fetch(
        new Request(`http://localhost/webhooks/chatgpt/${connChatGptId}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "webhook-id": raceEventId,
            "webhook-timestamp": String(nowSec),
            "webhook-signature": signStandardWebhook(
              chatGptSecret,
              raceEventId,
              nowSec,
              raceBodyA,
            ),
          },
          body: raceBodyA,
        }),
      ),
      raceApp2.fetch(
        new Request(`http://localhost/webhooks/chatgpt/${connChatGptId}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "webhook-id": raceEventId,
            "webhook-timestamp": String(nowSec),
            "webhook-signature": signStandardWebhook(
              chatGptSecret,
              raceEventId,
              nowSec,
              raceBodyB,
            ),
          },
          body: raceBodyB,
        }),
      ),
    ]);
    expect([raceRes1.status, raceRes2.status].sort((a, b) => a - b)).toEqual([
      201, 409,
    ]);
    const [raceCountRow] = await admin<{ count: string }[]>`
      select count(*)::text as count
      from public.messages
      where workspace_id = ${wsAId}::uuid
        and idempotency_key = ${deriveWebhookIdempotencyKey("chatgpt", chatGptConnId, raceEventId)}`;
    expect(raceCountRow?.count).toBe("1");

    const sharedEventId = `evt_shared_${randomUUID()}`;
    const conn1Body = JSON.stringify({
      eventId: sharedEventId,
      eventType: "mcp.message.created",
      connectionId: connChatGptId,
      workspaceId: wsAId,
      conversationId: convAId,
      text: "Same eventId from first connection of shared participant",
    });
    const conn2Body = JSON.stringify({
      eventId: sharedEventId,
      eventType: "mcp.message.created",
      connectionId: connChatGpt2Id,
      workspaceId: wsAId,
      conversationId: convAId,
      text: "Same eventId from second connection of shared participant",
    });
    const conn1Res = await app.fetch(
      new Request(`http://localhost/webhooks/chatgpt/${connChatGptId}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "webhook-id": sharedEventId,
          "webhook-timestamp": String(nowSec),
          "webhook-signature": signStandardWebhook(
            chatGptSecret,
            sharedEventId,
            nowSec,
            conn1Body,
          ),
        },
        body: conn1Body,
      }),
    );
    expect(conn1Res.status).toBe(201);

    const conn2Res = await app.fetch(
      new Request(`http://localhost/webhooks/chatgpt/${connChatGpt2Id}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "webhook-id": sharedEventId,
          "webhook-timestamp": String(nowSec),
          "webhook-signature": signStandardWebhook(
            chatGpt2Secret,
            sharedEventId,
            nowSec,
            conn2Body,
          ),
        },
        body: conn2Body,
      }),
    );
    expect(conn2Res.status).toBe(201);

    const conn2DupRes = await app.fetch(
      new Request(`http://localhost/webhooks/chatgpt/${connChatGpt2Id}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "webhook-id": sharedEventId,
          "webhook-timestamp": String(nowSec),
          "webhook-signature": signStandardWebhook(
            chatGpt2Secret,
            sharedEventId,
            nowSec,
            conn2Body,
          ),
        },
        body: conn2Body,
      }),
    );
    expect(conn2DupRes.status).toBe(409);

    const [sharedCountRow] = await admin<{ count: string }[]>`
      select count(*)::text as count
      from public.messages
      where workspace_id = ${wsAId}::uuid
        and conversation_id = ${convAId}::uuid
        and idempotency_key in (
          ${deriveWebhookIdempotencyKey("chatgpt", chatGptConnId, sharedEventId)},
          ${deriveWebhookIdempotencyKey("chatgpt", chatGpt2ConnId, sharedEventId)}
        )`;
    expect(sharedCountRow?.count).toBe("2");

    let releaseFirstInFlight: (() => void) | undefined;
    let markFirstEntered: (() => void) | undefined;
    const firstEntered = new Promise<void>((resolve) => {
      markFirstEntered = resolve;
    });
    const firstCanFail = new Promise<void>((resolve) => {
      releaseFirstInFlight = resolve;
    });
    let overlapCalls = 0;
    const overlapRuntime: NechProcessRuntime = {
      ...processRuntime,
      runPostMessage: async (principal, rawInput, options) => {
        overlapCalls += 1;
        if (overlapCalls === 1) {
          markFirstEntered?.();
          await firstCanFail;
          return {
            ok: false,
            error: new StorageUnavailable({
              reason: "rolled back after claim",
            }),
          };
        }
        return processRuntime.runPostMessage(principal, rawInput, options);
      },
    };
    const overlapApp = createApiApp({
      runtime: overlapRuntime,
      lookupStore,
      jwtVerifier: createJoseJwtVerifier({
        mode: "hs256",
        hs256Secret: "unused-local-webhook-test-secret-32b",
        issuer: "http://127.0.0.1:55321/auth/v1",
        audience: "authenticated",
      }),
      webhookRegistry,
      webhookReplayStore: createInMemoryReplayStore(),
    });
    const overlapEventId = `evt_overlap_rb_${randomUUID()}`;
    const overlapBody = JSON.stringify({
      eventId: overlapEventId,
      eventType: "mcp.message.created",
      connectionId: connChatGptId,
      workspaceId: wsAId,
      conversationId: convAId,
      text: "Overlapping duplicate during in-flight rollback",
    });
    const overlapHeaders = {
      "content-type": "application/json",
      "webhook-id": overlapEventId,
      "webhook-timestamp": String(nowSec),
      "webhook-signature": signStandardWebhook(
        chatGptSecret,
        overlapEventId,
        nowSec,
        overlapBody,
      ),
    };
    const req1Promise = overlapApp.fetch(
      new Request(`http://localhost/webhooks/chatgpt/${connChatGptId}`, {
        method: "POST",
        headers: overlapHeaders,
        body: overlapBody,
      }),
    );
    await firstEntered;
    const req2Promise = overlapApp.fetch(
      new Request(`http://localhost/webhooks/chatgpt/${connChatGptId}`, {
        method: "POST",
        headers: overlapHeaders,
        body: overlapBody,
      }),
    );
    releaseFirstInFlight?.();
    const [overlapRes1, overlapRes2] = await Promise.all([
      req1Promise,
      req2Promise,
    ]);
    expect(overlapRes1.status).toBe(503);
    expect(overlapRes2.status).toBe(201);

    const overlapRes3 = await overlapApp.fetch(
      new Request(`http://localhost/webhooks/chatgpt/${connChatGptId}`, {
        method: "POST",
        headers: overlapHeaders,
        body: overlapBody,
      }),
    );
    expect(overlapRes3.status).toBe(409);

    const [overlapCountRow] = await admin<{ count: string }[]>`
      select count(*)::text as count
      from public.messages
      where workspace_id = ${wsAId}::uuid
        and idempotency_key = ${deriveWebhookIdempotencyKey("chatgpt", chatGptConnId, overlapEventId)}`;
    expect(overlapCountRow?.count).toBe("1");
  });

  test("[control:b08-keyring-boot-api] createApiServerFromEnv enforces fail-closed NECH_SECRET_KEYS and egress policy at boot and serves DB-backed webhooks even with unknown historical envelope keys", async () => {
    expect(() =>
      createApiServerFromEnv({
        DATABASE_URL: RUNTIME_URL,
        SUPABASE_JWT_SECRET: hsSecret,
      }),
    ).toThrow(/NECH_SECRET_KEYS/);

    expect(() =>
      createApiServerFromEnv({
        DATABASE_URL: RUNTIME_URL,
        SUPABASE_JWT_SECRET: hsSecret,
        NECH_SECRET_KEYS: `k1:${key1B64}`,
      }),
    ).toThrow(/NECH_SECRET_ACTIVE_KEY_ID/);

    expect(() =>
      createApiServerFromEnv({
        DATABASE_URL: RUNTIME_URL,
        SUPABASE_JWT_SECRET: hsSecret,
        NECH_SECRET_KEYS: `k1:${key1B64},k1:${key2B64}`,
        NECH_SECRET_ACTIVE_KEY_ID: "k1",
      }),
    ).toThrow(/duplicate key id/);

    expect(() =>
      createApiServerFromEnv({
        DATABASE_URL: RUNTIME_URL,
        SUPABASE_JWT_SECRET: hsSecret,
        NECH_SECRET_KEYS: `k1:${key1B64}`,
        NECH_SECRET_ACTIVE_KEY_ID: "missing",
      }),
    ).toThrow(/not present/);

    expect(() =>
      createApiServerFromEnv({
        DATABASE_URL: RUNTIME_URL,
        SUPABASE_JWT_SECRET: hsSecret,
        NECH_SECRET_KEYS: "k1:not-valid-base64!",
        NECH_SECRET_ACTIVE_KEY_ID: "k1",
      }),
    ).toThrow(/base64/);

    expect(() =>
      createApiServerFromEnv({
        DATABASE_URL: RUNTIME_URL,
        SUPABASE_JWT_SECRET: hsSecret,
        NECH_SECRET_KEYS: `k1:${key1B64}`,
        NECH_SECRET_ACTIVE_KEY_ID: "k1",
        NECH_EGRESS_ALLOW_LOOPBACK: "1",
      }),
    ).toThrow(/NODE_ENV=test/);

    const orphanConnId = randomUUID();
    const orphanCredId = randomUUID();
    const orphanSecretId = randomUUID();
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider)
      values (${orphanConnId}::uuid, ${wsAId}::uuid, ${partChatGptId}::uuid, 'webhook', 'chatgpt')`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, usage, token_hash, scopes)
      values (${orphanCredId}::uuid, ${wsAId}::uuid, ${partChatGptId}::uuid, ${orphanConnId}::uuid, 'machine', 'webhook_binding', ${randomBytes(32).toString("hex")}, array['messages:send'])`;
    await admin`insert into private.connection_secrets (id, workspace_id, connection_id, credential_id, purpose, version, key_id, iv, ciphertext, auth_tag)
      values (${orphanSecretId}::uuid, ${wsAId}::uuid, ${orphanConnId}::uuid, ${orphanCredId}::uuid, 'inbound_verify', 1, 'retired_k0', ${randomBytes(12)}, ${randomBytes(32)}, ${randomBytes(16)})`;

    const standalone = createApiServerFromEnv({
      DATABASE_URL: RUNTIME_URL,
      SUPABASE_JWT_SECRET: hsSecret,
      NECH_SECRET_KEYS: `k1:${key1B64},k2:${key2B64}`,
      NECH_SECRET_ACTIVE_KEY_ID: "k1",
    });
    try {
      const nowSec = Math.floor(Date.now() / 1000);
      const eventId = `evt_db_entry_${randomUUID()}`;
      const body = JSON.stringify({
        eventId,
        eventType: "mcp.message.created",
        connectionId: connChatGptId,
        workspaceId: wsAId,
        conversationId: convAId,
        text: "Delivered through standalone DB webhook registry",
      });
      const res = await standalone.app.fetch(
        new Request(`http://localhost/webhooks/chatgpt/${connChatGptId}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "webhook-id": eventId,
            "webhook-timestamp": String(nowSec),
            "webhook-signature": signStandardWebhook(
              chatGptSecret,
              eventId,
              nowSec,
              body,
            ),
          },
          body,
        }),
      );
      expect(res.status).toBe(201);
      expect(await res.json()).toMatchObject({
        conversationId: convAId,
        replayed: false,
      });

      const orphanEventId = `evt_orphan_${randomUUID()}`;
      const orphanBody = JSON.stringify({
        eventId: orphanEventId,
        eventType: "mcp.message.created",
        connectionId: orphanConnId,
        workspaceId: wsAId,
        conversationId: convAId,
        text: "Unreadable historical key",
      });
      const orphanRes = await standalone.app.fetch(
        new Request(`http://localhost/webhooks/chatgpt/${orphanConnId}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "webhook-id": orphanEventId,
            "webhook-timestamp": String(nowSec),
            "webhook-signature": "v1,aW52YWxpZA==",
          },
          body: orphanBody,
        }),
      );
      expect(orphanRes.status).toBe(503);
      const orphanText = await orphanRes.text();
      expect(orphanText).toContain("STORAGE_UNAVAILABLE");
      expect(orphanText).not.toContain(key1B64);
      expect(orphanText).not.toContain(key2B64);
      expect(orphanText).not.toContain("retired_k0");
    } finally {
      await standalone.close();
    }
  });

  test("[control:b08-webhook-binding] [control:b08-webhook-replay] verifies 2-secret overlap, bound credentials, partial decrypt failure fallback, atomic cross-key replay, and provider mismatch isolation", async () => {
    const overlapConnId = randomUUID();
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider)
      values (${overlapConnId}::uuid, ${wsAId}::uuid, ${partChatGptId}::uuid, 'webhook', 'chatgpt')`;

    const secretV1 = "raw-pasted-webhook-overlap-secret-v1-alpha";
    const secretV2 = "whsec_b3ZlcmxhcF9zZWNyZXRfdjJfYmV0YV90ZXN0MTIzNDU=";

    const set1 = await processRuntime.runSetSigningSecret(ownerPrincipal, {
      connectionId: overlapConnId,
      purpose: "inbound_verify",
      secret: secretV1,
    });
    expect(set1.ok).toBe(true);
    const set2 = await processRuntime.runSetSigningSecret(ownerPrincipal, {
      connectionId: overlapConnId,
      purpose: "inbound_verify",
      secret: secretV2,
      overlapSeconds: 3600,
    });
    expect(set2.ok).toBe(true);

    const nowSec = Math.floor(Date.now() / 1000);
    for (const [label, secret] of [
      ["v1", secretV1],
      ["v2", secretV2],
    ] as const) {
      const eventId = `evt_overlap_${label}_${randomUUID()}`;
      const body = JSON.stringify({
        eventId,
        eventType: "mcp.message.created",
        connectionId: overlapConnId,
        workspaceId: wsAId,
        conversationId: convAId,
        text: `Signed with ${label}`,
      });
      const res = await app.fetch(
        new Request(`http://localhost/webhooks/chatgpt/${overlapConnId}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "webhook-id": eventId,
            "webhook-timestamp": String(nowSec),
            "webhook-signature": signStandardWebhook(
              secret,
              eventId,
              nowSec,
              body,
            ),
          },
          body,
        }),
      );
      expect(res.status).toBe(201);
    }

    const wrongProvRes = await app.fetch(
      new Request(`http://localhost/webhooks/grok/${overlapConnId}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "webhook-id": `evt_wrong_prov_${randomUUID()}`,
          "webhook-timestamp": String(nowSec),
          "webhook-signature": "v1,aW52YWxpZA==",
        },
        body: "{}",
      }),
    );
    expect(wrongProvRes.status).toBe(404);

    const secondApp = createApiApp({
      runtime: processRuntime,
      lookupStore,
      jwtVerifier: createJoseJwtVerifier({
        mode: "hs256",
        hs256Secret: hsSecret,
        issuer: "http://127.0.0.1:55321/auth/v1",
        audience: "authenticated",
      }),
      webhookRegistry,
      webhookReplayStore: createInMemoryReplayStore(),
    });
    const crossKeyEventId = `evt_cross_key_${randomUUID()}`;
    const crossKeyBody = JSON.stringify({
      eventId: crossKeyEventId,
      eventType: "mcp.message.created",
      connectionId: overlapConnId,
      workspaceId: wsAId,
      conversationId: convAId,
      text: "Cross-key overlap race",
    });
    const [raceRes1, raceRes2] = await Promise.all([
      app.fetch(
        new Request(`http://localhost/webhooks/chatgpt/${overlapConnId}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "webhook-id": crossKeyEventId,
            "webhook-timestamp": String(nowSec),
            "webhook-signature": signStandardWebhook(
              secretV1,
              crossKeyEventId,
              nowSec,
              crossKeyBody,
            ),
          },
          body: crossKeyBody,
        }),
      ),
      secondApp.fetch(
        new Request(`http://localhost/webhooks/chatgpt/${overlapConnId}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "webhook-id": crossKeyEventId,
            "webhook-timestamp": String(nowSec),
            "webhook-signature": signStandardWebhook(
              secretV2,
              crossKeyEventId,
              nowSec,
              crossKeyBody,
            ),
          },
          body: crossKeyBody,
        }),
      ),
    ]);
    expect([raceRes1.status, raceRes2.status].sort()).toEqual([201, 409]);

    const parsedOverlapConn = parseConnectionId(overlapConnId);
    expect(parsedOverlapConn.ok).toBe(true);
    if (!parsedOverlapConn.ok) return;
    const [crossKeyCount] = await admin<{ count: string }[]>`
      select count(*)::text as count
      from public.messages
      where workspace_id = ${wsAId}::uuid
        and idempotency_key = ${deriveWebhookIdempotencyKey("chatgpt", parsedOverlapConn.value, crossKeyEventId)}`;
    expect(crossKeyCount?.count).toBe("1");

    const decryptErrors: WebhookDecryptErrorInfo[] = [];
    const diagRegistry = createDbWebhookBindingRegistry(
      createPgWebhookBindingLookupStore(runtimeDb),
      secretCipher,
      { onDecryptError: (info) => decryptErrors.push(info) },
    );
    const diagApp = createApiApp({
      runtime: processRuntime,
      lookupStore,
      jwtVerifier: createJoseJwtVerifier({
        mode: "hs256",
        hs256Secret: hsSecret,
        issuer: "http://127.0.0.1:55321/auth/v1",
        audience: "authenticated",
      }),
      webhookRegistry: diagRegistry,
      webhookReplayStore: createInMemoryReplayStore(),
    });
    if (set1.ok) {
      await admin`update private.connection_secrets set key_id = 'missing_k99' where id = ${set1.value.secretId}::uuid`;
    }
    const partialEventId = `evt_partial_${randomUUID()}`;
    const partialBody = JSON.stringify({
      eventId: partialEventId,
      eventType: "mcp.message.created",
      connectionId: overlapConnId,
      workspaceId: wsAId,
      conversationId: convAId,
      text: "Delivered with one unreadable overlap secret",
    });
    const partialRes = await diagApp.fetch(
      new Request(`http://localhost/webhooks/chatgpt/${overlapConnId}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "webhook-id": partialEventId,
          "webhook-timestamp": String(nowSec),
          "webhook-signature": signStandardWebhook(
            secretV2,
            partialEventId,
            nowSec,
            partialBody,
          ),
        },
        body: partialBody,
      }),
    );
    expect(partialRes.status).toBe(201);
    expect(decryptErrors.some((err) => err.keyId === "missing_k99")).toBe(true);

    if (set2.ok) {
      await processRuntime.runRevokeSigningSecret(ownerPrincipal, {
        secretId: set2.value.secretId,
      });
    }
    if (set1.ok) {
      await processRuntime.runRevokeSigningSecret(ownerPrincipal, {
        secretId: set1.value.secretId,
      });
    }
    const postRevokeRes = await app.fetch(
      new Request(`http://localhost/webhooks/chatgpt/${overlapConnId}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "webhook-id": `evt_post_rev_${randomUUID()}`,
          "webhook-timestamp": String(nowSec),
          "webhook-signature": "v1,aW52YWxpZA==",
        },
        body: "{}",
      }),
    );
    expect(postRevokeRes.status).toBe(404);
  });

  test("[control:b08-webhook-cutoff] [control:b08-webhook-intake] enforces live connection/credential cutoff in flight and bounded intake with zero writes on overflow, abort, or outage", async () => {
    const cutoffConnId = randomUUID();
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider)
      values (${cutoffConnId}::uuid, ${wsAId}::uuid, ${partChatGptId}::uuid, 'webhook', 'chatgpt')`;
    const cutoffSecret = "whsec_Y3V0b2ZmX3NlY3JldF90ZXN0XzEyMzQ1Njc4OTA=";
    const setCutoff = await processRuntime.runSetSigningSecret(ownerPrincipal, {
      connectionId: cutoffConnId,
      purpose: "inbound_verify",
      secret: cutoffSecret,
    });
    expect(setCutoff.ok).toBe(true);

    const nowSec = Math.floor(Date.now() / 1000);
    const pauseAfterVerifyRuntime: NechProcessRuntime = {
      ...processRuntime,
      runPostMessage: async (principal, rawInput, options) => {
        await processRuntime.runRevokeConnection(ownerPrincipal, {
          connectionId: cutoffConnId,
          reason: "mid-flight revoke",
        });
        return processRuntime.runPostMessage(principal, rawInput, options);
      },
    };
    const cutoffApp = createApiApp({
      runtime: pauseAfterVerifyRuntime,
      lookupStore,
      jwtVerifier: createJoseJwtVerifier({
        mode: "hs256",
        hs256Secret: hsSecret,
        issuer: "http://127.0.0.1:55321/auth/v1",
        audience: "authenticated",
      }),
      webhookRegistry,
      webhookReplayStore: createInMemoryReplayStore(),
    });
    const cutoffEventId = `evt_cutoff_${randomUUID()}`;
    const cutoffBody = JSON.stringify({
      eventId: cutoffEventId,
      eventType: "mcp.message.created",
      connectionId: cutoffConnId,
      workspaceId: wsAId,
      conversationId: convAId,
      text: "Must fail when connection revokes in flight",
    });
    const cutoffRes = await cutoffApp.fetch(
      new Request(`http://localhost/webhooks/chatgpt/${cutoffConnId}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "webhook-id": cutoffEventId,
          "webhook-timestamp": String(nowSec),
          "webhook-signature": signStandardWebhook(
            cutoffSecret,
            cutoffEventId,
            nowSec,
            cutoffBody,
          ),
        },
        body: cutoffBody,
      }),
    );
    expect(cutoffRes.status).toBe(403);
    const parsedCutoffConn = parseConnectionId(cutoffConnId);
    expect(parsedCutoffConn.ok).toBe(true);
    if (!parsedCutoffConn.ok) return;
    const [cutoffRow] = await admin<{ count: string }[]>`
      select count(*)::text as count
      from public.messages
      where workspace_id = ${wsAId}::uuid
        and idempotency_key = ${deriveWebhookIdempotencyKey("chatgpt", parsedCutoffConn.value, cutoffEventId)}`;
    expect(cutoffRow?.count).toBe("0");

    const declaredOversizeRes = await app.fetch(
      new Request(`http://localhost/webhooks/chatgpt/${connChatGptId}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": String(MAX_WEBHOOK_BODY_BYTES + 1024),
        },
        body: "{}",
      }),
    );
    expect(declaredOversizeRes.status).toBe(413);

    const chunkedStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(MAX_WEBHOOK_BODY_BYTES + 17));
        controller.close();
      },
    });
    const streamedOversizeRes = await app.fetch(
      new Request(`http://localhost/webhooks/chatgpt/${connChatGptId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: chunkedStream,
      }),
    );
    expect(streamedOversizeRes.status).toBe(413);

    const abortCtrl = new AbortController();
    abortCtrl.abort();
    const abortedRes = await app.fetch(
      new Request(`http://localhost/webhooks/chatgpt/${connChatGptId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
        signal: abortCtrl.signal,
      }),
    );
    expect(abortedRes.status).toBe(400);

    const malformedEventId = `evt_malformed_${randomUUID()}`;
    const malformedBody = "{not-valid-json";
    const malformedRes = await app.fetch(
      new Request(`http://localhost/webhooks/chatgpt/${connChatGptId}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "webhook-id": malformedEventId,
          "webhook-timestamp": String(nowSec),
          "webhook-signature": signStandardWebhook(
            chatGptSecret,
            malformedEventId,
            nowSec,
            malformedBody,
          ),
        },
        body: malformedBody,
      }),
    );
    expect(malformedRes.status).toBe(400);

    const outageRegistry: WebhookBindingRegistry = {
      async resolveCandidates() {
        return { status: "unavailable", reason: "database unreachable" };
      },
    };
    const outageWebhookApp = createApiApp({
      runtime: processRuntime,
      lookupStore,
      jwtVerifier: createJoseJwtVerifier({
        mode: "hs256",
        hs256Secret: hsSecret,
        issuer: "http://127.0.0.1:55321/auth/v1",
        audience: "authenticated",
      }),
      webhookRegistry: outageRegistry,
      webhookReplayStore: createInMemoryReplayStore(),
    });
    const outageRes = await outageWebhookApp.fetch(
      new Request(`http://localhost/webhooks/chatgpt/${connChatGptId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
    );
    expect(outageRes.status).toBe(503);

    const stallConnId = randomUUID();
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider)
      values (${stallConnId}::uuid, ${wsAId}::uuid, ${partChatGptId}::uuid, 'webhook', 'chatgpt')`;
    const stallSecretV1 = "whsec_c3RhbGxfdXBsb2FkX3NlY3JldF92MV8xMjM0NTY3OA==";
    const stallSecretV2 = "whsec_c3RhbGxfdXBsb2FkX3NlY3JldF92Ml84NzY1NDMyMQ==";
    const setStall1 = await processRuntime.runSetSigningSecret(ownerPrincipal, {
      connectionId: stallConnId,
      purpose: "inbound_verify",
      secret: stallSecretV1,
    });
    const setStall2 = await processRuntime.runSetSigningSecret(ownerPrincipal, {
      connectionId: stallConnId,
      purpose: "inbound_verify",
      secret: stallSecretV2,
      overlapSeconds: 3600,
    });
    expect(setStall1.ok).toBe(true);
    expect(setStall2.ok).toBe(true);
    if (!setStall1.ok || !setStall2.ok) return;

    const stallEventId = `evt_stall_revoke_${randomUUID()}`;
    const stallBody = JSON.stringify({
      eventId: stallEventId,
      eventType: "mcp.message.created",
      connectionId: stallConnId,
      workspaceId: wsAId,
      conversationId: convAId,
      text: "Must not verify against secret revoked during body upload",
    });
    const stallBytes = new TextEncoder().encode(stallBody);
    const midpoint = Math.floor(stallBytes.length / 2);

    let releaseBody: (() => void) | undefined;
    let markBodyStarted: (() => void) | undefined;
    const bodyStarted = new Promise<void>((resolve) => {
      markBodyStarted = resolve;
    });
    const bodyGate = new Promise<void>((resolve) => {
      releaseBody = resolve;
    });
    const stalledStream = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(stallBytes.slice(0, midpoint));
        markBodyStarted?.();
        await bodyGate;
        controller.enqueue(stallBytes.slice(midpoint));
        controller.close();
      },
    });

    const stalledReqPromise = app.fetch(
      new Request(`http://localhost/webhooks/chatgpt/${stallConnId}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "webhook-id": stallEventId,
          "webhook-timestamp": String(nowSec),
          "webhook-signature": signStandardWebhook(
            stallSecretV1,
            stallEventId,
            nowSec,
            stallBody,
          ),
        },
        body: stalledStream,
      }),
    );

    await bodyStarted;
    const revokedV1 = await processRuntime.runRevokeSigningSecret(
      ownerPrincipal,
      { secretId: setStall1.value.secretId },
    );
    expect(revokedV1.ok).toBe(true);
    releaseBody?.();

    const stalledRes = await stalledReqPromise;
    expect(stalledRes.status).toBe(401);
    const parsedStallConn = parseConnectionId(stallConnId);
    expect(parsedStallConn.ok).toBe(true);
    if (!parsedStallConn.ok) return;
    const [stallRow] = await admin<{ count: string }[]>`
      select count(*)::text as count
      from public.messages
      where workspace_id = ${wsAId}::uuid
        and idempotency_key = ${deriveWebhookIdempotencyKey("chatgpt", parsedStallConn.value, stallEventId)}`;
    expect(stallRow?.count).toBe("0");
  });

  test("[control:probe-roundtrip] probe:providers verifies ChatGPT MCP Events and Grok Bot contracts with 0 leaked sentinels", async () => {
    const report = await runProviderProbes();
    expect(report.ok).toBe(true);
    expect(report.leakedSentinels).toEqual([]);
    expect(report.providers.map((item) => item.provider)).toEqual([
      "chatgpt",
      "grok",
    ]);
    for (const item of report.providers) {
      expect(item.fixtureRoundTripOk).toBe(true);
      expect(item.invalidSignatureRejected).toBe(true);
      expect(item.staleTimestampRejected).toBe(true);
      expect(item.duplicateReplayRejected).toBe(true);
      expect(item.committedRows).toBe(1);
    }
  });
});
