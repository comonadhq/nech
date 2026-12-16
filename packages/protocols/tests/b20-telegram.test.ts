import { test, expect } from "bun:test";
import {
  parseTelegramUpdate,
  parseTelegramCommand,
  secretTokenMatches,
  buildSendMessageBody,
  buildAnswerCallbackBody,
} from "../src";
test("[control:b20-protocol-telegram] binds replies, callbacks and commands to provider ids", () => {
  expect(secretTokenMatches("abc", "abc")).toBe(true);
  expect(secretTokenMatches("abd", "abc")).toBe(false);
  expect(secretTokenMatches(null, "abc")).toBe(false);
  const message = { message_id: 9, from: { id: 1 }, chat: { id: 2 } };
  function command(data: unknown) {
    const parsed = parseTelegramUpdate(data);
    if (!parsed.ok) throw Error(parsed.error._tag);
    return parseTelegramCommand(parsed.value);
  }
  const update = (text: string) => ({
    update_id: 1,
    message: { ...message, text },
  });
  expect(command(update("/start xyz"))).toEqual({ kind: "start", code: "xyz" });
  expect(command(update("/approve 8 OK"))).toEqual({
    kind: "decide",
    decision: "approve",
    note: "OK",
    replyTo: 8,
  });
  expect(command(update("unbound"))).toEqual({ kind: "ignore" });
  expect(
    command({
      update_id: 20,
      message: {
        message_id: 9,
        from: { id: 1 },
        chat: { id: -1001, type: "group" },
        text: "/start xyz",
      },
    }),
  ).toEqual({ kind: "ignore" });
  expect(
    command({
      update_id: 2,
      message: { ...message, text: "Hi", reply_to_message: { message_id: 8 } },
    }),
  ).toEqual({ kind: "reply", text: "Hi", replyTo: 8 });
  const callback = { id: "q", data: "a", message, from: { id: 3 } };
  for (const bad of ["\0", "\ud800"]) {
    expect(parseTelegramUpdate(update("Hi" + bad)).ok).toBe(false);
    for (const fields of [{ id: "q" + bad }, { data: "a" + bad }])
      expect(
        parseTelegramUpdate({
          update_id: 3,
          callback_query: { ...callback, ...fields },
        }).ok,
      ).toBe(false);
  }
  expect(command({ update_id: 3, callback_query: callback })).toEqual({
    kind: "callback",
    callbackQueryId: "q",
    data: "a",
  });
  expect(
    parseTelegramUpdate({
      update_id: 3,
      callback_query: { ...callback, data: "é".repeat(33) },
    }).ok,
  ).toBe(false);
  expect(parseTelegramUpdate(update("x".repeat(4097))).ok).toBe(false);
  expect(parseTelegramUpdate(update("x".repeat(4096))).ok).toBe(true);
  expect(
    JSON.parse(buildSendMessageBody({ chatId: 1, text: "a".repeat(4096) })),
  ).toEqual({ chat_id: 1, text: "a".repeat(4096) });
  expect(JSON.parse(buildAnswerCallbackBody("q", "yes"))).toEqual({
    callback_query_id: "q",
    text: "yes",
  });
});
