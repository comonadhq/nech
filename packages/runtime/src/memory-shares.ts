const MEMORY_FOR_FILES = 500_000_000;
const MEMORY_BEFORE_A_CLEANING = 400_000_000;
const MEMORY_BEFORE_THE_NEXT_CLEANING = 50_000_000;
const COPIES_OF_AN_UPLOAD = 5;

export const memoryOfUpload = (bytes: number): number =>
  bytes * COPIES_OF_AN_UPLOAD;

export interface MemoryShare {
  readonly release: () => void;
  readonly growTo: (bytes: number, signal?: AbortSignal) => Promise<boolean>;
}

export interface MemoryShares {
  readonly take: (
    bytes: number,
    signal?: AbortSignal,
  ) => Promise<MemoryShare | null>;
}

type MemoryCleaning = (giveBack: () => void) => void;

interface Waiting {
  readonly bytes: number;
  readonly start: () => void;
  holdsOthersBack: boolean;
}

export function createMemoryShares({
  limitBytes = MEMORY_FOR_FILES,
  longestWaitMs = 10_000,
  longestGrowthMs = 20_000,
  holdsOthersBackMs = 3_000,
  afterCleaning = (giveBack) => giveBack(),
}: {
  readonly limitBytes?: number;
  readonly longestWaitMs?: number;
  readonly longestGrowthMs?: number;
  readonly holdsOthersBackMs?: number;
  readonly afterCleaning?: MemoryCleaning;
} = {}): MemoryShares {
  let usedBytes = 0;
  let queue: readonly Waiting[] = [];

  const serve = (): void => {
    for (const waiting of queue) {
      if (usedBytes + waiting.bytes <= limitBytes) waiting.start();
      else if (waiting.holdsOthersBack) return;
    }
  };

  const reserve = (
    bytes: number,
    turn: "grows" | "starts",
    signal: AbortSignal | undefined,
  ): Promise<boolean> => {
    if (signal?.aborted === true) return Promise.resolve(false);
    return new Promise((resolve) => {
      const leave = (hasRoom: boolean): void => {
        queue = queue.filter((other) => other !== waiting);
        clearTimeout(end);
        clearTimeout(pass);
        signal?.removeEventListener("abort", giveUp);
        resolve(hasRoom);
      };
      const giveUp = (): void => {
        leave(false);
        serve();
      };
      const waiting: Waiting = {
        bytes,
        start: () => {
          usedBytes += bytes;
          leave(true);
        },
        holdsOthersBack: true,
      };
      const end = setTimeout(
        giveUp,
        turn === "grows" ? longestGrowthMs : longestWaitMs,
      );
      const pass =
        turn === "grows"
          ? undefined
          : setTimeout(() => {
              waiting.holdsOthersBack = false;
              serve();
            }, holdsOthersBackMs);
      signal?.addEventListener("abort", giveUp, { once: true });
      queue = turn === "grows" ? [waiting, ...queue] : [...queue, waiting];
      serve();
    });
  };

  const giveBack = (bytes: number): void =>
    afterCleaning(() => {
      usedBytes -= bytes;
      serve();
    });

  return {
    take: async (wantedBytes, signal) => {
      let heldBytes = Math.min(wantedBytes, limitBytes);
      if (!(await reserve(heldBytes, "starts", signal))) return null;
      const released = new AbortController();
      return {
        release: () => {
          if (released.signal.aborted) return;
          released.abort();
          giveBack(heldBytes);
        },
        growTo: async (totalBytes, stop) => {
          const more = Math.min(totalBytes, limitBytes) - heldBytes;
          if (more <= 0) return !released.signal.aborted;
          const ends =
            stop === undefined
              ? released.signal
              : AbortSignal.any([released.signal, stop]);
          if (!(await reserve(more, "grows", ends))) return false;
          if (released.signal.aborted) {
            giveBack(more);
            return false;
          }
          heldBytes += more;
          return true;
        },
      };
    },
  };
}

export function createMemoryCleaning({
  usedBytes = () => process.memoryUsage.rss(),
  clean = () => Bun.gc(true),
  limitBytes = MEMORY_BEFORE_A_CLEANING,
  stepBytes = MEMORY_BEFORE_THE_NEXT_CLEANING,
  pauseMs = 200,
}: {
  readonly usedBytes?: () => number;
  readonly clean?: () => void;
  readonly limitBytes?: number;
  readonly stepBytes?: number;
  readonly pauseMs?: number;
} = {}): MemoryCleaning {
  let waiting: readonly (() => void)[] = [];
  let lastCleaning = Number.NEGATIVE_INFINITY;
  let bytesAfterCleaning = 0;
  return (giveBack) => {
    const used = usedBytes();
    if (used <= limitBytes) bytesAfterCleaning = 0;
    const quietBytes = Math.max(limitBytes, bytesAfterCleaning + stepBytes);
    if (waiting.length === 0 && used <= quietBytes) {
      giveBack();
      return;
    }
    waiting = [...waiting, giveBack];
    if (waiting.length > 1) return;
    setTimeout(
      () => {
        clean();
        lastCleaning = performance.now();
        bytesAfterCleaning = usedBytes();
        const ready = waiting;
        waiting = [];
        for (const each of ready) each();
      },
      Math.max(0, lastCleaning + pauseMs - performance.now()),
    );
  };
}

export const memoryShares = createMemoryShares({
  afterCleaning: createMemoryCleaning(),
});
