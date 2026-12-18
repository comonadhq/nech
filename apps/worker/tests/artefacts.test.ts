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
  createPgCredentialLookupStore,
  createRlsDb,
  publishArtefactVersion,
  type RlsDb,
} from "@nech/db";
import {
  ARTEFACT_BUCKET,
  buildArtefactStorageObjectKey,
  detectMimeFromBytes,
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
  ARTEFACT_SCAN_TASK_MAX_DURATION_SECONDS,
  createConfiguredArtefactScanRuntime,
  scanArtefactVersionTask,
  sweepPendingArtefactScansTask,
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

const EICAR_BYTES = Buffer.from(
  "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*",
  "utf8",
);

function must<T>(
  result:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: string },
): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

describe("apps/worker B12 secret-free artefact scan worker and sweep", () => {
  const admin = postgres(ADMIN_URL, {
    max: 4,
    prepare: false,
    onnotice: () => {},
  });
  const wsId = must(parseWorkspaceId(randomUUID()));
  const convId = must(parseConversationId(randomUUID()));
  const ownerUserId = randomUUID();
  const ownerPartId = must(parseParticipantId(randomUUID()));
  const jwtVerifier = createTestHumanJwtVerifier();

  let apiDb: RlsDb;
  let owner: HumanPrincipal;
  let storageUrl = "";
  let storageServiceKey = "";
  let objectStore: ReturnType<typeof createSupabaseArtefactObjectStore>;
  const uploadedKeys: string[] = [];

  async function seedVersion(options: {
    readonly filename: string;
    readonly declaredMimeType: string;
    readonly storedBytes: Uint8Array;
    readonly dbSha256Override?: string;
    readonly dbSizeOverride?: number;
  }): Promise<{
    readonly artefactId: string;
    readonly versionId: string;
    readonly objectKey: string;
  }> {
    const artefactId = generateArtefactId();
    const versionId = generateArtefactVersionId();
    const objectKey = buildArtefactStorageObjectKey(
      wsId,
      artefactId,
      versionId,
    );
    const detectedMimeType = detectMimeFromBytes(
      options.storedBytes,
      options.declaredMimeType,
    );
    const put = await objectStore.putObject({
      bucket: ARTEFACT_BUCKET,
      objectKey,
      bytes: options.storedBytes,
      contentType: detectedMimeType,
    });
    if (!put.ok) {
      throw new Error(`storage put failed: ${put.error._tag}`);
    }
    uploadedKeys.push(objectKey);

    const published = await publishArtefactVersion(apiDb, owner, {
      conversationId: convId,
      artefactId,
      isNewArtefact: true,
      versionId,
      requestId: null,
      sourceMessageId: null,
      title: options.filename,
      description: null,
      filename: options.filename,
      declaredMimeType: options.declaredMimeType,
      detectedMimeType,
      sizeBytes: options.dbSizeOverride ?? options.storedBytes.byteLength,
      sha256: options.dbSha256Override ?? computeSha256Hex(options.storedBytes),
      idempotencyKey: must(parseIdempotencyKey(`wk-art-${randomUUID()}`)),
    });
    if (!published.ok) {
      throw new Error(`publishArtefactVersion failed: ${published.error._tag}`);
    }
    return { artefactId, versionId, objectKey };
  }

  beforeAll(async () => {
    const supa = readLocalSupabaseStorageEnv();
    storageUrl = supa.url;
    storageServiceKey = supa.serviceRoleKey;
    const cfg = resolveSupabaseStorageConfigFromEnv({
      SUPABASE_URL: storageUrl,
      SUPABASE_SERVICE_ROLE_KEY: storageServiceKey,
      NODE_ENV: "test",
    });
    if (!cfg.ok) throw new Error(cfg.error.reason);
    objectStore = createSupabaseArtefactObjectStore(cfg.value);
    const bucket = await objectStore.ensurePrivateBucket(ARTEFACT_BUCKET);
    if (!bucket.ok) {
      throw new Error(`ensurePrivateBucket failed: ${bucket.error._tag}`);
    }

    apiDb = createRlsDb({ connectionString: RUNTIME_URL, max: 4 });
    const lookup = createPgCredentialLookupStore(apiDb);

    await admin`insert into public.workspaces (id, slug, name)
      values (${wsId}::uuid, ${`b12-w-${wsId.slice(0, 8)}`}, 'B12 Worker Scan WS')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name)
      values (${ownerPartId}::uuid, ${wsId}::uuid, 'human', 'owner', ${ownerUserId}::uuid, 'Scan Owner')`;
    await admin`insert into public.conversations (id, workspace_id, kind)
      values (${convId}::uuid, ${wsId}::uuid, 'public_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name)
      values (${convId}::uuid, ${wsId}::uuid, 'general', 'General')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values (${wsId}::uuid, ${convId}::uuid, ${ownerPartId}::uuid, 'owner')`;

    const auth = await authenticateHumanJwt(
      jwtVerifier,
      lookup,
      await signHumanTestJwt(ownerUserId),
      wsId,
    );
    if (!auth.ok) throw new Error(auth.error._tag);
    owner = auth.value;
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

  test("[control:b12-worker-sweep] starts secret-free without NECH_SECRET_KEYS, scans clean/EICAR/corrupted uploads, purges quarantined blobs from live Storage, and drains sweep pages skipping busy rows", async () => {
    expect(scanArtefactVersionTask.id).toBe("scan-artefact-version");
    expect(sweepPendingArtefactScansTask.id).toBe(
      "sweep-pending-artefact-scans",
    );
    expect(ARTEFACT_SCAN_TASK_MAX_DURATION_SECONDS).toBe(360);

    expect(() =>
      createConfiguredArtefactScanRuntime({
        NECH_AV_LOCAL_ONLY: "1",
        WORKER_DATABASE_URL: WORKER_RUNTIME_URL,
      }),
    ).toThrow(/NECH_STORAGE_URL|SUPABASE_URL/);

    expect(() =>
      createConfiguredArtefactScanRuntime({
        NECH_AV_LOCAL_ONLY: "1",
        WORKER_DATABASE_URL: WORKER_RUNTIME_URL,
        SUPABASE_URL: storageUrl,
        SUPABASE_SERVICE_ROLE_KEY: storageServiceKey,
        NODE_ENV: "production",
      }),
    ).toThrow(/loopback|https/i);

    const configured = createConfiguredArtefactScanRuntime(
      {
        NECH_AV_LOCAL_ONLY: "1",
        WORKER_DATABASE_URL: WORKER_RUNTIME_URL,
        SUPABASE_URL: storageUrl,
        SUPABASE_SERVICE_ROLE_KEY: storageServiceKey,
        NODE_ENV: "test",
      },
      { pageSize: 2, budgetMs: 45_000 },
    );

    const locker = postgres(ADMIN_URL, {
      max: 1,
      prepare: false,
      onnotice: () => {},
    });
    let releaseLock: () => void = () => {};
    const lockReleased = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    let lockHeld: () => void = () => {};
    const lockAcquired = new Promise<void>((resolve) => {
      lockHeld = resolve;
    });
    let lockTxPromise: Promise<unknown> | undefined;

    try {
      const cleanSeed = await seedVersion({
        filename: "clean-report.txt",
        declaredMimeType: "text/plain",
        storedBytes: Buffer.from("Clean B12 report payload", "utf8"),
      });
      const cleanResult = await configured.runtime.runScanVersion({
        workspaceId: wsId,
        artefactVersionId: cleanSeed.versionId,
      });
      expect(cleanResult.ok).toBe(true);
      if (!cleanResult.ok) return;
      expect(cleanResult.value.outcome).toBe("committed");
      expect(cleanResult.value.scanStatus).toBe("clean");
      expect(cleanResult.value.purgedQuarantinedBlob).toBe(false);

      const cleanBlobCheck = await objectStore.getObject(
        ARTEFACT_BUCKET,
        cleanSeed.objectKey,
      );
      expect(cleanBlobCheck.ok).toBe(true);

      const eicarSeed = await seedVersion({
        filename: "malware.txt",
        declaredMimeType: "text/plain",
        storedBytes: EICAR_BYTES,
      });
      const eicarResult = await configured.runtime.runScanVersion({
        workspaceId: wsId,
        artefactVersionId: eicarSeed.versionId,
      });
      expect(eicarResult.ok).toBe(true);
      if (!eicarResult.ok) return;
      expect(eicarResult.value.outcome).toBe("committed");
      expect(eicarResult.value.scanStatus).toBe("quarantined");
      expect(eicarResult.value.purgedQuarantinedBlob).toBe(true);

      const eicarBlobCheck = await objectStore.getObject(
        ARTEFACT_BUCKET,
        eicarSeed.objectKey,
      );
      expect(eicarBlobCheck.ok).toBe(false);
      if (!eicarBlobCheck.ok) {
        expect(eicarBlobCheck.error._tag).toBe("ObjectNotFound");
      }

      const [eicarRow] = await admin<
        {
          readonly scan_status: string;
          readonly storage_deleted_at: Date | null;
        }[]
      >`
        select scan_status, storage_deleted_at
        from public.artefact_versions
        where id = ${eicarSeed.versionId}::uuid`;
      expect(eicarRow?.scan_status).toBe("quarantined");
      expect(eicarRow?.storage_deleted_at).not.toBeNull();

      const tamperedSeed = await seedVersion({
        filename: "corrupted.txt",
        declaredMimeType: "text/plain",
        storedBytes: Buffer.from("actual storage bytes", "utf8"),
        dbSha256Override: computeSha256Hex(
          Buffer.from("different expected bytes", "utf8"),
        ),
      });
      const tamperedResult = await configured.runtime.runScanVersion({
        workspaceId: wsId,
        artefactVersionId: tamperedSeed.versionId,
      });
      expect(tamperedResult.ok).toBe(true);
      if (!tamperedResult.ok) return;
      expect(tamperedResult.value.outcome).toBe("committed");
      expect(tamperedResult.value.scanStatus).toBe("scan_failed");
      expect(tamperedResult.value.purgedQuarantinedBlob).toBe(false);

      const [tamperedRow] = await admin<
        {
          readonly scan_status: string;
          readonly storage_deleted_at: Date | null;
        }[]
      >`
        select scan_status, storage_deleted_at
        from public.artefact_versions
        where id = ${tamperedSeed.versionId}::uuid`;
      expect(tamperedRow?.scan_status).toBe("scan_failed");
      expect(tamperedRow?.storage_deleted_at).toBeNull();

      const busySeed = await seedVersion({
        filename: "sweep-busy.txt",
        declaredMimeType: "text/plain",
        storedBytes: Buffer.from("Locked during sweep 1", "utf8"),
      });
      const readySeed = await seedVersion({
        filename: "sweep-ready.txt",
        declaredMimeType: "text/plain",
        storedBytes: Buffer.from("Scanned during sweep 1", "utf8"),
      });
      const unpurgedSeed = await seedVersion({
        filename: "sweep-unpurged-malware.txt",
        declaredMimeType: "text/plain",
        storedBytes: EICAR_BYTES,
      });
      await admin`
        update public.artefact_versions
           set scan_status = 'quarantined',
               scan_engine = 'local-malware-scanner',
               scan_verdict = 'EICAR_TEST_SIGNATURE',
               scanned_at = now(),
               storage_deleted_at = null
         where id = ${unpurgedSeed.versionId}::uuid`;

      lockTxPromise = locker.begin(async (tx) => {
        await tx`
          select id
          from public.artefact_versions
          where id = ${busySeed.versionId}::uuid
          for no key update`;
        lockHeld();
        await lockReleased;
      });
      await lockAcquired;

      const sweep1 = await configured.runtime.runArtefactSweep({ pageSize: 2 });
      expect(sweep1.ok).toBe(true);
      if (!sweep1.ok) return;
      expect(sweep1.value.stoppedBy).toBe("drained");
      expect(sweep1.value.busy).toBeGreaterThanOrEqual(1);
      expect(sweep1.value.clean).toBeGreaterThanOrEqual(1);
      expect(sweep1.value.purged).toBeGreaterThanOrEqual(1);

      const midRows = await admin<
        {
          readonly id: string;
          readonly scan_status: string;
          readonly storage_deleted_at: Date | null;
        }[]
      >`
        select id, scan_status, storage_deleted_at
        from public.artefact_versions
        where id = any(${[busySeed.versionId, readySeed.versionId, unpurgedSeed.versionId]}::uuid[])`;
      const byId = new Map(midRows.map((row) => [row.id, row]));
      expect(byId.get(busySeed.versionId)?.scan_status).toBe("pending");
      expect(byId.get(readySeed.versionId)?.scan_status).toBe("clean");
      expect(byId.get(unpurgedSeed.versionId)?.scan_status).toBe("quarantined");
      expect(
        byId.get(unpurgedSeed.versionId)?.storage_deleted_at,
      ).not.toBeNull();

      const unpurgedBlobCheck = await objectStore.getObject(
        ARTEFACT_BUCKET,
        unpurgedSeed.objectKey,
      );
      expect(unpurgedBlobCheck.ok).toBe(false);

      releaseLock();
      await lockTxPromise;

      const sweep2 = await configured.runtime.runArtefactSweep({ pageSize: 2 });
      expect(sweep2.ok).toBe(true);
      if (!sweep2.ok) return;
      expect(sweep2.value.clean).toBeGreaterThanOrEqual(1);

      const [busyAfter] = await admin<{ readonly scan_status: string }[]>`
        select scan_status from public.artefact_versions where id = ${busySeed.versionId}::uuid`;
      expect(busyAfter?.scan_status).toBe("clean");

      const auditEvents = await admin<
        {
          readonly event_type: string;
          readonly actor_kind: string;
          readonly actor_participant_id: string | null;
        }[]
      >`
        select event_type, actor_kind, actor_participant_id
        from public.audit_events
        where workspace_id = ${wsId}::uuid
          and entity_id = ${eicarSeed.versionId}::uuid
          and event_type in ('artefact.scan_quarantined', 'artefact.quarantine_blob_purged')
        order by event_type asc`;
      expect([...auditEvents]).toEqual([
        {
          event_type: "artefact.quarantine_blob_purged",
          actor_kind: "system_worker",
          actor_participant_id: null,
        },
        {
          event_type: "artefact.scan_quarantined",
          actor_kind: "system_worker",
          actor_participant_id: null,
        },
      ]);
    } finally {
      releaseLock();
      await lockTxPromise?.catch(() => undefined);
      await locker.end({ timeout: 5 });
      await configured.close();
    }
  });
});
