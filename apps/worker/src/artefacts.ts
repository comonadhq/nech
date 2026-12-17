import { createWorkerLogger } from "../trigger.config";
import type {
  ArtefactSweepResult,
  ScanArtefactVersionResult,
} from "@nech/domain";
import {
  createArtefactScanRuntime,
  createSupabaseArtefactObjectStore,
  operationalSecretSentinels,
  resolveArtefactScanLeaseSeconds,
  resolveMalwareScannerFromEnv,
  createWorkerDb,
  redactSecrets,
  resolveSupabaseStorageConfigFromEnv,
  type ArtefactObjectStoreClient,
  type ArtefactScanProcessRuntime,
  type CreateArtefactScanRuntimeOptions,
} from "@nech/runtime";
import { schedules, task } from "@trigger.dev/sdk";
import { parseWorkerDatabaseEnv } from "./delivery";

export const ARTEFACT_SCAN_TASK_MAX_DURATION_SECONDS = 360;

export {
  createArtefactScanRuntime,
  type ArtefactScanProcessRuntime,
  type CreateArtefactScanRuntimeOptions,
};

export interface CreateConfiguredArtefactScanRuntimeOverrides extends Omit<
  CreateArtefactScanRuntimeOptions,
  "objectStore"
> {
  readonly objectStore?: ArtefactObjectStoreClient | undefined;
  readonly maxPoolSize?: number | undefined;
}

export function createConfiguredArtefactScanRuntime(
  env: Readonly<Record<string, string | undefined>> = process.env,
  overrides?: CreateConfiguredArtefactScanRuntimeOverrides,
): {
  readonly runtime: ArtefactScanProcessRuntime;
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
  const configuredScanner = resolveMalwareScannerFromEnv(env);
  const scanner = overrides?.scanner ?? configuredScanner;
  const db = createWorkerDb(workerDatabaseUrl, overrides?.maxPoolSize ?? 2);
  const runtime = createArtefactScanRuntime(db, {
    objectStore,
    scanner,
    nowMs: overrides?.nowMs,
    leaseSeconds:
      overrides?.leaseSeconds ?? resolveArtefactScanLeaseSeconds(scanner),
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

let sharedArtefactScanHandle:
  | {
      readonly runtime: ArtefactScanProcessRuntime;
      readonly sentinels: readonly string[];
    }
  | undefined;

function getOrCreateArtefactScanHandle(): {
  readonly runtime: ArtefactScanProcessRuntime;
  readonly sentinels: readonly string[];
} {
  if (sharedArtefactScanHandle !== undefined) {
    return sharedArtefactScanHandle;
  }
  const configured = createConfiguredArtefactScanRuntime(process.env);
  sharedArtefactScanHandle = {
    runtime: configured.runtime,
    sentinels: configured.sentinels,
  };
  return sharedArtefactScanHandle;
}

export const scanArtefactVersionTask = task({
  id: "scan-artefact-version",
  maxDuration: ARTEFACT_SCAN_TASK_MAX_DURATION_SECONDS,
  retry: { maxAttempts: 1 },
  run: async (payload: {
    readonly workspaceId: string;
    readonly artefactVersionId: string;
  }): Promise<ScanArtefactVersionResult> => {
    const { runtime, sentinels } = getOrCreateArtefactScanHandle();
    const result = await runtime.runScanVersion(payload);
    if (result.ok) {
      return result.value;
    }
    throw new Error(
      `${result.error._tag}: ${redactSecrets(result.error.reason, sentinels)}`,
    );
  },
});

export const sweepPendingArtefactScansTask = schedules.task({
  id: "sweep-pending-artefact-scans",
  cron: "* * * * *",
  maxDuration: ARTEFACT_SCAN_TASK_MAX_DURATION_SECONDS,
  run: async (): Promise<ArtefactSweepResult> => {
    const { runtime, sentinels } = getOrCreateArtefactScanHandle();
    const result = await runtime.runArtefactSweep();
    if (result.ok) {
      return result.value;
    }
    throw new Error(
      `${result.error._tag}: ${redactSecrets(result.error.reason, sentinels)}`,
    );
  },
});
