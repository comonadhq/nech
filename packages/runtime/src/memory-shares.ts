const MEMORY_FOR_FILES = 500_000_000;
const MEMORY_BEFORE_A_CLEANING = 400_000_000;
const COPIES_OF_AN_UPLOAD = 5;
const COPIES_OF_A_PICTURE_FILE = 2;
const PICTURE_PROCESS_BYTES = 85_000_000;
const BYTES_OF_A_POINT = 5;
const BYTES_OF_A_JPEG_POINT = 3;

export const memoryOfUpload = (bytes: number): number =>
  bytes * COPIES_OF_AN_UPLOAD;

export const memoryOfPicture = ({
  bytes,
  points,
  mimeType,
}: {
  readonly bytes: number;
  readonly points: number;
  readonly mimeType: string;
}): number =>
  PICTURE_PROCESS_BYTES +
  bytes * COPIES_OF_A_PICTURE_FILE +
  points *
    (mimeType === "image/jpeg" ? BYTES_OF_A_JPEG_POINT : BYTES_OF_A_POINT);

export interface MemoryShares {
  readonly take: (
    bytes: number,
    signal?: AbortSignal,
  ) => Promise<(() => void) | null>;
}

interface Waiting {
  readonly bytes: number;
  readonly start: () => void;
  holdsOthersBack: boolean;
}

export function createMemoryShares({
  limitBytes = MEMORY_FOR_FILES,
  longestWaitMs = 10_000,
  holdsOthersBackMs = 3_000,
  onRelease = () => undefined,
}: {
  readonly limitBytes?: number;
  readonly longestWaitMs?: number;
  readonly holdsOthersBackMs?: number;
  readonly onRelease?: () => void;
} = {}): MemoryShares {
  let usedBytes = 0;
  const queue = new Set<Waiting>();

  const serve = (): void => {
    for (const waiting of queue) {
      if (usedBytes + waiting.bytes <= limitBytes) waiting.start();
      else if (waiting.holdsOthersBack) return;
    }
  };

  const hold = (bytes: number): (() => void) => {
    let isHeld = true;
    usedBytes += bytes;
    return () => {
      if (!isHeld) return;
      isHeld = false;
      usedBytes -= bytes;
      onRelease();
      serve();
    };
  };

  return {
    take: (wantedBytes, signal) => {
      if (signal?.aborted === true) return Promise.resolve(null);
      const bytes = Math.min(wantedBytes, limitBytes);
      return new Promise((resolve) => {
        const leave = (release: (() => void) | null): void => {
          queue.delete(waiting);
          clearTimeout(end);
          clearTimeout(turn);
          signal?.removeEventListener("abort", giveUp);
          resolve(release);
        };
        const giveUp = (): void => {
          leave(null);
          serve();
        };
        const waiting: Waiting = {
          bytes,
          start: () => leave(hold(bytes)),
          holdsOthersBack: true,
        };
        const end = setTimeout(giveUp, longestWaitMs);
        const turn = setTimeout(() => {
          waiting.holdsOthersBack = false;
          serve();
        }, holdsOthersBackMs);
        signal?.addEventListener("abort", giveUp, { once: true });
        queue.add(waiting);
        serve();
      });
    },
  };
}

export function createMemoryCleaning({
  usedBytes = () => process.memoryUsage.rss(),
  clean = () => Bun.gc(true),
  limitBytes = MEMORY_BEFORE_A_CLEANING,
  pauseMs = 200,
}: {
  readonly usedBytes?: () => number;
  readonly clean?: () => void;
  readonly limitBytes?: number;
  readonly pauseMs?: number;
} = {}): () => void {
  let isPlanned = false;
  let lastCleaning = Number.NEGATIVE_INFINITY;
  return () => {
    if (isPlanned) return;
    isPlanned = true;
    setTimeout(
      () => {
        isPlanned = false;
        if (usedBytes() <= limitBytes) return;
        lastCleaning = performance.now();
        clean();
      },
      Math.max(0, lastCleaning + pauseMs - performance.now()),
    );
  };
}

export const memoryShares = createMemoryShares({
  onRelease: createMemoryCleaning(),
});
