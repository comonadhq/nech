"use client";

import * as React from "react";
import type { useAgentReports } from "./use-agent-reports";

const MAX_SEARCHED_PAGES = 4;

export function useRowSearch(
  isMissing: boolean,
  {
    hasMore,
    error,
    pageCount,
    loadMore,
    loadingMore,
  }: ReturnType<typeof useAgentReports>,
): boolean {
  const isSearching =
    isMissing && hasMore && error === "" && pageCount < MAX_SEARCHED_PAGES;
  React.useEffect(() => {
    if (isSearching && !loadingMore) void loadMore();
  }, [isSearching, loadingMore, loadMore]);
  return isSearching;
}
