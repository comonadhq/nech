"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  buildWorkQuery,
  type WorkFilters,
  type WorkRows,
} from "../../lib/work-address";
import { parseReadWorkResponse } from "../../lib/work-doors";
import { findNextWorkEndMs } from "../../lib/work-order";
import { AccessLostError, readWorkspace } from "../list-page/read-workspace";
import { useIsTabVisible } from "../list-page/use-is-tab-visible";
import { useQueryRefresh } from "../list-page/use-query-refresh";
import { useOptionalWorkspaceId } from "../providers";
import { useWorkspaceChrome, useWorkspaceEvent } from "../workspace-chrome";

const REFRESH_INTERVAL_MS = 5 * 60_000;
const FRESH_MS = 30_000;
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
  const { refresh, refreshSoon } = useQueryRefresh({
    queryKey: ["work", workspaceScope],
    dataUpdatedAt: query.dataUpdatedAt,
    errorUpdatedAt: query.errorUpdatedAt,
    gapAfterReadMs: GAP_FOR_EACH_READ * (query.data?.tookMs ?? 0),
    nextEndMs:
      answer === undefined
        ? null
        : findNextWorkEndMs(
            answer.page.groups,
            Date.parse(answer.page.observedAt),
          ),
    clockOffsetMs: answer?.clockOffsetMs ?? 0,
  });
  useWorkspaceEvent(["requests", "handoffs", "shell"], refreshSoon);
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
