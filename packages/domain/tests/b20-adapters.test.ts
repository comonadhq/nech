import { test, expect } from "bun:test";
import {
  REQUEST_STATUS_VALUES,
  type RequestStatus,
  toA2aTaskState,
  toA2aTaskStatus,
  buildOutboundA2aEnvelope,
} from "../src";
import {
  replyTokenMac,
  replyTokenMatches,
  buildReplyAddress,
  parseReplyAddress,
} from "../../protocols/src/email";
import {
  callbackMac,
  callbackMatches,
  buildCallbackData,
  parseCallbackData,
} from "../../protocols/src/telegram";
test("[control:b20-reply-token] rejects every changed MAC byte and a changed delivery or decision", () => {
  const id = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
    key = Buffer.alloc(32, 5);
  const email = replyTokenMac(key, id),
    callback = callbackMac(key, id, "a");
  const address = buildReplyAddress(id, email, "example.org"),
    data = buildCallbackData("a", id, callback);
  expect(address.indexOf("@")).toBe(49);
  expect(Buffer.byteLength(data)).toBe(45);
  expect(parseReplyAddress(address, "example.org")).toEqual({
    ok: true,
    value: { deliveryId: id, mac10: email },
  });
  expect(parseCallbackData(data)).toEqual({
    ok: true,
    value: { deliveryId: id, mac10: callback, decision: "a" },
  });
  expect(replyTokenMatches(key, id, email)).toBe(true);
  expect(
    callbackMatches(key, { deliveryId: id, mac10: callback, decision: "a" }),
  ).toBe(true);
  expect(
    callbackMatches(key, { deliveryId: id, mac10: callback, decision: "d" }),
  ).toBe(false);
  expect(replyTokenMatches(key, "b" + id.slice(1), email)).toBe(false);
  for (let i = 0; i < 10; i++) {
    function changed(mac: Uint8Array) {
      return mac.map((byte, index) => (index === i ? byte ^ 1 : byte));
    }
    expect(replyTokenMatches(key, id, changed(email))).toBe(false);
    expect(
      callbackMatches(key, {
        deliveryId: id,
        mac10: changed(callback),
        decision: "a",
      }),
    ).toBe(false);
  }
});
test("[control:b20-a2a-task-map] maps all request states and preserves the frozen data part", () => {
  const expected = {
    requested: "submitted",
    accepted: "working",
    needs_input: "input-required",
    submitted: "working",
    completed: "completed",
    declined: "rejected",
    failed: "failed",
    expired: "failed",
    cancelled: "canceled",
  } as const satisfies Record<RequestStatus, string>;
  for (const status of REQUEST_STATUS_VALUES)
    expect(toA2aTaskStatus(toA2aTaskState(status), new Date(0))).toEqual({
      state: expected[status],
      timestamp: "1970-01-01T00:00:00.000Z",
    });
  const body = '{ "n": 1.0 }';
  const envelope = buildOutboundA2aEnvelope("d", "c", body);
  expect(envelope).toContain(body);
  expect(JSON.parse(envelope)).toEqual({
    jsonrpc: "2.0",
    id: "d",
    method: "message/send",
    params: {
      message: {
        kind: "message",
        role: "agent",
        messageId: "d",
        contextId: "c",
        parts: [{ kind: "data", data: { n: 1 } }],
      },
    },
  });
});
