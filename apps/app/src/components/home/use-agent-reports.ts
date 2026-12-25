"use client";

import type {
  ListAgentReportsResponseDto,
  WaitingItemDto,
} from "@nech/contracts";
import {
  infiniteQueryOptions,
  useInfiniteQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from "@tanstack/react-query";
import * as React from "react";
import {
  buildReportsQuery,
  dropDecidedItem,
  mergeHomePages,
  type ReportFilters,
} from "../../lib/agent-reports-model";
import { parseListAgentReportsResponse } from "../../lib/m5-client-model";
import { readApiError, readJsonSafe } from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import { useOptionalWorkspaceId } from "../providers";

const REFRESH_INTERVAL_MS = 5 * 60_000;
const FRESH_MS = 10_000;

export const FOR_YOU: ReportFilters = {
  whose: "mine",
  ai: null,
  conversation: null,
  stage: null,
};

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

function subscribeToVisibility(listener: () => void): () => void {
  document.addEventListener("visibilitychange", listener);
  return () => document.removeEventListener("visibilitychange", listener);
}

function useIsTabVisible(): boolean {
  return React.useSyncExternalStore(
    subscribeToVisibility,
    () => document.visibilityState === "visible",
    () => true,
  );
}

function reportsQuery(
  workspaceSlug: string,
  workspaceScope: string,
  filters: ReportFilters,
) {
  return infiniteQueryOptions({
    queryKey: ["agent-reports", workspaceScope, filters],
    initialPageParam: "",
    retry: false,
    staleTime: FRESH_MS,
    refetchInterval: REFRESH_INTERVAL_MS,
    queryFn: ({ pageParam, signal }) =>
      fetchReportsPage(workspaceSlug, filters, pageParam, signal),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
}

export function useReportsQuery(workspaceSlug: string, filters: ReportFilters) {
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const enabled = useIsTabVisible();
  return useInfiniteQuery({
    ...reportsQuery(workspaceSlug, workspaceScope, filters),
    enabled,
  });
}

export function refreshReports(
  queryClient: QueryClient,
  workspaceScope: string,
): Promise<void> {
  return queryClient.invalidateQueries({
    queryKey: ["agent-reports", workspaceScope],
  });
}

export function findWaitingItem(
  queryClient: QueryClient,
  workspaceScope: string,
  itemId: string,
): WaitingItemDto | undefined {
  return queryClient
    .getQueriesData<InfiniteData<ListAgentReportsResponseDto>>({
      queryKey: ["agent-reports", workspaceScope],
    })
    .flatMap(([, data]) => data?.pages ?? [])
    .flatMap(({ waiting }) => waiting ?? [])
    .find((item) => item.itemId === itemId);
}

export async function forgetDecidedItem(
  queryClient: QueryClient,
  workspaceScope: string,
  itemId: string,
): Promise<void> {
  const queryKey = ["agent-reports", workspaceScope];
  await queryClient.cancelQueries({ queryKey });
  queryClient.setQueriesData<InfiniteData<ListAgentReportsResponseDto>>(
    { queryKey },
    (data) =>
      data === undefined
        ? undefined
        : { ...data, pages: [...dropDecidedItem(data.pages, itemId)] },
  );
  await refreshReports(queryClient, workspaceScope);
}

export function useAgentReports(workspaceSlug: string, filters: ReportFilters) {
  const queryClient = useQueryClient();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const query = useReportsQuery(workspaceSlug, filters);
  const pages = query.data?.pages;
  const rows = React.useMemo(
    () => (pages === undefined ? undefined : mergeHomePages(pages)),
    [pages],
  );
  return {
    firstPage: pages?.[0],
    pageCount: pages?.length ?? 0,
    rows,
    error: query.isError ? query.error.message : "",
    hasMore: query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    loadMore: query.fetchNextPage,
    refresh: React.useCallback(
      () => refreshReports(queryClient, workspaceScope),
      [queryClient, workspaceScope],
    ),
    forget: React.useCallback(
      (itemId: string) =>
        forgetDecidedItem(queryClient, workspaceScope, itemId),
      [queryClient, workspaceScope],
    ),
  };
}
