import { expect, test } from "bun:test";
import { createFormSender } from "../src/lib/form-send";
import {
  emptyDraft,
  keepDraft,
  keptText,
  type GuestDrafts,
} from "../src/lib/guest-drafts";
import { mergeGuestMessages, feedTop } from "../src/lib/guest-history";
import {
  formatMessageTimestamp,
  formatDayDividerLabel,
} from "../src/lib/message-feed-model";

test("[control:guest-draft-store] each draft keeps its own files and retry through other drafts and sends", async () => {
  let key = 0;
  const draft = (text: string) => ({
    ...emptyDraft,
    text,
    tickedVersionIds: [text],
    sender: createFormSender(() => String(++key)),
  });
  const main = keepDraft(new Map(), null, draft(" Main draft "));
  expect(keptText(main)).toBe(" Main draft ");
  const a = draft("Reply A");
  const b = draft("Reply B");
  const all: GuestDrafts = keepDraft(keepDraft(main, "a", a), "b", b);
  const keys: string[] = [];
  const lost = async (id: string) => {
    keys.push(id);
    return {
      ok: false,
      code: "NETWORK_ERROR",
      status: 0,
      hasEnded: false,
    } as const;
  };
  await all.get("a")?.sender?.send("same", lost);
  await all.get("b")?.sender?.send("same", lost);
  const rest = keepDraft(all, "a", emptyDraft);
  await rest.get("b")?.sender?.send("same", lost);
  expect(keys).toEqual(["1", "2", "2"]);
  expect(rest.has("a")).toBe(false);
  expect(rest.get("b")?.tickedVersionIds).toEqual(["Reply B"]);
  expect(keptText(rest)).toBe("Main chat\n Main draft \n\nThread 1\nReply B");
  expect(keptText(all)).toBe(
    "Main chat\n Main draft \n\nThread 1\nReply A\n\nThread 2\nReply B",
  );
  expect(keptText(keepDraft(rest, null, emptyDraft))).toBe("Reply B");
});

test("[control:guest-history-merge] overlapping pages and repeated updates keep earlier rows in sequence order", () => {
  const one = { id: "a", sequence: "1", value: "first" };
  const two = { id: "b", sequence: "2", value: "second" };
  const ten = { id: "c", sequence: "10", value: "latest" };
  const edit = { ...two, value: "changed" };
  const older = [one, two];
  const head = [two, ten];
  const update = [edit, ten];
  const merge = mergeGuestMessages;
  const all = merge(older, head);
  expect(all).toEqual([one, two, ten]);
  expect(merge(all, update)).toEqual([one, edit, ten]);
  expect(merge(merge(older, head), update)).toEqual(
    merge(older, merge(head, update)),
  );
  expect(merge([], all)).toEqual(all);
  expect(merge(all, [])).toEqual(all);
  expect(merge(all, all)).toEqual(all);
  expect(older).toEqual([one, two]);
  expect(feedTop({ top: 12, height: 110.5, atBottom: false }, 150)).toBe(51.5);
  expect(feedTop({ top: 12, height: 110.5, atBottom: true }, 150)).toBe(150);
});

test("[control:guest-local-time] local midnight starts a day and keeps the exact UTC time", () => {
  const time = {
    timeZone: "Asia/Tokyo",
    isLocal: true,
    nowIso: "2026-12-30T17:00:00Z",
  };
  expect(formatDayDividerLabel("2026-12-30T14:59:00Z", time)).toBe("Yesterday");
  expect(formatDayDividerLabel("2026-12-30T15:01:00Z", time)).toBe("Today");
  expect(formatMessageTimestamp("2026-12-30T15:01:00Z", time)).toEqual({
    label: "00:01",
    tooltip: "30 Dec 2026, 15:01 UTC",
  });
});
