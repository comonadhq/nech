import { createWorkerLogger } from "../trigger.config";
import type {
  ExportHandoffZipResult,
  HandoffExportSweepResult,
} from "@nech/domain";
import {
  createHandoffExportRuntime,
  createSupabaseArtefactObjectStore,
  operationalSecretSentinels,
  resolveMalwareScannerFromEnv,
  createWorkerDb,
  redactSecrets,
  resolveSupabaseStorageConfigFromEnv,
  type ArtefactObjectStoreClient,
  type CreateHandoffExportRuntimeOptions,
  type HandoffExportProcessRuntime,
} from "@nech/runtime";
import { schedules, task, tasks } from "@trigger.dev/sdk";
import { parseWorkerDatabaseEnv } from "./delivery";

export const HANDOFF_EXPORT_TASK_MAX_DURATION_SECONDS = 60;

export {
  createHandoffExportRuntime,
  type CreateHandoffExportRuntimeOptions,
  type HandoffExportProcessRuntime,
};

export interface CreateConfiguredHandoffExportRuntimeOverrides extends Omit<
  CreateHandoffExportRuntimeOptions,
  "objectStore"
> {
  readonly objectStore?: ArtefactObjectStoreClient | undefined;
  readonly maxPoolSize?: number | undefined;
}

export function createConfiguredHandoffExportRuntime(
  env: Readonly<Record<string, string | undefined>> = process.env,
  overrides?: CreateConfiguredHandoffExportRuntimeOverrides,
): {
  readonly runtime: HandoffExportProcessRuntime;
  readonly sentinels: readonly string[];
  readonly close: () => Promise<void>;
} {
  const { workerDatabaseUrl } = parseWorkerDatabaseEnv(env);
  let objectStore = overrides?.objectStore;
  const sentinels = operationalSecretSentinels(env);
  if (objectStore === undefined) {
    const storageConfig = resolveSupabaseStorageConfigFromEnv(env);
    if (!storageConfig.ok) {
      throw new Error(storageConfig.error.reason);
    }
    sentinels.push(storageConfig.value.serviceRoleKey);
    objectStore = createSupabaseArtefactObjectStore(storageConfig.value);
  }
  resolveMalwareScannerFromEnv(env);
  const db = createWorkerDb(workerDatabaseUrl, overrides?.maxPoolSize ?? 2);
  const runtime = createHandoffExportRuntime(db, {
    objectStore,
    nowMs: overrides?.nowMs,
    leaseSeconds: overrides?.leaseSeconds,
    pageSize: overrides?.pageSize,
    budgetMs: overrides?.budgetMs,
    onWarning: overrides?.onWarning ?? createWorkerLogger(env).warn,
  });
  return {
    runtime,
    sentinels,
    close: async () => {
      await runtime.dispose();
      await db.close();
    },
  };
}

let sharedHandoffExportHandle:
  | {
      readonly runtime: HandoffExportProcessRuntime;
      readonly sentinels: readonly string[];
    }
  | undefined;

function getOrCreateHandoffExportHandle(): {
  readonly runtime: HandoffExportProcessRuntime;
  readonly sentinels: readonly string[];
} {
  if (sharedHandoffExportHandle !== undefined) {
    return sharedHandoffExportHandle;
  }
  const configured = createConfiguredHandoffExportRuntime(process.env);
  sharedHandoffExportHandle = {
    runtime: configured.runtime,
    sentinels: configured.sentinels,
  };
  return sharedHandoffExportHandle;
}

async function triggerScanForExportedArtefact(
  workspaceId: string,
  artefactVersionId: string,
  sentinels: readonly string[],
): Promise<void> {
  try {
    await tasks.trigger(
      "scan-artefact-version",
      { workspaceId, artefactVersionId },
      {
        idempotencyKey: `artefact-scan:${artefactVersionId}`,
        idempotencyKeyTTL: "1h",
      },
      { retry: { maxAttempts: 1 } },
    );
  } catch (error) {
    createWorkerLogger(process.env).warn(
      redactSecrets(
        `handoff export scan trigger deferred to sweeper (${artefactVersionId}): ${error instanceof Error ? error.message : String(error)}`,
        sentinels,
      ),
    );
  }
}

export const exportHandoffZipTask = task({
  id: "export-handoff-zip",
  maxDuration: HANDOFF_EXPORT_TASK_MAX_DURATION_SECONDS,
  retry: { maxAttempts: 1 },
  run: async (payload: {
    readonly workspaceId: string;
    readonly handoffExportId: string;
  }): Promise<ExportHandoffZipResult> => {
    const { runtime, sentinels } = getOrCreateHandoffExportHandle();
    const result = await runtime.runExportZip(payload);
    if (!result.ok) {
      throw new Error(
        `${result.error._tag}: ${redactSecrets(result.error.reason, sentinels)}`,
      );
    }
    if (
      result.value.outcome === "ready" &&
      result.value.artefactVersionId !== null
    ) {
      await triggerScanForExportedArtefact(
        result.value.workspaceId,
        result.value.artefactVersionId,
        sentinels,
      );
    }
    return result.value;
  },
});

export const sweepHandoffExportsTask = schedules.task({
  id: "sweep-handoff-exports",
  cron: "* * * * *",
  maxDuration: HANDOFF_EXPORT_TASK_MAX_DURATION_SECONDS,
  run: async (): Promise<HandoffExportSweepResult> => {
    const { runtime, sentinels } = getOrCreateHandoffExportHandle();
    const result = await runtime.runExportSweep({
      onExportReady: async ({ workspaceId, artefactVersionId }) => {
        await triggerScanForExportedArtefact(
          workspaceId,
          artefactVersionId,
          sentinels,
        );
      },
    });
    if (result.ok) {
      return result.value;
    }
    throw new Error(
      `${result.error._tag}: ${redactSecrets(result.error.reason, sentinels)}`,
    );
  },
});
