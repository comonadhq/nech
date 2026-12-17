import { createWorkerLogger } from "../trigger.config";
import type { RequestSweepResult } from "@nech/domain";
import {
  createRequestSweepRuntime,
  createWorkerDb,
  redactSecrets,
  type CreateRequestSweepRuntimeOptions,
  type RequestSweepProcessRuntime,
} from "@nech/runtime";
import { schedules } from "@trigger.dev/sdk";
import { parseWorkerDatabaseEnv } from "./delivery";

export const REQUEST_SWEEP_TASK_MAX_DURATION_SECONDS = 60;

export {
  createRequestSweepRuntime,
  type CreateRequestSweepRuntimeOptions,
  type RequestSweepProcessRuntime,
};

export function createConfiguredRequestSweepRuntime(
  env: Readonly<Record<string, string | undefined>> = process.env,
  overrides?: CreateRequestSweepRuntimeOptions & {
    readonly maxPoolSize?: number | undefined;
  },
): {
  readonly runtime: RequestSweepProcessRuntime;
  readonly close: () => Promise<void>;
} {
  const { workerDatabaseUrl } = parseWorkerDatabaseEnv(env);
  const db = createWorkerDb(workerDatabaseUrl, overrides?.maxPoolSize ?? 2);
  const runtime = createRequestSweepRuntime(db, {
    nowMs: overrides?.nowMs,
    pageSize: overrides?.pageSize,
    budgetMs: overrides?.budgetMs,
    onWarning: overrides?.onWarning ?? createWorkerLogger(env).warn,
  });
  return {
    runtime,
    close: async () => {
      await runtime.dispose();
      await db.close();
    },
  };
}

let sharedRequestSweepRuntime: RequestSweepProcessRuntime | undefined;

function getOrCreateRequestSweepRuntime(): RequestSweepProcessRuntime {
  if (sharedRequestSweepRuntime !== undefined) {
    return sharedRequestSweepRuntime;
  }
  sharedRequestSweepRuntime = createConfiguredRequestSweepRuntime(
    process.env,
  ).runtime;
  return sharedRequestSweepRuntime;
}

export const sweepExpiredRequestsTask = schedules.task({
  id: "sweep-expired-requests",
  cron: "* * * * *",
  maxDuration: REQUEST_SWEEP_TASK_MAX_DURATION_SECONDS,
  run: async (): Promise<RequestSweepResult> => {
    const runtime = getOrCreateRequestSweepRuntime();
    const result = await runtime.runRequestSweep();
    if (result.ok) {
      return result.value;
    }
    throw new Error(
      `${result.error._tag}: ${redactSecrets(result.error.reason)}`,
    );
  },
});
