import type { DeliveryJobInput, DeliveryJobResult } from "@nech/domain";
import {
  createWorkerDb,
  createWorkerRuntime,
  redactSecrets,
  type WorkerProcessRuntime,
} from "@nech/runtime";
import { task } from "@trigger.dev/sdk";

export { createWorkerDb, createWorkerRuntime, type WorkerProcessRuntime };

let sharedTaskRuntime: WorkerProcessRuntime | undefined;

function getOrCreateTaskRuntime(): WorkerProcessRuntime {
  if (sharedTaskRuntime !== undefined) {
    return sharedTaskRuntime;
  }
  const workerDbUrl = process.env.WORKER_DATABASE_URL;
  if (workerDbUrl === undefined || workerDbUrl.trim() === "") {
    throw new Error(
      "WORKER_DATABASE_URL is required for apps/worker (nech_worker_runtime)",
    );
  }
  sharedTaskRuntime = createWorkerRuntime(createWorkerDb(workerDbUrl, 4));
  return sharedTaskRuntime;
}

export const deliverMessageTask = task({
  id: "deliver-message",
  run: async (payload: DeliveryJobInput): Promise<DeliveryJobResult> => {
    const runtime = getOrCreateTaskRuntime();
    const result = await runtime.runDeliveryJob(payload);
    if (result.ok) {
      return result.value;
    }
    throw new Error(
      `${result.error._tag}: ${redactSecrets(result.error.reason)}`,
    );
  },
});
