import { expect, test } from "bun:test";
import { submitSchedule } from "../src/lib/scheduled-messages";
import { EMPTY_DRAFT, threadScopeOf } from "../src/lib/chat-memory";
import {
  createTabStorage,
  OFFICE,
  openTab,
  settle,
} from "./support/typing-tab";

test("[control:schedule-kept] a reload keeps an unconfirmed schedule with the original draft until cleared", async () => {
  const store = createTabStorage();
  const { memory } = openTab(store);
  const scope = threadScopeOf(OFFICE, "order");
  memory.setDraft(scope, {
    text: "Check the invoice.",
    isAlsoForChannel: true,
  });
  const draft = memory.getDraft(scope);
  const scheduleAt = "2027-01-01T12:00:00.000Z";
  memory.setDraft(scope, { scheduleAt });
  await settle();
  const back = openTab(store).memory;
  await settle();
  expect(back.getDraft(scope)).toMatchObject({ ...draft, scheduleAt });
  expect(back.getDraft(OFFICE)).toEqual(EMPTY_DRAFT);
  back.setDraft(scope, EMPTY_DRAFT);
  back.setDraft(scope, { text: "Another invoice." });
  expect(back.getDraft(scope).scheduleAt).toBeUndefined();
  expect(back.getDraft(scope).messageKey).not.toBe(draft.messageKey);
});

test("[control:schedule-retry] retry only uncertain submissions and trust only a valid receipt", async () => {
  const receipt = { scheduledMessageId: crypto.randomUUID(), status: "sent" };
  for (const first of [
    new Error("offline"),
    new DOMException("timeout", "AbortError"),
    new Response(null, { status: 408 }),
    new Response(null, { status: 503 }),
    Response.json({}),
  ]) {
    let calls = 0;
    const result = await submitSchedule(async () => {
      if (++calls === 2) return Response.json(receipt);
      if (first instanceof Error) throw first;
      return first;
    }, "schedule");
    expect(result).toEqual({ kind: "confirmed", status: "sent" });
    expect(calls).toBe(2);
  }
  for (const status of [400, 403, 409, 422]) {
    let calls = 0;
    const request = async () => {
      calls++;
      return new Response(null, { status });
    };
    expect(await submitSchedule(request, "schedule")).toEqual({
      kind: "rejected",
      status,
    });
    expect(calls).toBe(1);
    expect(await submitSchedule(request, "check")).toEqual({
      kind: "uncertain",
    });
  }
  let calls = 0;
  expect(
    await submitSchedule(async () => {
      calls++;
      throw new Error("offline");
    }, "schedule"),
  ).toEqual({ kind: "uncertain" });
  expect(calls).toBe(2);
});
