import {
  createScheduledMessageSweepRuntime,
  createWorkerDb,
  type DeliveryNotifier,
} from "@nech/runtime";
import { schedules } from "@trigger.dev/sdk";
import { parseWorkerDatabaseEnv } from "./delivery";
import { enqueueDelivery } from "./governance";
export { createScheduledMessageSweepRuntime };
export function createConfiguredScheduledMessageSweepRuntime(
  env: Readonly<Record<string, string | undefined>> = process.env,
  options: {
    readonly maxPoolSize?: number;
    readonly deliveryNotifier?: DeliveryNotifier;
  } = {},
) {
  const { workerDatabaseUrl } = parseWorkerDatabaseEnv(env);
  const db = createWorkerDb(workerDatabaseUrl, options.maxPoolSize ?? 2);
  return {
    runtime: createScheduledMessageSweepRuntime(db, {
      deliveryNotifier: options.deliveryNotifier ?? enqueueDelivery,
    }),
    close: () => db.close(),
  };
}
let shared: ReturnType<typeof createScheduledMessageSweepRuntime> | undefined;
export const sweepScheduledMessagesTask = schedules.task({
  id: "sweep-scheduled-messages",
  cron: "* * * * *",
  maxDuration: 60,
  run: async () => {
    shared ??= createConfiguredScheduledMessageSweepRuntime().runtime;
    return shared.runScheduledMessageSweep();
  },
});
