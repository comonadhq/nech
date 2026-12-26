import { createHash } from "node:crypto";
import { Effect } from "effect";
import { publishWorkspaceExport } from "@nech/application";
import {
  ARTEFACT_BUCKET,
  buildExportManifest,
  EXPORT_ENTITIES,
  MAX_EXPORT_ARCHIVE_BYTES,
  UPLOAD_LIMITS,
  MAX_EXPORT_BINARY_BYTES,
  prepareDeterministicZipEntry,
  assembleDeterministicZip,
  zipPreparedEntryWireBytes,
  sanitizeZipFilename,
  type PreparedZipEntry,
  type ExportEntityEntry,
  type ExportArtefactEntry,
} from "@nech/domain";
import {
  claimWorkspaceExportInTx,
  renewWorkspaceExportLeaseInTx,
  readWorkspaceExportRowsInTx,
  listWorkspaceExportArtefactsInTx,
  completeWorkspaceExportInTx,
  failWorkspaceExportInTx,
} from "@nech/db";
import { parseWorkspaceId, type UploadAddressId } from "@nech/auth";
import {
  ComplianceObjectStore,
  purgeStoragePrefix,
  purgeWorkspaceStorage,
} from "@nech/application";
import {
  createComplianceWorkerTransaction,
  listDueWorkspaceDeletionsInTx,
  markWorkspaceStoragePurgedInTx,
  finalizeWorkspaceDeletionInTx,
  listDueRetentionWorkInTx,
  claimRetainedBlobPurgeInTx,
  markRetainedBlobPurgedInTx,
  purgeDeletedMessageMetadataInTx,
  purgeAiUsageEventsInTx,
  listExpiredWorkspaceExportsInTx,
  markWorkspaceExportExpiredInTx,
  checkStorageLimitInTx,
  closeUploadAddressInTx,
  readExportSpaceInTx,
  listEndedUploadAddressesInTx,
  type EndedUploadAddress,
  type RlsDb,
} from "@nech/db";
import type { ArtefactObjectStoreClient } from "./storage-client";

export async function runWorkspaceDeletionSweep(
  db: RlsDb,
  storage: ArtefactObjectStoreClient,
) {
  const transact = createComplianceWorkerTransaction(db);
  const rows = await transact((tx) =>
    listDueWorkspaceDeletionsInTx(tx, { limit: 100 }),
  );
  let firstError: unknown;
  let hasError = false;
  for (const row of rows) {
    if (row.deletionDueAt === null || row.deletionDueAt.getTime() > Date.now())
      continue;
    try {
      const id = parseWorkspaceId(row.workspaceId ?? "");
      if (!id.ok) throw new Error("invalid deletion workspace");
      const input = { workspaceId: id.value };
      if (row.storagePurged !== true) {
        await Effect.runPromise(
          purgeWorkspaceStorage(id.value).pipe(
            Effect.provideService(ComplianceObjectStore, storage),
          ),
        );
        const mark = await transact((tx) =>
          markWorkspaceStoragePurgedInTx(tx, input),
        );
        if (mark.outcome !== "marked" && mark.outcome !== "already_marked")
          continue;
      }
      await transact((tx) => finalizeWorkspaceDeletionInTx(tx, input));
    } catch (error) {
      if (!hasError) {
        firstError = error;
        hasError = true;
      }
    }
  }
  if (hasError) throw firstError;
}

export async function runExportExpirySweep(
  db: RlsDb,
  storage: ArtefactObjectStoreClient,
) {
  const transact = createComplianceWorkerTransaction(db);
  const rows = await transact((tx) =>
    listExpiredWorkspaceExportsInTx(tx, { limit: 100 }),
  );
  let firstError: unknown;
  let hasError = false;
  for (const row of rows) {
    try {
      if (
        row.workspaceId === null ||
        row.exportId === null ||
        row.storageBucket !== "workspace-exports" ||
        row.storagePrefix !== row.workspaceId + "/exports/" + row.exportId + "/"
      )
        throw new Error("invalid export storage prefix");
      const purge = await purgeStoragePrefix(
        storage,
        row.storageBucket,
        row.storagePrefix,
      );
      if (!purge.ok) throw new Error(purge.error._tag);
      await transact((tx) =>
        markWorkspaceExportExpiredInTx(tx, { exportId: row.exportId }),
      );
    } catch (error) {
      if (!hasError) {
        firstError = error;
        hasError = true;
      }
    }
  }
  if (hasError) throw firstError;
}

const ENDED_UPLOAD_ADDRESS_SECONDS = 25 * 3600;
const ENDED_UPLOAD_ADDRESS_PAGE = 100;
const ENDED_UPLOAD_ADDRESS_BUDGET_MS = 15_000;
const LONGEST_DELETE_MS = 5_000;
const EXPORT_FAILURES: ReadonlySet<string> = new Set([
  "archive_too_large",
  "storage_unavailable",
  "older_export_takes_space",
  "no_space",
]);

async function closeEndedUploadAddresses(
  transact: ReturnType<typeof createComplianceWorkerTransaction>,
  storage: ArtefactObjectStoreClient,
  record: (error: unknown) => void,
) {
  const end = performance.now() + ENDED_UPLOAD_ADDRESS_BUDGET_MS;
  let after: UploadAddressId | null = null;
  while (performance.now() < end) {
    const page: readonly EndedUploadAddress[] = await transact((tx) =>
      listEndedUploadAddressesInTx(tx, {
        ageSeconds: ENDED_UPLOAD_ADDRESS_SECONDS,
        after,
        limit: ENDED_UPLOAD_ADDRESS_PAGE,
      }),
    );
    for (const { addressId, storageObjectKeys } of page) {
      if (performance.now() >= end) return;
      after = addressId;
      try {
        for (const key of storageObjectKeys) {
          if (end - performance.now() < LONGEST_DELETE_MS) return;
          const deletion = await storage.deleteObject(ARTEFACT_BUCKET, key, {
            timeoutMs: LONGEST_DELETE_MS,
          });
          if (!deletion.ok) throw new Error(deletion.error._tag);
        }
        await transact((tx) =>
          closeUploadAddressInTx(tx, addressId, ENDED_UPLOAD_ADDRESS_SECONDS),
        );
      } catch (error) {
        record(error);
      }
    }
    if (page.length < ENDED_UPLOAD_ADDRESS_PAGE) return;
  }
}

export async function runRetentionSweep(
  db: RlsDb,
  storage: ArtefactObjectStoreClient,
) {
  const transact = createComplianceWorkerTransaction(db);
  const rows = await transact((tx) =>
    listDueRetentionWorkInTx(tx, { limit: 100 }),
  );
  let firstError: unknown;
  let hasError = false;
  function record(error: unknown) {
    if (!hasError) {
      firstError = error;
      hasError = true;
    }
  }
  for (const row of rows) {
    if (row.workKind !== "blob") continue;
    try {
      const input = { artefactVersionId: row.targetId };
      const claim = await transact((tx) =>
        claimRetainedBlobPurgeInTx(tx, input),
      );
      if (claim.outcome !== "claimed") continue;
      if (
        claim.storageBucket !== "artefacts" ||
        claim.storageObjectKey === null ||
        !claim.storageObjectKey.startsWith(row.workspaceId + "/")
      )
        throw new Error("invalid retained object key");
      const deletion = await storage.deleteObject(
        claim.storageBucket,
        claim.storageObjectKey,
      );
      if (!deletion.ok) throw new Error(deletion.error._tag);
      await transact((tx) => markRetainedBlobPurgedInTx(tx, input));
    } catch (error) {
      record(error);
    }
  }
  for (const row of rows) {
    if (row.workKind !== "messages") continue;
    try {
      await transact((tx) =>
        purgeDeletedMessageMetadataInTx(tx, {
          workspaceId: row.workspaceId,
          limit: 100,
        }),
      );
    } catch (error) {
      record(error);
    }
  }
  for (const row of rows) {
    if (row.workKind !== "ai_usage") continue;
    try {
      await transact((tx) =>
        purgeAiUsageEventsInTx(tx, {
          workspaceId: row.workspaceId,
          limit: 100,
        }),
      );
    } catch (error) {
      record(error);
    }
  }
  await closeEndedUploadAddresses(transact, storage, record).catch(record);
  if (hasError) throw firstError;
}

const EXPORT_ENTITY_PAGE_LIMIT = 1000;
const EXPORT_ARTEFACT_PAGE_LIMIT = 500;

class DeferredExportUploadError extends Error {}

function digest(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

export async function runWorkspaceExport(
  db: RlsDb,
  storage: ArtefactObjectStoreClient,
  options: {
    readonly maxArchiveBytes?: number;
    readonly leaseSeconds?: number;
    readonly nowMs?: () => number;
    readonly bytesInAllWorkspaces?: number;
    readonly transaction?: ReturnType<typeof createComplianceWorkerTransaction>;
  } = {},
) {
  const maxArchiveBytes = Math.min(
    options.maxArchiveBytes ?? MAX_EXPORT_ARCHIVE_BYTES,
    MAX_EXPORT_ARCHIVE_BYTES,
  );
  const leaseSeconds = Math.min(
    Math.max(Math.trunc(options.leaseSeconds ?? 600), 60),
    3600,
  );
  const nowMs = options.nowMs ?? Date.now;
  const transact = options.transaction ?? createComplianceWorkerTransaction(db);
  const claim = await transact((tx) =>
    claimWorkspaceExportInTx(tx, { leaseSeconds }),
  );
  if (claim.outcome !== "claimed") return claim.outcome;
  const {
    workspaceId,
    exportId,
    leaseToken,
    requestedByParticipantId,
    storageObjectKey,
  } = claim;
  if (
    workspaceId === null ||
    exportId === null ||
    leaseToken === null ||
    requestedByParticipantId === null ||
    claim.storageBucket !== "workspace-exports" ||
    storageObjectKey !==
      workspaceId + "/exports/" + exportId + "/" + leaseToken + ".zip"
  )
    throw new Error("invalid claimed export");
  const lease = { exportId, leaseToken };
  let lastRenewedAtMs = nowMs();
  const renewEveryMs = Math.floor((leaseSeconds * 1000) / 2);
  async function maybeRenewLease() {
    if (nowMs() - lastRenewedAtMs < renewEveryMs) return;
    const renewed = await transact((tx) =>
      renewWorkspaceExportLeaseInTx(tx, { ...lease, leaseSeconds }),
    );
    if (renewed.outcome !== "renewed") throw new Error("stale_lease");
    lastRenewedAtMs = nowMs();
  }
  const bucket = claim.storageBucket;
  const entries: PreparedZipEntry[] = [];
  let wireBytes = 22;
  function add(path: string, bytes: Uint8Array) {
    const entry = prepareDeterministicZipEntry(
      { path, bytes },
      maxArchiveBytes,
    );
    if (!entry.ok) throw new Error("archive_too_large");
    wireBytes += zipPreparedEntryWireBytes(entry.value);
    if (wireBytes > maxArchiveBytes || entries.length >= 65535)
      throw new Error("archive_too_large");
    entries.push(entry.value);
  }
  let publication;
  let preExistingObject = false;
  try {
    const entities: ExportEntityEntry[] = [];
    let createdAt: string | undefined;
    for (const entity of EXPORT_ENTITIES) {
      const entryPath = "data/" + entity + ".jsonl";
      const remainingBudget =
        maxArchiveBytes -
        wireBytes -
        (76 + 2 * Buffer.byteLength(entryPath, "utf8"));
      if (remainingBudget < 0) throw new Error("archive_too_large");
      const lines: string[] = [];
      let entityBytes = 0;
      let afterKey: string | null = null;
      for (;;) {
        await maybeRenewLease();
        const input: Parameters<typeof readWorkspaceExportRowsInTx>[1] = {
          ...lease,
          entity,
          afterKey,
          limit: EXPORT_ENTITY_PAGE_LIMIT,
        };
        const rows = await transact((tx) =>
          readWorkspaceExportRowsInTx(tx, input),
        );
        for (const row of rows) {
          if (row.outcome === "stale") throw new Error("stale_lease");
          if (
            row.outcome !== "ok" ||
            row.rowJson === null ||
            row.rowKey === null
          )
            throw new Error("invalid export page");
          afterKey = row.rowKey;
          const line = JSON.stringify(row.rowJson) + "\n";
          entityBytes += Buffer.byteLength(line, "utf8");
          if (entityBytes > remainingBudget)
            throw new Error("archive_too_large");
          lines.push(line);
          if (
            entity === "audit_events" &&
            row.rowJson.event_type === "workspace.export_requested" &&
            row.rowJson.entity_id === exportId &&
            typeof row.rowJson.occurred_at === "string"
          )
            createdAt = new Date(row.rowJson.occurred_at).toISOString();
        }
        if (rows.length < EXPORT_ENTITY_PAGE_LIMIT) break;
      }
      const bytes = Buffer.from(lines.join(""));
      add(entryPath, bytes);
      entities.push({ entity, rowCount: lines.length, sha256: digest(bytes) });
    }
    if (createdAt === undefined)
      throw new Error("missing export request timestamp");
    const artefacts: Omit<ExportArtefactEntry, "truncated">[] = [];
    let afterId: string | null = null;
    let binaryBytes = 0;
    let binariesTruncated = false;
    for (;;) {
      await maybeRenewLease();
      const input: Parameters<typeof listWorkspaceExportArtefactsInTx>[1] = {
        ...lease,
        afterId,
        limit: EXPORT_ARTEFACT_PAGE_LIMIT,
      };
      const rows = await transact((tx) =>
        listWorkspaceExportArtefactsInTx(tx, input),
      );
      for (const row of rows) {
        if (row.outcome === "stale") throw new Error("stale_lease");
        const {
          artefactId,
          artefactVersionId: versionId,
          sizeBytes,
          sha256,
          filename,
          storageBucket,
          storageObjectKey: key,
        } = row;
        if (
          row.outcome !== "ok" ||
          artefactId === null ||
          versionId === null ||
          sizeBytes === null ||
          sha256 === null ||
          filename === null ||
          storageBucket !== "artefacts" ||
          key === null ||
          !key.startsWith(workspaceId + "/")
        )
          throw new Error("invalid export artefact");
        afterId = versionId;
        artefacts.push({ artefactId, versionId, sizeBytes, sha256, filename });
        binariesTruncated ||= binaryBytes + sizeBytes > MAX_EXPORT_BINARY_BYTES;
        if (binariesTruncated) continue;
        await maybeRenewLease();
        const object = await storage.getObject(storageBucket, key, sizeBytes);
        if (
          !object.ok ||
          object.value.bytes.byteLength !== sizeBytes ||
          digest(object.value.bytes) !== sha256
        )
          throw new Error("storage_unavailable");
        add(
          "artefacts/" +
            artefactId +
            "/" +
            versionId +
            "/" +
            sanitizeZipFilename(filename),
          object.value.bytes,
        );
        binaryBytes += sizeBytes;
      }
      if (rows.length < EXPORT_ARTEFACT_PAGE_LIMIT) break;
    }
    const manifest = Buffer.from(
      JSON.stringify(
        buildExportManifest({
          workspaceId,
          exportId,
          requestedByParticipantId,
          createdAt,
          entities,
          artefacts,
        }),
      ),
    );
    add("manifest.json", manifest);
    const zip = assembleDeterministicZip(entries, {
      maxArchiveBytes,
      maxEntries: 65535,
    });
    if (!zip.ok) throw new Error("archive_too_large");
    const bytes = zip.value;
    const complete = {
      ...lease,
      sizeBytes: bytes.length,
      sha256: digest(bytes),
      manifestSha256: digest(manifest),
      binaryBytes,
      binariesTruncated,
    };
    const bytesInAllWorkspaces =
      options.bytesInAllWorkspaces ?? UPLOAD_LIMITS.bytesInAllWorkspaces;
    const space = await transact((tx) =>
      readExportSpaceInTx(tx, {
        exportId,
        bytes: bytes.length,
        bytesInAllWorkspaces,
        bytesOfOneWorkspace: MAX_EXPORT_ARCHIVE_BYTES,
      }),
    );
    if (space !== "ok") throw new Error(space);
    let failure = "storage_unavailable";
    const ready = await storage.ensurePrivateBucket(bucket);
    if (!ready.ok) return "deferred";
    await maybeRenewLease();
    if (storage.probeObject !== undefined) {
      const existing = await storage.probeObject(bucket, storageObjectKey);
      if (!existing.ok || existing.value) return "deferred";
    } else {
      const prefix = workspaceId + "/exports/" + exportId;
      const filename = leaseToken + ".zip";
      for (let offset = 0; ; offset += 100) {
        const listed = await storage.listObjects(bucket, prefix, {
          offset,
          limit: 100,
        });
        if (!listed.ok) {
          if (listed.error._tag === "ObjectNotFound") break;
          return "deferred";
        }
        if (
          listed.value.some((entry) => !entry.folder && entry.name === filename)
        ) {
          return "deferred";
        }
        if (listed.value.length < 100) break;
      }
    }
    const putTimeoutMs = Math.min(
      45000,
      Math.max(1000, leaseSeconds * 1000 - (nowMs() - lastRenewedAtMs) - 5000),
    );
    publication = publishWorkspaceExport({
      put: async () => {
        const put = await storage.putObject({
          bucket,
          objectKey: storageObjectKey,
          bytes,
          contentType: "application/zip",
          timeoutMs: putTimeoutMs,
        });
        if (!put.ok) {
          if (put.error._tag === "ObjectAlreadyExists")
            preExistingObject = true;
          throw new Error("storage_unavailable");
        }
      },
      complete: async () =>
        (
          await transact(async (tx) => {
            const completed = await completeWorkspaceExportInTx(tx, complete);
            if (!completed.ok || completed.value.outcome !== "ready")
              return completed;
            const left = await checkStorageLimitInTx(tx, bytesInAllWorkspaces);
            if (left.ok) return completed;
            if (left.error._tag === "QuotaExceeded") failure = "no_space";
            return {
              ok: false,
              error: { _tag: "StorageUnavailable", reason: failure },
            };
          })
        ).outcome,
      fail: async () => {
        if (preExistingObject) throw new DeferredExportUploadError();
        return (
          await transact((tx) =>
            failWorkspaceExportInTx(tx, {
              ...lease,
              errorCode: failure,
            }),
          )
        ).outcome;
      },
      remove: async () => {
        if (preExistingObject) return;
        const result = await storage.deleteObject(bucket, storageObjectKey);
        if (!result.ok) throw new Error(result.error._tag);
      },
    });
  } catch (error) {
    if (error instanceof Error && error.message === "stale_lease")
      return "stale";
    const errorCode =
      error instanceof Error && EXPORT_FAILURES.has(error.message)
        ? error.message
        : "internal_error";
    return (
      await transact((tx) =>
        failWorkspaceExportInTx(tx, { ...lease, errorCode }),
      )
    ).outcome;
  }
  return Effect.runPromise(publication).catch((error: unknown) => {
    if (preExistingObject) return "deferred" as const;
    throw error;
  });
}

export const runWorkspaceExportSweep = runWorkspaceExport;
