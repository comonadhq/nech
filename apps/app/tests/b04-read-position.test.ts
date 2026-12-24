import { describe, expect, test } from "bun:test";
import {
  groupUnreadThreads,
  resolveNewLine,
  resolveReadPosition,
  resolveSeenSample,
  resolveUnreadNotice,
  unseenIn,
  type UnreadMessage,
} from "../src/lib/read-position";

type Kind = "message" | "mention" | "reply" | "broadcast";
const KINDS: readonly Kind[] = ["message", "mention", "reply", "broadcast"];

function unread(sequence: number, kind: Kind, root = "root"): UnreadMessage {
  return {
    messageId: `m${sequence}`,
    sequence: String(sequence),
    threadRootMessageId: kind === "message" || kind === "mention" ? null : root,
    broadcastToChannel: kind === "broadcast",
    mentionsViewer: kind === "mention",
  };
}

function* allKinds(length: number): Generator<readonly Kind[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const rest of allKinds(length - 1))
    for (const kind of KINDS) yield [kind, ...rest];
}

const LAST_READ = 10;
const SNAPSHOT = 30;

function* allFacts() {
  for (const kinds of allKinds(4)) {
    const messages = kinds.map((kind, index) =>
      unread(LAST_READ + 2 + index * 3, kind),
    );
    for (const hasMore of [false, true])
      for (let bits = 0; bits < 2 ** messages.length; bits += 1) {
        const seen = new Set(
          messages
            .filter((_, index) => (bits >> index) % 2 === 1)
            .map((message) => message.messageId),
        );
        yield { messages, hasMore, seen };
      }
  }
}

function positionOf(facts: {
  readonly messages: readonly UnreadMessage[];
  readonly hasMore: boolean;
  readonly seen: ReadonlySet<string>;
}): number {
  const position = resolveReadPosition({
    lastReadSequence: String(LAST_READ),
    snapshotSequence: String(SNAPSHOT),
    unread: {
      messages: facts.messages,
      firstInFeed: null,
      hasMore: facts.hasMore,
    },
    seen: facts.seen,
  });
  return position.kind === "advance" ? Number(position.sequence) : LAST_READ;
}

describe("Read position", () => {
  test("[control:b04-never-pass-unseen] no unseen Mention, reply or Message is at or below the new position, for each mix of 4", () => {
    let checked = 0;
    for (const facts of allFacts()) {
      const position = positionOf(facts);
      for (const message of facts.messages)
        if (!facts.seen.has(message.messageId))
          expect(position).toBeLessThan(Number(message.sequence));
      expect(position).toBeLessThanOrEqual(SNAPSHOT);
      checked += 1;
    }
    expect(checked).toBe(4 ** 4 * 2 * 2 ** 4);
  });

  test("[control:b04-monotone-position] one more seen Message never lowers the position, and the position never goes back", () => {
    for (const facts of allFacts()) {
      const before = positionOf(facts);
      expect(before).toBeGreaterThanOrEqual(LAST_READ);
      for (const message of facts.messages)
        expect(
          positionOf({
            ...facts,
            seen: new Set([...facts.seen, message.messageId]),
          }),
        ).toBeGreaterThanOrEqual(before);
    }
  });

  test("[control:b04-position-end] all seen gives the snapshot, and a cut list gives only its last Message", () => {
    const messages = [unread(12, "message"), unread(15, "reply")];
    const seen = new Set(["m12", "m15"]);
    expect(positionOf({ messages, hasMore: false, seen })).toBe(SNAPSHOT);
    expect(positionOf({ messages, hasMore: true, seen })).toBe(15);
    expect(positionOf({ messages: [], hasMore: false, seen })).toBe(LAST_READ);
  });

  test("[control:b04-seen-sample] a Message that a normal scroll carries out at the top is seen, and a jump leaves the Messages between unseen", () => {
    const first = resolveSeenSample({
      sampledBefore: new Set(),
      inView: ["m1", "m2"],
      leftAtTop: [],
    });
    expect(first.seen).toEqual([]);
    const scrolled = resolveSeenSample({
      sampledBefore: first.inView,
      inView: ["m2", "m3"],
      leftAtTop: ["m1"],
    });
    expect(scrolled.seen).toEqual(["m1", "m2"]);
    const jumped = resolveSeenSample({
      sampledBefore: scrolled.inView,
      inView: ["m9"],
      leftAtTop: ["m3", "m4", "m5", "m6", "m7", "m8"],
    });
    expect(jumped.seen).toEqual(["m3"]);
    const backUp = resolveSeenSample({
      sampledBefore: jumped.inView,
      inView: ["m4"],
      leftAtTop: [],
    });
    expect(backUp.seen).toEqual([]);
  });

  test("[control:b04-unread-threads] replies count for their Thread, and a reply that the Channel also shows does not", () => {
    const unseen = [
      unread(12, "reply", "a"),
      unread(13, "broadcast", "a"),
      unread(14, "reply", "b"),
      unread(15, "reply", "a"),
    ];
    expect([...groupUnreadThreads(unseen).values()]).toEqual([
      { rootMessageId: "a", firstMessageId: "m12", count: 2 },
      { rootMessageId: "b", firstMessageId: "m14", count: 1 },
    ]);
    expect(resolveUnreadNotice(unseen, "14")).toEqual({
      kind: "above",
      count: 1,
      messageId: "m13",
    });
    expect(resolveUnreadNotice(unseen, "13")).toEqual({
      kind: "threads",
      replyCount: 3,
      firstThread: { rootMessageId: "a", firstMessageId: "m12", count: 2 },
    });
    expect(resolveUnreadNotice([unread(20, "message")], "13")).toEqual({
      kind: "none",
    });
  });

  test("[control:b04-new-line] the line stays while the person reads, and moves only when they were away and read all before it", () => {
    const first = unread(12, "message");
    const second = unread(15, "message");
    const reply = unread(11, "reply");
    const unseen = unseenIn(
      { messages: [reply, first], firstInFeed: second, hasMore: true },
      new Set(["m12"]),
    );
    expect(unseen).toEqual([reply, second]);
    expect(
      resolveNewLine({
        current: null,
        unseen: [reply, first, second],
        reader: "opens",
      }),
    ).toBe(first);
    expect(resolveNewLine({ current: first, unseen, reader: "reads" })).toBe(
      first,
    );
    expect(
      resolveNewLine({ current: null, unseen, reader: "follows" }),
    ).toBeNull();
    expect(resolveNewLine({ current: null, unseen, reader: "reads" })).toBe(
      second,
    );
    expect(resolveNewLine({ current: first, unseen, reader: "away" })).toBe(
      second,
    );
    expect(
      resolveNewLine({
        current: first,
        unseen: [first, second],
        reader: "away",
      }),
    ).toBe(first);
    expect(
      resolveNewLine({ current: first, unseen: [reply], reader: "away" }),
    ).toBe(first);
  });
});
