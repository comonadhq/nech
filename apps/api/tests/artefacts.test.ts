import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { computeSha256Hex, hashBearerToken } from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  type RlsDb,
} from "@nech/db";
import {
  ARTEFACT_BUCKET,
  MAX_ARTEFACT_PREVIEW_BYTES,
  MAX_ARTEFACT_UPLOAD_BYTES,
} from "@nech/domain";
import {
  createProcessRuntime,
  createRlsProcessLayer,
  createSupabaseArtefactObjectStore,
  isRecord,
  resolveSupabaseStorageConfigFromEnv,
  type ArtefactObjectStoreClient,
  type ArtefactScanNotification,
  type NechProcessRuntime,
} from "@nech/runtime";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import postgres from "postgres";
import {
  createConfiguredArtefactScanRuntime,
  type ArtefactScanProcessRuntime,
} from "../../worker/src";
import { readLocalSupabaseStorageEnv } from "../../../packages/db/tests/test-env";
import {
  createApiApp,
  createApiServerFromEnv,
  createJoseJwtVerifier,
} from "../src";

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

const EICAR_BYTES = Buffer.from(
  "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*",
  "utf8",
);

const MINIMAL_PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02,
  0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde,
]);

function buildMultipartUpload(
  fields: Readonly<Record<string, string>>,
  file: {
    readonly bytes: Uint8Array;
    readonly name: string;
    readonly type?: string;
  },
): FormData {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    form.append(key, value);
  }
  form.append(
    "file",
    new File([Buffer.from(file.bytes)], file.name, {
      type: file.type ?? "application/octet-stream",
    }),
  );
  return form;
}

describe("apps/api B12 binary upload/download, live Storage verification, quarantine blocking, instant revocation, and 3-door parity", () => {
  const admin = postgres(ADMIN_URL, {
    max: 4,
    prepare: false,
    onnotice: () => {},
  });
  const wsAId = randomUUID();
  const wsBId = randomUUID();
  const ownerUserId = randomUUID();
  const nonMemberAdminUserId = randomUUID();
  const memberUserId = randomUUID();
  const outsiderUserId = randomUUID();
  const otherWsUserId = randomUUID();

  const ownerPartId = randomUUID();
  const nonMemberAdminPartId = randomUUID();
  const memberPartId = randomUUID();
  const outsiderPartId = randomUUID();
  const writeOnlyAgentPartId = randomUUID();
  const readOnlyAgentPartId = randomUUID();
  const preB11AgentPartId = randomUUID();
  const revocableAgentPartId = randomUUID();
  const otherWsPartId = randomUUID();

  const writeOnlyConnId = randomUUID();
  const readOnlyConnId = randomUUID();
  const preB11ConnId = randomUUID();
  const revocableConnId = randomUUID();

  const convMainId = randomUUID();
  const convArchivedId = randomUUID();
  const convOtherId = randomUUID();

  const writeOnlyToken = `nech_pat_${randomBytes(18).toString("hex")}`;
  const readOnlyToken = `nech_pat_${randomBytes(18).toString("hex")}`;
  const preB11Token = `nech_pat_${randomBytes(18).toString("hex")}`;
  const revocableToken = `nech_pat_${randomBytes(18).toString("hex")}`;
  const mcpAccessToken = `nech_mcp_${randomBytes(24).toString("hex")}`;

  let runtimeDb: RlsDb;
  let processRuntime: NechProcessRuntime;
  let scanRuntime: ArtefactScanProcessRuntime;
  let closeScanRuntime: () => Promise<void>;
  let objectStore: ArtefactObjectStoreClient;
  let app: ReturnType<typeof createApiApp>;
  let ownerJwt: string;
  let nonMemberAdminJwt: string;
  let memberJwt: string;
  let outsiderJwt: string;
  let otherWsJwt: string;
  let storageUrl = "";
  let storageServiceKey = "";
  const scanNotifications: ArtefactScanNotification[] = [];

  beforeAll(async () => {
    const supa = readLocalSupabaseStorageEnv();
    storageUrl = supa.url;
    storageServiceKey = supa.serviceRoleKey;
    const storageConfig = resolveSupabaseStorageConfigFromEnv({
      SUPABASE_URL: storageUrl,
      SUPABASE_SERVICE_ROLE_KEY: storageServiceKey,
      NODE_ENV: "test",
    });
    if (!storageConfig.ok) throw new Error(storageConfig.error.reason);
    objectStore = createSupabaseArtefactObjectStore(storageConfig.value);
    const bucket = await objectStore.ensurePrivateBucket(ARTEFACT_BUCKET);
    if (!bucket.ok) {
      throw new Error(`ensurePrivateBucket failed: ${bucket.error._tag}`);
    }

    runtimeDb = createRlsDb({ connectionString: RUNTIME_URL, max: 8 });
    processRuntime = createProcessRuntime(
      createRlsProcessLayer(runtimeDb, {
        artefactObjectStore: objectStore,
      }),
      {
        artefactScanNotifier: async (notification) => {
          scanNotifications.push(notification);
        },
      },
    );
    const configuredScan = createConfiguredArtefactScanRuntime({
      NECH_AV_LOCAL_ONLY: "1",
      WORKER_DATABASE_URL: WORKER_RUNTIME_URL,
      SUPABASE_URL: storageUrl,
      SUPABASE_SERVICE_ROLE_KEY: storageServiceKey,
      NODE_ENV: "test",
    });
    scanRuntime = configuredScan.runtime;
    closeScanRuntime = configuredScan.close;

    const { publicKey, privateKey } = await generateKeyPair("ES256");
    const jwk = await exportJWK(publicKey);
    jwk.kid = "b12-api-es256";
    const signUser = async (sub: string): Promise<string> =>
      new SignJWT({ role: "authenticated" })
        .setProtectedHeader({ alg: "ES256", kid: "b12-api-es256" })
        .setSubject(sub)
        .setIssuer(TEST_ISSUER)
        .setAudience(TEST_AUDIENCE)
        .setExpirationTime("1h")
        .sign(privateKey);

    ownerJwt = await signUser(ownerUserId);
    nonMemberAdminJwt = await signUser(nonMemberAdminUserId);
    memberJwt = await signUser(memberUserId);
    outsiderJwt = await signUser(outsiderUserId);
    otherWsJwt = await signUser(otherWsUserId);

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsAId}::uuid, ${`b12-api-a-${wsAId.slice(0, 8)}`}, 'B12 API Workspace A'),
      (${wsBId}::uuid, ${`b12-api-b-${wsBId.slice(0, 8)}`}, 'B12 API Workspace B')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${ownerPartId}::uuid, ${wsAId}::uuid, 'human', 'owner', ${ownerUserId}::uuid, 'Alice Owner'),
      (${nonMemberAdminPartId}::uuid, ${wsAId}::uuid, 'human', 'admin', ${nonMemberAdminUserId}::uuid, 'Admin NonMember'),
      (${memberPartId}::uuid, ${wsAId}::uuid, 'human', 'member', ${memberUserId}::uuid, 'Bob Member'),
      (${outsiderPartId}::uuid, ${wsAId}::uuid, 'human', 'member', ${outsiderUserId}::uuid, 'Outsider Member'),
      (${writeOnlyAgentPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'WriteOnly Agent'),
      (${readOnlyAgentPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'ReadOnly Agent'),
      (${preB11AgentPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'PreB11 Agent'),
      (${revocableAgentPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'Revocable Agent'),
      (${otherWsPartId}::uuid, ${wsBId}::uuid, 'human', 'owner', ${otherWsUserId}::uuid, 'Foreign Owner')`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values
      (${writeOnlyConnId}::uuid, ${wsAId}::uuid, ${writeOnlyAgentPartId}::uuid, 'mcp', 'chatgpt'),
      (${readOnlyConnId}::uuid, ${wsAId}::uuid, ${readOnlyAgentPartId}::uuid, 'mcp', 'grok'),
      (${preB11ConnId}::uuid, ${wsAId}::uuid, ${preB11AgentPartId}::uuid, 'mcp', 'chatgpt'),
      (${revocableConnId}::uuid, ${wsAId}::uuid, ${revocableAgentPartId}::uuid, 'mcp', 'chatgpt')`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values
      (${randomUUID()}::uuid, ${wsAId}::uuid, ${writeOnlyAgentPartId}::uuid, ${writeOnlyConnId}::uuid, 'machine', ${hashBearerToken(writeOnlyToken)}, array['artefacts:write']),
      (${randomUUID()}::uuid, ${wsAId}::uuid, ${readOnlyAgentPartId}::uuid, ${readOnlyConnId}::uuid, 'machine', ${hashBearerToken(readOnlyToken)}, array['artefacts:read']),
      (${randomUUID()}::uuid, ${wsAId}::uuid, ${preB11AgentPartId}::uuid, ${preB11ConnId}::uuid, 'machine', ${hashBearerToken(preB11Token)}, array['messages:read', 'messages:send', 'channels:write', 'conversations:write']),
      (${randomUUID()}::uuid, ${wsAId}::uuid, ${revocableAgentPartId}::uuid, ${revocableConnId}::uuid, 'machine', ${hashBearerToken(revocableToken)}, array['artefacts:read', 'artefacts:write'])`;

    await admin`insert into public.conversations (id, workspace_id, kind, archived_at) values
      (${convMainId}::uuid, ${wsAId}::uuid, 'private_channel', null),
      (${convArchivedId}::uuid, ${wsAId}::uuid, 'private_channel', now()),
      (${convOtherId}::uuid, ${wsBId}::uuid, 'public_channel', null)`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name) values
      (${convMainId}::uuid, ${wsAId}::uuid, 'artefacts-lab', 'Artefacts Lab'),
      (${convArchivedId}::uuid, ${wsAId}::uuid, 'archived-lab', 'Archived Lab'),
      (${convOtherId}::uuid, ${wsBId}::uuid, 'general', 'Foreign General')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsAId}::uuid, ${convMainId}::uuid, ${ownerPartId}::uuid, 'owner'),
      (${wsAId}::uuid, ${convMainId}::uuid, ${memberPartId}::uuid, 'member'),
      (${wsAId}::uuid, ${convMainId}::uuid, ${writeOnlyAgentPartId}::uuid, 'member'),
      (${wsAId}::uuid, ${convMainId}::uuid, ${readOnlyAgentPartId}::uuid, 'member'),
      (${wsAId}::uuid, ${convMainId}::uuid, ${preB11AgentPartId}::uuid, 'member'),
      (${wsAId}::uuid, ${convMainId}::uuid, ${revocableAgentPartId}::uuid, 'member'),
      (${wsAId}::uuid, ${convArchivedId}::uuid, ${ownerPartId}::uuid, 'owner'),
      (${wsBId}::uuid, ${convOtherId}::uuid, ${otherWsPartId}::uuid, 'owner')`;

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
    await closeScanRuntime();
    await processRuntime.dispose();
    await runtimeDb.close();
    await admin.end({ timeout: 5 });
  });

  test("[control:b12-upload-download] [control:b12-access-revocation] enforces pre-body auth/scope, 25 MiB cap, multipart validation, verified attachment download headers, no silent downgrade, quarantine blocking, blob corruption fail-closed, instant revocation, and env boot policy", async () => {
    const keyB64 = randomBytes(32).toString("base64");
    expect(() =>
      createApiServerFromEnv({
        DATABASE_URL: RUNTIME_URL,
        SUPABASE_JWT_SECRET: "test-hs256-secret-value-at-least-32-bytes",
        NECH_SECRET_KEYS: `k1:${keyB64}`,
        NECH_SECRET_ACTIVE_KEY_ID: "k1",
        SUPABASE_URL: storageUrl,
      }),
    ).toThrow(/SUPABASE_SERVICE_ROLE_KEY|NECH_STORAGE_SERVICE_KEY/);

    expect(() =>
      createApiServerFromEnv({
        DATABASE_URL: RUNTIME_URL,
        DATABASE_DIRECT_URL: RUNTIME_URL,
        SUPABASE_JWT_SECRET: "test-hs256-secret-value-at-least-32-bytes",
        NECH_SECRET_KEYS: `k1:${keyB64}`,
        NECH_SECRET_ACTIVE_KEY_ID: "k1",
        SUPABASE_URL: storageUrl,
        SUPABASE_SERVICE_ROLE_KEY: storageServiceKey,
        NODE_ENV: "production",
      }),
    ).toThrow(/loopback|https/i);

    let unauthBodyConsumed = false;
    const unauthStream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          unauthBodyConsumed = true;
          controller.enqueue(Buffer.from("should never be read"));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const unauthUploadRes = await app.fetch(
      new Request("http://localhost/v1/artefacts/upload", {
        method: "POST",
        headers: {
          "content-type": "multipart/form-data; boundary=---test",
        },
        body: unauthStream,
      }),
    );
    expect(unauthUploadRes.status).toBe(401);
    expect(unauthBodyConsumed).toBe(false);

    let forbiddenBodyConsumed = false;
    const forbiddenStream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          forbiddenBodyConsumed = true;
          controller.enqueue(Buffer.from("should never be read"));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const missingScopeUploadRes = await app.fetch(
      new Request("http://localhost/v1/artefacts/upload", {
        method: "POST",
        headers: {
          authorization: `Bearer ${readOnlyToken}`,
          "x-nech-workspace-id": wsAId,
          "content-type": "multipart/form-data; boundary=---test",
        },
        body: forbiddenStream,
      }),
    );
    expect(missingScopeUploadRes.status).toBe(403);
    expect(forbiddenBodyConsumed).toBe(false);

    const tooLargeHeaderRes = await app.fetch(
      new Request("http://localhost/v1/artefacts/upload", {
        method: "POST",
        headers: {
          authorization: `Bearer ${ownerJwt}`,
          "x-nech-workspace-id": wsAId,
          "content-type": "multipart/form-data; boundary=---big",
          "content-length": String(MAX_ARTEFACT_UPLOAD_BYTES + 1_000_000),
        },
        body: Buffer.from("small"),
      }),
    );
    expect(tooLargeHeaderRes.status).toBe(413);
    expect(await tooLargeHeaderRes.json()).toMatchObject({
      error: { code: "PAYLOAD_TOO_LARGE" },
    });

    const oversizeFile = new Uint8Array(MAX_ARTEFACT_UPLOAD_BYTES + 1);
    const oversizeForm = buildMultipartUpload(
      {
        conversationId: convMainId,
        idempotencyKey: `oversize-${randomUUID()}`,
      },
      { bytes: oversizeFile, name: "too-big.bin" },
    );
    const oversizeRes = await app.fetch(
      new Request("http://localhost/v1/artefacts/upload", {
        method: "POST",
        headers: {
          authorization: `Bearer ${ownerJwt}`,
          "x-nech-workspace-id": wsAId,
        },
        body: oversizeForm,
      }),
    );
    expect(oversizeRes.status).toBe(413);
    expect(await oversizeRes.json()).toMatchObject({
      error: { code: "PAYLOAD_TOO_LARGE" },
    });

    const emptyForm = buildMultipartUpload(
      {
        conversationId: convMainId,
        idempotencyKey: `empty-${randomUUID()}`,
      },
      { bytes: new Uint8Array(0), name: "empty.txt", type: "text/plain" },
    );
    const emptyRes = await app.fetch(
      new Request("http://localhost/v1/artefacts/upload", {
        method: "POST",
        headers: {
          authorization: `Bearer ${ownerJwt}`,
          "x-nech-workspace-id": wsAId,
        },
        body: emptyForm,
      }),
    );
    expect(emptyRes.status).toBe(400);

    const dupForm = buildMultipartUpload(
      {
        conversationId: convMainId,
        idempotencyKey: `dup-${randomUUID()}`,
        filename: "first.txt",
      },
      { bytes: Buffer.from("hello"), name: "first.txt", type: "text/plain" },
    );
    dupForm.append("filename", "second.txt");
    const dupRes = await app.fetch(
      new Request("http://localhost/v1/artefacts/upload", {
        method: "POST",
        headers: {
          authorization: `Bearer ${ownerJwt}`,
          "x-nech-workspace-id": wsAId,
        },
        body: dupForm,
      }),
    );
    expect(dupRes.status).toBe(400);

    for (const badName of [
      "../escape.txt",
      "line\r\nbreak.txt",
      "evil\u202Etxt",
    ]) {
      const badNameForm = buildMultipartUpload(
        {
          conversationId: convMainId,
          idempotencyKey: `bad-name-${randomUUID()}`,
          filename: badName,
        },
        { bytes: Buffer.from("hello"), name: "safe.txt", type: "text/plain" },
      );
      const badNameRes = await app.fetch(
        new Request("http://localhost/v1/artefacts/upload", {
          method: "POST",
          headers: {
            authorization: `Bearer ${ownerJwt}`,
            "x-nech-workspace-id": wsAId,
          },
          body: badNameForm,
        }),
      );
      expect(badNameRes.status).toBe(400);
    }

    const v1Bytes = Buffer.from("Quarterly report v1 — café résumé", "utf8");
    const v1Sha = computeSha256Hex(v1Bytes);
    const badShaForm = buildMultipartUpload(
      {
        conversationId: convMainId,
        idempotencyKey: `bad-sha-${randomUUID()}`,
        filename: "report.txt",
        expectedSha256: "0".repeat(64),
      },
      { bytes: v1Bytes, name: "report.txt", type: "text/plain" },
    );
    const badShaRes = await app.fetch(
      new Request("http://localhost/v1/artefacts/upload", {
        method: "POST",
        headers: {
          authorization: `Bearer ${ownerJwt}`,
          "x-nech-workspace-id": wsAId,
        },
        body: badShaForm,
      }),
    );
    expect(badShaRes.status).toBe(400);

    const archivedForm = buildMultipartUpload(
      {
        conversationId: convArchivedId,
        idempotencyKey: `arch-${randomUUID()}`,
        title: "Archived channel artefact",
      },
      { bytes: v1Bytes, name: "archived.txt", type: "text/plain" },
    );
    const archivedUploadRes = await app.fetch(
      new Request("http://localhost/v1/artefacts/upload", {
        method: "POST",
        headers: {
          authorization: `Bearer ${ownerJwt}`,
          "x-nech-workspace-id": wsAId,
        },
        body: archivedForm,
      }),
    );
    expect(archivedUploadRes.status).toBe(409);

    const v1IdemKey = `upload-v1-${randomUUID()}`;
    const v1UploadRes = await app.fetch(
      new Request("http://localhost/v1/artefacts/upload", {
        method: "POST",
        headers: {
          authorization: `Bearer ${writeOnlyToken}`,
          "x-nech-workspace-id": wsAId,
        },
        body: buildMultipartUpload(
          {
            conversationId: convMainId,
            idempotencyKey: v1IdemKey,
            title: "Q4 Release Report",
            filename: "Q4 café.txt",
            mimeType: "text/plain",
            expectedSha256: v1Sha,
          },
          { bytes: v1Bytes, name: "ignored.txt", type: "text/plain" },
        ),
      }),
    );
    expect(v1UploadRes.status).toBe(201);
    const v1Body: unknown = await v1UploadRes.json();
    if (
      !isRecord(v1Body) ||
      !isRecord(v1Body.artefact) ||
      !isRecord(v1Body.version) ||
      typeof v1Body.artefact.id !== "string" ||
      typeof v1Body.version.id !== "string"
    ) {
      throw new Error(
        "expected v1 upload response with artefact.id and version.id",
      );
    }
    const artefactId = v1Body.artefact.id;
    const v1VersionId = v1Body.version.id;
    expect(v1Body.replayed).toBe(false);
    expect(v1Body.version.versionNumber).toBe(1);
    expect(v1Body.version.sha256).toBe(v1Sha);
    expect(v1Body.version.scanStatus).toBe("pending");
    expect("storageObjectKey" in v1Body.version).toBe(false);

    const v1ReplayRes = await app.fetch(
      new Request("http://localhost/v1/artefacts/upload", {
        method: "POST",
        headers: {
          authorization: `Bearer ${writeOnlyToken}`,
          "x-nech-workspace-id": wsAId,
        },
        body: buildMultipartUpload(
          {
            conversationId: convMainId,
            idempotencyKey: v1IdemKey,
            title: "Q4 Release Report",
            filename: "Q4 café.txt",
            mimeType: "text/plain",
            expectedSha256: v1Sha,
          },
          { bytes: v1Bytes, name: "ignored.txt", type: "text/plain" },
        ),
      }),
    );
    expect(v1ReplayRes.status).toBe(200);
    const v1ReplayBody: unknown = await v1ReplayRes.json();
    expect(v1ReplayBody).toMatchObject({
      replayed: true,
      artefact: { id: artefactId },
      version: { id: v1VersionId },
    });

    const headRes = await app.fetch(
      new Request(`http://localhost/v1/artefacts/${artefactId}/download`, {
        method: "HEAD",
        headers: {
          authorization: `Bearer ${ownerJwt}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    expect(headRes.status).toBe(405);
    expect(headRes.headers.get("allow")).toBe("GET");

    const queryTokenRes = await app.fetch(
      new Request(
        `http://localhost/v1/artefacts/${artefactId}/download?token=${readOnlyToken}`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${ownerJwt}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(queryTokenRes.status).toBe(401);

    const mcpTokenDownloadRes = await app.fetch(
      new Request(`http://localhost/v1/artefacts/${artefactId}/download`, {
        method: "GET",
        headers: {
          authorization: `Bearer ${mcpAccessToken}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    expect(mcpTokenDownloadRes.status).toBe(401);

    const writeOnlyDownloadRes = await app.fetch(
      new Request(`http://localhost/v1/artefacts/${artefactId}/download`, {
        method: "GET",
        headers: {
          authorization: `Bearer ${writeOnlyToken}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    expect(writeOnlyDownloadRes.status).toBe(403);

    const outsiderDownloadRes = await app.fetch(
      new Request(`http://localhost/v1/artefacts/${artefactId}/download`, {
        method: "GET",
        headers: {
          authorization: `Bearer ${outsiderJwt}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    expect(outsiderDownloadRes.status).toBe(404);
    expect(await outsiderDownloadRes.json()).toMatchObject({
      error: { code: "ARTEFACT_UNAVAILABLE" },
    });

    const foreignDownloadRes = await app.fetch(
      new Request(`http://localhost/v1/artefacts/${artefactId}/download`, {
        method: "GET",
        headers: {
          authorization: `Bearer ${otherWsJwt}`,
          "x-nech-workspace-id": wsBId,
        },
      }),
    );
    expect(foreignDownloadRes.status).toBe(404);

    const pendingDownloadRes = await app.fetch(
      new Request(`http://localhost/v1/artefacts/${artefactId}/download`, {
        method: "GET",
        headers: {
          authorization: `Bearer ${readOnlyToken}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    expect(pendingDownloadRes.status).toBe(409);
    expect(await pendingDownloadRes.json()).toMatchObject({
      error: { code: "ARTEFACT_NOT_READY" },
    });

    const scannedV1 = await scanRuntime.runScanVersion({
      workspaceId: wsAId,
      artefactVersionId: v1VersionId,
    });
    expect(scannedV1.ok).toBe(true);
    if (!scannedV1.ok) return;
    expect(scannedV1.value.outcome).toBe("committed");
    expect(scannedV1.value.scanStatus).toBe("clean");

    const cleanDownloadRes = await app.fetch(
      new Request(`http://localhost/v1/artefacts/${artefactId}/download`, {
        method: "GET",
        headers: {
          authorization: `Bearer ${readOnlyToken}`,
          "x-nech-workspace-id": wsAId,
          range: "bytes=0-4",
          "if-none-match": '"ignored"',
        },
      }),
    );
    expect(cleanDownloadRes.status).toBe(200);
    expect(cleanDownloadRes.headers.get("content-type")).toBe("text/plain");
    expect(cleanDownloadRes.headers.get("content-length")).toBe(
      String(v1Bytes.byteLength),
    );
    expect(cleanDownloadRes.headers.get("content-disposition")).toContain(
      "attachment;",
    );
    expect(cleanDownloadRes.headers.get("content-disposition")).toContain(
      "filename*=UTF-8''",
    );
    expect(cleanDownloadRes.headers.get("accept-ranges")).toBe("none");
    expect(cleanDownloadRes.headers.get("x-content-type-options")).toBe(
      "nosniff",
    );
    expect(cleanDownloadRes.headers.get("cache-control")).toBe(
      "no-store, private",
    );
    expect(cleanDownloadRes.headers.get("content-security-policy")).toBe(
      "sandbox",
    );
    expect(cleanDownloadRes.headers.get("referrer-policy")).toBe("no-referrer");
    expect(cleanDownloadRes.headers.get("cross-origin-resource-policy")).toBe(
      "same-origin",
    );
    expect(cleanDownloadRes.headers.get("x-nech-sha256")).toBe(v1Sha);
    expect(cleanDownloadRes.headers.get("x-nech-artefact-version")).toBe("1");
    expect(Buffer.from(await cleanDownloadRes.arrayBuffer())).toEqual(v1Bytes);

    const v2UploadRes = await app.fetch(
      new Request("http://localhost/v1/artefacts/upload", {
        method: "POST",
        headers: {
          authorization: `Bearer ${memberJwt}`,
          "x-nech-workspace-id": wsAId,
        },
        body: buildMultipartUpload(
          {
            conversationId: convMainId,
            artefactId,
            idempotencyKey: `upload-v2-${randomUUID()}`,
            filename: "malware-v2.txt",
            mimeType: "text/plain",
          },
          { bytes: EICAR_BYTES, name: "malware-v2.txt", type: "text/plain" },
        ),
      }),
    );
    expect(v2UploadRes.status).toBe(201);
    const v2Body: unknown = await v2UploadRes.json();
    if (
      !isRecord(v2Body) ||
      !isRecord(v2Body.version) ||
      typeof v2Body.version.id !== "string"
    ) {
      throw new Error("expected v2 upload response with version.id");
    }
    const v2VersionId = v2Body.version.id;
    expect(v2Body.version.versionNumber).toBe(2);

    const noDowngradePendingRes = await app.fetch(
      new Request(`http://localhost/v1/artefacts/${artefactId}/download`, {
        method: "GET",
        headers: {
          authorization: `Bearer ${readOnlyToken}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    expect(noDowngradePendingRes.status).toBe(409);
    expect(await noDowngradePendingRes.json()).toMatchObject({
      error: { code: "ARTEFACT_NOT_READY" },
    });

    const explicitV1Res = await app.fetch(
      new Request(
        `http://localhost/v1/artefacts/${artefactId}/download?version=1`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${readOnlyToken}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(explicitV1Res.status).toBe(200);

    const scannedV2 = await scanRuntime.runScanVersion({
      workspaceId: wsAId,
      artefactVersionId: v2VersionId,
    });
    expect(scannedV2.ok).toBe(true);
    if (!scannedV2.ok) return;
    expect(scannedV2.value.outcome).toBe("committed");
    expect(scannedV2.value.scanStatus).toBe("quarantined");
    expect(scannedV2.value.purgedQuarantinedBlob).toBe(true);

    const quarantinedDownloadRes = await app.fetch(
      new Request(`http://localhost/v1/artefacts/${artefactId}/download`, {
        method: "GET",
        headers: {
          authorization: `Bearer ${readOnlyToken}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    expect(quarantinedDownloadRes.status).toBe(409);
    expect(await quarantinedDownloadRes.json()).toMatchObject({
      error: { code: "ARTEFACT_QUARANTINED" },
    });

    const [v1StorageMeta] = await admin<
      {
        readonly storage_bucket: string;
        readonly storage_object_key: string;
      }[]
    >`
      select storage_bucket, storage_object_key
      from public.artefact_versions
      where id = ${v1VersionId}::uuid`;
    expect(v1StorageMeta).toBeDefined();
    if (v1StorageMeta === undefined) return;
    await objectStore.deleteObject(
      v1StorageMeta.storage_bucket,
      v1StorageMeta.storage_object_key,
    );
    await objectStore.putObject({
      bucket: v1StorageMeta.storage_bucket,
      objectKey: v1StorageMeta.storage_object_key,
      bytes: Buffer.from("tampered-bytes-different-hash", "utf8"),
      contentType: "text/plain",
    });

    const corruptedDownloadRes = await app.fetch(
      new Request(
        `http://localhost/v1/artefacts/${artefactId}/download?version=1`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${readOnlyToken}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(corruptedDownloadRes.status).toBe(503);
    expect(await corruptedDownloadRes.json()).toMatchObject({
      error: { code: "STORAGE_UNAVAILABLE" },
    });

    await objectStore.deleteObject(
      v1StorageMeta.storage_bucket,
      v1StorageMeta.storage_object_key,
    );
    await objectStore.putObject({
      bucket: v1StorageMeta.storage_bucket,
      objectKey: v1StorageMeta.storage_object_key,
      bytes: v1Bytes,
      contentType: "text/plain",
    });

    const revocableBefore = await app.fetch(
      new Request(
        `http://localhost/v1/artefacts/${artefactId}/download?version=1`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${revocableToken}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(revocableBefore.status).toBe(200);

    await admin`
      update private.credentials
         set revoked_at = now()
       where token_hash = ${hashBearerToken(revocableToken)}`;
    const revocableAfter = await app.fetch(
      new Request(
        `http://localhost/v1/artefacts/${artefactId}/download?version=1`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${revocableToken}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(revocableAfter.status).toBe(401);

    const adminRevokeRes = await app.fetch(
      new Request("http://localhost/v1/artefacts/admin-revoke", {
        method: "POST",
        headers: {
          authorization: `Bearer ${nonMemberAdminJwt}`,
          "x-nech-workspace-id": wsAId,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          artefactId,
          reason: "Instant admin revocation",
        }),
      }),
    );
    expect(adminRevokeRes.status).toBe(200);

    const revokedDownloadRes = await app.fetch(
      new Request(
        `http://localhost/v1/artefacts/${artefactId}/download?version=1`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${readOnlyToken}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(revokedDownloadRes.status).toBe(409);
    expect(await revokedDownloadRes.json()).toMatchObject({
      error: { code: "ARTEFACT_REVOKED" },
    });

    const downloadedAudits = await admin<{ readonly count: string }[]>`
      select count(*)::text as count
      from public.audit_events
      where workspace_id = ${wsAId}::uuid
        and entity_id = ${v1VersionId}::uuid
        and event_type = 'artefact.downloaded'`;
    expect(Number(downloadedAudits[0]?.count ?? "0")).toBeGreaterThanOrEqual(2);

    const unknownQuerySentinel = "sb_secret_unknown_query_sentinel_999";
    const unknownQueryRes = await app.fetch(
      new Request(
        `http://localhost/v1/artefacts/${artefactId}/download?${unknownQuerySentinel}=1`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${readOnlyToken}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(unknownQueryRes.status).toBe(400);
    expect(await unknownQueryRes.text()).not.toContain(unknownQuerySentinel);

    const unknownFieldSentinel = "sb_secret_unknown_field_sentinel_888";
    const unknownFieldForm = buildMultipartUpload(
      {
        conversationId: convMainId,
        idempotencyKey: `unk-field-${randomUUID()}`,
        title: "Unknown field check",
        [unknownFieldSentinel]: "value",
      },
      { bytes: Buffer.from("hello"), name: "hello.txt", type: "text/plain" },
    );
    const unknownFieldRes = await app.fetch(
      new Request("http://localhost/v1/artefacts/upload", {
        method: "POST",
        headers: {
          authorization: `Bearer ${ownerJwt}`,
          "x-nech-workspace-id": wsAId,
        },
        body: unknownFieldForm,
      }),
    );
    expect(unknownFieldRes.status).toBe(400);
    expect(await unknownFieldRes.text()).not.toContain(unknownFieldSentinel);

    const oversizeJsonRes = await app.fetch(
      new Request("http://localhost/v1/artefacts", {
        method: "POST",
        headers: {
          authorization: `Bearer ${ownerJwt}`,
          "x-nech-workspace-id": wsAId,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          conversationId: convMainId,
          title: "Oversize JSON base64",
          filename: "big.bin",
          encoding: "base64",
          content: "A".repeat(2_200_000),
          idempotencyKey: `oversize-json-${randomUUID()}`,
        }),
      }),
    );
    expect(oversizeJsonRes.status).toBe(413);
    expect(await oversizeJsonRes.json()).toMatchObject({
      error: { code: "PAYLOAD_TOO_LARGE" },
    });

    const oversizeBase64Res = await app.fetch(
      new Request("http://localhost/v1/artefacts", {
        method: "POST",
        headers: {
          authorization: `Bearer ${ownerJwt}`,
          "x-nech-workspace-id": wsAId,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          conversationId: convMainId,
          title: "Oversize base64",
          filename: "huge-b64.bin",
          encoding: "base64",
          content: Buffer.alloc(8 * 1024 * 1024, 0x42).toString("base64"),
          idempotencyKey: `oversize-b64-${randomUUID()}`,
        }),
      }),
    );
    expect(oversizeBase64Res.status).toBe(413);
    expect(await oversizeBase64Res.json()).toMatchObject({
      error: { code: "PAYLOAD_TOO_LARGE" },
    });

    const openApiRes = await app.fetch(
      new Request("http://localhost/openapi.json"),
    );
    expect(openApiRes.status).toBe(200);
    const openApi: unknown = await openApiRes.json();
    expect(openApi).toMatchObject({
      paths: {
        "/v1/artefacts": {
          post: {
            responses: {
              "413": { description: expect.any(String) },
            },
          },
        },
        "/v1/artefacts/upload": {
          post: {
            requestBody: {
              content: {
                "multipart/form-data": {
                  schema: {
                    properties: {
                      idempotencyKey: { maxLength: 256 },
                      title: { maxLength: 200 },
                      description: { minLength: 1 },
                      expectedSha256: { pattern: "^[0-9a-fA-F]{64}$" },
                    },
                  },
                },
              },
            },
          },
        },
        "/v1/artefacts/{artefactId}/download": {
          get: {
            parameters: expect.arrayContaining([
              expect.objectContaining({
                name: "version",
                schema: expect.objectContaining({ maximum: 2_147_483_647 }),
              }),
            ]),
          },
        },
      },
    });
  });

  test("[control:b12-doors-parity] verifies 64 KiB multibyte UTF-8 preview truncation, HTML/PNG preview refusal, strict base64 rejection, and MCP SDK tool listing/exclusion", async () => {
    const longText = `${"a".repeat(MAX_ARTEFACT_PREVIEW_BYTES - 2)}ééextra-tail`;
    const pubTextRes = await app.fetch(
      new Request("http://localhost/v1/artefacts", {
        method: "POST",
        headers: {
          authorization: `Bearer ${ownerJwt}`,
          "x-nech-workspace-id": wsAId,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          conversationId: convMainId,
          title: "Large UTF-8 preview",
          filename: "notes.txt",
          mimeType: "text/plain",
          encoding: "utf8",
          content: longText,
          idempotencyKey: `pub-utf8-${randomUUID()}`,
        }),
      }),
    );
    expect(pubTextRes.status).toBe(201);
    const pubTextBody: unknown = await pubTextRes.json();
    if (
      !isRecord(pubTextBody) ||
      !isRecord(pubTextBody.artefact) ||
      !isRecord(pubTextBody.version) ||
      typeof pubTextBody.artefact.id !== "string" ||
      typeof pubTextBody.version.id !== "string"
    ) {
      expect(false).toBe(true);
      return;
    }
    const textArtId = pubTextBody.artefact.id;
    const textVerId = pubTextBody.version.id;

    const scanText = await scanRuntime.runScanVersion({
      workspaceId: wsAId,
      artefactVersionId: textVerId,
    });
    expect(scanText.ok).toBe(true);

    const previewRes = await app.fetch(
      new Request(
        `http://localhost/v1/artefacts/detail?artefactId=${textArtId}&includeContent=true`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${ownerJwt}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(previewRes.status).toBe(200);
    const previewBody: unknown = await previewRes.json();
    if (!isRecord(previewBody) || typeof previewBody.content !== "string") {
      throw new Error("expected clean text preview with string content");
    }
    expect(previewBody.contentEncoding).toBe("utf8");
    expect(previewBody.contentTruncated).toBe(true);
    expect(previewBody.previewUnavailableReason).toBeNull();
    expect(Buffer.byteLength(previewBody.content, "utf8")).toBeLessThanOrEqual(
      MAX_ARTEFACT_PREVIEW_BYTES,
    );
    expect(previewBody.content.endsWith("\uFFFD")).toBe(false);

    const pubHtmlRes = await app.fetch(
      new Request("http://localhost/v1/artefacts", {
        method: "POST",
        headers: {
          authorization: `Bearer ${ownerJwt}`,
          "x-nech-workspace-id": wsAId,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          conversationId: convMainId,
          title: "HTML document",
          filename: "page.html",
          mimeType: "text/html",
          encoding: "utf8",
          content:
            "<!doctype html><html><body><script>alert(1)</script></body></html>",
          idempotencyKey: `pub-html-${randomUUID()}`,
        }),
      }),
    );
    expect(pubHtmlRes.status).toBe(201);
    const pubHtmlBody: unknown = await pubHtmlRes.json();
    if (
      !isRecord(pubHtmlBody) ||
      !isRecord(pubHtmlBody.artefact) ||
      !isRecord(pubHtmlBody.version) ||
      typeof pubHtmlBody.artefact.id !== "string" ||
      typeof pubHtmlBody.version.id !== "string"
    ) {
      expect(false).toBe(true);
      return;
    }
    await scanRuntime.runScanVersion({
      workspaceId: wsAId,
      artefactVersionId: pubHtmlBody.version.id,
    });
    const htmlPreviewRes = await app.fetch(
      new Request(
        `http://localhost/v1/artefacts/detail?artefactId=${pubHtmlBody.artefact.id}&includeContent=true`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${ownerJwt}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(htmlPreviewRes.status).toBe(200);
    expect(await htmlPreviewRes.json()).toMatchObject({
      content: null,
      contentEncoding: null,
      contentTruncated: false,
      previewUnavailableReason: "unsupported_mime",
    });

    const pubPngRes = await app.fetch(
      new Request("http://localhost/v1/artefacts", {
        method: "POST",
        headers: {
          authorization: `Bearer ${ownerJwt}`,
          "x-nech-workspace-id": wsAId,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          conversationId: convMainId,
          title: "PNG asset",
          filename: "pixel.png",
          mimeType: "image/png",
          encoding: "base64",
          content: MINIMAL_PNG_BYTES.toString("base64"),
          idempotencyKey: `pub-png-${randomUUID()}`,
        }),
      }),
    );
    expect(pubPngRes.status).toBe(201);
    const pubPngBody: unknown = await pubPngRes.json();
    if (
      !isRecord(pubPngBody) ||
      !isRecord(pubPngBody.artefact) ||
      !isRecord(pubPngBody.version) ||
      typeof pubPngBody.artefact.id !== "string" ||
      typeof pubPngBody.version.id !== "string"
    ) {
      expect(false).toBe(true);
      return;
    }
    await scanRuntime.runScanVersion({
      workspaceId: wsAId,
      artefactVersionId: pubPngBody.version.id,
    });
    const pngPreviewRes = await app.fetch(
      new Request(
        `http://localhost/v1/artefacts/detail?artefactId=${pubPngBody.artefact.id}&includeContent=true`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${ownerJwt}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(pngPreviewRes.status).toBe(200);
    expect(await pngPreviewRes.json()).toMatchObject({
      content: null,
      previewUnavailableReason: "unsupported_mime",
    });

    const nonCanonicalB64Res = await app.fetch(
      new Request("http://localhost/v1/artefacts", {
        method: "POST",
        headers: {
          authorization: `Bearer ${ownerJwt}`,
          "x-nech-workspace-id": wsAId,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          conversationId: convMainId,
          filename: "bad.bin",
          encoding: "base64",
          content: "SGVsbG8",
          idempotencyKey: `bad-b64-${randomUUID()}`,
        }),
      }),
    );
    expect(nonCanonicalB64Res.status).toBe(400);

    const mcpClient = new Client({
      name: "b12-mcp-owner-client",
      version: "0.1.0",
    });
    const mcpTransport = new StreamableHTTPClientTransport(
      new URL("http://localhost/mcp"),
      {
        requestInit: {
          headers: {
            authorization: `Bearer ${ownerJwt}`,
            "x-nech-workspace-id": wsAId,
          },
        },
        fetch: async (input, init) =>
          app.fetch(new Request(String(input), init)),
      },
    );
    await mcpClient.connect(mcpTransport);
    try {
      const listed = await mcpClient.listTools();
      const names = listed.tools.map((tool) => tool.name);
      expect(names).toContain("publish_artefact");
      expect(names).toContain("list_artefacts");
      expect(names).toContain("get_artefact");
      expect(names).toContain("revoke_artefact");
      expect(names).not.toContain("artefacts_admin_revoke");

      const listCall = await mcpClient.callTool({
        name: "list_artefacts",
        arguments: { conversationId: convMainId },
      });
      expect(listCall.isError).not.toBe(true);
      expect(listCall.structuredContent).toMatchObject({
        hasMore: false,
      });
    } finally {
      await mcpClient.close();
    }

    const preB11Client = new Client({
      name: "b12-mcp-preb11-client",
      version: "0.1.0",
    });
    const preB11Transport = new StreamableHTTPClientTransport(
      new URL("http://localhost/mcp"),
      {
        requestInit: {
          headers: {
            authorization: `Bearer ${preB11Token}`,
            "x-nech-workspace-id": wsAId,
          },
        },
        fetch: async (input, init) =>
          app.fetch(new Request(String(input), init)),
      },
    );
    await preB11Client.connect(preB11Transport);
    try {
      const listed = await preB11Client.listTools();
      const names = listed.tools.map((tool) => tool.name);
      expect(names).not.toContain("publish_artefact");
      expect(names).not.toContain("list_artefacts");
      expect(names).not.toContain("get_artefact");
      expect(names).not.toContain("revoke_artefact");
    } finally {
      await preB11Client.close();
    }
  });
});
