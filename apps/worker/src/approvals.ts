import {
  createApprovalSweepRuntime,
  createWorkerDb,
  redactSecrets,
  type ApprovalSweepProcessRuntime,
  type CreateApprovalSweepRuntimeOptions,
} from "@nech/runtime";
import { schedules } from "@trigger.dev/sdk";
import { parseWorkerDatabaseEnv } from "./delivery";

export {
  createApprovalSweepRuntime,
  type ApprovalSweepProcessRuntime,
  type CreateApprovalSweepRuntimeOptions,
};

export const APPROVAL_SWEEP_TASK_MAX_DURATION_SECONDS = 60;

export function createConfiguredApprovalSweepRuntime(
  env: Readonly<Record<string, string | undefined>> = process.env,
  options: CreateApprovalSweepRuntimeOptions & {
    readonly maxPoolSize?: number;
  } = {},
) {
  const { workerDatabaseUrl } = parseWorkerDatabaseEnv(env);
  const db = createWorkerDb(workerDatabaseUrl, options.maxPoolSize ?? 2);
  const runtime = createApprovalSweepRuntime(db, options);
  return {
    runtime,
    close: async () => {
      await runtime.dispose();
      await db.close();
    },
  };
}

let shared: ApprovalSweepProcessRuntime | undefined;

export const sweepExpiredApprovalsTask = schedules.task({
  id: "sweep-expired-approvals",
  cron: "* * * * *",
  maxDuration: APPROVAL_SWEEP_TASK_MAX_DURATION_SECONDS,
  run: async () => {
    shared ??= createConfiguredApprovalSweepRuntime().runtime;
    const result = await shared.runApprovalSweep();
    if (result.ok === false)
      throw new Error(redactSecrets(result.error.reason));
    return result.value;
  },
});
