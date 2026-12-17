import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authenticateHumanJwt,
  computeSha256Hex,
  generateArtefactId,
  generateArtefactVersionId,
  parseConversationId,
  parseIdempotencyKey,
  parseParticipantId,
  parseWorkspaceId,
  type HumanPrincipal,
} from "@nech/auth";
import {
  appendMessage,
  createHandoff,
  createPgCredentialLookupStore,
  createRlsDb,
  getHandoffExport,
  publishArtefactVersion,
  requestHandoffExport,
  type RlsDb,
} from "@nech/db";
import {
  ARTEFACT_BUCKET,
  HANDOFF_SCHEMA_VERSION,
  MAX_ARTEFACT_STORAGE_BYTES,
  buildArtefactStorageObjectKey,
  readDeterministicZip,
} from "@nech/domain";
import {
  createSupabaseArtefactObjectStore,
  resolveSupabaseStorageConfigFromEnv,
} from "@nech/runtime";
import postgres from "postgres";
import {
  createTestHumanJwtVerifier,
  readLocalSupabaseStorageEnv,
  signHumanTestJwt,
} from "../../../packages/db/tests/test-env";
import {
  HANDOFF_EXPORT_TASK_MAX_DURATION_SECONDS,
  createConfiguredArtefactScanRuntime,
  createConfiguredHandoffExportRuntime,
  exportHandoffZipTask,
  sweepHandoffExportsTask,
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

function must<T>(
  result:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: string },
): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

describe("apps/worker B13 secret-free handoff ZIP export worker and sweep", () => {
  const admin = postgres(ADMIN_URL, {
    max: 4,
    prepare: false,
    onnotice: () => {},
  });
  const wsId = must(parseWorkspaceId(randomUUID()));
  const convId = must(parseConversationId(randomUUID()));
  const senderUserId = randomUUID();
  const recipientUserId = randomUUID();
  const senderPartId = must(parseParticipantId(randomUUID()));
  const recipientPartId = must(parseParticipantId(randomUUID()));
  const jwtVerifier = createTestHumanJwtVerifier();

  let apiDb: RlsDb;
  let sender: HumanPrincipal;
  let recipient: HumanPrincipal;
  let storageUrl = "";
  let storageServiceKey = "";
  let objectStore: ReturnType<typeof createSupabaseArtefactObjectStore>;
  const uploadedKeys: string[] = [];

  beforeAll(async () => {
    const storageEnv = readLocalSupabaseStorageEnv();
    storageUrl = storageEnv.url;
    storageServiceKey = storageEnv.serviceRoleKey;
    const cfg = resolveSupabaseStorageConfigFromEnv({
      NECH_STORAGE_URL: storageUrl,
      NECH_STORAGE_SERVICE_KEY: storageServiceKey,
      NECH_EGRESS_ALLOW_LOOPBACK: "true",
    });
    if (!cfg.ok) throw new Error(cfg.error.reason);
    objectStore = createSupabaseArtefactObjectStore(cfg.value);
    const ensured = await objectStore.ensurePrivateBucket(ARTEFACT_BUCKET);
    if (!ensured.ok) throw new Error("failed to ensure private bucket");

    apiDb = createRlsDb({ connectionString: RUNTIME_URL, max: 4 });
    await admin`insert into public.workspaces (id, slug, name) values
      (${wsId}::uuid, ${`b13-wk-${wsId.slice(0, 8)}`}, 'B13 Worker WS')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${senderPartId}::uuid, ${wsId}::uuid, 'human', 'owner', ${senderUserId}::uuid, 'Alice'),
      (${recipientPartId}::uuid, ${wsId}::uuid, 'human', 'member', ${recipientUserId}::uuid, 'Bob')`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${convId}::uuid, ${wsId}::uuid, 'public_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values
      (${convId}::uuid, ${wsId}::uuid, 'general', 'General', 'Main')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsId}::uuid, ${convId}::uuid, ${senderPartId}::uuid, 'owner'),
      (${wsId}::uuid, ${convId}::uuid, ${recipientPartId}::uuid, 'member')`;

    const lookup = createPgCredentialLookupStore(apiDb);
    const sAuth = await authenticateHumanJwt(
      jwtVerifier,
      lookup,
      signHumanTestJwt(senderUserId),
      wsId,
    );
    const rAuth = await authenticateHumanJwt(
      jwtVerifier,
      lookup,
      signHumanTestJwt(recipientUserId),
      wsId,
    );
    if (!sAuth.ok || !rAuth.ok) {
      throw new Error("failed to auth worker test humans");
    }
    sender = sAuth.value;
    recipient = rAuth.value;
  });

  afterAll(async () => {
    for (const key of uploadedKeys) {
      await objectStore
        .deleteObject(ARTEFACT_BUCKET, key)
        .catch(() => undefined);
    }
    await apiDb.close();
    await admin.end({ timeout: 5 });
  });

  test("[control:b13-worker-export] boots without NECH_SECRET_KEYS, exports byte-deterministic ZIP, and hands off to B12 scanner", async () => {
    expect(HANDOFF_EXPORT_TASK_MAX_DURATION_SECONDS).toBe(60);
    expect(exportHandoffZipTask.id).toBe("export-handoff-zip");
    expect(sweepHandoffExportsTask.id).toBe("sweep-handoff-exports");

    const exportHandle = createConfiguredHandoffExportRuntime({
      NECH_AV_LOCAL_ONLY: "1",
      WORKER_DATABASE_URL: WORKER_RUNTIME_URL,
      NECH_STORAGE_URL: storageUrl,
      NECH_STORAGE_SERVICE_KEY: storageServiceKey,
      NECH_EGRESS_ALLOW_LOOPBACK: "true",
    });
    const scanHandle = createConfiguredArtefactScanRuntime({
      NECH_AV_LOCAL_ONLY: "1",
      WORKER_DATABASE_URL: WORKER_RUNTIME_URL,
      NECH_STORAGE_URL: storageUrl,
      NECH_STORAGE_SERVICE_KEY: storageServiceKey,
      NECH_EGRESS_ALLOW_LOOPBACK: "true",
    });

    try {
      const msg = await appendMessage(apiDb, sender, {
        conversationId: convId,
        idempotencyKey: must(parseIdempotencyKey(`wk-msg-${randomUUID()}`)),
        blocks: [{ type: "text", text: "Worker bundled message evidence" }],
      });
      expect(msg.ok).toBe(true);
      if (!msg.ok) return;

      const evidenceBytes = Buffer.from(
        "evidence file content for zip\n",
        "utf8",
      );
      const evidenceSha = computeSha256Hex(evidenceBytes);
      const artId = generateArtefactId();
      const verId = generateArtefactVersionId();
      const artKey = buildArtefactStorageObjectKey(wsId, artId, verId);
      const putRes = await objectStore.putObject({
        bucket: ARTEFACT_BUCKET,
        objectKey: artKey,
        bytes: evidenceBytes,
        contentType: "text/plain",
      });
      expect(putRes.ok).toBe(true);
      uploadedKeys.push(artKey);

      const pubRes = await publishArtefactVersion(apiDb, sender, {
        conversationId: convId,
        artefactId: artId,
        versionId: verId,
        isNewArtefact: true,
        requestId: null,
        sourceMessageId: null,
        title: "Worker Spec",
        description: null,
        filename: "worker-spec.txt",
        declaredMimeType: "text/plain",
        detectedMimeType: "text/plain",
        sizeBytes: evidenceBytes.byteLength,
        sha256: evidenceSha,
        idempotencyKey: must(parseIdempotencyKey(`wk-art-${randomUUID()}`)),
      });
      expect(pubRes.ok).toBe(true);
      if (!pubRes.ok) return;

      const scannedEvidence = await scanHandle.runtime.runScanVersion({
        workspaceId: wsId,
        artefactVersionId: verId,
      });
      expect(
        scannedEvidence.ok &&
          scannedEvidence.value.outcome === "committed" &&
          scannedEvidence.value.scanStatus === "clean",
      ).toBe(true);

      const handoff = await createHandoff(apiDb, sender, {
        conversationId: convId,
        recipientParticipantId: recipientPartId,
        requestId: null,
        title: "Worker ZIP test",
        objective: "Verify deterministic export pipeline",
        summary: "Includes message + clean artefact",
        expectedResult: "Downloadable clean ZIP",
        decisions: ["Deterministic ZIP timestamps"],
        constraints: ["<= 100 MiB"],
        openQuestions: [],
        citations: [],
        items: [
          {
            itemKind: "message",
            sourceConversationId: convId,
            messageId: msg.value.id,
            note: "Initial note",
          },
          {
            itemKind: "artefact_version",
            sourceConversationId: convId,
            artefactId: artId,
            artefactVersionId: verId,
            note: "Attached spec",
          },
        ],
        idempotencyKey: must(parseIdempotencyKey(`wk-ho-${randomUUID()}`)),
      });
      expect(handoff.ok).toBe(true);
      if (!handoff.ok) return;

      const req1 = await requestHandoffExport(apiDb, recipient, {
        handoffId: handoff.value.handoff.id,
        idempotencyKey: must(parseIdempotencyKey(`wk-exp1-${randomUUID()}`)),
      });
      const req2 = await requestHandoffExport(apiDb, recipient, {
        handoffId: handoff.value.handoff.id,
        idempotencyKey: must(parseIdempotencyKey(`wk-exp2-${randomUUID()}`)),
      });
      expect(req1.ok && req2.ok).toBe(true);
      if (!req1.ok || !req2.ok) return;

      const run1 = await exportHandle.runtime.runExportZip({
        workspaceId: wsId,
        handoffExportId: req1.value.export.id,
      });
      expect(run1.ok).toBe(true);
      if (!run1.ok) return;
      expect(run1.value.outcome).toBe("ready");
      expect(run1.value.artefactId).not.toBeNull();
      expect(run1.value.artefactVersionId).not.toBeNull();

      const readyFromSweep: string[] = [];
      const sweepRes = await exportHandle.runtime.runExportSweep({
        onExportReady: ({ artefactVersionId }) => {
          readyFromSweep.push(artefactVersionId);
        },
      });
      expect(sweepRes.ok).toBe(true);
      if (!sweepRes.ok) return;
      expect(sweepRes.value.ready).toBeGreaterThanOrEqual(1);
      expect(readyFromSweep.length).toBeGreaterThanOrEqual(1);

      const exp1Record = await getHandoffExport(
        apiDb,
        recipient,
        handoff.value.handoff.id,
        req1.value.export.id,
      );
      const exp2Record = await getHandoffExport(
        apiDb,
        recipient,
        handoff.value.handoff.id,
        req2.value.export.id,
      );
      expect(exp1Record.ok && exp2Record.ok).toBe(true);
      if (!exp1Record.ok || !exp2Record.ok) return;
      expect(exp1Record.value.status).toBe("ready");
      expect(exp2Record.value.status).toBe("ready");
      expect(exp1Record.value.archiveSha256).toBe(
        exp2Record.value.archiveSha256,
      );
      expect(exp1Record.value.manifestSha256).toBe(
        exp2Record.value.manifestSha256,
      );
      expect(exp1Record.value.artefactScanStatus).toBe("pending");

      if (
        exp1Record.value.artefactId === null ||
        exp1Record.value.artefactVersionId === null ||
        exp2Record.value.artefactId === null ||
        exp2Record.value.artefactVersionId === null
      ) {
        return;
      }

      const zipKey1 = buildArtefactStorageObjectKey(
        wsId,
        exp1Record.value.artefactId,
        exp1Record.value.artefactVersionId,
      );
      const zipKey2 = buildArtefactStorageObjectKey(
        wsId,
        exp2Record.value.artefactId,
        exp2Record.value.artefactVersionId,
      );
      uploadedKeys.push(zipKey1, zipKey2);

      const scanZip = await scanHandle.runtime.runScanVersion({
        workspaceId: wsId,
        artefactVersionId: exp1Record.value.artefactVersionId,
      });
      expect(
        scanZip.ok &&
          scanZip.value.outcome === "committed" &&
          scanZip.value.scanStatus === "clean",
      ).toBe(true);

      const exp1AfterScan = await getHandoffExport(
        apiDb,
        recipient,
        handoff.value.handoff.id,
        req1.value.export.id,
      );
      expect(exp1AfterScan.ok).toBe(true);
      if (exp1AfterScan.ok) {
        expect(exp1AfterScan.value.artefactScanStatus).toBe("clean");
      }

      const downloadedZip = await objectStore.getObject(
        ARTEFACT_BUCKET,
        zipKey1,
        MAX_ARTEFACT_STORAGE_BYTES,
      );
      expect(downloadedZip.ok).toBe(true);
      if (!downloadedZip.ok) return;
      expect(exp1Record.value.archiveSha256).not.toBeNull();
      expect(exp1Record.value.manifestSha256).not.toBeNull();
      if (
        exp1Record.value.archiveSha256 === null ||
        exp1Record.value.manifestSha256 === null
      ) {
        return;
      }
      expect(computeSha256Hex(downloadedZip.value.bytes)).toBe(
        exp1Record.value.archiveSha256,
      );
      const unzipped = readDeterministicZip(downloadedZip.value.bytes);
      expect(unzipped.ok).toBe(true);
      if (!unzipped.ok) return;
      const manifestEntry = unzipped.value.find(
        (e) => e.path === "manifest.json",
      );
      const fileEntry = unzipped.value.find(
        (e) => e.path === "files/02_worker-spec.txt",
      );
      expect(manifestEntry).toBeDefined();
      expect(fileEntry).toBeDefined();
      if (manifestEntry !== undefined) {
        expect(computeSha256Hex(manifestEntry.bytes)).toBe(
          exp1Record.value.manifestSha256,
        );
        expect(Buffer.from(manifestEntry.bytes).toString("utf8")).toContain(
          HANDOFF_SCHEMA_VERSION,
        );
      }
      if (fileEntry !== undefined) {
        expect(Buffer.from(fileEntry.bytes).toString("utf8")).toBe(
          "evidence file content for zip\n",
        );
      }

      const invalidJob = await exportHandle.runtime.runExportZip({
        workspaceId: "not-a-uuid",
        handoffExportId: "bad",
      });
      expect(invalidJob.ok).toBe(false);
      if (!invalidJob.ok) {
        expect(invalidJob.error._tag).toBe("InvalidInput");
      }
    } finally {
      await exportHandle.close();
      await scanHandle.close();
    }
  });
});
