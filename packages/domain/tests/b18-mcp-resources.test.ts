import { expect, test } from "bun:test";
import {
  coalescePointer,
  decideSubscribe,
  emptyMcpSessionState,
  parseEventId,
  parseResourceUri,
  planReplay,
  planResourceRead,
  removeSubscription,
  resourcePlanKey,
} from "../src";

const inbox = "nech://inbox";
const conversation = "abcdef01-1234-5678-abcd-0123456789ab";
const root = "abcd0002-4321-8765-cdef-9876543210ab";
const base = "nech://conversations/" + conversation;
const feed = base + "/messages";
const thread = base + "/threads/" + root;
const max = "9223372036854775807";
const overflow = "9223372036854775808";

test("[control:b18-resource-uri] only canonical resource paths and door queries round trip", () => {
  const valid = [
    inbox,
    feed,
    thread,
    feed.replace(conversation, conversation.toUpperCase()),
    thread.replace(root, root.toUpperCase()),
    inbox + "?unreadOnly=false",
    inbox + "?unreadOnly=true&limit=1&afterCursor=0",
    inbox + "?afterCursor=" + max,
    feed + "?beforeSequence=1",
    feed + "?limit=100&beforeSequence=" + max,
    thread + "?afterSequence=0",
    thread + "?afterSequence=" + max + "&limit=50",
    ...[inbox, feed, thread].flatMap((uri) => [
      uri + "?limit=1",
      uri + "?limit=100",
    ]),
  ];
  const invalid = [
    "",
    "nech:inbox",
    "https://inbox",
    "nech://user@inbox",
    inbox + ":80",
    inbox + "/",
    inbox + "#fragment",
    base,
    feed + "/",
    base + "/threads",
    thread + "/replies",
    feed.replace(conversation, "id"),
    thread.replace(root, "id"),
    feed.replace(conversation, " " + conversation),
    inbox + "?".padEnd(513, "a"),
    ...[inbox, feed, thread].flatMap((uri) =>
      [
        "limit=0",
        "limit=101",
        "limit=1.5",
        "limit=01",
        "limit=1&limit=2",
        "unknown=1",
      ].map((query) => uri + "?" + query),
    ),
    inbox + "?unreadOnly=0",
    inbox + "?afterCursor=" + overflow,
    inbox + "?afterCursor=-1",
    feed + "?beforeSequence=" + overflow,
    feed + "?beforeSequence=0",
    feed + "?afterSequence=1",
    thread + "?afterSequence=" + overflow,
    thread + "?afterSequence=-1",
    thread + "?beforeSequence=1",
  ];
  expect(valid.length + invalid.length).toBe(60);
  for (const uri of valid) {
    const result = parseResourceUri(uri);
    if (!result.ok) throw new Error(uri);
    expect(parseResourceUri(result.canonicalUri)).toEqual(result);
    expect(resourcePlanKey(planResourceRead(result))).toBe(
      uri.replace(/\?.*$/, "").toLowerCase(),
    );
  }
  for (const uri of invalid)
    expect(parseResourceUri(uri)).toEqual({ ok: false, reason: "invalid_uri" });
  expect<unknown>(planResourceRead(parseResourceUri(thread))).toEqual({
    door: "messages.listThread",
    uri: thread,
    input: {
      limit: 50,
      conversationId: conversation,
      threadRootMessageId: root,
    },
  });
  expect(
    planResourceRead(
      parseResourceUri(inbox + "?unreadOnly=false&afterCursor=0"),
    ),
  ).toMatchObject({
    door: "inbox.poll",
    input: { limit: 50, unreadOnly: false, afterCursor: "0" },
  });
  expect(resourcePlanKey(planResourceRead(parseResourceUri("bad")))).toBe(
    "invalid:",
  );
});

test("[control:b18-pointer-store] coalescing and unsubscribe preserve the ordered replay suffix in 2000 steps", () => {
  let state = emptyMcpSessionState();
  let seed = 18;
  const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0);
  let id = 0;
  const expected = new Map<string, number>();
  for (let step = 0; step < 2000; step++) {
    const uri = [inbox, feed, thread][random() % 3] ?? inbox;
    if (random() % 5 === 0) {
      state = removeSubscription(state, uri);
      expected.delete(uri);
    } else {
      const decision = decideSubscribe(state, uri, true, 3);
      if (decision.kind !== "ok") throw new Error(decision.kind);
      const next = coalescePointer(decision.state.store, uri);
      state = { ...decision.state, store: next.store };
      expected.set(uri, ++id);
      expect(next.id).toBe(id);
    }
    const entries = Array.from(expected, ([uri, id]) => ({ uri, id })).sort(
      (a, b) => a.id - b.id,
    );
    expect(state.store).toEqual({ nextId: id + 1, entries });
    expect(state.subscriptions).toEqual(new Set(expected.keys()));
    const cursor = random() % (id + 1);
    expect(parseEventId(String(cursor), state.store)).toBe(cursor);
    expect(planReplay(state.store, cursor)).toEqual(
      entries.filter((entry) => entry.id > cursor),
    );
  }
  for (const value of ["-1", "01", "1.2", "x", String(id + 1)])
    expect(parseEventId(value, state.store)).toBeUndefined();
  expect(decideSubscribe(state, "bad", false, 0)).toEqual({ kind: "invalid" });
  expect(decideSubscribe(state, inbox + "?limit=1", false, 0)).toEqual({
    kind: "query",
  });
  expect(decideSubscribe(state, inbox, false, 0)).toEqual({
    kind: "not_found",
  });
});
