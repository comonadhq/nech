import {
  createHeldWakeReleaseRuntime,
  createWorkerDb,
  redactSecrets,
  type HeldWakeReleaseProcessRuntime,
  type CreateHeldWakeReleaseRuntimeOptions,
  type DeliveryNotifier,
} from "@nech/runtime";
import { schedules, tasks } from "@trigger.dev/sdk";
import { parseWorkerDatabaseEnv } from "./delivery";
export {
  createHeldWakeReleaseRuntime,
  type HeldWakeReleaseProcessRuntime,
  type CreateHeldWakeReleaseRuntimeOptions,
};
export const HELD_WAKE_TASK_MAX_DURATION_SECONDS = 60;
export const enqueueDelivery: DeliveryNotifier = async ({
  workspaceId,
  outboxId,
  idempotencyKey,
}) => {
  await tasks.trigger(
    "deliver-message",
    { workspaceId, outboxId },
    { idempotencyKey, idempotencyKeyTTL: "1h" },
    { retry: { maxAttempts: 1 } },
  );
};
export function createConfiguredHeldWakeReleaseRuntime(
  env: Readonly<Record<string, string | undefined>> = process.env,
  options: Partial<CreateHeldWakeReleaseRuntimeOptions> & {
    readonly maxPoolSize?: number;
  } = {},
) {
  const { workerDatabaseUrl } = parseWorkerDatabaseEnv(env);
  const db = createWorkerDb(workerDatabaseUrl, options.maxPoolSize ?? 2);
  const runtime = createHeldWakeReleaseRuntime(db, {
    ...options,
    deliveryNotifier: options.deliveryNotifier ?? enqueueDelivery,
  });
  return {
    runtime,
    close: async () => {
      await runtime.dispose();
      await db.close();
    },
  };
}
let shared: HeldWakeReleaseProcessRuntime | undefined;
export const releaseHeldWakesTask = schedules.task({
  id: "release-held-wakes",
  cron: "* * * * *",
  maxDuration: HELD_WAKE_TASK_MAX_DURATION_SECONDS,
  run: async () => {
    shared ??= createConfiguredHeldWakeReleaseRuntime().runtime;
    const result = await shared.runHeldWakeRelease();
    if (!result.ok) throw new Error(redactSecrets(result.error.reason));
    return result.value;
  },
});
