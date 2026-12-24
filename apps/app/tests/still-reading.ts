import type { Reading } from "../src/components/feed/use-reading";

export const STILL_READING: Reading = {
  newLine: null,
  unseen: [],
  unreadThreads: new Map(),
  notice: { kind: "none" },
  view: { isAtEnd: true, firstVisibleSequence: null },
  seek: null,
  isMarking: false,
  markError: null,
  isUnseen: () => false,
  reportSeen: () => undefined,
  reportView: () => undefined,
  goToUnread: () => undefined,
  markAllRead: () => undefined,
};
