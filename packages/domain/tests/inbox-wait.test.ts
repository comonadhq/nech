import { expect, test } from "bun:test";
import {
  inboxWaitPage,
  inboxWaitSignal,
  matchesInboxWait,
} from "../src/inbox-wait";

const viewer = { workspaceId: "w", participantId: "me" };
const thread = { conversationId: "a", threadRootMessageId: "root" };
const root = {
  id: "root",
  conversationId: "a",
  threadRootMessageId: null,
  senderParticipantId: "them",
};

test("[control:wait-match] wait includes the root and replies, excludes self and other conversations", () => {
  expect(matchesInboxWait(viewer, thread, root)).toBe(true);
  expect(
    matchesInboxWait(viewer, thread, {
      ...root,
      id: "child",
      threadRootMessageId: "root",
    }),
  ).toBe(true);
  expect(matchesInboxWait(viewer, thread, { ...root, id: "other" })).toBe(
    false,
  );
  expect(
    matchesInboxWait(viewer, thread, { ...root, conversationId: "b" }),
  ).toBe(false);
  expect(
    matchesInboxWait(viewer, {}, { ...root, senderParticipantId: "me" }),
  ).toBe(false);
});

test("[control:wait-cursor] wait advances only through returned items, including above Number.MAX_SAFE_INTEGER", () => {
  for (const filter of [{}, thread]) {
    const afterCursor = "9007199254740993";
    const items = [
      { inboxCursor: "9007199254740994", message: root },
      {
        inboxCursor: "9007199254740995",
        message: { ...root, senderParticipantId: "me" },
      },
    ];
    expect(inboxWaitPage(viewer, filter, afterCursor, items, false)).toEqual({
      changed: true,
      timedOut: false,
      items: items.slice(0, 1),
      hasMore: false,
      nextCursor: "9007199254740994",
    });
    expect(
      inboxWaitPage(viewer, filter, afterCursor, items.slice(1), false),
    ).toEqual({
      changed: false,
      timedOut: true,
      items: [],
      hasMore: false,
      nextCursor: afterCursor,
    });
  }
});

test("[control:wait-signal] only relevant creates, access changes and auth signals warrant a read", () => {
  const event = { t: "message.created", w: "w", c: "a", m: "child", r: "root" };
  expect(
    inboxWaitSignal(viewer, thread, { ...event, t: "message.updated" }, false),
  ).toBe("ignore");
  expect(inboxWaitSignal(viewer, thread, event, false)).toBe("read");
  expect(
    inboxWaitSignal(viewer, thread, { ...event, r: "unrelated" }, false),
  ).toBe("ignore");
  expect(
    inboxWaitSignal(viewer, thread, { ...event, w: "elsewhere" }, false),
  ).toBe("ignore");
  expect(
    inboxWaitSignal(
      viewer,
      thread,
      { t: "membership.changed", w: "w", p: "me", c: "a" },
      false,
    ),
  ).toBe("verify");
  expect(inboxWaitSignal(viewer, thread, { t: "auth.connection" }, true)).toBe(
    "verify",
  );
});
