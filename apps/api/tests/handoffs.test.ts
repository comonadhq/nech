import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { computeSha256Hex, hashBearerToken } from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  type RlsDb,
} from "@nech/db";
import {
  ARTEFACT_BUCKET,
  HANDOFF_SCHEMA_VERSION,
  readDeterministicZip,
} from "@nech/domain";
import {
  createProcessRuntime,
  createRlsProcessLayer,
  createSupabaseArtefactObjectStore,
  isRecord,
  resolveSupabaseStorageConfigFromEnv,
  type HandoffExportNotification,
  type NechProcessRuntime,
} from "@nech/runtime";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import postgres from "postgres";
import {
  createConfiguredArtefactScanRuntime,
  createConfiguredHandoffExportRuntime,
  type ArtefactScanProcessRuntime,
  type HandoffExportProcessRuntime,
} from "../../worker/src";
import { readLocalSupabaseStorageEnv } from "../../../packages/db/tests/test-env";
import { noticeQueue } from "../../../packages/runtime/tests/notices";
import { createApiApp, createJoseJwtVerifier } from "../src";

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

describe("apps/api B13 Handoffs 13 doors, message artefact_ref attachments, and requester-scoped ZIP downloads", () => {
  const admin = postgres(ADMIN_URL, {
    max: 4,
    prepare: false,
    onnotice: () => {},
  });
  const wsId = randomUUID();
  const ownerUserId = randomUUID();
  const recipientUserId = randomUUID();
  const bystanderUserId = randomUUID();
  const ownerPartId = randomUUID();
  const recipientPartId = randomUUID();
  const bystanderPartId = randomUUID();
  const noArtAgentPartId = randomUUID();
  const noArtConnId = randomUUID();
  const noArtCredId = randomUUID();
  const noArtToken = `nech_pat_b13_noart_${randomBytes(16).toString("hex")}`;
  const publicConvId = randomUUID();
  const privateConvId = randomUUID();

  let runtimeDb: RlsDb;
  let runtime: NechProcessRuntime;
  let app: ReturnType<typeof createApiApp>;
  let exportWorker: {
    readonly runtime: HandoffExportProcessRuntime;
    readonly close: () => Promise<void>;
  };
  let scanWorker: {
    readonly runtime: ArtefactScanProcessRuntime;
    readonly close: () => Promise<void>;
  };
  let ownerJwt = "";
  let recipientJwt = "";
  let bystanderJwt = "";
  const exportNotices = noticeQueue<HandoffExportNotification>();

  beforeAll(async () => {
    const storageEnv = readLocalSupabaseStorageEnv();
    const storageConfig = resolveSupabaseStorageConfigFromEnv({
      NECH_STORAGE_URL: storageEnv.url,
      NECH_STORAGE_SERVICE_KEY: storageEnv.serviceRoleKey,
      NECH_EGRESS_ALLOW_LOOPBACK: "true",
    });
    if (!storageConfig.ok) throw new Error(storageConfig.error.reason);
    const objectStore = createSupabaseArtefactObjectStore(storageConfig.value);
    const ensured = await objectStore.ensurePrivateBucket(ARTEFACT_BUCKET);
    if (!ensured.ok) throw new Error("failed to ensure private bucket");

    const { publicKey, privateKey } = await generateKeyPair("ES256");
    const jwk = await exportJWK(publicKey);
    jwk.kid = "b13-api-es256";
    const signJwt = (sub: string) =>
      new SignJWT({ role: "authenticated" })
        .setProtectedHeader({ alg: "ES256", kid: "b13-api-es256" })
        .setSubject(sub)
        .setIssuer(TEST_ISSUER)
        .setAudience(TEST_AUDIENCE)
        .setExpirationTime("1h")
        .sign(privateKey);

    ownerJwt = await signJwt(ownerUserId);
    recipientJwt = await signJwt(recipientUserId);
    bystanderJwt = await signJwt(bystanderUserId);

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsId}::uuid, ${`b13-api-${wsId.slice(0, 8)}`}, 'B13 API WS')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${ownerPartId}::uuid, ${wsId}::uuid, 'human', 'owner', ${ownerUserId}::uuid, 'Alice'),
      (${recipientPartId}::uuid, ${wsId}::uuid, 'human', 'member', ${recipientUserId}::uuid, 'Bob'),
      (${bystanderPartId}::uuid, ${wsId}::uuid, 'human', 'member', ${bystanderUserId}::uuid, 'Carol'),
      (${noArtAgentPartId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'NoArt Agent')`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values
      (${noArtConnId}::uuid, ${wsId}::uuid, ${noArtAgentPartId}::uuid, 'mcp', 'chatgpt')`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values
      (${noArtCredId}::uuid, ${wsId}::uuid, ${noArtAgentPartId}::uuid, ${noArtConnId}::uuid, 'machine', ${hashBearerToken(noArtToken)}, array['messages:send', 'messages:read'])`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${publicConvId}::uuid, ${wsId}::uuid, 'public_channel'),
      (${privateConvId}::uuid, ${wsId}::uuid, 'private_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values
      (${publicConvId}::uuid, ${wsId}::uuid, 'general', 'General', 'Public'),
      (${privateConvId}::uuid, ${wsId}::uuid, 'secret-ops', 'Secret Ops', 'Private')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsId}::uuid, ${publicConvId}::uuid, ${ownerPartId}::uuid, 'owner'),
      (${wsId}::uuid, ${publicConvId}::uuid, ${recipientPartId}::uuid, 'member'),
      (${wsId}::uuid, ${publicConvId}::uuid, ${bystanderPartId}::uuid, 'member'),
      (${wsId}::uuid, ${publicConvId}::uuid, ${noArtAgentPartId}::uuid, 'member'),
      (${wsId}::uuid, ${privateConvId}::uuid, ${ownerPartId}::uuid, 'owner'),
      (${wsId}::uuid, ${privateConvId}::uuid, ${recipientPartId}::uuid, 'member')`;

    runtimeDb = createRlsDb({ connectionString: RUNTIME_URL, max: 6 });
    runtime = createProcessRuntime(
      createRlsProcessLayer(runtimeDb, { artefactObjectStore: objectStore }),
      {
        handoffExportNotifier: async (n) => exportNotices.push(n),
      },
    );
    app = createApiApp({
      runtime,
      lookupStore: createPgCredentialLookupStore(runtimeDb),
      jwtVerifier: createJoseJwtVerifier({
        mode: "jwks",
        jwks: { keys: [jwk] },
        issuer: TEST_ISSUER,
        audience: TEST_AUDIENCE,
      }),
    });
    exportWorker = createConfiguredHandoffExportRuntime({
      NECH_AV_LOCAL_ONLY: "1",
      WORKER_DATABASE_URL: WORKER_RUNTIME_URL,
      NECH_STORAGE_URL: storageEnv.url,
      NECH_STORAGE_SERVICE_KEY: storageEnv.serviceRoleKey,
      NECH_EGRESS_ALLOW_LOOPBACK: "true",
    });
    scanWorker = createConfiguredArtefactScanRuntime({
      NECH_AV_LOCAL_ONLY: "1",
      WORKER_DATABASE_URL: WORKER_RUNTIME_URL,
      NECH_STORAGE_URL: storageEnv.url,
      NECH_STORAGE_SERVICE_KEY: storageEnv.serviceRoleKey,
      NECH_EGRESS_ALLOW_LOOPBACK: "true",
    });
  });

  afterAll(async () => {
    await exportWorker.close();
    await scanWorker.close();
    await runtime.dispose();
    await runtimeDb.close();
    await admin.end({ timeout: 5 });
  });

  function authHeaders(token: string): Record<string, string> {
    return {
      authorization: `Bearer ${token}`,
      "x-nech-workspace-id": wsId,
      "content-type": "application/json",
    };
  }

  test("[control:b13-feed-cards-api] attaches clean artefacts to messages, preserves artefact_ref blocks across edits, rejects forged ref blocks and missing artefacts:read scope", async () => {
    const pubRes = await app.fetch(
      new Request("http://localhost/v1/artefacts", {
        method: "POST",
        headers: authHeaders(ownerJwt),
        body: JSON.stringify({
          conversationId: publicConvId,
          title: "Runbook",
          filename: "runbook.md",
          mimeType: "text/markdown",
          encoding: "utf8",
          content: "# Runbook\nStep 1: Verify canary\n",
          idempotencyKey: `art-attach-${randomUUID()}`,
        }),
      }),
    );
    expect(pubRes.status).toBe(201);
    const pubBody: unknown = await pubRes.json();
    expect(isRecord(pubBody) && isRecord(pubBody.version)).toBe(true);
    if (!isRecord(pubBody) || !isRecord(pubBody.version)) return;
    const versionId = String(pubBody.version.id);

    const pendingAttach = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: authHeaders(ownerJwt),
        body: JSON.stringify({
          conversationId: publicConvId,
          idempotencyKey: `pending-att-${randomUUID()}`,
          blocks: [{ type: "text", text: "Trying pending artefact" }],
          artefactVersionIds: [versionId],
        }),
      }),
    );
    expect(pendingAttach.status).toBe(404);

    const scanRes = await scanWorker.runtime.runScanVersion({
      workspaceId: wsId,
      artefactVersionId: versionId,
    });
    expect(
      scanRes.ok &&
        scanRes.value.outcome === "committed" &&
        scanRes.value.scanStatus === "clean",
    ).toBe(true);

    const noScopeAttach = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: authHeaders(noArtToken),
        body: JSON.stringify({
          conversationId: publicConvId,
          idempotencyKey: `noscope-att-${randomUUID()}`,
          blocks: [{ type: "text", text: "Missing artefacts:read" }],
          artefactVersionIds: [versionId],
        }),
      }),
    );
    expect(noScopeAttach.status).toBe(403);

    const forgedBlock = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: authHeaders(ownerJwt),
        body: JSON.stringify({
          conversationId: publicConvId,
          idempotencyKey: `forged-blk-${randomUUID()}`,
          blocks: [
            {
              type: "artefact_ref",
              artefactId: randomUUID(),
              versionId,
              versionNumber: 1,
              filename: "fake.txt",
              detectedMimeType: "text/plain",
              sizeBytes: 1,
              sha256: "a".repeat(64),
            },
          ],
        }),
      }),
    );
    expect(forgedBlock.status).toBe(400);

    const sentRes = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: authHeaders(ownerJwt),
        body: JSON.stringify({
          conversationId: publicConvId,
          idempotencyKey: `clean-att-${randomUUID()}`,
          blocks: [{ type: "text", text: "Runbook attached" }],
          artefactVersionIds: [versionId],
        }),
      }),
    );
    expect(sentRes.status).toBe(201);
    const sentBody: unknown = await sentRes.json();
    if (!isRecord(sentBody) || typeof sentBody.id !== "string") return;

    const editRes = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "PATCH",
        headers: authHeaders(ownerJwt),
        body: JSON.stringify({
          conversationId: publicConvId,
          messageId: sentBody.id,
          blocks: [{ type: "text", text: "Runbook attached (edited)" }],
        }),
      }),
    );
    expect(editRes.status).toBe(200);
    const editBody: unknown = await editRes.json();
    expect(isRecord(editBody) && Array.isArray(editBody.blocks)).toBe(true);
    if (!isRecord(editBody) || !Array.isArray(editBody.blocks)) return;
    expect(editBody.blocks).toHaveLength(2);
    expect(editBody.blocks[1]).toMatchObject({
      type: "artefact_ref",
      versionId,
      filename: "runbook.md",
    });
  });

  test("[control:b13-doors-parity] runs full Handoff REST lifecycle, deterministic requester-scoped ZIP export -> scan -> download, and blocks bystander from restricted ZIP artefact", async () => {
    const privPub = await app.fetch(
      new Request("http://localhost/v1/artefacts", {
        method: "POST",
        headers: authHeaders(ownerJwt),
        body: JSON.stringify({
          conversationId: privateConvId,
          title: "Private Secret Keys Checklist",
          filename: "ops-checklist.txt",
          mimeType: "text/plain",
          encoding: "utf8",
          content: "CONFIDENTIAL OPS CHECKLIST CONTENT",
          idempotencyKey: `priv-art-${randomUUID()}`,
        }),
      }),
    );
    expect(privPub.status).toBe(201);
    const privPubBody: unknown = await privPub.json();
    if (
      !isRecord(privPubBody) ||
      !isRecord(privPubBody.artefact) ||
      !isRecord(privPubBody.version)
    ) {
      return;
    }
    const privArtId = String(privPubBody.artefact.id);
    const privVerId = String(privPubBody.version.id);
    const scanPriv = await scanWorker.runtime.runScanVersion({
      workspaceId: wsId,
      artefactVersionId: privVerId,
    });
    expect(
      scanPriv.ok &&
        scanPriv.value.outcome === "committed" &&
        scanPriv.value.scanStatus === "clean",
    ).toBe(true);

    const createRes = await app.fetch(
      new Request("http://localhost/v1/handoffs", {
        method: "POST",
        headers: authHeaders(ownerJwt),
        body: JSON.stringify({
          conversationId: publicConvId,
          recipientParticipantId: recipientPartId,
          title: "Ops Cutover Package",
          objective: "Complete production cutover safely",
          summary: "Contains private ops checklist for Bob",
          expectedResult: "Cutover report returned",
          items: [
            {
              itemKind: "artefact_version",
              sourceConversationId: privateConvId,
              artefactId: privArtId,
              artefactVersionId: privVerId,
              note: "Private checklist",
            },
          ],
          idempotencyKey: `ho-api-${randomUUID()}`,
        }),
      }),
    );
    expect(createRes.status).toBe(201);
    const createBody: unknown = await createRes.json();
    if (!isRecord(createBody) || !isRecord(createBody.handoff)) return;
    const handoffId = String(createBody.handoff.id);

    const acceptRes = await app.fetch(
      new Request("http://localhost/v1/handoffs/accept", {
        method: "POST",
        headers: authHeaders(recipientJwt),
        body: JSON.stringify({
          handoffId,
          note: "Accepted",
          idempotencyKey: `ho-acc-${randomUUID()}`,
        }),
      }),
    );
    expect(acceptRes.status).toBe(200);

    const returnRes = await app.fetch(
      new Request("http://localhost/v1/handoffs/return-result", {
        method: "POST",
        headers: authHeaders(recipientJwt),
        body: JSON.stringify({
          handoffId,
          resultSummary: "Cutover succeeded with 0 errors",
          idempotencyKey: `ho-ret-${randomUUID()}`,
        }),
      }),
    );
    expect(returnRes.status).toBe(200);

    const completeRes = await app.fetch(
      new Request("http://localhost/v1/handoffs/complete", {
        method: "POST",
        headers: authHeaders(ownerJwt),
        body: JSON.stringify({
          handoffId,
          idempotencyKey: `ho-comp-${randomUUID()}`,
        }),
      }),
    );
    expect(completeRes.status).toBe(200);

    const exportRes = await app.fetch(
      new Request("http://localhost/v1/handoffs/export", {
        method: "POST",
        headers: authHeaders(recipientJwt),
        body: JSON.stringify({
          handoffId,
          idempotencyKey: `ho-exp-${randomUUID()}`,
        }),
      }),
    );
    expect(exportRes.status).toBe(201);
    const exportBody: unknown = await exportRes.json();
    if (!isRecord(exportBody) || !isRecord(exportBody.export))
      throw new Error("the export has no record");
    const exportId = String(exportBody.export.id);
    expect<unknown>(await exportNotices.next()).toMatchObject({
      workspaceId: wsId,
      handoffExportId: exportId,
    });

    const jobRes = await exportWorker.runtime.runExportZip({
      workspaceId: wsId,
      handoffExportId: exportId,
    });
    expect(jobRes.ok).toBe(true);
    if (!jobRes.ok) return;
    expect(jobRes.value.outcome).toBe("ready");
    const zipArtId = jobRes.value.artefactId;
    const zipVerId = jobRes.value.artefactVersionId;
    expect(zipArtId).not.toBeNull();
    expect(zipVerId).not.toBeNull();
    if (zipArtId === null || zipVerId === null) return;

    const preScanDownload = await app.fetch(
      new Request(`http://localhost/v1/artefacts/${zipArtId}/download`, {
        method: "GET",
        headers: {
          authorization: `Bearer ${recipientJwt}`,
          "x-nech-workspace-id": wsId,
        },
      }),
    );
    expect(preScanDownload.status).toBe(409);

    const scanZip = await scanWorker.runtime.runScanVersion({
      workspaceId: wsId,
      artefactVersionId: zipVerId,
    });
    expect(
      scanZip.ok &&
        scanZip.value.outcome === "committed" &&
        scanZip.value.scanStatus === "clean",
    ).toBe(true);

    const bystanderDownload = await app.fetch(
      new Request(`http://localhost/v1/artefacts/${zipArtId}/download`, {
        method: "GET",
        headers: {
          authorization: `Bearer ${bystanderJwt}`,
          "x-nech-workspace-id": wsId,
        },
      }),
    );
    expect(bystanderDownload.status).toBe(404);

    const bystanderMeta = await app.fetch(
      new Request(
        `http://localhost/v1/artefacts/detail?artefactId=${zipArtId}`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${bystanderJwt}`,
            "x-nech-workspace-id": wsId,
          },
        },
      ),
    );
    expect(bystanderMeta.status).toBe(404);

    const requesterDownload = await app.fetch(
      new Request(`http://localhost/v1/artefacts/${zipArtId}/download`, {
        method: "GET",
        headers: {
          authorization: `Bearer ${recipientJwt}`,
          "x-nech-workspace-id": wsId,
        },
      }),
    );
    expect(requesterDownload.status).toBe(200);
    expect(requesterDownload.headers.get("content-disposition")).toContain(
      "attachment",
    );
    expect(requesterDownload.headers.get("x-content-type-options")).toBe(
      "nosniff",
    );
    expect(requesterDownload.headers.get("cache-control")).toBe(
      "no-store, private",
    );

    const zipBytes = new Uint8Array(await requesterDownload.arrayBuffer());
    const getExportRes = await app.fetch(
      new Request(
        `http://localhost/v1/handoffs/export?handoffId=${handoffId}&exportId=${exportId}`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${recipientJwt}`,
            "x-nech-workspace-id": wsId,
          },
        },
      ),
    );
    expect(getExportRes.status).toBe(200);
    const getExportBody: unknown = await getExportRes.json();
    if (!isRecord(getExportBody) || !isRecord(getExportBody.export)) return;
    expect(computeSha256Hex(zipBytes)).toBe(
      String(getExportBody.export.archiveSha256),
    );

    const entries = readDeterministicZip(zipBytes);
    expect(entries.ok).toBe(true);
    if (!entries.ok) return;
    const manifestEntry = entries.value.find((e) => e.path === "manifest.json");
    const opsEntry = entries.value.find(
      (e) => e.path === "files/01_ops-checklist.txt",
    );
    expect(manifestEntry).toBeDefined();
    expect(opsEntry).toBeDefined();
    if (manifestEntry !== undefined) {
      expect(Buffer.from(manifestEntry.bytes).toString("utf8")).toContain(
        HANDOFF_SCHEMA_VERSION,
      );
    }
    if (opsEntry !== undefined) {
      expect(Buffer.from(opsEntry.bytes).toString("utf8")).toBe(
        "CONFIDENTIAL OPS CHECKLIST CONTENT",
      );
    }
  });
});
