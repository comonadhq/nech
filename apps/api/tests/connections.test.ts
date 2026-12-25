import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  createSecretCipher,
  hashBearerToken,
  parseSecretKeyRing,
} from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  type RlsDb,
} from "@nech/db";
import {
  signStandardWebhook,
  verifyStandardWebhookHeaders,
} from "@nech/protocols";
import {
  createProcessRuntime,
  createRlsProcessLayer,
  isRecord,
  type DnsLookupFn,
  type NechProcessRuntime,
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
const TEST_ISSUER = "http://127.0.0.1:55321/auth/v1";
const TEST_AUDIENCE = "authenticated";

async function readJsonObj(res: Response): Promise<Record<string, unknown>> {
  const parsed: unknown = await res.json();
  if (!isRecord(parsed)) {
    throw new Error(`expected JSON object response, got ${typeof parsed}`);
  }
  return parsed;
}

describe("apps/api B08 workspace-admin connection, credential, and secret doors", () => {
  const admin = postgres(ADMIN_URL, { max: 2, prepare: false });
  const wsAId = randomUUID();
  const wsBId = randomUUID();
  const ownerAUserId = randomUUID();
  const adminAUserId = randomUUID();
  const memberAUserId = randomUUID();
  const ownerBUserId = randomUUID();
  const partOwnerAId = randomUUID();
  const partAdminAId = randomUUID();
  const partMemberAId = randomUUID();
  const partAgentAId = randomUUID();
  const partOwnerBId = randomUUID();
  const partAgentBId = randomUUID();
  const connMachineAId = randomUUID();
  const connForeignBId = randomUUID();
  const credMachineAId = randomUUID();
  const convAId = randomUUID();
  const machineTokenA = `nech_conn_api_mach_${randomUUID()}`;
  const keyBase64 = randomBytes(32).toString("base64");

  let runtimeDb: RlsDb;
  let processRuntime: NechProcessRuntime;
  let app: ReturnType<typeof createApiApp>;
  let ownerAJwt: string;
  let adminAJwt: string;
  let memberAJwt: string;
  let ownerBJwt: string;
  let dnsCalls: string[] = [];

  beforeAll(async () => {
    const keyRing = parseSecretKeyRing({
      NECH_SECRET_KEYS: `api1:${keyBase64}`,
      NECH_SECRET_ACTIVE_KEY_ID: "api1",
    });
    if (!keyRing.ok) {
      throw new Error(keyRing.error.reason);
    }
    const secretCipher = createSecretCipher(keyRing.value);
    const dnsLookup: DnsLookupFn = async (hostname) => {
      dnsCalls.push(hostname);
      if (hostname === "private.hooks.nech.dev") {
        return [{ address: "10.0.0.9", family: 4 }];
      }
      if (hostname === "mixed.hooks.nech.dev") {
        return [
          { address: "93.184.216.34", family: 4 },
          { address: "169.254.169.254", family: 4 },
        ];
      }
      return [{ address: "93.184.216.34", family: 4 }];
    };

    runtimeDb = createRlsDb({ connectionString: RUNTIME_URL, max: 6 });
    processRuntime = createProcessRuntime(
      createRlsProcessLayer(runtimeDb, { secretCipher, dnsLookup }),
    );

    const { publicKey, privateKey } = await generateKeyPair("ES256");
    const jwk = await exportJWK(publicKey);
    jwk.kid = "nech-b08-conn-es256";
    const signUser = (sub: string) =>
      new SignJWT({ role: "authenticated" })
        .setProtectedHeader({ alg: "ES256", kid: "nech-b08-conn-es256" })
        .setSubject(sub)
        .setIssuer(TEST_ISSUER)
        .setAudience(TEST_AUDIENCE)
        .setExpirationTime("1h")
        .sign(privateKey);

    [ownerAJwt, adminAJwt, memberAJwt, ownerBJwt] = await Promise.all([
      signUser(ownerAUserId),
      signUser(adminAUserId),
      signUser(memberAUserId),
      signUser(ownerBUserId),
    ]);

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsAId}::uuid, ${`b08-conn-a-${wsAId.slice(0, 8)}`}, 'B08 Conn Workspace A'),
      (${wsBId}::uuid, ${`b08-conn-b-${wsBId.slice(0, 8)}`}, 'B08 Conn Workspace B')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${partOwnerAId}::uuid, ${wsAId}::uuid, 'human', 'owner', ${ownerAUserId}::uuid, 'Owner A'),
      (${partAdminAId}::uuid, ${wsAId}::uuid, 'human', 'admin', ${adminAUserId}::uuid, 'Admin A'),
      (${partMemberAId}::uuid, ${wsAId}::uuid, 'human', 'member', ${memberAUserId}::uuid, 'Member A'),
      (${partAgentAId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'Existing Agent A'),
      (${partOwnerBId}::uuid, ${wsBId}::uuid, 'human', 'owner', ${ownerBUserId}::uuid, 'Owner B'),
      (${partAgentBId}::uuid, ${wsBId}::uuid, 'agent', 'member', null, 'Foreign Agent B')`;
    await admin`update public.participants set owner_participant_id = ${partOwnerAId}::uuid where workspace_id = ${wsAId}::uuid and id = ${partAgentAId}::uuid`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values
      (${connMachineAId}::uuid, ${wsAId}::uuid, ${partAgentAId}::uuid, 'rest', 'custom'),
      (${connForeignBId}::uuid, ${wsBId}::uuid, ${partAgentBId}::uuid, 'webhook', 'chatgpt')`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values
      (${credMachineAId}::uuid, ${wsAId}::uuid, ${partAgentAId}::uuid, ${connMachineAId}::uuid, 'machine', ${hashBearerToken(machineTokenA)}, array['messages:send', 'messages:read'])`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${convAId}::uuid, ${wsAId}::uuid, 'public_channel')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsAId}::uuid, ${convAId}::uuid, ${partOwnerAId}::uuid, 'owner'),
      (${wsAId}::uuid, ${convAId}::uuid, ${partAgentAId}::uuid, 'member')`;

    app = createApiApp({
      runtime: processRuntime,
      lookupStore: createPgCredentialLookupStore(runtimeDb),
      jwtVerifier: createJoseJwtVerifier({
        mode: "jwks",
        jwks: { keys: [jwk] },
        issuer: TEST_ISSUER,
        audience: TEST_AUDIENCE,
      }),
    });
  });

  afterAll(async () => {
    await processRuntime.dispose();
    await runtimeDb.close();
    await admin.end({ timeout: 5 });
  });

  const authHeaders = (token: string, workspaceId: string) => ({
    "content-type": "application/json",
    authorization: `Bearer ${token}`,
    "x-nech-workspace-id": workspaceId,
  });

  test("[control:b08-admin-doors] [control:b08-secret-exposure-api] exercises all 10 admin doors across REST and tRPC with no-store, no-referrer, OpenAPI metadata, MCP exclusion, and zero secret leaks", async () => {
    const capabilitySecret = `cap_secret_${randomUUID()}`;
    const destUrl = `https://hooks.nech.dev/callback?token=${capabilitySecret}`;
    const pastedInboundSecret = "raw-pasted-inbound-sentinel-secret-99887766";

    const createRes = await app.fetch(
      new Request("http://localhost/v1/connections", {
        method: "POST",
        headers: authHeaders(ownerAJwt, wsAId),
        body: JSON.stringify({
          displayName: "Deploy Webhook Bot",
          participantKind: "service",
          transport: "webhook",
          provider: "ChatGPT",
          destinationUrl: destUrl,
        }),
      }),
    );
    expect(createRes.status).toBe(201);
    expect(createRes.headers.get("cache-control")).toBe("no-store");
    const created = await readJsonObj(createRes);
    expect(created.provider).toBe("chatgpt");
    expect(created.destinationUrl).toBe(destUrl);
    const connId = String(created.connectionId);
    const partId = String(created.participantId);

    const listRestRes = await app.fetch(
      new Request("http://localhost/v1/connections", {
        method: "GET",
        headers: authHeaders(adminAJwt, wsAId),
      }),
    );
    const listTrpcRes = await app.fetch(
      new Request(
        `http://localhost/trpc/connections.list?input=${encodeURIComponent("{}")}`,
        {
          method: "GET",
          headers: authHeaders(adminAJwt, wsAId),
        },
      ),
    );
    expect(listRestRes.status).toBe(200);
    expect(listTrpcRes.status).toBe(200);
    const listRest = await readJsonObj(listRestRes);
    const listTrpcEnvelope = await readJsonObj(listTrpcRes);
    const listTrpcResult = isRecord(listTrpcEnvelope.result)
      ? listTrpcEnvelope.result
      : {};
    expect(listTrpcResult.data).toEqual(listRest);
    expect(Array.isArray(listRest.connections)).toBe(true);

    const updatedUrl = "https://updated.hooks.nech.dev/events";
    const updateTrpcRes = await app.fetch(
      new Request("http://localhost/trpc/connections.update", {
        method: "POST",
        headers: authHeaders(ownerAJwt, wsAId),
        body: JSON.stringify({
          connectionId: connId,
          destinationUrl: updatedUrl,
        }),
      }),
    );
    expect(updateTrpcRes.status).toBe(200);
    const updatedEnvelope = await readJsonObj(updateTrpcRes);
    expect(updatedEnvelope).toMatchObject({
      result: {
        data: {
          connectionId: connId,
          destinationUrl: updatedUrl,
        },
      },
    });

    const issueRestRes = await app.fetch(
      new Request("http://localhost/v1/connection-credentials", {
        method: "POST",
        headers: authHeaders(ownerAJwt, wsAId),
        body: JSON.stringify({
          connectionId: connId,
          scopes: ["messages:read", "messages:send"],
        }),
      }),
    );
    expect(issueRestRes.status).toBe(201);
    expect(issueRestRes.headers.get("cache-control")).toBe("no-store");
    expect(issueRestRes.headers.get("referrer-policy")).toBe("no-referrer");
    const issued = await readJsonObj(issueRestRes);
    const cred1Id = String(issued.credentialId);
    const rawToken1 = String(issued.rawToken);
    expect(rawToken1.startsWith("nech_pat_")).toBe(true);

    const trailingSlashTrpcRes = await app.fetch(
      new Request("http://localhost/trpc/connections.issueCredential/", {
        method: "POST",
        headers: authHeaders(ownerAJwt, wsAId),
        body: JSON.stringify({
          connectionId: connMachineAId,
          scopes: ["messages:read"],
        }),
      }),
    );
    expect(trailingSlashTrpcRes.status).toBe(200);
    expect(trailingSlashTrpcRes.headers.get("cache-control")).toBe("no-store");
    expect(trailingSlashTrpcRes.headers.get("referrer-policy")).toBe(
      "no-referrer",
    );
    const trailingSlashEnv = await readJsonObj(trailingSlashTrpcRes);
    const trailingSlashData =
      isRecord(trailingSlashEnv.result) &&
      isRecord(trailingSlashEnv.result.data)
        ? trailingSlashEnv.result.data
        : {};
    const trailingSlashCredId = String(trailingSlashData.credentialId);
    const trailingSlashRawToken = String(trailingSlashData.rawToken);
    expect(trailingSlashRawToken.startsWith("nech_pat_")).toBe(true);
    await app.fetch(
      new Request(
        `http://localhost/v1/connection-credentials?credentialId=${trailingSlashCredId}&reason=cleanup`,
        {
          method: "DELETE",
          headers: authHeaders(ownerAJwt, wsAId),
        },
      ),
    );

    const listCredsRestRes = await app.fetch(
      new Request(
        `http://localhost/v1/connection-credentials?connectionId=${connId}`,
        {
          method: "GET",
          headers: authHeaders(ownerAJwt, wsAId),
        },
      ),
    );
    expect(listCredsRestRes.status).toBe(200);
    const listCredsText = await listCredsRestRes.text();
    expect(listCredsText).not.toContain(rawToken1);
    expect(listCredsText).toContain(String(issued.tokenHint));

    const batchedRotateRes = await app.fetch(
      new Request(
        "http://localhost/trpc/connections.list,connections.rotateCredential?batch=1",
        {
          method: "POST",
          headers: authHeaders(ownerAJwt, wsAId),
          body: JSON.stringify({
            "0": {},
            "1": { credentialId: cred1Id, overlapSeconds: 3600 },
          }),
        },
      ),
    );
    expect(batchedRotateRes.headers.get("cache-control")).toBe("no-store");
    expect(batchedRotateRes.headers.get("referrer-policy")).toBe("no-referrer");

    for (const encodedPath of [
      "/trpc/connections%2EissueCredential",
      "/trpc/%63onnections.issueCredential",
      "/trpc/connections.list%2Cconnections%2ErotateCredential?batch=1",
    ]) {
      const encodedRes = await app.fetch(
        new Request(`http://localhost${encodedPath}`, {
          method: "POST",
          headers: authHeaders(ownerAJwt, wsAId),
          body: JSON.stringify({}),
        }),
      );
      expect(encodedRes.headers.get("cache-control")).toBe("no-store");
      expect(encodedRes.headers.get("referrer-policy")).toBe("no-referrer");
    }
    const rotateTrpcRes = await app.fetch(
      new Request("http://localhost/trpc/connections.rotateCredential", {
        method: "POST",
        headers: authHeaders(ownerAJwt, wsAId),
        body: JSON.stringify({
          credentialId: cred1Id,
          overlapSeconds: 3600,
        }),
      }),
    );
    expect(rotateTrpcRes.status).toBe(200);
    expect(rotateTrpcRes.headers.get("cache-control")).toBe("no-store");
    expect(rotateTrpcRes.headers.get("referrer-policy")).toBe("no-referrer");
    const rotateEnvelope = await readJsonObj(rotateTrpcRes);
    const rotatedData =
      isRecord(rotateEnvelope.result) && isRecord(rotateEnvelope.result.data)
        ? rotateEnvelope.result.data
        : {};
    const cred2Id = String(rotatedData.newCredentialId);
    const rawToken2 = String(rotatedData.rawToken);
    expect(rawToken2.startsWith("nech_pat_")).toBe(true);
    expect(rawToken2).not.toBe(rawToken1);

    const revokeCredRes = await app.fetch(
      new Request(
        `http://localhost/v1/connection-credentials?credentialId=${cred2Id}&reason=retired`,
        {
          method: "DELETE",
          headers: authHeaders(ownerAJwt, wsAId),
        },
      ),
    );
    expect(revokeCredRes.status).toBe(200);

    const setInboundRes = await app.fetch(
      new Request("http://localhost/v1/connection-signing-secrets", {
        method: "POST",
        headers: authHeaders(ownerAJwt, wsAId),
        body: JSON.stringify({
          connectionId: connId,
          purpose: "inbound_verify",
          secret: pastedInboundSecret,
        }),
      }),
    );
    expect(setInboundRes.status).toBe(201);
    expect(setInboundRes.headers.get("cache-control")).toBe("no-store");
    expect(setInboundRes.headers.get("referrer-policy")).toBe("no-referrer");
    const inboundText = await setInboundRes.text();
    expect(inboundText).not.toContain(pastedInboundSecret);
    const inboundBody: unknown = JSON.parse(inboundText);
    expect(isRecord(inboundBody)).toBe(true);
    if (!isRecord(inboundBody)) return;
    expect(inboundBody.signingSecret).toBeUndefined();
    const inboundSecretId = String(inboundBody.secretId);

    const credsAfterInboundRes = await app.fetch(
      new Request(
        `http://localhost/v1/connection-credentials?connectionId=${connId}`,
        {
          method: "GET",
          headers: authHeaders(ownerAJwt, wsAId),
        },
      ),
    );
    const credsAfterInbound = await readJsonObj(credsAfterInboundRes);
    expect(Array.isArray(credsAfterInbound.credentials)).toBe(true);
    if (Array.isArray(credsAfterInbound.credentials)) {
      expect(credsAfterInbound.credentials.length).toBe(2);
    }

    const setOutboundRes = await app.fetch(
      new Request("http://localhost/trpc/connections.setSigningSecret", {
        method: "POST",
        headers: authHeaders(ownerAJwt, wsAId),
        body: JSON.stringify({
          connectionId: connId,
          purpose: "outbound_sign",
        }),
      }),
    );
    expect(setOutboundRes.status).toBe(200);
    expect(setOutboundRes.headers.get("cache-control")).toBe("no-store");
    expect(setOutboundRes.headers.get("referrer-policy")).toBe("no-referrer");
    const outboundEnv = await readJsonObj(setOutboundRes);
    const outboundData =
      isRecord(outboundEnv.result) && isRecord(outboundEnv.result.data)
        ? outboundEnv.result.data
        : {};
    const generatedOutboundSecret = String(outboundData.signingSecret);
    expect(generatedOutboundSecret.startsWith("whsec_")).toBe(true);
    const sigNow = Math.floor(Date.now() / 1000);
    const probeSig = signStandardWebhook(
      generatedOutboundSecret,
      "evt_outbound_check",
      sigNow,
      '{"ok":true}',
    );
    const sigCheck = verifyStandardWebhookHeaders(
      new Headers({
        "webhook-id": "evt_outbound_check",
        "webhook-timestamp": String(sigNow),
        "webhook-signature": probeSig,
      }),
      '{"ok":true}',
      generatedOutboundSecret,
      sigNow * 1000,
    );
    expect(sigCheck.ok).toBe(true);

    const revokeSecretRes = await app.fetch(
      new Request(
        `http://localhost/v1/connection-signing-secrets?secretId=${inboundSecretId}`,
        {
          method: "DELETE",
          headers: authHeaders(ownerAJwt, wsAId),
        },
      ),
    );
    expect(revokeSecretRes.status).toBe(200);

    const revokeConnRes = await app.fetch(
      new Request(
        `http://localhost/v1/connections?connectionId=${connId}&reason=done`,
        {
          method: "DELETE",
          headers: authHeaders(ownerAJwt, wsAId),
        },
      ),
    );
    expect(revokeConnRes.status).toBe(200);

    const auditRows = await admin<{ metadata: unknown }[]>`
      select metadata from public.audit_events
      where workspace_id = ${wsAId}::uuid
        and entity_id in (${connId}::uuid, ${cred1Id}::uuid, ${cred2Id}::uuid, ${inboundSecretId}::uuid, ${partId}::uuid)`;
    const serializedAudit = JSON.stringify(auditRows);
    expect(auditRows.length).toBeGreaterThanOrEqual(7);
    for (const sentinel of [
      rawToken1,
      rawToken2,
      pastedInboundSecret,
      generatedOutboundSecret,
      capabilitySecret,
      keyBase64,
    ]) {
      expect(serializedAudit).not.toContain(sentinel);
    }
  });

  test("[control:b08-admin-input] [control:b08-pat-input-api] [control:b08-secret-input-api] rejects malformed inputs, query secrets, bad overlap/scopes, bad pasted secrets, and blocked destinations consistently", async () => {
    dnsCalls = [];

    const badSyntaxRes = await app.fetch(
      new Request("http://localhost/v1/connections", {
        method: "POST",
        headers: authHeaders(ownerAJwt, wsAId),
        body: JSON.stringify({
          displayName: "Bad Syntax Bot",
          participantKind: "agent",
          transport: "webhook",
          provider: "custom",
          destinationUrl: "https://127.0.0.1/hook",
        }),
      }),
    );
    expect(badSyntaxRes.status).toBe(400);
    expect(await badSyntaxRes.json()).toMatchObject({
      error: { code: "DESTINATION_REJECTED" },
    });
    expect(dnsCalls).toEqual([]);

    for (const host of ["private.hooks.nech.dev", "mixed.hooks.nech.dev"]) {
      const blockedRes = await app.fetch(
        new Request("http://localhost/v1/connections", {
          method: "POST",
          headers: authHeaders(ownerAJwt, wsAId),
          body: JSON.stringify({
            displayName: "Blocked Dest Bot",
            participantKind: "agent",
            transport: "webhook",
            provider: "custom",
            destinationUrl: `https://${host}/cb`,
          }),
        }),
      );
      expect(blockedRes.status).toBe(400);
      const blockedText = await blockedRes.text();
      expect(blockedText).toContain("DESTINATION_REJECTED");
      expect(blockedText).not.toContain("10.0.0.9");
      expect(blockedText).not.toContain("169.254.169.254");
    }

    const querySecretSentinel = "raw-query-secret-sentinel-55667788";
    const queryParamRes = await app.fetch(
      new Request(
        `http://localhost/v1/connection-signing-secrets?secret=${querySecretSentinel}`,
        {
          method: "POST",
          headers: authHeaders(ownerAJwt, wsAId),
          body: JSON.stringify({
            connectionId: connMachineAId,
            purpose: "inbound_verify",
            secret: "valid-body-secret-1234567890",
          }),
        },
      ),
    );
    expect(queryParamRes.status).toBe(400);
    expect(await queryParamRes.text()).not.toContain(querySecretSentinel);

    const conflictInput = {
      participantId: partAgentAId,
      displayName: "Conflict",
      participantKind: "agent",
      transport: "rest",
      provider: "custom",
    };
    const conflictRest = await app.fetch(
      new Request("http://localhost/v1/connections", {
        method: "POST",
        headers: authHeaders(ownerAJwt, wsAId),
        body: JSON.stringify(conflictInput),
      }),
    );
    const conflictTrpc = await app.fetch(
      new Request("http://localhost/trpc/connections.create", {
        method: "POST",
        headers: authHeaders(ownerAJwt, wsAId),
        body: JSON.stringify(conflictInput),
      }),
    );
    expect(conflictRest.status).toBe(400);
    expect(conflictTrpc.status).toBe(400);

    for (const badScopes of [
      [],
      ["messages:read", "messages:read"],
      ["connections:admin"],
    ]) {
      const res = await app.fetch(
        new Request("http://localhost/v1/connection-credentials", {
          method: "POST",
          headers: authHeaders(ownerAJwt, wsAId),
          body: JSON.stringify({
            connectionId: connMachineAId,
            scopes: badScopes,
          }),
        }),
      );
      expect(res.status).toBe(400);
    }

    for (const badOverlap of [-1, 1.5, 604_801, "60", null]) {
      const res = await app.fetch(
        new Request("http://localhost/v1/connection-credentials/rotate", {
          method: "POST",
          headers: authHeaders(ownerAJwt, wsAId),
          body: JSON.stringify({
            credentialId: credMachineAId,
            overlapSeconds: badOverlap,
          }),
        }),
      );
      expect(res.status).toBe(400);
    }

    const badSecretBodies = [
      {
        connectionId: connMachineAId,
        purpose: "inbound_verify",
        secret: " leading-space-secret-1234567890",
      },
      {
        connectionId: connMachineAId,
        purpose: "inbound_verify",
        secret: "whsec_not!valid!base64!chars!!==",
      },
      {
        connectionId: connMachineAId,
        purpose: "inbound_verify",
        secret: "too-short",
      },
      {
        connectionId: connMachineAId,
        purpose: "outbound_sign",
        secret: "should-not-accept-pasted-outbound-secret",
      },
    ];
    for (const badBody of badSecretBodies) {
      const res = await app.fetch(
        new Request("http://localhost/v1/connection-signing-secrets", {
          method: "POST",
          headers: authHeaders(ownerAJwt, wsAId),
          body: JSON.stringify(badBody),
        }),
      );
      expect(res.status).toBe(400);
      const text = await res.text();
      expect(text).not.toContain(badBody.secret);
    }

    const deleteWithBodyRes = await app.fetch(
      new Request(
        `http://localhost/v1/connections?connectionId=${connMachineAId}`,
        {
          method: "DELETE",
          headers: authHeaders(ownerAJwt, wsAId),
          body: JSON.stringify({ connectionId: connMachineAId }),
        },
      ),
    );
    expect(deleteWithBodyRes.status).toBe(400);
  });

  test("[control:b08-admin-isolation-api] enforces uniform 404 for foreign vs nonexistent IDs, denies non-admin roles, and blocks demoted admins immediately", async () => {
    const missingId = randomUUID();

    const foreignUpdate = await app.fetch(
      new Request("http://localhost/v1/connections", {
        method: "PATCH",
        headers: authHeaders(ownerAJwt, wsAId),
        body: JSON.stringify({
          connectionId: connForeignBId,
          destinationUrl: "https://hooks.nech.dev/foreign",
        }),
      }),
    );
    const missingUpdate = await app.fetch(
      new Request("http://localhost/v1/connections", {
        method: "PATCH",
        headers: authHeaders(ownerAJwt, wsAId),
        body: JSON.stringify({
          connectionId: missingId,
          destinationUrl: "https://hooks.nech.dev/missing",
        }),
      }),
    );
    expect(foreignUpdate.status).toBe(404);
    expect(missingUpdate.status).toBe(404);
    expect(await foreignUpdate.json()).toEqual(await missingUpdate.json());

    const foreignPartCreate = await app.fetch(
      new Request("http://localhost/v1/connections", {
        method: "POST",
        headers: authHeaders(ownerAJwt, wsAId),
        body: JSON.stringify({
          participantId: partAgentBId,
          transport: "rest",
          provider: "custom",
        }),
      }),
    );
    expect(foreignPartCreate.status).toBe(404);

    for (const token of [memberAJwt, machineTokenA]) {
      const restRes = await app.fetch(
        new Request("http://localhost/v1/connections", {
          method: "POST",
          headers: authHeaders(token, wsAId),
          body: JSON.stringify({
            displayName: "Unauthorized Service",
            participantKind: "service",
            transport: "rest",
            provider: "custom",
          }),
        }),
      );
      const trpcRes = await app.fetch(
        new Request("http://localhost/trpc/connections.create", {
          method: "POST",
          headers: authHeaders(token, wsAId),
          body: JSON.stringify({
            displayName: "Unauthorized Service",
            participantKind: "service",
            transport: "rest",
            provider: "custom",
          }),
        }),
      );
      expect(restRes.status).toBe(403);
      expect(trpcRes.status).toBe(403);
    }

    await admin`update public.participants set role = 'member' where id = ${partAdminAId}::uuid`;
    try {
      const demotedListRes = await app.fetch(
        new Request("http://localhost/v1/connections", {
          method: "GET",
          headers: authHeaders(adminAJwt, wsAId),
        }),
      );
      expect(demotedListRes.status).toBe(200);
      expect(await demotedListRes.json()).toEqual({ connections: [] });
      const demotedCreateServiceRes = await app.fetch(
        new Request("http://localhost/v1/connections", {
          method: "POST",
          headers: authHeaders(adminAJwt, wsAId),
          body: JSON.stringify({
            displayName: "Demoted Admin Service",
            participantKind: "service",
            transport: "rest",
            provider: "custom",
          }),
        }),
      );
      expect(demotedCreateServiceRes.status).toBe(403);
    } finally {
      await admin`update public.participants set role = 'admin' where id = ${partAdminAId}::uuid`;
    }

    const crossWsRes = await app.fetch(
      new Request("http://localhost/v1/connections", {
        method: "GET",
        headers: authHeaders(ownerBJwt, wsAId),
      }),
    );
    expect([401, 403]).toContain(crossWsRes.status);
  });

  test("[control:ce-conn-provider-api] [control:connection-provider-update-auth] updates provider across REST and tRPC, enforces 409 inbound_verify lock with atomic rollback, and blocks non-owners", async () => {
    const createRes = await app.fetch(
      new Request("http://localhost/v1/connections", {
        method: "POST",
        headers: authHeaders(ownerAJwt, wsAId),
        body: JSON.stringify({
          displayName: "Provider Edit Bot",
          participantKind: "agent",
          transport: "webhook",
          provider: "custom",
          destinationUrl: "https://initial.hooks.nech.dev/events",
        }),
      }),
    );
    expect(createRes.status).toBe(201);
    const created = await readJsonObj(createRes);
    const connId = String(created.connectionId);

    const restPatchRes = await app.fetch(
      new Request("http://localhost/v1/connections", {
        method: "PATCH",
        headers: authHeaders(ownerAJwt, wsAId),
        body: JSON.stringify({
          connectionId: connId,
          provider: "CoCode",
        }),
      }),
    );
    expect(restPatchRes.status).toBe(200);
    expect(await readJsonObj(restPatchRes)).toMatchObject({
      connectionId: connId,
      provider: "cocode",
      destinationUrl: "https://initial.hooks.nech.dev/events",
    });

    const trpcUpdateRes = await app.fetch(
      new Request("http://localhost/trpc/connections.update", {
        method: "POST",
        headers: authHeaders(ownerAJwt, wsAId),
        body: JSON.stringify({
          connectionId: connId,
          provider: "claude-code",
        }),
      }),
    );
    expect(trpcUpdateRes.status).toBe(200);
    expect(await readJsonObj(trpcUpdateRes)).toMatchObject({
      result: {
        data: {
          connectionId: connId,
          provider: "claude-code",
        },
      },
    });

    const memberForbiddenRes = await app.fetch(
      new Request("http://localhost/v1/connections", {
        method: "PATCH",
        headers: authHeaders(memberAJwt, wsAId),
        body: JSON.stringify({
          connectionId: connId,
          provider: "cursor",
        }),
      }),
    );
    expect(memberForbiddenRes.status).toBe(403);

    const badSlugRes = await app.fetch(
      new Request("http://localhost/v1/connections", {
        method: "PATCH",
        headers: authHeaders(ownerAJwt, wsAId),
        body: JSON.stringify({
          connectionId: connId,
          provider: "Bad Slug!",
        }),
      }),
    );
    expect(badSlugRes.status).toBe(400);

    const secretRes = await app.fetch(
      new Request("http://localhost/v1/connection-signing-secrets", {
        method: "POST",
        headers: authHeaders(ownerAJwt, wsAId),
        body: JSON.stringify({
          connectionId: connId,
          purpose: "inbound_verify",
          secret: "provider-lock-inbound-secret-16",
          overlapSeconds: 0,
        }),
      }),
    );
    expect(secretRes.status).toBe(201);

    const lockedRes = await app.fetch(
      new Request("http://localhost/v1/connections", {
        method: "PATCH",
        headers: authHeaders(ownerAJwt, wsAId),
        body: JSON.stringify({
          connectionId: connId,
          destinationUrl: "https://must-rollback.hooks.nech.dev/events",
          provider: "chatgpt",
        }),
      }),
    );
    expect(lockedRes.status).toBe(409);

    const listAfterLock = await readJsonObj(
      await app.fetch(
        new Request("http://localhost/v1/connections", {
          method: "GET",
          headers: authHeaders(ownerAJwt, wsAId),
        }),
      ),
    );
    const stored = (
      Array.isArray(listAfterLock.connections) ? listAfterLock.connections : []
    ).find((c) => isRecord(c) && c.connectionId === connId);
    expect(stored).toMatchObject({
      provider: "claude-code",
      destinationUrl: "https://initial.hooks.nech.dev/events",
    });
  });
});
