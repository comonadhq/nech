"use client";

import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  findNextApprovalEndMs,
  groupApprovals,
  type ApprovalFilters,
} from "../../lib/approval-rows";
import { useKnownReports } from "../home/use-agent-reports";
import { AccessLostError } from "../list-page/read-workspace";
import { useIsTabVisible } from "../list-page/use-is-tab-visible";
import { useQueryRefresh } from "../list-page/use-query-refresh";
import { useOptionalWorkspaceId } from "../providers";
import { useNow } from "../use-now";
import { useWorkspaceChrome, useWorkspaceEvent } from "../workspace-chrome";
import { readAllApprovals } from "./read-approvals";

const REFRESH_INTERVAL_MS = 5 * 60_000;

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
  const nowMs =
    Math.max(ownNowMs ?? Date.now(), query.dataUpdatedAt) + clockOffsetMs;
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
  const { refresh, refreshSoon } = useQueryRefresh({
    queryKey: ["approvals", workspaceScope],
    dataUpdatedAt: query.dataUpdatedAt,
    errorUpdatedAt: query.errorUpdatedAt,
    nextEndMs:
      groups === undefined ? null : findNextApprovalEndMs(groups, nowMs),
    clockOffsetMs,
  });
  useWorkspaceEvent(["approvals", "shell"], refreshSoon);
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
