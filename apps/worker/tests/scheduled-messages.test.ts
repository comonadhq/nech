import { expect, test } from "bun:test";
import { scheduleMessageInTx, withRlsTransaction } from "@nech/db";
import {
  fixture,
  must,
} from "../../../packages/db/tests/b17-schema-counts.test";
import {
  key,
  office,
} from "../../../packages/db/tests/pending-messages-fixture";
import { WORKER_RUNTIME_URL } from "../../../packages/db/tests/test-env";
import {
  createConfiguredScheduledMessageSweepRuntime,
  sweepScheduledMessagesTask,
} from "../src";

test("[control:schedule-worker] a due post commits once before the delivery notification", () =>
  fixture(async (f) => {
    expect(sweepScheduledMessagesTask.id).toBe("sweep-scheduled-messages");
    const { alice, chat } = await office(f);
    const room = await chat(alice);
    const { scheduledMessageId } = must(
      await withRlsTransaction(f.db, f.human, (tx) =>
        scheduleMessageInTx(tx, {
          _tag: "SendMessage",
          conversationId: room,
          idempotencyKey: key(),
          blocks: [{ type: "text", text: "The order ships today." }],
          sendAt: new Date(Date.now() + 3600000).toISOString(),
        }),
      ),
    );
    await f.admin`update public.scheduled_messages set send_at=now() where id=${scheduledMessageId}`;
    const sent: string[] = [];
    const { runtime, close } = createConfiguredScheduledMessageSweepRuntime(
      { WORKER_DATABASE_URL: WORKER_RUNTIME_URL },
      {
        deliveryNotifier: async ({ workspaceId, outboxId }) => {
          if (workspaceId !== f.ws) return;
          const rows =
            await f.admin`select m.id from public.messages m join public.outbox_events e on e.message_id=m.id where e.id=${outboxId} and m.idempotency_key=${"scheduled:" + scheduledMessageId}`;
          if (rows.length === 1) sent.push(outboxId);
        },
      },
    );
    try {
      await runtime.runScheduledMessageSweep();
      await runtime.runScheduledMessageSweep();
      expect(sent).toHaveLength(1);
    } finally {
      await close();
    }
  }));
