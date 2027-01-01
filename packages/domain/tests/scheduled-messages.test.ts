import { expect, test } from "bun:test";
import { Effect } from "effect";
import { parseScheduleMessage } from "../src";

test("[control:schedule-window] validate UTC dates and send rules before looking up a replay", () => {
  const now = Date.UTC(2027, 1, 1);
  const accepts = (sendAt: string, key = "order", broadcastToChannel = false) =>
    Effect.runSync(
      Effect.isSuccess(
        parseScheduleMessage(
          {
            conversationId: "80000000-0000-4000-8000-000000000001",
            blocks: [{ type: "text", text: "Check the invoice." }],
            idempotencyKey: key,
            broadcastToChannel,
            sendAt,
          },
          now,
        ),
      ),
    );
  const past = "2027-01-31T23:59:59.000Z";
  expect(accepts(past)).toBe(true);
  expect(accepts("2027-02-29T01:00:00Z")).toBe(false);
  expect(accepts("2027-02-01T01:00:00")).toBe(false);
  expect(accepts("noon")).toBe(false);
  expect(accepts(past, "invoice", true)).toBe(false);
  expect(accepts(past, "scheduled:80000000-0000-4000-8000-000000000001")).toBe(
    false,
  );
});
