"use client";

import type { ListPendingAnswersResponseDto } from "@nech/contracts";
import { useQuery } from "@tanstack/react-query";
import * as React from "react";
import { useQueryRefresh } from "../list-page/use-query-refresh";
import { useOptionalWorkspaceId } from "../providers";
import { useWorkspaceEvent } from "../workspace-chrome";
import { fetchPendingAnswers } from "./pending-answers-api";
import type { PendingItem } from "./pending-item";

const toPendingItems = (
  data: ListPendingAnswersResponseDto | undefined,
): readonly PendingItem[] => [
  ...(data?.items ?? []).map((item) => ({ kind: "answer" as const, item })),
  ...(data?.messages ?? []).map((item) => ({
    kind: "message" as const,
    item,
  })),
];

export function usePendingAnswers(workspaceSlug: string) {
  const queryKey = [
    "pending-answers",
    useOptionalWorkspaceId() ?? workspaceSlug,
  ];
  const query = useQuery({
    queryKey,
    retry: false,
    refetchOnWindowFocus: true,
    queryFn: ({ signal }) => fetchPendingAnswers(workspaceSlug, signal),
  });
  const waiting = React.useMemo(() => toPendingItems(query.data), [query.data]);
  const { refresh, refreshSoon } = useQueryRefresh({
    queryKey,
    dataUpdatedAt: query.dataUpdatedAt,
    errorUpdatedAt: query.errorUpdatedAt,
    nextEndMs: null,
    clockOffsetMs: 0,
  });
  useWorkspaceEvent(["knowledge", "shell"], (matched) => {
    if (query.isLoading) refreshSoon();
    else if (matched.has("knowledge")) void refresh();
    else if (waiting.length > 0) refreshSoon();
  });
  return { query, waiting, refresh: () => void refresh() };
}
