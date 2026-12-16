import { task, schedules, tasks } from "@trigger.dev/sdk";
import {
  createAdapterDeliveryRuntime,
  createWorkerDb,
  registerAdapterQueue,
  type AdapterWorkerOptions,
} from "@nech/runtime";
import {
  buildResendEmailBody,
  buildSendMessageBody,
  replyTokenMac,
  callbackMac,
  buildReplyAddress,
  buildCallbackData,
} from "@nech/protocols";
import { parseWorkerRuntimeEnv } from "./delivery";
const enqueue: AdapterWorkerOptions["enqueue"] = async (job, options) => {
  await tasks.trigger("deliver-adapter", job, options);
};
registerAdapterQueue(enqueue);
let shared: ReturnType<typeof createAdapterDeliveryRuntime> | undefined;
function runtime() {
  if (shared) return shared;
  const { workerDatabaseUrl, cipher } = parseWorkerRuntimeEnv(process.env);
  shared = createAdapterDeliveryRuntime(createWorkerDb(workerDatabaseUrl, 2), {
    cipher,
    enqueue,
    buildResendEmailBody,
    buildSendMessageBody,
    replyTokenMac,
    callbackMac,
    buildReplyAddress,
    buildCallbackData,
  });
  return shared;
}
export const deliverAdapterTask = task({
  id: "deliver-adapter",
  maxDuration: 60,
  retry: { maxAttempts: 1 },
  run: (job: { workspaceId: string; adapterDeliveryId: string }) =>
    runtime().runAdapterDelivery(job),
});
export const sweepAdapterDeliveriesTask = schedules.task({
  id: "sweep-adapter-deliveries",
  cron: "* * * * *",
  maxDuration: 60,
  run: () => runtime().sweepAdapterDeliveries(),
});
