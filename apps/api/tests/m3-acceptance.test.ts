import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import * as https from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createSecretCipher, parseSecretKeyRing } from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  type RlsDb,
} from "@nech/db";
import {
  signOutboundWebhook,
  verifyStandardWebhookHeaders,
} from "@nech/protocols";
import {
  createProcessRuntime,
  createRlsProcessLayer,
  createWorkerDb,
  createWorkerRuntime,
  isRecord,
  type DnsLookupFn,
  type NechProcessRuntime,
  type WorkerProcessRuntime,
} from "@nech/runtime";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import postgres from "postgres";
import { createApiApp, createJoseJwtVerifier } from "../src";

const ADMIN_URL =
  process.env.NECH_TEST_ADMIN_DB_URL ??
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres";
const RUNTIME_URL =
  process.env.NECH_TEST_RUNTIME_DB_URL ??
  "postgresql://nech_runtime:nech_local_runtime@127.0.0.1:55322/postgres";
const WORKER_URL =
  process.env.NECH_TEST_WORKER_DB_URL ??
  "postgresql://nech_worker_runtime:nech_local_worker_runtime@127.0.0.1:55322/postgres";
const TEST_ISSUER = "http://127.0.0.1:55321/auth/v1";
const TEST_AUDIENCE = "authenticated";
const PUBLIC_API_ORIGIN = "https://api.m3.nech.example";
const WEB_ORIGIN = "https://app.m3.nech.example";

async function readJsonObj(res: Response): Promise<Record<string, unknown>> {
  const parsed: unknown = await res.json();
  if (!isRecord(parsed)) {
    throw new Error(`expected JSON object, got ${typeof parsed}`);
  }
  return parsed;
}

describe("M3 full acceptance proof (OUTBOX-RECOVERY-01, INBOX-CURSOR-01, CREDENTIAL-ROTATION-01, OUTBOUND-DESTINATION-01, MCP OAuth 2.1)", () => {
  const admin = postgres(ADMIN_URL, { max: 4, prepare: false });
  const wsAId = randomUUID();
  const wsBId = randomUUID();
  const ownerAUserId = randomUUID();
  const ownerBUserId = randomUUID();
  const partOwnerAId = randomUUID();
  const partOwnerBId = randomUUID();
  const convAId = randomUUID();
  const convBId = randomUUID();
  const keyBase64 = randomBytes(32).toString("base64");

  let certDir = "";
  let caPem = "";
  let receiverServer: https.Server;
  let receiverPort = 0;
  let receiverStatus = 200;
  const receivedDeliveries: {
    readonly headers: Readonly<Record<string, string | string[] | undefined>>;
    readonly body: string;
  }[] = [];

  let runtimeDb: RlsDb;
  let workerDb: RlsDb;
  let processRuntime: NechProcessRuntime;
  let workerRuntime: WorkerProcessRuntime;
  let app: ReturnType<typeof createApiApp>;
  let ownerAJwt: string;
  let ownerBJwt: string;

  beforeAll(async () => {
    certDir = mkdtempSync(join(tmpdir(), "nech-m3-accept-tls-"));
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

    receiverServer = https.createServer(
      { key: keyPem, cert: caPem },
      (req, res) => {
        const chunks: Buffer[] = [];
        req.on("data", (chunk: Buffer) => chunks.push(chunk));
        req.on("end", () => {
          receivedDeliveries.push({
            headers: req.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
          res.writeHead(receiverStatus, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: receiverStatus < 400 }));
        });
      },
    );
    await new Promise<void>((resolve) => {
      receiverServer.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = receiverServer.address();
    if (addr === null || typeof addr === "string") {
      throw new Error("failed to bind loopback HTTPS receiver");
    }
    receiverPort = addr.port;

    const keyRing = parseSecretKeyRing({
      NECH_SECRET_KEYS: `m3accept:${keyBase64}`,
      NECH_SECRET_ACTIVE_KEY_ID: "m3accept",
    });
    if (!keyRing.ok) throw new Error(keyRing.error.reason);
    const secretCipher = createSecretCipher(keyRing.value);

    const dnsLookup: DnsLookupFn = async (hostname) => {
      if (hostname === "localhost") {
        return [{ address: "127.0.0.1", family: 4 }];
      }
      if (hostname === "private.ssrf.example") {
        return [{ address: "169.254.169.254", family: 4 }];
      }
      return [{ address: "93.184.216.34", family: 4 }];
    };

    runtimeDb = createRlsDb({ connectionString: RUNTIME_URL, max: 8 });
    workerDb = createWorkerDb(WORKER_URL, 6);
    processRuntime = createProcessRuntime(
      createRlsProcessLayer(runtimeDb, {
        secretCipher,
        dnsLookup,
        egressPolicy: { allowLoopback: true },
      }),
      {
        destinationPolicy: { allowLoopback: true },
        deliveryNotifier: async () => {
          throw new Error("simulated Trigger enqueue outage");
        },
        onDeliveryNotifyError: () => undefined,
      },
    );
    workerRuntime = createWorkerRuntime(workerDb, {
      cipher: secretCipher,
      sign: signOutboundWebhook,
      egressOptions: {
        allowLoopback: true,
        lookup: dnsLookup,
        ca: caPem,
      },
    });

    const { publicKey, privateKey } = await generateKeyPair("ES256");
    const jwk = await exportJWK(publicKey);
    jwk.kid = "m3-accept-es256";
    const jwtVerifier = createJoseJwtVerifier({
      mode: "jwks",
      jwks: { keys: [jwk] },
      issuer: TEST_ISSUER,
      audience: TEST_AUDIENCE,
    });
    const signJwt = async (userId: string) =>
      new SignJWT({ role: "authenticated" })
        .setProtectedHeader({ alg: "ES256", kid: "m3-accept-es256" })
        .setSubject(userId)
        .setIssuer(TEST_ISSUER)
        .setAudience(TEST_AUDIENCE)
        .setExpirationTime("2h")
        .sign(privateKey);

    ownerAJwt = await signJwt(ownerAUserId);
    ownerBJwt = await signJwt(ownerBUserId);

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsAId}::uuid, ${`m3-accept-a-${wsAId.slice(0, 8)}`}, 'M3 Accept Workspace A'),
      (${wsBId}::uuid, ${`m3-accept-b-${wsBId.slice(0, 8)}`}, 'M3 Accept Workspace B')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${partOwnerAId}::uuid, ${wsAId}::uuid, 'human', 'owner', ${ownerAUserId}::uuid, 'Alice M3'),
      (${partOwnerBId}::uuid, ${wsBId}::uuid, 'human', 'owner', ${ownerBUserId}::uuid, 'Bob M3')`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${convAId}::uuid, ${wsAId}::uuid, 'public_channel'),
      (${convBId}::uuid, ${wsBId}::uuid, 'public_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values
      (${convAId}::uuid, ${wsAId}::uuid, 'general', 'General A', 'M3 acceptance channel A'),
      (${convBId}::uuid, ${wsBId}::uuid, 'general', 'General B', 'M3 acceptance channel B')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsAId}::uuid, ${convAId}::uuid, ${partOwnerAId}::uuid, 'owner'),
      (${wsBId}::uuid, ${convBId}::uuid, ${partOwnerBId}::uuid, 'owner')`;

    await admin`update public.outbox_events set status = 'delivered' where workspace_id not in (${wsAId}::uuid, ${wsBId}::uuid) and status = 'pending'`;
    await admin`update public.deliveries set status = 'sent', lease_expires_at = null where workspace_id not in (${wsAId}::uuid, ${wsBId}::uuid) and status in ('pending', 'leased')`;
    app = createApiApp({
      runtime: processRuntime,
      lookupStore: createPgCredentialLookupStore(runtimeDb),
      jwtVerifier,
      publicApiOrigin: PUBLIC_API_ORIGIN,
      webOrigin: WEB_ORIGIN,
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => receiverServer.close(() => resolve()));
    rmSync(certDir, { recursive: true, force: true });
    await workerRuntime.dispose();
    await processRuntime.dispose();
    await workerDb.close();
    await runtimeDb.close();
    await admin`update public.outbox_events set status = 'delivered' where workspace_id in (${wsAId}::uuid, ${wsBId}::uuid) and status = 'pending'`;
    await admin`update public.deliveries set status = 'sent', lease_expires_at = null where workspace_id in (${wsAId}::uuid, ${wsBId}::uuid) and status in ('pending', 'leased')`;
    await admin.end({ timeout: 5 });
  });

  test("[control:b10-m3-acceptance] proves OUTBOX-RECOVERY-01, INBOX-CURSOR-01, CREDENTIAL-ROTATION-01, OUTBOUND-DESTINATION-01, and cross-workspace zero-leak MCP OAuth 2.1 end to end", async () => {
    const adminHeadersA = {
      "content-type": "application/json",
      authorization: `Bearer ${ownerAJwt}`,
      "x-nech-workspace-id": wsAId,
    };

    const ssrfCreate = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/connections`, {
        method: "POST",
        headers: adminHeadersA,
        body: JSON.stringify({
          displayName: "SSRF Probe Agent",
          participantKind: "agent",
          transport: "webhook",
          provider: "custom",
          destinationUrl: "https://169.254.169.254/latest/meta-data",
        }),
      }),
    );
    expect(ssrfCreate.status).toBe(400);
    expect((await readJsonObj(ssrfCreate)).error).toMatchObject({
      code: "DESTINATION_REJECTED",
    });

    const dnsSsrfCreate = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/connections`, {
        method: "POST",
        headers: adminHeadersA,
        body: JSON.stringify({
          displayName: "DNS SSRF Probe Agent",
          participantKind: "agent",
          transport: "webhook",
          provider: "custom",
          destinationUrl: "https://private.ssrf.example/hook",
        }),
      }),
    );
    expect(dnsSsrfCreate.status).toBe(400);
    expect((await readJsonObj(dnsSsrfCreate)).error).toMatchObject({
      code: "DESTINATION_REJECTED",
    });

    const validDestUrl = `https://localhost:${receiverPort}/webhook`;
    const createdConnRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/connections`, {
        method: "POST",
        headers: adminHeadersA,
        body: JSON.stringify({
          displayName: "M3 Webhook Agent",
          participantKind: "agent",
          transport: "webhook",
          provider: "custom",
          destinationUrl: validDestUrl,
        }),
      }),
    );
    expect(createdConnRes.status).toBe(201);
    const createdConn = await readJsonObj(createdConnRes);
    const webhookConnId = String(createdConn.connectionId);
    const webhookPartId = String(createdConn.participantId);

    const addMemberRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/channel-members`, {
        method: "POST",
        headers: adminHeadersA,
        body: JSON.stringify({
          conversationId: convAId,
          participantId: webhookPartId,
        }),
      }),
    );
    expect(addMemberRes.status).toBe(200);

    const secret1Res = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/connection-signing-secrets`, {
        method: "POST",
        headers: adminHeadersA,
        body: JSON.stringify({
          connectionId: webhookConnId,
          purpose: "outbound_sign",
        }),
      }),
    );
    expect(secret1Res.status).toBe(201);
    const secret1Raw = String((await readJsonObj(secret1Res)).signingSecret);

    const pat1Res = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/connection-credentials`, {
        method: "POST",
        headers: adminHeadersA,
        body: JSON.stringify({
          connectionId: webhookConnId,
          scopes: ["messages:read", "messages:send"],
        }),
      }),
    );
    expect(pat1Res.status).toBe(201);
    const pat1Json = await readJsonObj(pat1Res);
    const pat1Token = String(pat1Json.rawToken);
    const pat1Id = String(pat1Json.credentialId);

    const pat2Res = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/connection-credentials/rotate`, {
        method: "POST",
        headers: adminHeadersA,
        body: JSON.stringify({
          credentialId: pat1Id,
          overlapSeconds: 300,
        }),
      }),
    );
    expect(pat2Res.status).toBe(201);
    const pat2Json = await readJsonObj(pat2Res);
    const pat2Token = String(pat2Json.rawToken);

    const pat1AgainRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/connection-credentials/rotate`, {
        method: "POST",
        headers: adminHeadersA,
        body: JSON.stringify({
          credentialId: pat1Id,
          overlapSeconds: 300,
        }),
      }),
    );
    expect(pat1AgainRes.status).toBe(409);

    const pat3Res = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/connection-credentials/rotate`, {
        method: "POST",
        headers: adminHeadersA,
        body: JSON.stringify({
          credentialId: String(pat2Json.newCredentialId),
          overlapSeconds: 300,
        }),
      }),
    );
    expect(pat3Res.status).toBe(201);
    const pat3Json = await readJsonObj(pat3Res);
    const pat3Token = String(pat3Json.rawToken);

    const revokedOldestRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/inbox`, {
        method: "GET",
        headers: {
          authorization: `Bearer ${pat1Token}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    expect([401, 403]).toContain(revokedOldestRes.status);

    for (const token of [pat2Token, pat3Token]) {
      const checkRes = await app.fetch(
        new Request(`${PUBLIC_API_ORIGIN}/v1/inbox`, {
          method: "GET",
          headers: {
            authorization: `Bearer ${token}`,
            "x-nech-workspace-id": wsAId,
          },
        }),
      );
      expect(checkRes.status).toBe(200);
    }

    const msg1Res = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/messages`, {
        method: "POST",
        headers: adminHeadersA,
        body: JSON.stringify({
          conversationId: convAId,
          mentionParticipantIds: [webhookPartId],
          idempotencyKey: `m3-outbox-1-${randomUUID()}`,
          blocks: [{ type: "text", text: "Hello webhook via outbox recovery" }],
        }),
      }),
    );
    expect(msg1Res.status).toBe(201);
    const msg1 = await readJsonObj(msg1Res);
    const msg1Id = String(msg1.id);

    const sweep = await workerRuntime.runDeliverySweep({
      limit: 500,
      concurrency: 4,
    });
    expect(sweep.ok).toBe(true);
    expect(receivedDeliveries.length).toBeGreaterThanOrEqual(1);
    const delivered = receivedDeliveries[receivedDeliveries.length - 1];
    expect(delivered).toBeDefined();
    if (delivered === undefined) return;
    const rawWebhookId = delivered.headers["webhook-id"];
    const rawWebhookTs = delivered.headers["webhook-timestamp"];
    const rawWebhookSig = delivered.headers["webhook-signature"];
    expect(typeof rawWebhookId).toBe("string");
    expect(typeof rawWebhookTs).toBe("string");
    expect(typeof rawWebhookSig).toBe("string");
    const deliveredHeaders = new Headers();
    if (typeof rawWebhookId === "string") {
      deliveredHeaders.set("webhook-id", rawWebhookId);
    }
    if (typeof rawWebhookTs === "string") {
      deliveredHeaders.set("webhook-timestamp", rawWebhookTs);
    }
    if (typeof rawWebhookSig === "string") {
      deliveredHeaders.set("webhook-signature", rawWebhookSig);
    }
    const verifiedSig = verifyStandardWebhookHeaders(
      deliveredHeaders,
      delivered.body,
      secret1Raw,
      Number(rawWebhookTs) * 1000,
    );
    expect(verifiedSig.ok).toBe(true);

    const poll1Res = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/inbox?unreadOnly=true`, {
        method: "GET",
        headers: {
          authorization: `Bearer ${pat2Token}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    expect(poll1Res.status).toBe(200);
    const poll1 = await readJsonObj(poll1Res);
    const poll1Items = Array.isArray(poll1.items)
      ? poll1.items.filter(isRecord)
      : [];
    expect(
      poll1Items.some(
        (item) => isRecord(item.message) && item.message.id === msg1Id,
      ),
    ).toBe(true);
    const cursor1 = String(poll1.nextCursor);

    const markReadRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/conversations/read`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${pat2Token}`,
          "x-nech-workspace-id": wsAId,
        },
        body: JSON.stringify({
          conversationId: convAId,
          lastReadSequence: String(msg1.sequence),
        }),
      }),
    );
    expect(markReadRes.status).toBe(200);

    const poll2Res = await app.fetch(
      new Request(
        `${PUBLIC_API_ORIGIN}/v1/inbox?afterCursor=${encodeURIComponent(cursor1)}&unreadOnly=true`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${pat2Token}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(poll2Res.status).toBe(200);
    const poll2 = await readJsonObj(poll2Res);
    expect(poll2.items).toEqual([]);

    receiverStatus = 400;
    const msg2Res = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/messages`, {
        method: "POST",
        headers: adminHeadersA,
        body: JSON.stringify({
          conversationId: convAId,
          mentionParticipantIds: [webhookPartId],
          idempotencyKey: `m3-dlq-${randomUUID()}`,
          blocks: [{ type: "text", text: "Trigger permanent dead-letter" }],
        }),
      }),
    );
    expect(msg2Res.status).toBe(201);
    const sweepDlq = await workerRuntime.runDeliverySweep({
      limit: 500,
      concurrency: 4,
    });
    expect(sweepDlq.ok).toBe(true);

    const dlqListRes = await app.fetch(
      new Request(
        `${PUBLIC_API_ORIGIN}/v1/deliveries?status=dead_letter&connectionId=${webhookConnId}`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${ownerAJwt}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(dlqListRes.status).toBe(200);
    const dlqJson = await readJsonObj(dlqListRes);
    const dlqItems = Array.isArray(dlqJson.items)
      ? dlqJson.items.filter(isRecord)
      : [];
    expect(dlqItems.length).toBeGreaterThanOrEqual(1);
    const deadDeliveryId = String(dlqItems[0]?.id);

    receiverStatus = 200;
    const beforeRedriveCount = receivedDeliveries.length;
    const redriveRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/deliveries/redrive`, {
        method: "POST",
        headers: adminHeadersA,
        body: JSON.stringify({ mode: "single", deliveryId: deadDeliveryId }),
      }),
    );
    expect(redriveRes.status).toBe(200);
    const redriveJson = await readJsonObj(redriveRes);
    expect(
      Array.isArray(redriveJson.redriven) && redriveJson.redriven.length,
    ).toBe(1);

    const sweepRedriven = await workerRuntime.runDeliverySweep({
      limit: 500,
      concurrency: 4,
    });
    expect(sweepRedriven.ok).toBe(true);
    expect(receivedDeliveries.length).toBe(beforeRedriveCount + 1);

    const prmRes = await app.fetch(
      new Request(
        `${PUBLIC_API_ORIGIN}/.well-known/oauth-protected-resource/mcp`,
      ),
    );
    const prmJson = await readJsonObj(prmRes);
    const asRes = await app.fetch(
      new Request(
        `${String(Array.isArray(prmJson.authorization_servers) ? prmJson.authorization_servers[0] : "")}/.well-known/oauth-authorization-server`,
      ),
    );
    const asJson = await readJsonObj(asRes);
    const dcrRes = await app.fetch(
      new Request(String(asJson.registration_endpoint), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_name: "M3 Acceptance MCP Client",
          redirect_uris: ["http://127.0.0.1/m3-cb"],
          token_endpoint_auth_method: "none",
        }),
      }),
    );
    expect(dcrRes.status).toBe(201);
    const clientId = String((await readJsonObj(dcrRes)).client_id);

    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256")
      .update(verifier, "utf8")
      .digest("base64url");
    const runtimeCb = "http://127.0.0.1:49888/m3-cb";
    const approveRes = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/oauth/approve`, {
        method: "POST",
        headers: adminHeadersA,
        body: JSON.stringify({
          clientId,
          redirectUri: runtimeCb,
          codeChallenge: challenge,
          codeChallengeMethod: "S256",
          scopes: ["messages:read", "messages:send"],
          target: {
            mode: "create",
            displayName: "M3 OAuth Agent",
            participantKind: "agent",
            provider: "chatgpt",
          },
        }),
      }),
    );
    expect(approveRes.status).toBe(201);
    const approveJson = await readJsonObj(approveRes);
    const tokenRes = await app.fetch(
      new Request(String(asJson.token_endpoint), {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: clientId,
          code: String(approveJson.code),
          redirect_uri: runtimeCb,
          code_verifier: verifier,
        }).toString(),
      }),
    );
    expect(tokenRes.status).toBe(200);
    const oauthTokens = await readJsonObj(tokenRes);
    const mcpAccess = String(oauthTokens.access_token);

    const mcpClient = new Client({ name: "m3-accept-mcp", version: "1.0.0" });
    const mcpTransport = new StreamableHTTPClientTransport(
      new URL(String(prmJson.resource)),
      {
        requestInit: { headers: { authorization: `Bearer ${mcpAccess}` } },
        fetch: async (input, init) =>
          app.fetch(new Request(String(input), init)),
      },
    );
    await mcpClient.connect(mcpTransport);
    try {
      const shellOut = await mcpClient.callTool({
        name: "workspaces_shell",
        arguments: {},
      });
      expect(shellOut.isError).not.toBe(true);
      expect(JSON.stringify(shellOut)).toContain(wsAId);
      expect(JSON.stringify(shellOut)).not.toContain(wsBId);
    } finally {
      await mcpClient.close();
    }

    const wsBDeliveries = await app.fetch(
      new Request(`${PUBLIC_API_ORIGIN}/v1/deliveries`, {
        method: "GET",
        headers: {
          authorization: `Bearer ${ownerBJwt}`,
          "x-nech-workspace-id": wsBId,
        },
      }),
    );
    expect(wsBDeliveries.status).toBe(200);
    expect(await readJsonObj(wsBDeliveries)).toMatchObject({ items: [] });
  });
});
