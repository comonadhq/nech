import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { parseWorkspaceId } from "@nech/auth";
import { createRlsDb, readRestoreSnapshot } from "@nech/db";
import {
  planRestoreReconcile,
  type RestoreFix,
  type RestorePlan,
  type RestoreSnapshot,
} from "@nech/domain";
import {
  applyRestorePlan,
  createSupabaseArtefactObjectStore,
  isRecord,
  resolveMalwareScannerFromEnv,
  resolveSupabaseStorageConfigFromEnv,
  validateResidency,
  type RestoreObjectListing,
} from "@nech/runtime";
import postgres, { type Sql } from "postgres";

const fixTags = new Set<RestoreFix["_tag"]>([
  "fail_missing_version",
  "reclaim_scan",
  "reclaim_handoff_export",
  "reclaim_workspace_export",
  "reconcile_storage",
  "reconcile_counters",
  "delete_orphan",
]);

function isFixTag(value: unknown): value is RestoreFix["_tag"] {
  for (const tag of fixTags) {
    if (value === tag) return true;
  }
  return false;
}

function isDeferredReason(
  value: unknown,
): value is RestorePlan["deferred"][number]["reason"] {
  return (
    value === "not_due" ||
    value === "leased" ||
    value === "delivery_sweep" ||
    value === "unscoped_claim" ||
    value === "existing_object"
  );
}

function isUnrecoverableKind(
  value: unknown,
): value is RestorePlan["unrecoverable"][number]["kind"] {
  return value === "clean_version" || value === "ready_export";
}

function parseReviewedRestorePlan(raw: string): RestorePlan {
  const parsed: unknown = JSON.parse(raw);
  if (
    !isRecord(parsed) ||
    !Array.isArray(parsed.fixes) ||
    !Array.isArray(parsed.deferred) ||
    !Array.isArray(parsed.unrecoverable)
  )
    throw new Error("invalid --plan file");
  const fixes: RestoreFix[] = [];
  for (const item of parsed.fixes) {
    if (
      !isRecord(item) ||
      !isFixTag(item._tag) ||
      typeof item.workspaceId !== "string" ||
      !parseWorkspaceId(item.workspaceId).ok ||
      typeof item.id !== "string" ||
      item.id.length === 0
    )
      throw new Error("invalid --plan fix entry");
    fixes.push({ _tag: item._tag, workspaceId: item.workspaceId, id: item.id });
  }
  const deferred: RestorePlan["deferred"][number][] = [];
  for (const item of parsed.deferred) {
    if (
      !isRecord(item) ||
      !isDeferredReason(item.reason) ||
      typeof item.workspaceId !== "string" ||
      !parseWorkspaceId(item.workspaceId).ok ||
      typeof item.id !== "string" ||
      item.id.length === 0
    )
      throw new Error("invalid --plan deferred entry");
    deferred.push({
      reason: item.reason,
      workspaceId: item.workspaceId,
      id: item.id,
    });
  }
  const unrecoverable: RestorePlan["unrecoverable"][number][] = [];
  for (const item of parsed.unrecoverable) {
    if (
      !isRecord(item) ||
      !isUnrecoverableKind(item.kind) ||
      typeof item.workspaceId !== "string" ||
      !parseWorkspaceId(item.workspaceId).ok ||
      typeof item.id !== "string" ||
      item.id.length === 0
    )
      throw new Error("invalid --plan unrecoverable entry");
    unrecoverable.push({
      kind: item.kind,
      workspaceId: item.workspaceId,
      id: item.id,
    });
  }
  return { fixes, deferred, unrecoverable };
}

export function parseRestoreOptions(args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      apply: { type: "boolean", default: false },
      workspace: { type: "string" },
      "grace-hours": { type: "string", default: "24" },
      plan: { type: "string" },
    },
  });
  const hours = Number(values["grace-hours"]);
  const graceMs = hours * 3600000;
  if (hours < 1 || !Number.isFinite(graceMs))
    throw new Error("invalid --grace-hours");
  let scope: RestoreSnapshot["scope"] = { _tag: "cluster" };
  if (values.workspace !== undefined) {
    const workspace = parseWorkspaceId(values.workspace);
    if (!workspace.ok) throw new Error("invalid --workspace");
    scope = { _tag: "workspace", workspaceId: workspace.value };
  }
  if (values.plan !== undefined) {
    if (!values.apply || values.plan.trim() === "")
      throw new Error("invalid --plan");
    return { apply: values.apply, scope, graceMs, planPath: values.plan };
  }
  return { apply: values.apply, scope, graceMs };
}

export async function planRestoreDrill(
  admin: Sql,
  store: RestoreObjectListing,
  options: ReturnType<typeof parseRestoreOptions>,
  nowMs = Date.now(),
) {
  const snapshot = await readRestoreSnapshot(
    admin,
    options.scope,
    nowMs,
    options.graceMs,
  );
  const blobs: RestoreSnapshot["blobs"][number][] = [];
  const workspaceIds = new Set<string>(snapshot.workspaceIds);
  if (options.scope._tag === "workspace") {
    workspaceIds.add(options.scope.workspaceId);
  } else if (store.listRootFolders !== undefined) {
    for (const bucket of ["artefacts", "workspace-exports"]) {
      const roots = await store.listRootFolders(bucket);
      if (!roots.ok)
        throw new Error("restore root listing failed: " + roots.error._tag);
      for (const folder of roots.value) {
        const parsed = parseWorkspaceId(folder);
        if (parsed.ok) workspaceIds.add(parsed.value);
      }
    }
  }
  for (const workspaceId of [...workspaceIds].sort()) {
    for (const bucket of ["artefacts", "workspace-exports"]) {
      const prefix =
        bucket === "artefacts" ? workspaceId : workspaceId + "/exports";
      const listed = await store.listObjectEntries(bucket, prefix);
      if (!listed.ok)
        throw new Error("restore listing failed: " + listed.error._tag);
      for (const entry of listed.value) {
        if (entry.folder) continue;
        const createdAtMs =
          entry.created_at === null ? Number.NaN : Date.parse(entry.created_at);
        if (
          !entry.name.startsWith(prefix + "/") ||
          !Number.isFinite(createdAtMs)
        )
          throw new Error("invalid restore listing");
        blobs.push({
          workspaceId,
          id: bucket + "/" + entry.name,
          createdAtMs,
        });
      }
    }
  }
  let verifiedBlobs = blobs;
  if (store.probeObject !== undefined) {
    const referencedKeys = new Set<string>();
    for (const version of snapshot.versions) {
      if (version.deleted) continue;
      if (
        version.status === "pending" ||
        version.status === "scanning" ||
        (version.status === "clean" && version.revoked !== true)
      ) {
        referencedKeys.add(version.workspaceId + ":" + version.key);
      }
    }
    for (const row of snapshot.exports) {
      if (!row.expired && row.ready && row.key.length > 0) {
        referencedKeys.add(row.workspaceId + ":" + row.key);
      }
    }
    const kept: RestoreSnapshot["blobs"][number][] = [];
    for (const blob of blobs) {
      if (!referencedKeys.has(blob.workspaceId + ":" + blob.id)) {
        kept.push(blob);
        continue;
      }
      const separator = blob.id.indexOf("/");
      const bucket = blob.id.slice(0, separator);
      const key = blob.id.slice(separator + 1);
      const present = await store.probeObject(bucket, key);
      if (!present.ok)
        throw new Error("restore probe failed: " + present.error._tag);
      if (present.value) kept.push(blob);
    }
    verifiedBlobs = kept;
  }
  return planRestoreReconcile(
    { ...snapshot, blobs: verifiedBlobs },
    options.scope,
    nowMs,
    options.graceMs,
  );
}

export async function runRestoreDrill(
  args: string[],
  env: NodeJS.ProcessEnv,
  print: (receipt: unknown) => void,
) {
  const options = parseRestoreOptions(args);
  const residency = validateResidency(env);
  if (!residency.ok)
    throw new Error(
      `Residency violation for ${residency.error.setting}: ${residency.error.reason}`,
    );
  const url = env.NECH_RESTORE_ADMIN_DATABASE_URL;
  if (!url) throw new Error("NECH_RESTORE_ADMIN_DATABASE_URL is required");
  const config = resolveSupabaseStorageConfigFromEnv(env);
  if (!config.ok) throw new Error(config.error.reason);
  const storageStore = createSupabaseArtefactObjectStore(config.value);
  const admin = postgres(url, { max: 1 });
  try {
    const currentPlan = await planRestoreDrill(
      admin,
      {
        listObjectEntries: storageStore.listObjectEntries,
        listRootFolders: storageStore.listRootFolders,
        probeObject: storageStore.probeObject,
      },
      options,
    );
    let plan = currentPlan;
    if (options.apply && options.planPath !== undefined) {
      const reviewed = parseReviewedRestorePlan(
        readFileSync(options.planPath, "utf8"),
      );
      const currentFixes = new Set(
        currentPlan.fixes.map(
          (fix) => fix._tag + ":" + fix.workspaceId + ":" + fix.id,
        ),
      );
      plan = {
        ...currentPlan,
        fixes: reviewed.fixes.filter(
          (fix) =>
            (options.scope._tag === "cluster" ||
              fix.workspaceId === options.scope.workspaceId) &&
            currentFixes.has(fix._tag + ":" + fix.workspaceId + ":" + fix.id),
        ),
      };
    }
    if (options.apply) {
      const connectionString = env.WORKER_DATABASE_URL;
      if (!connectionString) throw new Error("WORKER_DATABASE_URL is required");
      const db = createRlsDb({ connectionString });
      try {
        print(
          await applyRestorePlan(plan, {
            db,
            objectStore: createSupabaseArtefactObjectStore(config.value),
            scope: options.scope,
            resolveScanner: () => resolveMalwareScannerFromEnv(env),
            onlyPlannedExports: options.planPath !== undefined,
          }),
        );
      } finally {
        await db.close();
      }
    } else print(plan);
    return plan.unrecoverable.length === 0 ? 0 : 3;
  } finally {
    await admin.end();
  }
}

if (import.meta.main) {
  try {
    process.exitCode = await runRestoreDrill(
      process.argv.slice(2),
      process.env,
      (receipt) => console.log(JSON.stringify(receipt)),
    );
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "restore drill failed",
    );
    process.exitCode = 1;
  }
}
