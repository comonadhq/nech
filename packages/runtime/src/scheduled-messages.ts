import { sweepScheduledMessages, type RlsDb } from "@nech/db";
import type { DeliveryNotifier } from "./runtime";
export function createScheduledMessageSweepRuntime(
  db: RlsDb,
  options: { readonly deliveryNotifier: DeliveryNotifier },
) {
  return {
    async runScheduledMessageSweep() {
      const { counts, notifications } = await sweepScheduledMessages(db);
      const queued = await Promise.allSettled(
        notifications.map(({ workspaceId, outboxId }) =>
          options.deliveryNotifier({
            workspaceId,
            outboxId,
            idempotencyKey: "outbox:" + outboxId,
          }),
        ),
      );
      if (counts.retry > 0)
        throw new Error(
          "A scheduled message could not be processed. It remains pending.",
        );
      return {
        sent: counts.sent,
        held: counts.held,
        failed: counts.failed,
        awaitingDeliverySweep: queued.filter(
          (item) => item.status === "rejected",
        ).length,
      };
    },
  };
}
