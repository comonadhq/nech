"use client";

import * as React from "react";

const LOOK_AGAIN_MS = 1_000;
const LONGEST_WAIT_MS = 5 * 60_000;

interface Waiting {
  readonly isOwnChange: boolean;
  readonly timer: ReturnType<typeof setTimeout>;
}

export function useSlowRefresh({
  endedAtMs,
  isReading,
  gapMs,
  refresh,
}: {
  readonly endedAtMs: number;
  readonly isReading: () => boolean;
  readonly gapMs: (isOwnChange: boolean) => number;
  readonly refresh: () => void;
}): (isOwnChange: boolean) => void {
  const read = React.useRef({ endedAtMs, gapMs });
  React.useEffect(() => {
    read.current = { endedAtMs, gapMs };
  }, [endedAtMs, gapMs]);
  const waiting = React.useRef<Waiting | null>(null);
  const refreshWhenFree = React.useCallback(
    (isOwnChange: boolean) => {
      const leftMs = isReading()
        ? LOOK_AGAIN_MS
        : read.current.endedAtMs + read.current.gapMs(isOwnChange) - Date.now();
      waiting.current =
        leftMs > 0
          ? {
              isOwnChange,
              timer: setTimeout(() => refreshWhenFree(isOwnChange), leftMs),
            }
          : null;
      if (leftMs <= 0) refresh();
    },
    [isReading, refresh],
  );
  const refreshSoon = React.useCallback(
    (isOwnChange: boolean) => {
      if (waiting.current !== null) {
        if (waiting.current.isOwnChange || !isOwnChange) return;
        clearTimeout(waiting.current.timer);
      }
      refreshWhenFree(isOwnChange);
    },
    [refreshWhenFree],
  );
  React.useEffect(() => {
    if (waiting.current === null) return;
    clearTimeout(waiting.current.timer);
    refreshWhenFree(waiting.current.isOwnChange);
  }, [gapMs, refreshWhenFree]);
  React.useEffect(
    () => () => {
      if (waiting.current !== null) clearTimeout(waiting.current.timer);
      waiting.current = null;
    },
    [],
  );
  return refreshSoon;
}

export function useRefreshAt(
  nextMs: number | null,
  readAtMs: number,
  refreshSoon: (isOwnChange: boolean) => void,
): void {
  React.useEffect(() => {
    if (nextMs === null) return;
    const leftMs = Math.max(0, nextMs - Date.now());
    if (leftMs > LONGEST_WAIT_MS) return;
    const timer = setTimeout(() => refreshSoon(false), leftMs);
    return () => clearTimeout(timer);
  }, [nextMs, readAtMs, refreshSoon]);
}
