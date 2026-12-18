import { createWorkerLogger } from "../trigger.config";
import type { KnowledgeSweepResult } from "@nech/domain";
import {
  createKnowledgeSweepRuntime,
  createWorkerDb,
  redactSecrets,
  type CreateKnowledgeSweepRuntimeOptions,
  type KnowledgeSweepProcessRuntime,
} from "@nech/runtime";
import { schedules } from "@trigger.dev/sdk";
import { parseWorkerDatabaseEnv } from "./delivery";

export const KNOWLEDGE_SWEEP_TASK_MAX_DURATION_SECONDS = 60;

export {
  createKnowledgeSweepRuntime,
  type CreateKnowledgeSweepRuntimeOptions,
  type KnowledgeSweepProcessRuntime,
};

export function createConfiguredKnowledgeSweepRuntime(
  env: Readonly<Record<string, string | undefined>> = process.env,
  overrides?: CreateKnowledgeSweepRuntimeOptions & {
    readonly maxPoolSize?: number | undefined;
  },
): {
  readonly runtime: KnowledgeSweepProcessRuntime;
  readonly close: () => Promise<void>;
} {
  const { workerDatabaseUrl } = parseWorkerDatabaseEnv(env);
  const db = createWorkerDb(workerDatabaseUrl, overrides?.maxPoolSize ?? 2);
  const runtime = createKnowledgeSweepRuntime(db, {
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

let sharedKnowledgeSweepRuntime: KnowledgeSweepProcessRuntime | undefined;

function getOrCreateKnowledgeSweepRuntime(): KnowledgeSweepProcessRuntime {
  if (sharedKnowledgeSweepRuntime !== undefined) {
    return sharedKnowledgeSweepRuntime;
  }
  sharedKnowledgeSweepRuntime = createConfiguredKnowledgeSweepRuntime(
    process.env,
  ).runtime;
  return sharedKnowledgeSweepRuntime;
}

export const sweepExpiredKnowledgeRequestsTask = schedules.task({
  id: "sweep-expired-knowledge-requests",
  cron: "* * * * *",
  maxDuration: KNOWLEDGE_SWEEP_TASK_MAX_DURATION_SECONDS,
  run: async (): Promise<KnowledgeSweepResult> => {
    const runtime = getOrCreateKnowledgeSweepRuntime();
    const result = await runtime.runKnowledgeSweep();
    if (result.ok) {
      return result.value;
    }
    throw new Error(
      `${result.error._tag}: ${redactSecrets(result.error.reason)}`,
    );
  },
});
