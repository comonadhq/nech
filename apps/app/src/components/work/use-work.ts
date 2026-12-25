"use client";

import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import * as React from "react";
import {
  buildWorkQuery,
  type WorkFilters,
  type WorkRows,
} from "../../lib/work-address";
import { parseReadWorkResponse } from "../../lib/work-doors";
import { findNextWorkEndMs } from "../../lib/work-order";
import { AccessLostError, readWorkspace } from "../list-page/read-workspace";
import { useIsTabVisible } from "../list-page/use-is-tab-visible";
import { useRefreshAt, useSlowRefresh } from "../list-page/use-slow-refresh";
import { useOptionalWorkspaceId } from "../providers";
import { useWorkspaceChrome, useWorkspaceEvent } from "../workspace-chrome";

const REFRESH_INTERVAL_MS = 5 * 60_000;
const FRESH_MS = 30_000;
const SHORTEST_GAP_MS = 3_000;
const GAP_FOR_EACH_READ = 10;

async function fetchWork(
  workspaceSlug: string,
  query: string,
  signal: AbortSignal,
) {
  const startedAtMs = Date.now();
  const page = await readWorkspace({
    workspaceSlug,
    path: `work?${query}`,
    parse: parseReadWorkResponse,
    failure: "Unable to load the work.",
    signal,
  });
  const receivedAtMs = Date.now();
  return {
    page,
    tookMs: receivedAtMs - startedAtMs,
    clockOffsetMs: Date.parse(page.observedAt) - receivedAtMs,
  };
}

export function useWork(
  workspaceSlug: string,
  filters: WorkFilters,
  rows: WorkRows,
) {
  const chrome = useWorkspaceChrome();
  const isRemoved =
    chrome.status === "ready" && chrome.realtimeStatus === "revoked";
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const queryClient = useQueryClient();
  const isTabVisible = useIsTabVisible();
  const search = buildWorkQuery(filters, rows);
  const query = useQuery({
    queryKey: ["work", workspaceScope, search],
    queryFn: ({ signal }) => fetchWork(workspaceSlug, search, signal),
    enabled: isTabVisible && !isRemoved,
    placeholderData: keepPreviousData,
    retry: false,
    staleTime: FRESH_MS,
    refetchInterval: REFRESH_INTERVAL_MS,
  });
  const isLost = isRemoved || query.error instanceof AccessLostError;
  const answer = isLost ? undefined : query.data;
  const refresh = React.useCallback(
    () => queryClient.invalidateQueries({ queryKey: ["work", workspaceScope] }),
    [queryClient, workspaceScope],
  );
  const gapAfterReadMs = Math.max(
    SHORTEST_GAP_MS,
    GAP_FOR_EACH_READ * (query.data?.tookMs ?? 0),
  );
  const refreshSoon = useSlowRefresh({
    endedAtMs: Math.max(query.dataUpdatedAt, query.errorUpdatedAt),
    isReading: React.useCallback(
      () => queryClient.isFetching({ queryKey: ["work", workspaceScope] }) > 0,
      [queryClient, workspaceScope],
    ),
    gapMs: React.useCallback(
      (isOwnChange: boolean) => (isOwnChange ? 0 : gapAfterReadMs),
      [gapAfterReadMs],
    ),
    refresh: React.useCallback(() => void refresh(), [refresh]),
  });
  useWorkspaceEvent(["requests", "handoffs", "shell"], () =>
    refreshSoon(false),
  );
  useRefreshAt(
    answer === undefined
      ? null
      : findNextWorkEndMs(
          answer.page.groups,
          Date.parse(answer.page.observedAt),
        ),
    query.dataUpdatedAt,
    refreshSoon,
  );
  return {
    page: answer?.page,
    clockOffsetMs: answer?.clockOffsetMs ?? 0,
    isOfOtherFilters: query.isPlaceholderData,
    isReading: query.isFetching,
    isLost,
    error: isRemoved
      ? "You cannot read this Workspace any more."
      : query.isError
        ? query.error.message
        : "",
    refresh,
  };
}
