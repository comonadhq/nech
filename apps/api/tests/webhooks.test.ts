import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  authenticateBearerToken,
  hashBearerToken,
  parseConnectionId,
  parseWorkspaceId,
  type ConnectionId,
  type ParticipantPrincipal,
  type WorkspaceId,
} from "@nech/auth";
import {
  createPgCredentialLookupStore,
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
import postgres from "postgres";
import { runProviderProbes } from "../../../tooling/probe-providers";
import {
  createApiApp,
  createApiServerFromEnv,
  createEnvWebhookBindingRegistry,
  createJoseJwtVerifier,
  type WebhookBinding,
  type WebhookBindingRegistry,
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
  const partChatGptId = randomUUID();
  const partGrokId = randomUUID();
  const partHumanAId = randomUUID();
  const connChatGptId = randomUUID();
  const connChatGpt2Id = randomUUID();
  const connGrokId = randomUUID();
  const credChatGptId = randomUUID();
  const credChatGpt2Id = randomUUID();
  const credGrokId = randomUUID();
  const convAId = randomUUID();
  const convA2Id = randomUUID();
  const convBId = randomUUID();
  const chatGptToken = `nech_wh_cgpt_${randomUUID()}`;
  const chatGpt2Token = `nech_wh_cgpt2_${randomUUID()}`;
  const grokToken = `nech_wh_grok_${randomUUID()}`;
  const chatGptSecret = "whsec_Y2hhdGdwdF9zZW50aW5lbF93ZWJob29rX3NlY3JldA==";
  const chatGpt2Secret = "whsec_Y2hhdGdwdDJfc2VudGluZWxfd2ViaG9va19zZWNyZXQ=";
  const grokSecret = "whsec_Z3Jva19zZW50aW5lbF93ZWJob29rX3NlY3JldF8xMjM=";

  let runtimeDb: RlsDb;
  let processRuntime: NechProcessRuntime;
  let lookupStore: ReturnType<typeof createPgCredentialLookupStore>;
  let webhookRegistry: WebhookBindingRegistry;
  let app: ReturnType<typeof createApiApp>;
  let chatGptConnId: ConnectionId;
  let chatGpt2ConnId: ConnectionId;
  let grokConnId: ConnectionId;

  beforeAll(async () => {
    runtimeDb = createRlsDb({ connectionString: RUNTIME_URL, max: 6 });
    processRuntime = createProcessRuntime(createRlsProcessLayer(runtimeDb));

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsAId}::uuid, ${`wh-a-${wsAId.slice(0, 8)}`}, 'Webhook Workspace A'),
      (${wsBId}::uuid, ${`wh-b-${wsBId.slice(0, 8)}`}, 'Webhook Workspace B')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${partHumanAId}::uuid, ${wsAId}::uuid, 'human', 'owner', ${randomUUID()}::uuid, 'Alice'),
      (${partChatGptId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'ChatGPT Bot'),
      (${partGrokId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'Grok Bot')`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values
      (${connChatGptId}::uuid, ${wsAId}::uuid, ${partChatGptId}::uuid, 'mcp', 'chatgpt'),
      (${connChatGpt2Id}::uuid, ${wsAId}::uuid, ${partChatGptId}::uuid, 'mcp', 'chatgpt'),
      (${connGrokId}::uuid, ${wsAId}::uuid, ${partGrokId}::uuid, 'webhook', 'grok')`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values
      (${credChatGptId}::uuid, ${wsAId}::uuid, ${partChatGptId}::uuid, ${connChatGptId}::uuid, 'machine', ${hashBearerToken(chatGptToken)}, array['messages:send', 'messages:read']),
      (${credChatGpt2Id}::uuid, ${wsAId}::uuid, ${partChatGptId}::uuid, ${connChatGpt2Id}::uuid, 'machine', ${hashBearerToken(chatGpt2Token)}, array['messages:send', 'messages:read']),
      (${credGrokId}::uuid, ${wsAId}::uuid, ${partGrokId}::uuid, ${connGrokId}::uuid, 'machine', ${hashBearerToken(grokToken)}, array['messages:send', 'messages:read'])`;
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
    const [authCgpt, authCgpt2, authGrok] = await Promise.all([
      authenticateBearerToken(lookupStore, chatGptToken, wsA.value),
      authenticateBearerToken(lookupStore, chatGpt2Token, wsA.value),
      authenticateBearerToken(lookupStore, grokToken, wsA.value),
    ]);
    if (!authCgpt.ok || !authCgpt2.ok || !authGrok.ok) {
      throw new Error("failed to authenticate webhook principals");
    }

    const bindings = new Map<string, WebhookBinding>();
    const byConnection = new Map<string, WebhookBinding>();
    const putBinding = (
      provider: WebhookProvider,
      connectionId: ConnectionId,
      workspaceId: WorkspaceId,
      signingSecret: string,
      principal: ParticipantPrincipal,
    ) => {
      const binding: WebhookBinding = {
        provider,
        connectionId,
        workspaceId,
        signingSecret,
        principal,
      };
      bindings.set(`${provider}:${connectionId}`, binding);
      byConnection.set(connectionId, binding);
    };
    putBinding(
      "chatgpt",
      connCgpt.value,
      wsA.value,
      chatGptSecret,
      authCgpt.value,
    );
    putBinding(
      "chatgpt",
      connCgpt2.value,
      wsA.value,
      chatGpt2Secret,
      authCgpt2.value,
    );
    putBinding("grok", connGrok.value, wsA.value, grokSecret, authGrok.value);

    webhookRegistry = {
      async resolve(provider, connectionId) {
        return bindings.get(`${provider}:${connectionId}`);
      },
      async resolveByConnectionId(connectionId) {
        return byConnection.get(connectionId);
      },
    };

    app = createApiApp({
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

  test("createApiServerFromEnv wires NECH_WEBHOOK_BINDINGS_JSON into the standalone API entry point and rejects mismatched or invalid bindings", async () => {
    expect(() =>
      createEnvWebhookBindingRegistry("not-json", lookupStore),
    ).toThrow();
    expect(() =>
      createEnvWebhookBindingRegistry(
        JSON.stringify([
          {
            provider: "chatgpt",
            connectionId: connChatGptId,
            workspaceId: wsAId,
            signingSecret: "short",
            bearerToken: chatGptToken,
          },
        ]),
        lookupStore,
      ),
    ).toThrow();
    expect(() =>
      createEnvWebhookBindingRegistry(
        JSON.stringify([
          {
            provider: "chatgpt",
            connectionId: connChatGptId,
            workspaceId: wsAId,
            signingSecret: "whsec_not!valid!base64!characters!!!AAAA",
            bearerToken: chatGptToken,
          },
        ]),
        lookupStore,
      ),
    ).toThrow();
    expect(() =>
      createEnvWebhookBindingRegistry(
        JSON.stringify([
          {
            provider: "chatgpt",
            connectionId: connChatGptId,
            workspaceId: wsAId,
            signingSecret: chatGptSecret,
            bearerToken: chatGptToken,
            extraField: "unexpected",
          },
        ]),
        lookupStore,
      ),
    ).toThrow();

    const envBindings = JSON.stringify([
      {
        provider: "chatgpt",
        connectionId: connChatGptId,
        workspaceId: wsAId,
        signingSecret: chatGptSecret,
        bearerToken: chatGptToken,
      },
      {
        provider: "grok",
        connectionId: connGrokId,
        workspaceId: wsAId,
        signingSecret: grokSecret,
        bearerToken: grokToken,
      },
    ]);

    const standalone = createApiServerFromEnv({
      DATABASE_URL: RUNTIME_URL,
      SUPABASE_JWT_SECRET: "unused-standalone-env-jwt-secret-32b",
      NECH_WEBHOOK_BINDINGS_JSON: envBindings,
    });
    try {
      const nowSec = Math.floor(Date.now() / 1000);
      const eventId = `evt_env_entry_${randomUUID()}`;
      const body = JSON.stringify({
        eventId,
        eventType: "mcp.message.created",
        connectionId: connChatGptId,
        workspaceId: wsAId,
        conversationId: convAId,
        text: "Delivered through standalone createApiServerFromEnv",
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
    } finally {
      await standalone.close();
    }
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
