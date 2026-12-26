"use client";

import { useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import { useRefreshAt, useSlowRefresh } from "./use-slow-refresh";

const SHORTEST_GAP_MS = 3_000;

export function useQueryRefresh({
  queryKey,
  dataUpdatedAt,
  errorUpdatedAt,
  gapAfterReadMs = 0,
  nextEndMs,
  clockOffsetMs,
}: {
  readonly queryKey: readonly string[];
  readonly dataUpdatedAt: number;
  readonly errorUpdatedAt: number;
  readonly gapAfterReadMs?: number;
  readonly nextEndMs: number | null;
  readonly clockOffsetMs: number;
}): {
  readonly refresh: () => Promise<void>;
  readonly refreshSoon: () => void;
} {
  const queryClient = useQueryClient();
  const latestKey = React.useRef(queryKey);
  React.useLayoutEffect(() => {
    latestKey.current = queryKey;
  });
  const refresh = React.useCallback(
    () => queryClient.invalidateQueries({ queryKey: latestKey.current }),
    [queryClient],
  );
  const gapMs = Math.max(SHORTEST_GAP_MS, gapAfterReadMs);
  const refreshWhenFree = useSlowRefresh({
    endedAtMs: Math.max(dataUpdatedAt, errorUpdatedAt),
    isReading: React.useCallback(
      () => queryClient.isFetching({ queryKey: latestKey.current }) > 0,
      [queryClient],
    ),
    gapMs: React.useCallback(() => gapMs, [gapMs]),
    refresh: React.useCallback(() => void refresh(), [refresh]),
  });
  const refreshSoon = React.useCallback(
    () => refreshWhenFree(false),
    [refreshWhenFree],
  );
  useRefreshAt(
    nextEndMs === null ? null : nextEndMs - clockOffsetMs,
    dataUpdatedAt,
    refreshSoon,
  );
  return { refresh, refreshSoon };
}
