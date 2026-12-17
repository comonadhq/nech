import {
  createSupabaseArtefactObjectStore,
  createWorkerDb,
  resolveSupabaseStorageConfigFromEnv,
  runExportExpirySweep,
  runRetentionSweep,
  runWorkspaceExport,
  runWorkspaceExportSweep,
  runWorkspaceDeletionSweep,
} from "@nech/runtime";
import { schedules, task } from "@trigger.dev/sdk";
import { parseWorkerDatabaseEnv } from "./delivery";

async function sweep(
  run: (
    db: Parameters<typeof runRetentionSweep>[0],
    store: Parameters<typeof runRetentionSweep>[1],
  ) => Promise<unknown>,
) {
  const config = resolveSupabaseStorageConfigFromEnv(process.env);
  if (!config.ok) throw new Error(config.error.reason);
  const db = createWorkerDb(parseWorkerDatabaseEnv().workerDatabaseUrl, 2);
  try {
    await run(db, createSupabaseArtefactObjectStore(config.value));
  } finally {
    await db.close();
  }
}

export const sweepRetentionTask = schedules.task({
  id: "sweep-retention",
  cron: "* * * * *",
  maxDuration: 60,
  run: () => sweep(runRetentionSweep),
});
export const expireWorkspaceExportsTask = schedules.task({
  id: "expire-workspace-exports",
  cron: "*/15 * * * *",
  maxDuration: 60,
  run: () => sweep(runExportExpirySweep),
});
export const finalizeWorkspaceDeletionsTask = schedules.task({
  id: "finalize-workspace-deletions",
  cron: "*/5 * * * *",
  maxDuration: 60,
  run: () => sweep(runWorkspaceDeletionSweep),
});

export const WORKSPACE_EXPORT_TASK_MAX_DURATION_SECONDS = 600;

export const exportWorkspaceTask = task({
  id: "export-workspace",
  maxDuration: WORKSPACE_EXPORT_TASK_MAX_DURATION_SECONDS,
  run: () => sweep(runWorkspaceExport),
});
export const sweepWorkspaceExportsTask = schedules.task({
  id: "sweep-workspace-exports",
  cron: "* * * * *",
  maxDuration: WORKSPACE_EXPORT_TASK_MAX_DURATION_SECONDS,
  run: () => sweep(runWorkspaceExportSweep),
});

export {
  runRetentionSweep,
  runWorkspaceExport,
  runWorkspaceExportSweep,
  runExportExpirySweep,
  runWorkspaceDeletionSweep,
};
