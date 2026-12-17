import { parseArgs } from "node:util";
import { parseWorkspaceId } from "@nech/auth";
import { createRlsDb, readRestoreSnapshot } from "@nech/db";
import { planRestoreReconcile, type RestoreSnapshot } from "@nech/domain";
import {
  applyRestorePlan,
  createSupabaseArtefactObjectStore,
  resolveMalwareScannerFromEnv,
  resolveSupabaseStorageConfigFromEnv,
  validateResidency,
  type RestoreObjectListing,
} from "@nech/runtime";
import postgres, { type Sql } from "postgres";

export function parseRestoreOptions(args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      apply: { type: "boolean", default: false },
      workspace: { type: "string" },
      "grace-hours": { type: "string", default: "24" },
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
  return planRestoreReconcile(
    { ...snapshot, blobs },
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
    const plan = await planRestoreDrill(
      admin,
      {
        listObjectEntries: storageStore.listObjectEntries,
        listRootFolders: storageStore.listRootFolders,
      },
      options,
    );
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
