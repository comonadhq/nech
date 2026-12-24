import type { WorkspaceShellResponseDto } from "@nech/contracts";

export type UnreadMessages = NonNullable<WorkspaceShellResponseDto["unread"]>;
export type UnreadMessage = UnreadMessages["messages"][number];

export interface ReadPositionFacts {
  readonly lastReadSequence: string;
  readonly snapshotSequence: string;
  readonly unread: UnreadMessages;
  readonly seen: ReadonlySet<string>;
}

export type ReadPosition =
  | { readonly kind: "stay" }
  | { readonly kind: "advance"; readonly sequence: string };

export interface UnreadThread {
  readonly rootMessageId: string;
  readonly firstMessageId: string;
  readonly count: number;
}

export type UnreadNotice =
  | { readonly kind: "none" }
  | {
      readonly kind: "threads";
      readonly replyCount: number;
      readonly firstThread: UnreadThread;
    }
  | {
      readonly kind: "above";
      readonly count: number;
      readonly messageId: string;
    };

export const EMPTY_UNREAD: UnreadMessages = {
  messages: [],
  firstInFeed: null,
  hasMore: false,
};

export function isInFeed(message: UnreadMessage): boolean {
  return message.threadRootMessageId === null || message.broadcastToChannel;
}

export function resolveReadPosition(facts: ReadPositionFacts): ReadPosition {
  const { messages, hasMore } = facts.unread;
  const newest = messages.at(-1);
  if (newest === undefined) return { kind: "stay" };
  const firstUnseen = messages.find(
    (message) => !facts.seen.has(message.messageId),
  );
  const limit =
    firstUnseen !== undefined
      ? BigInt(firstUnseen.sequence) - 1n
      : hasMore
        ? BigInt(newest.sequence)
        : BigInt(facts.snapshotSequence);
  if (limit < BigInt(facts.lastReadSequence)) return { kind: "stay" };
  return messages.some((message) => BigInt(message.sequence) <= limit)
    ? { kind: "advance", sequence: limit.toString() }
    : { kind: "stay" };
}

export function isBehindListEnd(
  unread: UnreadMessages,
  sequence: string,
): boolean {
  const last = unread.messages.at(-1);
  return (
    unread.hasMore &&
    last !== undefined &&
    BigInt(sequence) > BigInt(last.sequence)
  );
}

export function resolveSeenSample(sample: {
  readonly sampledBefore: ReadonlySet<string>;
  readonly inView: readonly string[];
  readonly leftAtTop: readonly string[];
}): { readonly seen: readonly string[]; readonly inView: ReadonlySet<string> } {
  return {
    seen: [...sample.leftAtTop, ...sample.inView].filter((id) =>
      sample.sampledBefore.has(id),
    ),
    inView: new Set(sample.inView),
  };
}

export function unseenIn(
  unread: UnreadMessages,
  seen: ReadonlySet<string>,
): readonly UnreadMessage[] {
  const { messages, firstInFeed } = unread;
  const isListed =
    firstInFeed === null ||
    messages.some((message) => message.messageId === firstInFeed.messageId);
  return (isListed ? messages : [...messages, firstInFeed]).filter(
    (message) => !seen.has(message.messageId),
  );
}

export function groupUnreadThreads(
  unseen: readonly UnreadMessage[],
): ReadonlyMap<string, UnreadThread> {
  const threads = new Map<string, UnreadThread>();
  for (const message of unseen) {
    const rootMessageId = message.threadRootMessageId;
    if (rootMessageId === null || isInFeed(message)) continue;
    const known = threads.get(rootMessageId);
    threads.set(rootMessageId, {
      rootMessageId,
      firstMessageId: known?.firstMessageId ?? message.messageId,
      count: (known?.count ?? 0) + 1,
    });
  }
  return threads;
}

export function resolveUnreadNotice(
  unseen: readonly UnreadMessage[],
  firstVisibleSequence: string | null,
): UnreadNotice {
  const above =
    firstVisibleSequence === null
      ? []
      : unseen.filter(
          (message) =>
            isInFeed(message) &&
            BigInt(message.sequence) < BigInt(firstVisibleSequence),
        );
  const firstAbove = above[0];
  if (firstAbove !== undefined) {
    return {
      kind: "above",
      count: above.length,
      messageId: firstAbove.messageId,
    };
  }
  const threads = [...groupUnreadThreads(unseen).values()];
  const firstThread = threads[0];
  return firstThread === undefined
    ? { kind: "none" }
    : {
        kind: "threads",
        replyCount: threads.reduce((total, thread) => total + thread.count, 0),
        firstThread,
      };
}

export function resolveNewLine(facts: {
  readonly current: UnreadMessage | null;
  readonly unseen: readonly UnreadMessage[];
  readonly reader: "opens" | "follows" | "reads" | "away";
}): UnreadMessage | null {
  const firstInFeed = facts.unseen.find(isInFeed) ?? null;
  switch (facts.reader) {
    case "opens":
      return firstInFeed;
    case "follows":
      return facts.current;
    case "reads":
      return facts.current ?? firstInFeed;
    case "away": {
      const { current } = facts;
      const isCurrentRead =
        current === null ||
        firstInFeed === null ||
        BigInt(firstInFeed.sequence) > BigInt(current.sequence);
      return isCurrentRead ? (firstInFeed ?? current) : current;
    }
    default: {
      const unhandled: never = facts.reader;
      return unhandled;
    }
  }
}
