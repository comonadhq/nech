import { parseWorkspaceId, type Result } from "@nech/auth";
import type { MalwareScannerService } from "@nech/application";
import {
  createComplianceWorkerTransaction,
  reconcileStorageUsage,
  reconcileUsageCounters,
  type RlsDb,
} from "@nech/db";
import type {
  RestoreFix,
  RestorePlan,
  RestoreSnapshot,
  ScanArtefactVersionResult,
  ExportHandoffZipResult,
} from "@nech/domain";
import { resolveArtefactScanLeaseSeconds } from "./av-scanner";
import { runWorkspaceExport } from "./compliance-worker";
import { isRecord } from "./redaction";
import type { ArtefactObjectStoreClient } from "./storage-client";
import {
  createArtefactScanRuntime,
  createHandoffExportRuntime,
} from "./worker";

interface RestoreDependencies {
  readonly db: RlsDb;
  readonly objectStore: ArtefactObjectStoreClient;
  readonly scope: RestoreSnapshot["scope"];
  readonly resolveScanner: () => MalwareScannerService;
  readonly onlyPlannedExports?: boolean;
}

class UnreviewedExportClaimError extends Error {}

class CollidingExportObjectError extends Error {
  readonly exportId: string;
  constructor(exportId: string, objectKey: string) {
    super(objectKey);
    this.exportId = exportId;
  }
}

const MAX_WORKSPACE_EXPORT_CLAIMS = 50;

const order = {
  fail_missing_version: 0,
  reclaim_scan: 1,
  delete_orphan: 2,
  reclaim_handoff_export: 3,
  reclaim_workspace_export: 4,
  reconcile_storage: 5,
  reconcile_counters: 6,
} satisfies Record<RestoreFix["_tag"], number>;

type Disposition =
  | { status: "applied" | "skipped"; outcome: string; exportId?: string }
  | { status: "deferred"; reason: RestorePlan["deferred"][number]["reason"] };

function workerDisposition(
  outcome:
    ScanArtefactVersionResult["outcome"] | ExportHandoffZipResult["outcome"],
): Disposition {
  switch (outcome) {
    case "not_due":
    case "requeued":
      return { status: "deferred", reason: "not_due" };
    case "busy":
    case "stale_lease":
      return { status: "deferred", reason: "leased" };
    case "not_found":
    case "exhausted":
    case "already_terminal":
      return { status: "skipped", outcome };
    case "committed":
    case "ready":
    case "failed":
    case "requester_access_lost":
      return { status: "applied", outcome };
    default:
      return outcome satisfies never;
  }
}

function value<T>(result: Result<T, { readonly _tag: string }>) {
  if (!result.ok) throw new Error(result.error._tag);
  return result.value;
}

export async function applyRestorePlan(
  plan: RestorePlan,
  {
    db,
    objectStore,
    scope,
    resolveScanner,
    onlyPlannedExports = false,
  }: RestoreDependencies,
) {
  const ordered = plan.fixes.toSorted((a, b) => order[a._tag] - order[b._tag]);
  const plannedExportIds = new Set(
    ordered
      .filter((fix) => fix._tag === "reclaim_workspace_export")
      .map((fix) => fix.id),
  );
  if (
    scope._tag === "workspace" &&
    ordered.some((fix) => fix.workspaceId !== scope.workspaceId)
  )
    throw new Error("fix outside restore scope");
  const scanner = ordered.some(
    (fix) => fix._tag === "fail_missing_version" || fix._tag === "reclaim_scan",
  )
    ? resolveScanner()
    : undefined;
  const leaseSeconds = resolveArtefactScanLeaseSeconds(scanner);
  const missing = createArtefactScanRuntime(db, {
    objectStore,
    scanner,
    leaseSeconds,
    missingObject: "fail",
  });
  const scan = createArtefactScanRuntime(db, {
    objectStore,
    scanner,
    leaseSeconds,
  });
  const handoff = createHandoffExportRuntime(db, { objectStore });
  const claimedExports = new Map<string, Disposition>();
  let existingExportKeys: Set<string> | undefined;
  async function loadExistingExportKeys(): Promise<Set<string>> {
    if (existingExportKeys !== undefined) return existingExportKeys;
    const keys = new Set<string>();
    const seenPrefixes = new Set<string>();
    for (const fix of ordered) {
      if (fix._tag !== "reclaim_workspace_export") continue;
      const prefix = fix.workspaceId + "/exports/" + fix.id;
      if (seenPrefixes.has(prefix)) continue;
      seenPrefixes.add(prefix);
      for (let offset = 0; ; offset += 100) {
        const listed = await objectStore.listObjects(
          "workspace-exports",
          prefix,
          { offset, limit: 100 },
        );
        if (!listed.ok) {
          if (listed.error._tag === "ObjectNotFound") break;
          throw new Error(listed.error._tag);
        }
        for (const entry of listed.value) {
          if (!entry.folder) keys.add(prefix + "/" + entry.name);
        }
        if (listed.value.length < 100) break;
      }
    }
    existingExportKeys = keys;
    return keys;
  }
  async function apply(fix: RestoreFix): Promise<Disposition> {
    const { workspaceId, id } = fix;
    const workspace = parseWorkspaceId(workspaceId);
    if (!workspace.ok) throw new Error("invalid restore workspace");
    switch (fix._tag) {
      case "fail_missing_version":
      case "reclaim_scan": {
        const runtime = fix._tag === "fail_missing_version" ? missing : scan;
        return workerDisposition(
          value(
            await runtime.runScanVersion({
              workspaceId,
              artefactVersionId: id,
            }),
          ).outcome,
        );
      }
      case "reclaim_handoff_export":
        return workerDisposition(
          value(
            await handoff.runExportZip({ workspaceId, handoffExportId: id }),
          ).outcome,
        );
      case "reclaim_workspace_export": {
        if (scope._tag === "workspace")
          return { status: "deferred", reason: "unscoped_claim" };
        const existing = claimedExports.get(id);
        if (existing !== undefined) return existing;
        const existingKeys = await loadExistingExportKeys();
        const transact = createComplianceWorkerTransaction(db);
        for (let step = 0; step < MAX_WORKSPACE_EXPORT_CLAIMS; step++) {
          let exportId: string | undefined;
          let isClaimTx = true;
          let outcome: Awaited<ReturnType<typeof runWorkspaceExport>>;
          try {
            outcome = await runWorkspaceExport(db, objectStore, {
              transaction: (run) => {
                const checkingClaim = isClaimTx;
                isClaimTx = false;
                return transact(async (tx) => {
                  const result = await run(tx);
                  if (
                    checkingClaim &&
                    result.ok &&
                    isRecord(result.value) &&
                    typeof result.value.exportId === "string"
                  ) {
                    if (
                      onlyPlannedExports &&
                      !plannedExportIds.has(result.value.exportId)
                    )
                      throw new UnreviewedExportClaimError(
                        result.value.exportId,
                      );
                    if (
                      result.value.outcome === "claimed" &&
                      typeof result.value.storageObjectKey === "string" &&
                      existingKeys.has(result.value.storageObjectKey)
                    )
                      throw new CollidingExportObjectError(
                        result.value.exportId,
                        result.value.storageObjectKey,
                      );
                    exportId = result.value.exportId;
                  }
                  return result;
                });
              },
            });
          } catch (error) {
            if (error instanceof UnreviewedExportClaimError)
              return { status: "deferred", reason: "unscoped_claim" };
            if (error instanceof CollidingExportObjectError)
              return {
                status: "deferred",
                reason:
                  error.exportId === id ? "existing_object" : "unscoped_claim",
              };
            throw error;
          }
          if (outcome === "invalid_input")
            throw new Error("invalid workspace export claim");
          if (outcome === "idle") return { status: "skipped", outcome: "idle" };
          if (outcome === "deferred")
            return {
              status: "deferred",
              reason: exportId === id ? "existing_object" : "unscoped_claim",
            };
          const disposition: Disposition = {
            status: outcome === "stale" ? "skipped" : "applied",
            outcome,
            ...(exportId === undefined ? {} : { exportId }),
          };
          if (exportId !== undefined) claimedExports.set(exportId, disposition);
          if (exportId === id) return disposition;
        }
        return { status: "deferred", reason: "unscoped_claim" };
      }
      case "reconcile_storage":
      case "reconcile_counters": {
        const outcome =
          fix._tag === "reconcile_storage"
            ? value(await reconcileStorageUsage(db, workspace.value)).outcome
            : value(await reconcileUsageCounters(db, workspace.value, id))
                .outcome;
        if (outcome !== "reconciled")
          throw new Error("invalid reconciliation input");
        return { status: "applied", outcome };
      }
      case "delete_orphan": {
        const separator = id.indexOf("/");
        const bucket = id.slice(0, separator);
        const key = id.slice(separator + 1);
        if (!(
          (bucket === "artefacts" && key.startsWith(workspaceId + "/")) ||
          (bucket === "workspace-exports" &&
            key.startsWith(workspaceId + "/exports/"))
        ))
          throw new Error("orphan outside restore scope");
        value(await objectStore.deleteObject(bucket, key));
        return { status: "applied", outcome: "deleted" };
      }
      default:
        return fix._tag satisfies never;
    }
  }
  try {
    const fixes = [];
    const deferred = [...plan.deferred];
    for (const fix of ordered) {
      const disposition = await apply(fix);
      fixes.push({ ...fix, ...disposition });
      if (disposition.status === "deferred")
        deferred.push({
          workspaceId: fix.workspaceId,
          id: fix.id,
          reason: disposition.reason,
        });
    }
    return { fixes, deferred, unrecoverable: plan.unrecoverable };
  } finally {
    await Promise.all([missing.dispose(), scan.dispose(), handoff.dispose()]);
  }
}
