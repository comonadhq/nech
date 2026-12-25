"use client";

import {
  infiniteQueryOptions,
  notifyManager,
  useInfiniteQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from "@tanstack/react-query";
import * as React from "react";
import {
  buildReportsQuery,
  dropDecidedItem,
  findClockOffsetMs,
  mergeHomePages,
  type HomePage,
  type ReportFilters,
} from "../../lib/agent-reports-model";
import type { KnownItem } from "../../lib/approval-talk";
import { parseListAgentReportsResponse } from "../../lib/m5-client-model";
import { useOptionalWorkspaceId } from "../providers";
import { useWorkspaceChrome } from "../workspace-chrome";
import { AccessLostError, readWorkspace } from "./read-workspace";

const REFRESH_INTERVAL_MS = 5 * 60_000;
const FRESH_MS = 30_000;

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
): Promise<HomePage> {
  const page = await readWorkspace({
    workspaceSlug,
    path: `reports?${buildReportsQuery(filters, cursor)}`,
    parse: parseListAgentReportsResponse,
    failure: "Unable to load the reports.",
    signal,
  });
  return { ...page, receivedAtMs: Date.now() };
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
  const chrome = useWorkspaceChrome();
  const isRemoved =
    chrome.status === "ready" && chrome.realtimeStatus === "revoked";
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const isTabVisible = useIsTabVisible();
  const query = useInfiniteQuery({
    ...reportsQuery(workspaceSlug, workspaceScope, filters),
    enabled: isTabVisible && !isRemoved,
  });
  const isLost = isRemoved || query.error instanceof AccessLostError;
  return {
    query,
    isLost,
    pages: isLost ? undefined : query.data?.pages,
    failure: isRemoved
      ? "You cannot read this Workspace any more."
      : query.isError
        ? query.error.message
        : "",
  };
}

export function refreshReports(
  queryClient: QueryClient,
  workspaceScope: string,
): Promise<void> {
  return queryClient.invalidateQueries({
    queryKey: ["agent-reports", workspaceScope],
  });
}

export interface KnownReports {
  readonly find: (itemId: string) => KnownItem;
  readonly clockOffsetMs: number;
  readonly isReadOnly: boolean;
}

export function useKnownReports(
  queryClient: QueryClient,
  workspaceScope: string,
): KnownReports {
  const cache = queryClient.getQueryCache();
  React.useSyncExternalStore(
    React.useCallback(
      (listener) => cache.subscribe(notifyManager.batchCalls(listener)),
      [cache],
    ),
    () =>
      cache
        .findAll({ queryKey: ["agent-reports", workspaceScope] })
        .map(({ state }) => state.dataUpdatedAt)
        .filter((updatedAt) => updatedAt > 0)
        .join(),
    () => "",
  );
  const forYou = queryClient.getQueryData<InfiniteData<HomePage>>([
    "agent-reports",
    workspaceScope,
    FOR_YOU,
  ])?.pages;
  return {
    find: (itemId) => ({
      item: queryClient
        .getQueriesData<InfiniteData<HomePage>>({
          queryKey: ["agent-reports", workspaceScope],
        })
        .flatMap(([, data]) => data?.pages ?? [])
        .flatMap(({ waiting }) => waiting ?? [])
        .find((item) => item.itemId === itemId),
      isListComplete: forYou?.at(-1)?.nextCursor === null,
    }),
    clockOffsetMs: findClockOffsetMs(forYou ?? []),
    isReadOnly: forYou?.[0]?.isReadOnly === true,
  };
}

export async function forgetDecidedItem(
  queryClient: QueryClient,
  workspaceScope: string,
  itemId: string,
): Promise<void> {
  const queryKey = ["agent-reports", workspaceScope];
  await queryClient.cancelQueries({ queryKey });
  queryClient.setQueriesData<InfiniteData<HomePage>>({ queryKey }, (data) =>
    data === undefined
      ? undefined
      : { ...data, pages: [...dropDecidedItem(data.pages, itemId)] },
  );
  void refreshReports(queryClient, workspaceScope);
}

export function useAgentReports(workspaceSlug: string, filters: ReportFilters) {
  const queryClient = useQueryClient();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const { query, isLost, pages, failure } = useReportsQuery(
    workspaceSlug,
    filters,
  );
  const rows = React.useMemo(
    () => (pages === undefined ? undefined : mergeHomePages(pages)),
    [pages],
  );
  return {
    firstPage: pages?.[0],
    clockOffsetMs: pages === undefined ? 0 : findClockOffsetMs(pages),
    isReadOnly: pages?.[0]?.isReadOnly === true,
    isComplete: pages?.at(-1)?.nextCursor === null,
    pageCount: pages?.length ?? 0,
    rows,
    isLost,
    error: failure,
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
