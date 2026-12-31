import { expect, test } from "bun:test";
import { Effect } from "effect";
import { parseScheduleMessage } from "../src";

test("[control:schedule-window] allow ten seconds of transit and enforce the original send rules", () => {
  const now = Date.UTC(2027, 1, 1);
  const accepts = (delay: number, key = "order", broadcastToChannel = false) =>
    Effect.runSync(
      Effect.isSuccess(
        parseScheduleMessage(
          {
            conversationId: "80000000-0000-4000-8000-000000000001",
            blocks: [{ type: "text", text: "Check the invoice." }],
            idempotencyKey: key,
            broadcastToChannel,
            sendAt: new Date(now + delay).toISOString(),
          },
          now,
        ),
      ),
    );
  expect(accepts(49999)).toBe(false);
  expect(accepts(50000)).toBe(true);
  expect(accepts(2592000000)).toBe(true);
  expect(accepts(2592000001)).toBe(false);
  expect(accepts(60000, "invoice", true)).toBe(false);
  expect(accepts(60000, "scheduled:80000000-0000-4000-8000-000000000001")).toBe(
    false,
  );
});
