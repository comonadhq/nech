import { schedules, task, tasks } from "@trigger.dev/sdk";

import type { SecretCipher } from "@nech/auth";
import {
  channelSyncRequest,
  channelSyncReceipt,
  linearLookup,
  linearTargetId,
} from "@nech/protocols";
import {
  createWorkerDb,
  createChannelSyncRuntime,
  type SyncJob,
  sendAdapterRequest,
  type ProviderSend,
} from "@nech/runtime";
import { parseWorkerRuntimeEnv } from "./delivery";

export function channelSyncWorker(
  db: ReturnType<typeof createWorkerDb>,
  cipher: SecretCipher,
  send: ProviderSend = sendAdapterRequest,
) {
  return createChannelSyncRuntime(
    db,
    cipher,
    async (job, target, text, thread) => {
      const key = target.secret.toString();
      const headers = {
        "Content-Type": "application/json",
        "User-Agent": "Nech",
        Authorization:
          target.provider === "linear" && !key.startsWith("lin_oauth_")
            ? key
            : "Bearer " + key,
      };
      const failed = (status: number) =>
        status === 429 || status >= 500
          ? ({ code: "temporary", retry: true } as const)
          : ({ code: "rejected", retry: false } as const);
      let ref = target.targetRef;
      if (
        target.provider === "linear" &&
        !thread &&
        !/^[0-9a-f-]{36}$/i.test(ref)
      ) {
        const lookup = await send("https://api.linear.app", {
          method: "POST",
          path: "/graphql",
          headers,
          body: JSON.stringify(linearLookup(target)),
        });
        if (lookup.status !== 200) return failed(lookup.status);
        ref = linearTargetId(target, lookup.body.toString());
        if (!ref) return failed(400);
      }
      const request = channelSyncRequest(
        { provider: target.provider, targetRef: ref, team: target.team },
        job.deliveryId,
        text,
        thread,
      );
      const response = await send(request.origin, {
        method: "POST",
        path: request.path,
        headers,
        body: JSON.stringify(request.body),
      });
      if (response.status < 200 || response.status >= 300)
        return failed(response.status);
      const receipt = channelSyncReceipt(target, response.body.toString());
      if (!receipt) return failed(400);
      return { id: receipt.id, thread: thread ?? receipt.thread };
    },
  );
}
let shared: ReturnType<typeof channelSyncWorker> | undefined;
function runtime() {
  if (shared) return shared;
  const { workerDatabaseUrl, cipher } = parseWorkerRuntimeEnv(process.env);
  shared = channelSyncWorker(createWorkerDb(workerDatabaseUrl, 2), cipher);
  return shared;
}
export const deliverChannelSyncTask = task({
  id: "deliver-channel-sync",
  maxDuration: 60,
  retry: { maxAttempts: 1 },
  run: (job: SyncJob) => runtime().run(job),
});
export const sweepChannelSyncDeliveriesTask = schedules.task({
  id: "sweep-channel-sync-deliveries",
  cron: "* * * * *",
  maxDuration: 60,
  run: async () => {
    const jobs = await runtime().due();
    if (jobs.length)
      await tasks.batchTrigger<typeof deliverChannelSyncTask>(
        "deliver-channel-sync",
        jobs.map((payload) => ({ payload })),
      );
  },
});
