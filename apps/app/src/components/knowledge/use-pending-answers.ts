"use client";

import type { ListPendingAnswersResponseDto } from "@nech/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";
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
  const client = useQueryClient();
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
  const refresh = () => void client.invalidateQueries({ queryKey });
  useWorkspaceEvent(
    waiting.length === 0 ? ["knowledge"] : ["knowledge", "shell"],
    refresh,
  );
  return { query, waiting, refresh };
}
