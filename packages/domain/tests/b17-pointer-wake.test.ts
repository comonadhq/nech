import { expect, test } from "bun:test";
import {
  parseDeliveryId,
  parseWorkspaceId,
  parseConversationId,
  parseMessageId,
  type Result,
} from "@nech/auth";
import { Schema, Exit } from "effect";
import {
  PointerWakeWebhookSchema,
  encodePointerBody,
  toPointerDeliveryRecord,
  toPointerWakeWebhookPayload,
} from "../src";

function must<T>(result: Result<T, string>): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

test("[control:b17-pointer-schema] a wake exposes only IDs, sequence and time, including for a reply", () => {
  const row = {
    deliveryId: must(parseDeliveryId("11111111-1111-4111-8111-111111111111")),
    workspaceId: must(parseWorkspaceId("22222222-2222-4222-8222-222222222222")),
    conversationId: must(
      parseConversationId("33333333-3333-4333-8333-333333333333"),
    ),
    messageId: must(parseMessageId("44444444-4444-4444-8444-444444444444")),
    threadRootMessageId: must(
      parseMessageId("55555555-5555-4555-8555-555555555555"),
    ),
    postedAt: new Date("2026-12-14T10:00:00.123Z"),
    sequence: 9007199254740993n,
    blocks: ["hidden"],
    senderParticipantId: "hidden",
  };
  const record = toPointerDeliveryRecord(row);
  const wake = toPointerWakeWebhookPayload(record);
  const expected = {
    event: "message.appended" as const,
    deliveryId: row.deliveryId,
    workspaceId: row.workspaceId,
    conversationId: row.conversationId,
    messageId: row.messageId,
    sequence: "9007199254740993",
    threadRootMessageId: row.threadRootMessageId,
    postedAt: "2026-12-14T10:00:00.123Z",
  };
  expect(wake).toEqual(expected);
  const encoded = encodePointerBody(wake);
  expect(JSON.parse(encoded)).toEqual(expected);
  const decode = Schema.decodeUnknownExit(PointerWakeWebhookSchema);
  expect(Exit.isSuccess(decode(expected))).toBe(true);
  for (const invalid of [
    { ...expected, blocks: [] },
    { ...expected, senderParticipantId: row.workspaceId },
    { ...expected, sequence: 42 },
    { ...expected, postedAt: undefined },
  ]) {
    expect(Exit.isFailure(decode(invalid, { onExcessProperty: "error" }))).toBe(
      true,
    );
  }
});
