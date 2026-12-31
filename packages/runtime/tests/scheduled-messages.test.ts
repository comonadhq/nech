import { expect, spyOn, test } from "bun:test";
import { randomUUID } from "node:crypto";
import type { ScheduleMessageInput } from "@nech/domain";
import { fixture, must } from "../../db/tests/b17-schema-counts.test";
import { createProcessRuntime, createRlsProcessLayer } from "../src";

test("[control:schedule-replay] recover the same receipt across the deadline without reopening the window", () =>
  fixture(async (f) => {
    const runtime = createProcessRuntime(createRlsProcessLayer(f.db));
    const clock = spyOn(Date, "now");
    try {
      const now = Date.now();
      const input = {
        conversationId: f.conv,
        blocks: [{ type: "text", text: "Confirm the order." }],
        idempotencyKey: randomUUID(),
        sendAt: new Date(now + 60000).toISOString(),
      };
      const post = (changes: Partial<ScheduleMessageInput> = {}) =>
        runtime.runScheduleMessage(f.human, { ...input, ...changes });
      const receipt = must(await post());
      clock.mockReturnValue(now + 12000);
      expect(await post()).toEqual({
        ok: true,
        value: { ...receipt, replayed: true },
      });
      expect(
        await post({ blocks: [{ type: "text", text: "Change the order." }] }),
      ).toMatchObject({ ok: false, error: { _tag: "Conflict" } });
      expect(await post({ sendAt: new Date(now).toISOString() })).toMatchObject(
        { ok: false, error: { _tag: "Conflict" } },
      );
      for (const sendAt of [
        input.sendAt,
        new Date(now + 31 * 86400000).toISOString(),
      ]) {
        expect(
          await post({ idempotencyKey: randomUUID(), sendAt }),
        ).toMatchObject({ ok: false, error: { _tag: "InvalidInput" } });
      }
      must(
        await runtime.runCancelScheduledMessage(f.human, {
          scheduledMessageId: receipt.scheduledMessageId,
        }),
      );
      clock.mockReturnValue(now + 61000);
      expect(await post()).toEqual({
        ok: true,
        value: { ...receipt, replayed: true, status: "cancelled" },
      });
    } finally {
      clock.mockRestore();
      await runtime.dispose();
    }
  }));
