import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import * as https from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  authenticateHumanJwt,
  createSecretCipher,
  parseSecretKeyRing,
  parseWorkspaceId,
  type Result,
  type SecretCipher,
} from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  type RlsDb,
} from "@nech/db";
import { MCP_EVENTS_EXTENSION_URI } from "@nech/domain";
import {
  signOutboundWebhook,
  verifyStandardWebhookHeaders,
} from "@nech/protocols";
import {
  createLocalRateLimiter,
  createProcessRuntime,
  createRlsProcessLayer,
  isRecord,
  type NechProcessRuntime,
} from "@nech/runtime";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import postgres, { type Sql } from "postgres";
import { createApiApp, createJoseJwtVerifier } from "../src";
import { createMcpSessionManager } from "../src/mcp-sessions";
import { createRealtimeBroker } from "../src/realtime";
import { createAppRouter, listProjectedDoors } from "../src/router";
import { stackSetting } from "../../../tooling/stack-settings";

const ADMIN_URL = stackSetting("NECH_TEST_ADMIN_DB_URL");
const RUNTIME_URL = stackSetting("NECH_TEST_RUNTIME_DB_URL");

type CallbackMode =
  | { readonly kind: "echo" }
  | { readonly kind: "status"; readonly status: number }
  | { readonly kind: "redirect" }
  | { readonly kind: "oversized" }
  | { readonly kind: "invalid_json" }
  | { readonly kind: "wrong_challenge" }
  | { readonly kind: "delay"; readonly ms: number };

function makeSecret(seed: string): string {
  const bytes = Buffer.alloc(32);
  bytes.write(seed.slice(0, 32), "utf8");
  return `whsec_${bytes.toString("base64")}`;
}

function must<T>(
  res: Result<T, { readonly reason?: string; readonly _tag?: string } | string>,
): T {
  if (!res.ok) {
    throw new Error(`unexpected failure: ${JSON.stringify(res.error)}`);
  }
  return res.value;
}

describe("MCP Events /mcp API and imported outbound signing secrets", () => {
  const createdWorkspaceIds: string[] = [];
  let admin: Sql;
  let rlsDb: RlsDb;
  let cipher: SecretCipher;
  let certDir = "";
  let caPem = "";
  let callbackServer: https.Server;
  let callbackPort = 0;
  let callbackMode: CallbackMode = { kind: "echo" };
  let callbackHits = 0;
  let lastCallbackHeaders: Readonly<
    Record<string, string | string[] | undefined>
  > = {};
  let lastCallbackBody = "";
  let signHumanJwt: (
    userId: string,
    expiresAt?: string | Date,
  ) => Promise<string>;
  let jwtVerifier: ReturnType<typeof createJoseJwtVerifier>;
  let runtime: NechProcessRuntime;
  let realtimeBroker: ReturnType<typeof createRealtimeBroker>;
  let mcpSessions: ReturnType<typeof createMcpSessionManager>;
  let appStateful: ReturnType<typeof createApiApp>;
  let appStateless: ReturnType<typeof createApiApp>;

  beforeAll(async () => {
    admin = postgres(ADMIN_URL, { max: 4, prepare: false });
    rlsDb = createRlsDb({ connectionString: RUNTIME_URL, max: 8 });

    const k1 = randomBytes(32).toString("base64");
    const ring = must(
      parseSecretKeyRing({
        NECH_SECRET_KEYS: `k1:${k1}`,
        NECH_SECRET_ACTIVE_KEY_ID: "k1",
      }),
    );
    cipher = createSecretCipher(ring);

    certDir = mkdtempSync(join(tmpdir(), "nech-mcp-ev-tls-"));
    const proc = Bun.spawnSync([
      "openssl",
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-keyout",
      join(certDir, "key.pem"),
      "-out",
      join(certDir, "cert.pem"),
      "-days",
      "1",
      "-nodes",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=DNS:localhost,IP:127.0.0.1",
    ]);
    if (proc.exitCode !== 0) {
      throw new Error(`openssl failed: ${proc.stderr.toString()}`);
    }
    caPem = readFileSync(join(certDir, "cert.pem"), "utf8");
    const keyPem = readFileSync(join(certDir, "key.pem"), "utf8");

    callbackServer = https.createServer(
      { key: keyPem, cert: caPem },
      (req, res) => {
        const chunks: Buffer[] = [];
        req.on("data", (chunk: Buffer) => chunks.push(chunk));
        req.on("end", () => {
          callbackHits += 1;
          lastCallbackHeaders = req.headers;
          lastCallbackBody = Buffer.concat(chunks).toString("utf8");
          const mode = callbackMode;
          if (mode.kind === "redirect") {
            res.writeHead(302, {
              location: `https://localhost:${callbackPort}/next`,
            });
            res.end();
            return;
          }
          if (mode.kind === "status") {
            res.writeHead(mode.status, { "content-type": "application/json" });
            res.end(JSON.stringify({ error: "boom" }));
            return;
          }
          if (mode.kind === "oversized") {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(JSON.stringify({ challenge: "x".repeat(5000) }));
            return;
          }
          if (mode.kind === "invalid_json") {
            res.writeHead(200, { "content-type": "text/plain" });
            res.end("not-json");
            return;
          }
          if (mode.kind === "wrong_challenge") {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(JSON.stringify({ challenge: "wrong-value" }));
            return;
          }
          if (mode.kind === "delay") {
            const timer = setTimeout(() => {
              if (!res.writableEnded) {
                let parsedChallenge = "";
                try {
                  const parsed: unknown = JSON.parse(lastCallbackBody);
                  if (
                    isRecord(parsed) &&
                    typeof parsed.challenge === "string"
                  ) {
                    parsedChallenge = parsed.challenge;
                  }
                } catch {
                  parsedChallenge = "";
                }
                res.writeHead(200, { "content-type": "application/json" });
                res.end(JSON.stringify({ challenge: parsedChallenge }));
              }
            }, mode.ms);
            req.on("close", () => clearTimeout(timer));
            return;
          }
          let challenge = "";
          try {
            const parsed: unknown = JSON.parse(lastCallbackBody);
            if (isRecord(parsed) && typeof parsed.challenge === "string") {
              challenge = parsed.challenge;
            }
          } catch {
            challenge = "";
          }
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ challenge }));
        });
      },
    );

    await new Promise<void>((resolve) => {
      callbackServer.listen(0, "127.0.0.1", () => {
        const addr = callbackServer.address();
        if (addr !== null && typeof addr === "object") {
          callbackPort = addr.port;
        }
        resolve();
      });
    });

    const { publicKey, privateKey } = await generateKeyPair("ES256");
    const jwk = await exportJWK(publicKey);
    const kid = "mcp-events-test-kid";
    jwk.kid = kid;
    jwtVerifier = createJoseJwtVerifier({
      mode: "jwks",
      issuer: "https://auth.nech.test/auth/v1",
      audience: "authenticated",
      jwks: { keys: [jwk] },
    });
    signHumanJwt = async (userId, expiresAt = "1h") =>
      new SignJWT({ sub: userId, role: "authenticated" })
        .setProtectedHeader({ alg: "ES256", kid })
        .setIssuer("https://auth.nech.test/auth/v1")
        .setAudience("authenticated")
        .setIssuedAt()
        .setExpirationTime(expiresAt)
        .sign(privateKey);

    runtime = createProcessRuntime(
      createRlsProcessLayer(rlsDb, {
        secretCipher: cipher,
        egressPolicy: { allowLoopback: true, ca: caPem },
        dnsLookup: async (hostname) => {
          if (hostname === "localhost") {
            return [{ address: "127.0.0.1", family: 4 }];
          }
          if (hostname === "ssrf.evil.example.com") {
            return [{ address: "169.254.169.254", family: 4 }];
          }
          return [{ address: "93.184.216.34", family: 4 }];
        },
      }),
      {
        publicApiOrigin: "https://api.nech.test",
        destinationPolicy: { allowLoopback: true },
        mcpEvents: {
          sign: signOutboundWebhook,
          verifyTimeoutMs: 400,
          rateLimiter: createLocalRateLimiter({ maxEntries: 512 }),
          verifyOwnerRateLimit: {
            name: "test-mcp-verify-owner",
            maxRequests: 40,
            windowMs: 60_000,
          },
          verifyHostRateLimit: {
            name: "test-mcp-verify-host",
            maxRequests: 80,
            windowMs: 60_000,
          },
        },
      },
    );

    const lookupStore = createPgCredentialLookupStore(rlsDb);
    const router = createAppRouter();
    realtimeBroker = createRealtimeBroker({
      rlsDb,
      lookupStore,
      directDatabaseUrl: RUNTIME_URL,
      allowedOrigins: ["https://app.nech.test"],
    });
    mcpSessions = createMcpSessionManager({
      broker: realtimeBroker,
      handlers: { doors: listProjectedDoors(router) },
      now: () => new Date(),
    });
    appStateful = createApiApp({
      runtime,
      lookupStore,
      jwtVerifier,
      router,
      mcpSessions,
      realtimeBroker,
      publicApiOrigin: "https://api.nech.test",
    });
    appStateless = createApiApp({
      runtime,
      lookupStore,
      jwtVerifier,
      router,
      publicApiOrigin: "https://api.nech.test",
    });
  });

  afterAll(async () => {
    await mcpSessions.shutdown();
    await realtimeBroker.shutdown();
    await runtime.dispose();
    await rlsDb.close();
    for (const wsId of createdWorkspaceIds) {
      await admin`update public.workspaces w
        set deletion_scheduled_at = now() - interval '8 days',
            deletion_due_at = now() - interval '1 day',
            deletion_requested_by_participant_id = coalesce(
              w.deletion_requested_by_participant_id,
              (select id from public.participants where workspace_id = w.id order by created_at limit 1)
            ),
            deletion_storage_purged_at = now()
        where w.id = ${wsId}::uuid`;
      await admin`select * from private.finalize_workspace_deletion_in_tx(${wsId}::uuid)`;
    }
    await admin.end({ timeout: 5 });
    await new Promise<void>((resolve) => callbackServer.close(() => resolve()));
    if (certDir !== "") {
      rmSync(certDir, { recursive: true, force: true });
    }
  });

  async function postMcp(
    app: ReturnType<typeof createApiApp>,
    token: string,
    workspaceId: string,
    body: unknown,
    sessionId?: string,
    signal?: AbortSignal,
  ): Promise<Response> {
    const headers: Record<string, string> = {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "x-nech-workspace-id": workspaceId,
    };
    if (sessionId !== undefined) {
      headers["mcp-session-id"] = sessionId;
    }
    return app.fetch(
      new Request("https://api.nech.test/mcp", {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        ...(signal !== undefined ? { signal } : {}),
      }),
    );
  }

  async function restJson(
    method: string,
    path: string,
    token: string,
    workspaceId: string,
    body?: unknown,
  ): Promise<{ readonly status: number; readonly json: unknown }> {
    const res = await appStateless.fetch(
      new Request(`https://api.nech.test${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          "x-nech-workspace-id": workspaceId,
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      }),
    );
    return { status: res.status, json: await res.json() };
  }

  async function createFixture() {
    const userId = randomUUID();
    const ownerJwt = await signHumanJwt(userId);
    const workspaceId = randomUUID();
    const ownerPartId = randomUUID();
    const slug = `mcpev-${randomUUID().slice(0, 8)}`;
    await admin`insert into public.workspaces (id, slug, name) values (${workspaceId}::uuid, ${slug}, 'MCP Events Workspace')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name)
      values (${ownerPartId}::uuid, ${workspaceId}::uuid, 'human', 'owner', ${userId}::uuid, 'Alex')`;
    createdWorkspaceIds.push(workspaceId);

    const chRes = await restJson(
      "POST",
      "/v1/channels",
      ownerJwt,
      workspaceId,
      {
        name: "general",
        slug: "general",
        purpose: "General",
        kind: "public_channel",
      },
    );
    expect(chRes.status).toBe(201);
    const channelId =
      isRecord(chRes.json) && typeof chRes.json.conversationId === "string"
        ? chRes.json.conversationId
        : "";
    expect(channelId).not.toBe("");

    const privRes = await restJson(
      "POST",
      "/v1/channels",
      ownerJwt,
      workspaceId,
      {
        name: "secret-only",
        slug: "secret-only",
        purpose: "Private",
        kind: "private_channel",
      },
    );
    expect(privRes.status).toBe(201);
    const privateChannelId =
      isRecord(privRes.json) && typeof privRes.json.conversationId === "string"
        ? privRes.json.conversationId
        : "";

    const connRes = await restJson(
      "POST",
      "/v1/connections",
      ownerJwt,
      workspaceId,
      {
        displayName: "Dots Agent",
        participantKind: "agent",
        transport: "mcp",
        provider: "chatgpt",
      },
    );
    expect(connRes.status).toBe(201);
    if (
      !isRecord(connRes.json) ||
      typeof connRes.json.connectionId !== "string"
    ) {
      throw new Error("failed to create connection");
    }
    const connectionId = connRes.json.connectionId;
    const agentParticipantId = String(connRes.json.participantId);

    const joinRes = await restJson(
      "POST",
      "/v1/channel-members",
      ownerJwt,
      workspaceId,
      {
        conversationId: channelId,
        participantId: agentParticipantId,
        role: "member",
      },
    );
    expect(joinRes.status).toBe(200);

    const credFullRes = await restJson(
      "POST",
      "/v1/connection-credentials",
      ownerJwt,
      workspaceId,
      {
        connectionId,
        scopes: [
          "messages:read",
          "requests:read",
          "handoffs:read",
          "knowledge:read",
          "approvals:read",
        ],
      },
    );
    expect(credFullRes.status).toBe(201);
    const agentToken =
      isRecord(credFullRes.json) &&
      typeof credFullRes.json.rawToken === "string"
        ? credFullRes.json.rawToken
        : "";
    expect(agentToken).not.toBe("");

    const credNarrowRes = await restJson(
      "POST",
      "/v1/connection-credentials",
      ownerJwt,
      workspaceId,
      { connectionId, scopes: ["messages:read"] },
    );
    expect(credNarrowRes.status).toBe(201);
    const narrowToken =
      isRecord(credNarrowRes.json) &&
      typeof credNarrowRes.json.rawToken === "string"
        ? credNarrowRes.json.rawToken
        : "";
    expect(narrowToken).not.toBe("");

    return {
      workspaceId,
      ownerJwt,
      channelId,
      privateChannelId,
      connectionId,
      agentParticipantId,
      agentToken,
      narrowToken,
    };
  }

  test("[control:mcp-wire-capabilities] [control:mcp-wire-validation] [control:mcp-wire-subscribe] advertises events capabilities, validates params, lists scope/mode-aware events, subscribes, and unsubscribes on stateful and stateless /mcp", async () => {
    const f = await createFixture();
    callbackMode = { kind: "echo" };

    for (const mode of ["stateless", "stateful"] as const) {
      const app = mode === "stateful" ? appStateful : appStateless;
      const initRes = await postMcp(app, f.agentToken, f.workspaceId, {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "chatgpt-dots", version: "1.0.0" },
        },
      });
      expect(initRes.status).toBe(200);
      const sessionId =
        mode === "stateful"
          ? (initRes.headers.get("mcp-session-id") ?? undefined)
          : undefined;
      if (mode === "stateful") {
        expect(sessionId).toBeDefined();
      }
      const initBody = await initRes.json();
      expect(initBody).toMatchObject({
        jsonrpc: "2.0",
        id: 1,
        result: {
          capabilities: {
            tools: {},
            events: {},
            extensions: {
              [MCP_EVENTS_EXTENSION_URI]: {},
            },
          },
        },
      });

      const unknownRes = await postMcp(
        app,
        f.agentToken,
        f.workspaceId,
        { jsonrpc: "2.0", id: 2, method: "server/discover", params: {} },
        sessionId,
      );
      expect(await unknownRes.json()).toMatchObject({
        error: { code: -32601 },
      });

      const listFullRes = await postMcp(
        app,
        f.agentToken,
        f.workspaceId,
        { jsonrpc: "2.0", id: 3, method: "events/list", params: {} },
        sessionId,
      );
      const listFullBody = await listFullRes.json();
      expect(isRecord(listFullBody) && isRecord(listFullBody.result)).toBe(
        true,
      );
      const fullEvents =
        isRecord(listFullBody) &&
        isRecord(listFullBody.result) &&
        Array.isArray(listFullBody.result.events)
          ? listFullBody.result.events
          : [];
      expect(fullEvents.map((e) => (isRecord(e) ? e.name : ""))).toEqual([
        "message.mentioned",
        "message.created",
        "request.assigned",
        "request.ready",
        "handoff.assigned",
        "knowledge_request.received",
        "knowledge_request.answered",
        "approval.decided",
      ]);
      const firstFull = fullEvents[0];
      expect(isRecord(firstFull) ? firstFull.delivery : null).toEqual([
        "webhook",
      ]);
      expect(
        isRecord(firstFull) &&
          isRecord(firstFull.payloadSchema) &&
          isRecord(firstFull.payloadSchema.properties) &&
          "text" in firstFull.payloadSchema.properties,
      ).toBe(true);

      const listNarrowRes = await postMcp(
        app,
        f.narrowToken,
        f.workspaceId,
        { jsonrpc: "2.0", id: 4, method: "events/list", params: {} },
        mode === "stateful" ? undefined : undefined,
      );
      const listNarrowBody = await listNarrowRes.json();
      const narrowEvents =
        isRecord(listNarrowBody) &&
        isRecord(listNarrowBody.result) &&
        Array.isArray(listNarrowBody.result.events)
          ? listNarrowBody.result.events
          : [];
      expect(narrowEvents.map((e) => (isRecord(e) ? e.name : ""))).toEqual([
        "message.mentioned",
        "message.created",
      ]);

      const badPayloads = [
        ...[
          { thread_root_message_id: randomUUID() },
          {
            conversation_id: f.channelId,
            thread_root_message_id: randomUUID(),
            roots_only: true,
          },
        ].map((args) => ({
          method: "events/subscribe",
          params: {
            name: "message.created",
            arguments: args,
            delivery: {
              mode: "webhook",
              url: "https://example.com/event",
              secret: makeSecret("valid-32-byte-secret-aaaaaaaaaaa"),
            },
          },
        })),
        { method: "events/list", params: { unknownKey: 1 } },
        { method: "events/subscribe", params: { name: "invalid.event" } },
        {
          method: "events/subscribe",
          params: {
            name: "message.created",
            delivery: {
              mode: "webhook",
              url: "http://example.com/cb",
              secret: makeSecret("valid-32-byte-secret-aaaaaaaaaaa"),
            },
          },
        },
        {
          method: "events/subscribe",
          params: {
            name: "message.created",
            delivery: {
              mode: "webhook",
              url: `https://localhost:${callbackPort}/cb-${mode}`,
              secret: "not-whsec",
            },
          },
        },
        {
          method: "events/subscribe",
          params: {
            name: "message.created",
            delivery: {
              mode: "webhook",
              url: `https://localhost:${callbackPort}/cb-${mode}`,
              secret: makeSecret("valid-32-byte-secret-aaaaaaaaaaa"),
            },
            ttlMs: 0,
          },
        },
        {
          method: "events/subscribe",
          params: {
            name: "message.created",
            delivery: {
              mode: "webhook",
              url: `https://localhost:${callbackPort}/cb-${mode}`,
              secret: makeSecret("valid-32-byte-secret-aaaaaaaaaaa"),
            },
            ttlMs: 12.5,
          },
        },
        {
          method: "events/unsubscribe",
          params: { id: "bad-id" },
        },
      ];
      for (const bad of badPayloads) {
        const res = await postMcp(
          app,
          f.agentToken,
          f.workspaceId,
          { jsonrpc: "2.0", id: 99, method: bad.method, params: bad.params },
          sessionId,
        );
        expect(await res.json()).toMatchObject({
          error: { code: -32602 },
        });
      }

      const secret = makeSecret(`sub-secret-${mode}-0123456789012345`);
      const callbackUrl = `https://localhost:${callbackPort}/hook/${mode}`;
      callbackHits = 0;
      const beforeSubMs = Date.now();
      const subRes = await postMcp(
        app,
        f.agentToken,
        f.workspaceId,
        {
          jsonrpc: "2.0",
          id: 10,
          method: "events/subscribe",
          params: {
            name: "message.mentioned",
            arguments: { conversation_id: f.channelId },
            delivery: { mode: "webhook", url: callbackUrl, secret },
            ttlMs: null,
          },
        },
        sessionId,
      );
      expect(subRes.status).toBe(200);
      const subBody = await subRes.json();
      expect(callbackHits).toBe(1);
      expect(lastCallbackHeaders["x-mcp-subscription-id"]).toMatch(
        /^sub_[a-f0-9]{32}$/,
      );
      const verifyHeaders = new Headers({
        "webhook-id": String(lastCallbackHeaders["webhook-id"] ?? ""),
        "webhook-timestamp": String(
          lastCallbackHeaders["webhook-timestamp"] ?? "",
        ),
        "webhook-signature": String(
          lastCallbackHeaders["webhook-signature"] ?? "",
        ),
      });
      const verifiedSig = verifyStandardWebhookHeaders(
        verifyHeaders,
        lastCallbackBody,
        secret,
      );
      expect(verifiedSig.ok).toBe(true);

      const subResult =
        isRecord(subBody) && isRecord(subBody.result) ? subBody.result : null;
      expect(subResult).not.toBeNull();
      expect(subResult?.cursor).toBeNull();
      expect(subResult?.truncated).toBe(false);
      expect(String(subResult?.id ?? "")).toMatch(/^sub_[a-f0-9]{32}$/);
      const refreshMs = Date.parse(String(subResult?.refreshBefore ?? ""));
      expect(refreshMs).toBeGreaterThan(beforeSubMs + 60_000);
      expect(refreshMs).toBeLessThan(beforeSubMs + 24 * 60 * 60 * 1000);

      const unsubById = await postMcp(
        app,
        f.agentToken,
        f.workspaceId,
        {
          jsonrpc: "2.0",
          id: 11,
          method: "events/unsubscribe",
          params: { id: subResult?.id },
        },
        sessionId,
      );
      expect(await unsubById.json()).toMatchObject({ result: {} });

      const unsubByIdentity = await postMcp(
        app,
        f.agentToken,
        f.workspaceId,
        {
          jsonrpc: "2.0",
          id: 12,
          method: "events/unsubscribe",
          params: {
            name: "message.mentioned",
            arguments: { conversation_id: f.channelId },
            delivery: { mode: "webhook", url: callbackUrl },
          },
        },
        sessionId,
      );
      expect(await unsubByIdentity.json()).toMatchObject({ result: {} });
    }

    await admin`update public.connections
      set delivery_payload_mode = 'pointer'
      where workspace_id = ${f.workspaceId}::uuid and id = ${f.connectionId}::uuid`;
    const pointerListRes = await postMcp(
      appStateless,
      f.agentToken,
      f.workspaceId,
      { jsonrpc: "2.0", id: 20, method: "events/list", params: {} },
    );
    const pointerListBody = await pointerListRes.json();
    const pointerEvents =
      isRecord(pointerListBody) &&
      isRecord(pointerListBody.result) &&
      Array.isArray(pointerListBody.result.events)
        ? pointerListBody.result.events
        : [];
    const firstPointer = pointerEvents[0];
    expect(
      isRecord(firstPointer) &&
        isRecord(firstPointer.payloadSchema) &&
        isRecord(firstPointer.payloadSchema.properties) &&
        "pointerOnly" in firstPointer.payloadSchema.properties &&
        !("text" in firstPointer.payloadSchema.properties),
    ).toBe(true);
  });

  test("[control:mcp-wire-verify] fails closed with -32015 and 0 persisted rows on 500, 302, >4 KiB, bad JSON, wrong challenge, SSRF, timeout, and client abort, and caches and rate-limits verification probes", async () => {
    const f = await createFixture();
    const sec = makeSecret("verify-fail-secret-01234567890123");

    const failureCases: readonly {
      readonly label: string;
      readonly mode: CallbackMode;
      readonly url?: string;
      readonly expectedReason: string;
    }[] = [
      {
        label: "http500",
        mode: { kind: "status", status: 500 },
        expectedReason: "http_500",
      },
      {
        label: "redirect302",
        mode: { kind: "redirect" },
        expectedReason: "redirect_refused",
      },
      {
        label: "oversized",
        mode: { kind: "oversized" },
        expectedReason: "response_too_large",
      },
      {
        label: "badjson",
        mode: { kind: "invalid_json" },
        expectedReason: "invalid_json",
      },
      {
        label: "mismatch",
        mode: { kind: "wrong_challenge" },
        expectedReason: "challenge_mismatch",
      },
      {
        label: "ssrf",
        mode: { kind: "echo" },
        url: "https://ssrf.evil.example.com/latest/meta-data",
        expectedReason: "destination_rejected",
      },
      {
        label: "timeout",
        mode: { kind: "delay", ms: 900 },
        expectedReason: "timeout",
      },
    ];

    for (const tc of failureCases) {
      callbackMode = tc.mode;
      const res = await postMcp(appStateless, f.agentToken, f.workspaceId, {
        jsonrpc: "2.0",
        id: 30,
        method: "events/subscribe",
        params: {
          name: "message.created",
          arguments: { conversation_id: f.channelId },
          delivery: {
            mode: "webhook",
            url: tc.url ?? `https://localhost:${callbackPort}/fail/${tc.label}`,
            secret: sec,
          },
        },
      });
      expect(await res.json()).toMatchObject({
        error: {
          code: -32015,
          data: { reason: tc.expectedReason },
        },
      });
    }

    const ipLiteralRes = await postMcp(
      appStateless,
      f.agentToken,
      f.workspaceId,
      {
        jsonrpc: "2.0",
        id: 300,
        method: "events/subscribe",
        params: {
          name: "message.created",
          arguments: { conversation_id: f.channelId },
          delivery: {
            mode: "webhook",
            url: "https://169.254.169.254/latest/meta-data",
            secret: sec,
          },
        },
      },
    );
    expect(await ipLiteralRes.json()).toMatchObject({
      error: { code: -32602 },
    });

    callbackMode = { kind: "delay", ms: 250 };
    const ac = new AbortController();
    const abortedPromise = postMcp(
      appStateless,
      f.agentToken,
      f.workspaceId,
      {
        jsonrpc: "2.0",
        id: 31,
        method: "events/subscribe",
        params: {
          name: "message.created",
          arguments: { conversation_id: f.channelId },
          delivery: {
            mode: "webhook",
            url: `https://localhost:${callbackPort}/fail/abort`,
            secret: sec,
          },
        },
      },
      undefined,
      ac.signal,
    );
    setTimeout(() => ac.abort(), 50);
    await abortedPromise.catch(() => undefined);
    await Bun.sleep(320);

    const persistedAfterFails = await admin<
      { cnt: number }[]
    >`select count(*)::int as cnt from private.mcp_event_subscriptions where workspace_id = ${f.workspaceId}::uuid`;
    expect(persistedAfterFails[0]?.cnt).toBe(0);

    callbackMode = { kind: "echo" };
    callbackHits = 0;
    const cachedUrl = `https://localhost:${callbackPort}/cached-cb`;
    const firstOk = await postMcp(appStateless, f.agentToken, f.workspaceId, {
      jsonrpc: "2.0",
      id: 32,
      method: "events/subscribe",
      params: {
        name: "message.mentioned",
        arguments: { conversation_id: f.channelId },
        delivery: { mode: "webhook", url: cachedUrl, secret: sec },
      },
    });
    expect(isRecord(await firstOk.json()) && callbackHits === 1).toBe(true);

    const secondCached = await postMcp(
      appStateless,
      f.agentToken,
      f.workspaceId,
      {
        jsonrpc: "2.0",
        id: 33,
        method: "events/subscribe",
        params: {
          name: "message.created",
          arguments: { conversation_id: f.channelId },
          delivery: { mode: "webhook", url: cachedUrl, secret: sec },
        },
      },
    );
    expect(secondCached.status).toBe(200);
    expect(callbackHits).toBe(1);

    const rotatedSec = makeSecret("verify-rotated-secret-0123456789");
    const rotatedCall = await postMcp(
      appStateless,
      f.agentToken,
      f.workspaceId,
      {
        jsonrpc: "2.0",
        id: 34,
        method: "events/subscribe",
        params: {
          name: "message.created",
          arguments: { conversation_id: f.channelId },
          delivery: { mode: "webhook", url: cachedUrl, secret: rotatedSec },
        },
      },
    );
    expect(rotatedCall.status).toBe(200);
    expect(callbackHits).toBe(2);

    const tightRuntime = createProcessRuntime(
      createRlsProcessLayer(rlsDb, {
        secretCipher: cipher,
        egressPolicy: { allowLoopback: true, ca: caPem },
        dnsLookup: async () => [{ address: "127.0.0.1", family: 4 }],
      }),
      {
        destinationPolicy: { allowLoopback: true },
        mcpEvents: {
          sign: signOutboundWebhook,
          rateLimiter: createLocalRateLimiter({ maxEntries: 32 }),
          verifyOwnerRateLimit: {
            name: "tight-owner",
            maxRequests: 1,
            windowMs: 60_000,
          },
        },
      },
    );
    const tightApp = createApiApp({
      runtime: tightRuntime,
      lookupStore: createPgCredentialLookupStore(rlsDb),
      jwtVerifier,
      publicApiOrigin: "https://api.nech.test",
    });
    try {
      const ok1 = await postMcp(tightApp, f.agentToken, f.workspaceId, {
        jsonrpc: "2.0",
        id: 35,
        method: "events/subscribe",
        params: {
          name: "request.assigned",
          delivery: {
            mode: "webhook",
            url: `https://localhost:${callbackPort}/rl-1`,
            secret: sec,
          },
        },
      });
      expect(ok1.status).toBe(200);
      const limited = await postMcp(tightApp, f.agentToken, f.workspaceId, {
        jsonrpc: "2.0",
        id: 36,
        method: "events/subscribe",
        params: {
          name: "handoff.assigned",
          delivery: {
            mode: "webhook",
            url: `https://localhost:${callbackPort}/rl-2`,
            secret: sec,
          },
        },
      });
      expect(limited.status).toBe(429);
      expect(limited.headers.get("retry-after")).not.toBeNull();
      expect(await limited.json()).toMatchObject({
        error: { code: -32000, data: { code: "RATE_LIMITED" } },
      });
    } finally {
      await tightRuntime.dispose();
    }
  });

  test("[control:event-api-filters] both message filters persist and unsubscribe by identity", async () => {
    const f = await createFixture();
    callbackMode = { kind: "echo" };
    const { json } = await restJson(
      "POST",
      "/v1/messages",
      f.ownerJwt,
      f.workspaceId,
      {
        conversationId: f.channelId,
        idempotencyKey: randomUUID(),
        blocks: [{ type: "text", text: "Travel dates" }],
      },
    );
    if (!isRecord(json) || typeof json.id !== "string")
      throw new Error("missing root");
    const delivery = {
      mode: "webhook",
      url: `https://localhost:${callbackPort}/filters`,
    };
    for (const filter of [
      { roots_only: true },
      { thread_root_message_id: json.id },
    ]) {
      const identity = {
        name: "message.created",
        arguments: { conversation_id: f.channelId, ...filter },
        delivery,
      };
      const result = await postMcp(appStateless, f.agentToken, f.workspaceId, {
        jsonrpc: "2.0",
        id: 1,
        method: "events/subscribe",
        params: {
          ...identity,
          delivery: {
            ...delivery,
            secret: makeSecret("thread-subscription-0123456789012"),
          },
        },
      });
      expect(await result.json()).toMatchObject({
        result: { id: expect.stringMatching(/^sub_/) },
      });
      const rows =
        await admin`select thread_root_message_id,roots_only from private.mcp_event_subscriptions where workspace_id=${f.workspaceId} and revoked_at is null`;
      expect([...rows]).toEqual([
        {
          thread_root_message_id: filter.thread_root_message_id ?? null,
          roots_only: filter.roots_only ?? false,
        },
      ]);
      const removed = await postMcp(appStateless, f.agentToken, f.workspaceId, {
        jsonrpc: "2.0",
        id: 2,
        method: "events/unsubscribe",
        params: identity,
      });
      expect(await removed.json()).toMatchObject({ result: {} });
    }
    expect(
      await admin`select id from private.mcp_event_subscriptions where workspace_id=${f.workspaceId} and revoked_at is null`,
    ).toHaveLength(0);
  });

  test("[control:mcp-auth-api] [control:mcp-auth-adapter] [control:mcp-comp-readonly] hides missing vs unauthorized conversations uniformly, enforces scopes, rejects adapter and read-only subscribe, and allows read-only unsubscribe", async () => {
    const f = await createFixture();
    callbackMode = { kind: "echo" };
    callbackHits = 0;
    const sec = makeSecret("auth-check-secret-012345678901234");
    const cbUrl = `https://localhost:${callbackPort}/auth-cb`;

    const missingRes = await postMcp(
      appStateless,
      f.agentToken,
      f.workspaceId,
      {
        jsonrpc: "2.0",
        id: 40,
        method: "events/subscribe",
        params: {
          name: "message.created",
          arguments: { conversation_id: randomUUID() },
          delivery: { mode: "webhook", url: cbUrl, secret: sec },
        },
      },
    );
    const unauthRes = await postMcp(appStateless, f.agentToken, f.workspaceId, {
      jsonrpc: "2.0",
      id: 40,
      method: "events/subscribe",
      params: {
        name: "message.created",
        arguments: { conversation_id: f.privateChannelId },
        delivery: { mode: "webhook", url: cbUrl, secret: sec },
      },
    });
    const missingJson = await missingRes.json();
    const unauthJson = await unauthRes.json();
    expect(missingJson).toEqual(unauthJson);
    expect(missingJson).toMatchObject({
      error: { code: -32002, data: { code: "CONVERSATION_UNAVAILABLE" } },
    });
    expect(callbackHits).toBe(0);

    const missingThread = await postMcp(
      appStateless,
      f.agentToken,
      f.workspaceId,
      {
        jsonrpc: "2.0",
        id: 40,
        method: "events/subscribe",
        params: {
          name: "message.created",
          arguments: {
            conversation_id: f.channelId,
            thread_root_message_id: randomUUID(),
          },
          delivery: { mode: "webhook", url: cbUrl, secret: sec },
        },
      },
    );
    expect(await missingThread.json()).toEqual(missingJson);
    for (const name of [
      "request.assigned",
      "request.ready",
      "knowledge_request.received",
      "knowledge_request.answered",
      "approval.decided",
    ]) {
      const noScopeRes = await postMcp(
        appStateless,
        f.narrowToken,
        f.workspaceId,
        {
          jsonrpc: "2.0",
          id: 41,
          method: "events/subscribe",
          params: {
            name,
            delivery: { mode: "webhook", url: cbUrl, secret: sec },
          },
        },
      );
      expect(await noScopeRes.json()).toMatchObject({
        error: { code: -32000, data: { code: "FORBIDDEN" } },
      });
      expect(callbackHits).toBe(0);
    }
    const created = await postMcp(appStateless, f.agentToken, f.workspaceId, {
      jsonrpc: "2.0",
      id: 42,
      method: "events/subscribe",
      params: {
        name: "message.created",
        arguments: { conversation_id: f.channelId },
        delivery: { mode: "webhook", url: cbUrl, secret: sec },
      },
    });
    const createdJson = await created.json();
    const subId =
      isRecord(createdJson) &&
      isRecord(createdJson.result) &&
      typeof createdJson.result.id === "string"
        ? createdJson.result.id
        : "";
    expect(subId).toMatch(/^sub_/);

    const delReq = await restJson(
      "POST",
      "/v1/workspace/deletion",
      f.ownerJwt,
      f.workspaceId,
      {},
    );
    expect(delReq.status).toBe(201);

    const roSub = await postMcp(appStateless, f.agentToken, f.workspaceId, {
      jsonrpc: "2.0",
      id: 43,
      method: "events/subscribe",
      params: {
        name: "message.mentioned",
        arguments: { conversation_id: f.channelId },
        delivery: { mode: "webhook", url: cbUrl, secret: sec },
      },
    });
    expect(await roSub.json()).toMatchObject({
      error: { code: -32000, data: { code: "QUOTA_EXCEEDED" } },
    });

    const roUnsub = await postMcp(appStateless, f.agentToken, f.workspaceId, {
      jsonrpc: "2.0",
      id: 44,
      method: "events/unsubscribe",
      params: { id: subId },
    });
    expect(await roUnsub.json()).toMatchObject({ result: {} });

    const contactRes = await admin<{ id: string; participant_id: string }[]>`
      with p as (
        insert into public.participants (workspace_id, kind, role, display_name)
        values (${f.workspaceId}::uuid, 'external_contact', 'member', 'Partner Bot')
        returning id
      )
      insert into public.contacts (
        workspace_id, participant_id, external_identifier,
        status, scopes, approved_at
      )
      select ${f.workspaceId}::uuid, p.id, 'partner@example.test',
             'active', array['messages:read', 'requests:read'], now()
      from p
      returning id, participant_id`;
    const contactRow = contactRes[0];
    if (!contactRow) throw new Error("failed to create contact");
    const contactToken = `nech_ext_${randomBytes(24).toString("hex")}`;
    const { hashBearerToken } = await import("@nech/auth");
    await admin`insert into private.credentials (
      workspace_id, participant_id, contact_id, principal_kind, token_hash, scopes
    ) values (
      ${f.workspaceId}::uuid, ${contactRow.participant_id}::uuid, ${contactRow.id}::uuid,
      'external-contact', ${hashBearerToken(contactToken)}, array['messages:read', 'requests:read']
    )`;
    const contactListRes = await postMcp(
      appStateless,
      contactToken,
      f.workspaceId,
      { jsonrpc: "2.0", id: 45, method: "events/list", params: {} },
    );
    const contactListJson = await contactListRes.json();
    const contactEvents =
      isRecord(contactListJson) &&
      isRecord(contactListJson.result) &&
      Array.isArray(contactListJson.result.events)
        ? contactListJson.result.events
        : [];
    expect(contactEvents.map((e) => (isRecord(e) ? e.name : ""))).toEqual([
      "message.mentioned",
      "message.created",
      "request.assigned",
      "request.ready",
    ]);
    const firstContactEvent = contactEvents[0];
    expect(
      isRecord(firstContactEvent) &&
        isRecord(firstContactEvent.payloadSchema) &&
        isRecord(firstContactEvent.payloadSchema.properties) &&
        "pointerOnly" in firstContactEvent.payloadSchema.properties &&
        !("text" in firstContactEvent.payloadSchema.properties),
    ).toBe(true);

    const { authenticateAdapterSender, parseAdapterId } =
      await import("@nech/auth");
    const [ownerRow] = await admin<
      { id: string; user_id: string }[]
    >`select id, user_id from public.participants where workspace_id = ${f.workspaceId}::uuid and kind = 'human' limit 1`;
    if (!ownerRow) throw new Error("missing owner row");
    const parsedAdapterId = parseAdapterId(randomUUID());
    if (!parsedAdapterId.ok) throw new Error(parsedAdapterId.error);
    const adapterId = parsedAdapterId.value;
    const adapterPrincipal = must(
      await authenticateAdapterSender(
        {
          resolveAdapterSender: async () => ({
            ok: true,
            value: {
              workspaceId: f.workspaceId,
              participantId: ownerRow.id,
              userId: ownerRow.user_id,
              bindingId: randomUUID(),
            },
          }),
          lookupAdapterDeliveryForWorker: async () => ({
            ok: true,
            value: undefined,
          }),
        },
        adapterId,
        { kind: "email", email: "alex@example.test" },
      ),
    );
    const adapterList = await runtime.runMcpEventsList(adapterPrincipal, {});
    expect(adapterList.ok).toBe(false);
    if (!adapterList.ok) expect(adapterList.error._tag).toBe("Forbidden");
    const adapterSub = await runtime.runMcpEventsSubscribe(adapterPrincipal, {
      name: "message.created",
      delivery: { mode: "webhook", url: cbUrl, secret: sec },
    });
    expect(adapterSub.ok).toBe(false);
    if (!adapterSub.ok) expect(adapterSub.error._tag).toBe("Forbidden");
    const adapterUnsub = await runtime.runMcpEventsUnsubscribe(
      adapterPrincipal,
      { id: subId },
    );
    expect(adapterUnsub.ok).toBe(false);
    if (!adapterUnsub.ok) expect(adapterUnsub.error._tag).toBe("Forbidden");
  });

  test("[control:event-access-person] a subscription of a person ends with the JWT of the call", async () => {
    const f = await createFixture();
    callbackMode = { kind: "echo" };
    const params = (path: string, ttlMs?: number) => ({
      name: "message.created",
      arguments: { conversation_id: f.channelId },
      delivery: {
        mode: "webhook",
        url: `https://localhost:${callbackPort}/${path}`,
        secret: `whsec_${randomBytes(32).toString("base64")}`,
      },
      ...(ttlMs === undefined ? {} : { ttlMs }),
    });
    const stored = async (id: string) => {
      const [row] = await admin<
        { expires_at: Date; refresh_before: Date }[]
      >`select expires_at, refresh_before from private.mcp_event_subscriptions where workspace_id = ${f.workspaceId} and id = ${id}`;
      if (row === undefined) throw new Error("missing subscription");
      return row;
    };
    const [owner] = await admin<
      { user_id: string }[]
    >`select user_id from public.participants where workspace_id = ${f.workspaceId} and role = 'owner'`;
    if (owner === undefined) throw new Error("missing owner");

    for (const seconds of [30, 180, 3600]) {
      const endsAt = new Date((Math.floor(Date.now() / 1000) + seconds) * 1000);
      const res = await postMcp(
        appStateless,
        await signHumanJwt(owner.user_id, endsAt),
        f.workspaceId,
        {
          jsonrpc: "2.0",
          id: 1,
          method: "events/subscribe",
          params: params(`life-${seconds}`),
        },
      );
      const answer: unknown = await res.json();
      if (!isRecord(answer) || !isRecord(answer.result))
        throw new Error(JSON.stringify(answer));
      const row = await stored(String(answer.result.id));
      expect(row.expires_at).toEqual(endsAt);
      expect(row.refresh_before.getTime()).toBeLessThan(endsAt.getTime());
      expect(answer.result.refreshBefore).toBe(
        row.refresh_before.toISOString(),
      );
    }

    const short = await postMcp(appStateless, f.ownerJwt, f.workspaceId, {
      jsonrpc: "2.0",
      id: 2,
      method: "events/subscribe",
      params: params("short", 300_000),
    });
    const shortAnswer: unknown = await short.json();
    if (!isRecord(shortAnswer) || !isRecord(shortAnswer.result))
      throw new Error(JSON.stringify(shortAnswer));
    expect(
      (await stored(String(shortAnswer.result.id))).expires_at.getTime(),
    ).toBeLessThanOrEqual(Date.now() + 300_000);

    const agent = await postMcp(appStateless, f.agentToken, f.workspaceId, {
      jsonrpc: "2.0",
      id: 3,
      method: "events/subscribe",
      params: params("agent"),
    });
    const agentAnswer: unknown = await agent.json();
    if (!isRecord(agentAnswer) || !isRecord(agentAnswer.result))
      throw new Error(JSON.stringify(agentAnswer));
    expect(
      (await stored(String(agentAnswer.result.id))).expires_at.getTime(),
    ).toBeGreaterThan(Date.now() + 23 * 3_600_000);

    const earlier = new Date(Date.now() - 7_200_000);
    const over = must(
      await authenticateHumanJwt(
        jwtVerifier,
        createPgCredentialLookupStore(rlsDb),
        await signHumanJwt(
          owner.user_id,
          new Date(earlier.getTime() + 3_600_000),
        ),
        must(parseWorkspaceId(f.workspaceId)),
        () => earlier,
      ),
    );
    expect(
      await runtime.runMcpEventsSubscribe(over, params("over")),
    ).toMatchObject({ ok: false, error: { _tag: "Unauthenticated" } });
    const [left] =
      await admin`select count(*)::int n from private.mcp_event_subscriptions where workspace_id = ${f.workspaceId} and callback_url like '%/over'`;
    expect(left).toEqual({ n: 0 });
  });

  test("[control:mcp-rot-outbound] imports strict whsec_ outbound signing secret with zero echo and keeps generated mode intact", async () => {
    const f = await createFixture();
    const webhookConnRes = await restJson(
      "POST",
      "/v1/connections",
      f.ownerJwt,
      f.workspaceId,
      {
        displayName: "Grok Bot",
        participantKind: "agent",
        transport: "webhook",
        provider: "grok",
        destinationUrl: `https://localhost:${callbackPort}/grok-wake`,
      },
    );
    expect(webhookConnRes.status).toBe(201);
    if (
      !isRecord(webhookConnRes.json) ||
      typeof webhookConnRes.json.connectionId !== "string"
    ) {
      throw new Error("missing webhook connection");
    }
    const webhookConnId = webhookConnRes.json.connectionId;

    const invalidRes = await restJson(
      "POST",
      "/v1/connection-signing-secrets",
      f.ownerJwt,
      f.workspaceId,
      {
        connectionId: webhookConnId,
        purpose: "outbound_sign",
        secret: "whsec_not-valid-base64!",
      },
    );
    expect(invalidRes.status).toBe(400);
    expect(invalidRes.json).toMatchObject({ error: { code: "INVALID_INPUT" } });

    const beforeRows = await admin<
      { cnt: number }[]
    >`select count(*)::int as cnt from private.connection_secrets where workspace_id = ${f.workspaceId}::uuid and connection_id = ${webhookConnId}::uuid`;
    expect(beforeRows[0]?.cnt).toBe(0);

    const importedSecret = makeSecret("grok-receiver-whsec-012345678901");
    const importRes = await restJson(
      "POST",
      "/v1/connection-signing-secrets",
      f.ownerJwt,
      f.workspaceId,
      {
        connectionId: webhookConnId,
        purpose: "outbound_sign",
        secret: importedSecret,
      },
    );
    expect(importRes.status).toBe(201);
    expect(isRecord(importRes.json)).toBe(true);
    expect(isRecord(importRes.json) && "signingSecret" in importRes.json).toBe(
      false,
    );
    expect(JSON.stringify(importRes.json)).not.toContain(importedSecret);

    const genRes = await restJson(
      "POST",
      "/v1/connection-signing-secrets",
      f.ownerJwt,
      f.workspaceId,
      { connectionId: webhookConnId, purpose: "outbound_sign" },
    );
    expect(genRes.status).toBe(201);
    expect(
      isRecord(genRes.json) &&
        typeof genRes.json.signingSecret === "string" &&
        genRes.json.signingSecret.startsWith("whsec_"),
    ).toBe(true);
  });
});
