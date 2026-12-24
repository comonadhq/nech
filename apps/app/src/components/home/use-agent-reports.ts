"use client";

import type { ListAgentReportsResponseDto } from "@nech/contracts";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import {
  buildReportsQuery,
  mergeReportPages,
  type ReportFilters,
} from "../../lib/agent-reports-model";
import { parseListAgentReportsResponse } from "../../lib/m5-client-model";
import { readApiError, readJsonSafe } from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import { useOptionalWorkspaceId } from "../providers";
import { useWorkspaceEvent } from "../workspace-chrome";

const REFRESH_INTERVAL_MS = 5 * 60_000;
const LIVE_REFRESH_GAP_MS = 10_000;

async function fetchReportsPage(
  workspaceSlug: string,
  filters: ReportFilters,
  cursor: string,
  signal: AbortSignal,
): Promise<ListAgentReportsResponseDto> {
  const response = await fetchWorkspaceApi(
    `/api/workspaces/${encodeURIComponent(workspaceSlug)}/reports?${buildReportsQuery(filters, cursor)}`,
    { cache: "no-store", headers: { accept: "application/json" }, signal },
  );
  if (response.status === 401) {
    window.location.assign("/login");
    throw new Error("Session expired.");
  }
  const raw = await readJsonSafe(response);
  if (!response.ok) {
    throw new Error(readApiError(raw, "Unable to load the reports."));
  }
  const page = parseListAgentReportsResponse(raw);
  if (page === undefined) throw new Error("Invalid reports response.");
  return page;
}

export function useAgentReports(workspaceSlug: string, filters: ReportFilters) {
  const queryClient = useQueryClient();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const query = useInfiniteQuery({
    queryKey: ["agent-reports", workspaceScope, filters],
    initialPageParam: "",
    retry: false,
    refetchInterval: REFRESH_INTERVAL_MS,
    queryFn: ({ pageParam, signal }) =>
      fetchReportsPage(workspaceSlug, filters, pageParam, signal),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });

  const refresh = React.useCallback(
    () =>
      queryClient.invalidateQueries({
        queryKey: ["agent-reports", workspaceScope],
      }),
    [queryClient, workspaceScope],
  );

  const read = React.useRef({ isRunning: false, endedAt: 0 });
  React.useEffect(() => {
    read.current = {
      isRunning: query.isFetching,
      endedAt: Math.max(query.dataUpdatedAt, query.errorUpdatedAt),
    };
  }, [query.isFetching, query.dataUpdatedAt, query.errorUpdatedAt]);
  const waiting = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(
    () => () => {
      if (waiting.current !== null) clearTimeout(waiting.current);
    },
    [],
  );
  useWorkspaceEvent(["shell"], () => {
    if (waiting.current !== null) return;
    const refreshWhenFree = () => {
      const gap = read.current.isRunning
        ? LIVE_REFRESH_GAP_MS
        : read.current.endedAt + LIVE_REFRESH_GAP_MS - Date.now();
      if (gap > 0) {
        waiting.current = setTimeout(refreshWhenFree, gap);
        return;
      }
      waiting.current = null;
      void refresh();
    };
    refreshWhenFree();
  });

  const pages = query.data?.pages;
  const reports = React.useMemo(
    () => (pages === undefined ? undefined : mergeReportPages(pages)),
    [pages],
  );
  return {
    firstPage: pages?.[0],
    pageCount: pages?.length ?? 0,
    reports,
    error: query.isError ? query.error.message : "",
    hasMore: query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    loadMore: query.fetchNextPage,
    refresh,
  };
}
