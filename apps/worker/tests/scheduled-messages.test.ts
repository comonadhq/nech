import { expect, test } from "bun:test";
import { scheduleMessageInTx, withRlsTransaction } from "@nech/db";
import {
  fixture,
  must,
} from "../../../packages/db/tests/b17-schema-counts.test";
import {
  key,
  office,
  say,
  idOf,
  onlyWaiting,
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
          receivedAt: new Date().toISOString(),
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

test("[control:schedule-batch] the sweep checks each sender separately and a lost notification leaves the message in the outbox", () =>
  fixture(async (f) => {
    const { alice, ai, person, chat, guest, leave } = await office(f);
    const agent = await ai(alice);
    const bob = await person();
    const room = await chat(alice, agent, bob);
    const visitor = await guest(room);
    const root = await idOf(say(f, visitor, room));
    for (const { principal } of [agent, bob, alice]) {
      must(
        await withRlsTransaction(f.db, principal, (tx) =>
          scheduleMessageInTx(tx, {
            _tag: "SendMessage",
            conversationId: room,
            threadRootMessageId: root,
            idempotencyKey: key(),
            blocks: [{ type: "text", text: "The van is here." }],
            receivedAt: new Date().toISOString(),
            sendAt: new Date(Date.now() + 3600000).toISOString(),
          }),
        ),
      );
    }
    await leave(bob);
    await f.admin`update public.scheduled_messages set send_at=created_at where conversation_id=${room}`;
    const { runtime, close } = createConfiguredScheduledMessageSweepRuntime(
      { WORKER_DATABASE_URL: WORKER_RUNTIME_URL },
      {
        deliveryNotifier: async ({ workspaceId }) => {
          if (workspaceId === f.ws) throw new Error("Offline");
        },
      },
    );
    try {
      const summary = await runtime.runScheduledMessageSweep();
      expect(summary.awaitingDeliverySweep).toBe(1);
      await runtime.runScheduledMessageSweep();
      const waiting = await onlyWaiting(f, alice);
      const rows =
        await f.admin`select sender_participant_id,status,held_pending_answer_id,failure_reason from public.scheduled_messages where conversation_id=${room} order by created_at`;
      expect(Array.from(rows)).toEqual([
        {
          sender_participant_id: agent.id,
          status: "held",
          held_pending_answer_id: waiting.id,
          failure_reason: null,
        },
        {
          sender_participant_id: bob.id,
          status: "failed",
          held_pending_answer_id: null,
          failure_reason: "membership_ended",
        },
        {
          sender_participant_id: alice.id,
          status: "sent",
          held_pending_answer_id: null,
          failure_reason: null,
        },
      ]);
      const sent =
        await f.admin`select m.sender_participant_id from public.messages m join public.outbox_events e on e.message_id=m.id where m.thread_root_message_id=${root}`;
      expect(Array.from(sent)).toEqual([{ sender_participant_id: alice.id }]);
    } finally {
      await close();
    }
  }));
