import {
  createBillingSweepRuntime,
  createWorkerDb,
  redactSecrets,
  type BillingSweepProcessRuntime,
  type CreateBillingSweepRuntimeOptions,
} from "@nech/runtime";
import { schedules } from "@trigger.dev/sdk";
import { parseWorkerDatabaseEnv } from "./delivery";

export {
  createBillingSweepRuntime,
  type BillingSweepProcessRuntime,
  type CreateBillingSweepRuntimeOptions,
};

export const BILLING_SWEEP_TASK_MAX_DURATION_SECONDS = 60;

export function createConfiguredBillingSweepRuntime(
  env: Readonly<Record<string, string | undefined>> = process.env,
  options: CreateBillingSweepRuntimeOptions & {
    readonly maxPoolSize?: number;
  } = {},
) {
  const { workerDatabaseUrl } = parseWorkerDatabaseEnv(env);
  const db = createWorkerDb(workerDatabaseUrl, options.maxPoolSize ?? 2);
  const runtime = createBillingSweepRuntime(db, options);
  return {
    runtime,
    close: async () => {
      await runtime.dispose();
      await db.close();
    },
  };
}

let shared: BillingSweepProcessRuntime | undefined;

export const sweepBillingSubscriptionsTask = schedules.task({
  id: "sweep-billing-subscriptions",
  cron: "* * * * *",
  maxDuration: BILLING_SWEEP_TASK_MAX_DURATION_SECONDS,
  run: async () => {
    shared ??= createConfiguredBillingSweepRuntime().runtime;
    const result = await shared.runBillingSweep();
    if (result.ok === false)
      throw new Error(redactSecrets(result.error.reason));
    return result.value;
  },
});
