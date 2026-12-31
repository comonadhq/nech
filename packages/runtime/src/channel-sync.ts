import type { SecretCipher } from "@nech/auth";
import {
  deliverChannelSync,
  dueChannelSyncDeliveries,
  type RlsDb,
  type SyncJob,
} from "@nech/db";
export type { SyncJob };
type Deliver = Parameters<typeof deliverChannelSync>[3];
export function createChannelSyncRuntime(
  db: RlsDb,
  cipher: SecretCipher,
  send: (job: SyncJob, ...args: Parameters<Deliver>) => ReturnType<Deliver>,
) {
  return {
    due: () => dueChannelSyncDeliveries(db),
    run: (job: SyncJob) =>
      deliverChannelSync(db, cipher, job, (...args) => send(job, ...args)),
  };
}
