import {
  parseWorkspaceId,
  parseOutboxId,
  type OutboxId,
  type WorkspaceId,
} from "@nech/auth";
import { getInternalRlsClient, type RlsDb } from "./rls";

export async function sweepScheduledMessages(db: RlsDb) {
  const client = getInternalRlsClient(db);
  if (!client) throw new Error("Unrecognized worker database");
  return client.begin(async (tx) => {
    await tx`set local role nech_worker`;
    await tx`set local lock_timeout='2s'`;
    await tx`set local statement_timeout='20s'`;
    const rows =
      await tx`select outcome,workspace_id,outbox_id from private.sweep_due_scheduled_messages_in_tx(50)`;
    const counts = { sent: 0, held: 0, failed: 0, retry: 0 };
    const notifications: { workspaceId: WorkspaceId; outboxId: OutboxId }[] =
      [];
    for (const row of rows) {
      switch (row.outcome) {
        case "held":
          counts.held++;
          break;
        case "failed":
          counts.failed++;
          break;
        case "retry":
          counts.retry++;
          break;
        case "sent": {
          counts.sent++;
          if (row.outbox_id === null) break;
          const workspace = parseWorkspaceId(row.workspace_id),
            outbox = parseOutboxId(row.outbox_id);
          if (!workspace.ok || !outbox.ok)
            throw new Error("Invalid scheduled delivery");
          notifications.push({
            workspaceId: workspace.value,
            outboxId: outbox.value,
          });
          break;
        }
        default:
          throw new Error("Invalid scheduled message outcome");
      }
    }
    return { counts, notifications };
  });
}
