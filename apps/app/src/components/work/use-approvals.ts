"use client";

import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import * as React from "react";
import {
  findNextApprovalEndMs,
  groupApprovals,
  type ApprovalFilters,
} from "../../lib/approval-rows";
import { useKnownReports } from "../home/use-agent-reports";
import { AccessLostError } from "../list-page/read-workspace";
import { useIsTabVisible } from "../list-page/use-is-tab-visible";
import { useRefreshAt, useSlowRefresh } from "../list-page/use-slow-refresh";
import { useOptionalWorkspaceId } from "../providers";
import { useNow } from "../use-now";
import { useWorkspaceChrome, useWorkspaceEvent } from "../workspace-chrome";
import { readAllApprovals } from "./read-approvals";

const REFRESH_INTERVAL_MS = 5 * 60_000;
const SHORTEST_GAP_MS = 3_000;

export function useApprovals(
  workspaceSlug: string,
  viewerId: string,
  filters: ApprovalFilters,
) {
  const chrome = useWorkspaceChrome();
  const isRemoved =
    chrome.status === "ready" && chrome.realtimeStatus === "revoked";
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const queryClient = useQueryClient();
  const isTabVisible = useIsTabVisible();
  const { find, clockOffsetMs } = useKnownReports(queryClient, workspaceScope);
  const ownNowMs = useNow();
  const nowMs = (ownNowMs ?? Date.now()) + clockOffsetMs;
  const { chat, answer } = filters;
  const query = useQuery({
    queryKey: ["approvals", workspaceScope, chat, answer],
    queryFn: ({ signal }) =>
      readAllApprovals(workspaceSlug, { chat, answer }, signal),
    enabled: isTabVisible && !isRemoved,
    placeholderData: keepPreviousData,
    retry: false,
    refetchInterval: REFRESH_INTERVAL_MS,
  });
  const refresh = React.useCallback(
    () =>
      queryClient.invalidateQueries({
        queryKey: ["approvals", workspaceScope],
      }),
    [queryClient, workspaceScope],
  );
  const refreshSoon = useSlowRefresh({
    endedAtMs: Math.max(query.dataUpdatedAt, query.errorUpdatedAt),
    isReading: React.useCallback(
      () =>
        queryClient.isFetching({ queryKey: ["approvals", workspaceScope] }) > 0,
      [queryClient, workspaceScope],
    ),
    gapMs: React.useCallback(
      (isOwnChange: boolean) => (isOwnChange ? 0 : SHORTEST_GAP_MS),
      [],
    ),
    refresh: React.useCallback(() => void refresh(), [refresh]),
  });
  useWorkspaceEvent(["approvals", "shell"], () => refreshSoon(false));
  const isLost = isRemoved || query.error instanceof AccessLostError;
  const answered = isLost ? undefined : query.data;
  const groups =
    answered === undefined
      ? undefined
      : groupApprovals(answered.approvals, filters, {
          viewerId,
          nowMs,
          isWaitingForViewer: (id) => find(id).item !== undefined,
        });
  useRefreshAt(
    groups === undefined ? null : findNextApprovalEndMs(groups, nowMs),
    query.dataUpdatedAt,
    refreshSoon,
  );
  return {
    approvals: answered?.approvals,
    hasMore: answered?.hasMore === true,
    groups,
    nowMs,
    isOfOtherFilters: query.isPlaceholderData,
    error: isRemoved
      ? "You cannot read this Workspace any more."
      : query.isError
        ? query.error.message
        : "",
    refresh,
  };
}
