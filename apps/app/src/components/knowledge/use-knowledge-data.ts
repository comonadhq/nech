"use client";

import type {
  GetKnowledgeRequestResponseDto,
  KnowledgeRequestSummaryDto,
} from "@nech/contracts";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import * as React from "react";
import { mergePaginatedItems, pinFirstSelection } from "../../lib/list-sync";
import { useOptionalWorkspaceId } from "../providers";
import { useWorkspaceEvent } from "../workspace-chrome";
import {
  fetchKnowledgeDetail,
  fetchKnowledgeList,
  submitKnowledgeCancel,
} from "./knowledge-api";

export interface UseKnowledgeDataParams {
  readonly workspaceSlug: string;
  readonly conversationId?: string | undefined;
  readonly selectedId: string | null;
  readonly onSelect: (nextId: string | null) => void;
}

export function useKnowledgeData({
  workspaceSlug,
  conversationId,
  selectedId,
  onSelect,
}: UseKnowledgeDataParams) {
  const queryClient = useQueryClient();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const [role, setRole] = React.useState("any");
  const [status, setStatus] = React.useState("all");
  const [conversation, setConversation] = React.useState(
    conversationId ?? "all",
  );
  const [cancelError, setCancelError] = React.useState("");

  React.useEffect(() => {
    if (conversationId !== undefined) {
      setConversation(conversationId);
    }
  }, [conversationId]);

  const effectiveConversation = conversationId ?? conversation;
  const listQueryKey = [
    "knowledge-list",
    workspaceScope,
    role,
    status,
    effectiveConversation,
  ] as const;

  const listQuery = useInfiniteQuery({
    queryKey: listQueryKey,
    initialPageParam: "",
    retry: false,
    queryFn: ({ pageParam, signal }) =>
      fetchKnowledgeList({
        workspaceSlug,
        role,
        status,
        conversationId: effectiveConversation,
        cursor: pageParam !== "" ? pageParam : undefined,
        signal,
      }),
    getNextPageParam: (lastPage) =>
      lastPage.hasMore && lastPage.nextCursor !== null
        ? lastPage.nextCursor
        : undefined,
  });

  const rows = React.useMemo<readonly KnowledgeRequestSummaryDto[]>(() => {
    const pages = listQuery.data?.pages ?? [];
    let merged: readonly KnowledgeRequestSummaryDto[] = [];
    for (const page of pages) {
      merged = mergePaginatedItems(merged, page.requests, (item) => item.id);
    }
    return merged;
  }, [listQuery.data]);

  const pinnedId = pinFirstSelection(selectedId, rows[0]?.id);
  React.useEffect(() => {
    if (selectedId === null && pinnedId !== null) {
      onSelect(pinnedId);
    }
  }, [selectedId, pinnedId, onSelect]);

  const activeId = pinnedId ?? undefined;
  React.useEffect(() => {
    setCancelError("");
  }, [activeId]);
  const detailQueryKey = [
    "knowledge-detail",
    workspaceScope,
    activeId ?? "",
  ] as const;

  const detailQuery = useQuery<GetKnowledgeRequestResponseDto, Error>({
    queryKey: detailQueryKey,
    enabled: activeId !== undefined,
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) => {
      if (activeId === undefined) {
        throw new Error("No knowledge request selected.");
      }
      return fetchKnowledgeDetail({
        workspaceSlug,
        knowledgeRequestId: activeId,
        signal,
      });
    },
  });

  const detailData = detailQuery.isError ? undefined : detailQuery.data;

  const refreshAll = React.useCallback(() => {
    void queryClient.invalidateQueries({
      queryKey: ["knowledge-list", workspaceScope],
    });
    if (activeId !== undefined) {
      void queryClient.invalidateQueries({ queryKey: detailQueryKey });
    }
  }, [queryClient, workspaceScope, activeId, detailQueryKey]);

  useWorkspaceEvent(
    ["knowledge", "knowledge-detail"],
    (matched) => {
      void queryClient.invalidateQueries({
        queryKey: ["knowledge-list", workspaceScope],
      });
      if (matched.has("knowledge-detail") && activeId !== undefined) {
        void queryClient.invalidateQueries({ queryKey: detailQueryKey });
      }
    },
    { knowledgeRequestId: activeId ?? null },
  );

  const cancelMutation = useMutation({
    mutationFn: async (knowledgeRequestId: string) =>
      submitKnowledgeCancel({ workspaceSlug, knowledgeRequestId }),
    onMutate: () => {
      setCancelError("");
    },
    onSuccess: (result) => {
      if (result.ok) {
        refreshAll();
        return;
      }
      setCancelError(result.message);
    },
  });

  return {
    role,
    status,
    conversation: effectiveConversation,
    rows,
    activeId,
    detailData,
    listError: listQuery.isError ? listQuery.error.message : "",
    detailError: detailQuery.isError ? detailQuery.error.message : "",
    hasMore: Boolean(listQuery.hasNextPage),
    loadingMore: listQuery.isFetchingNextPage,
    cancelBusy: cancelMutation.isPending,
    cancelError,
    setRole: (next: string) => {
      setRole(next);
      onSelect(null);
    },
    setStatus: (next: string) => {
      setStatus(next);
      onSelect(null);
    },
    setConversation: (next: string) => {
      setConversation(next);
      onSelect(null);
    },
    loadMore: () => {
      if (listQuery.hasNextPage && !listQuery.isFetchingNextPage) {
        void listQuery.fetchNextPage();
      }
    },
    cancelRequest: async (knowledgeRequestId: string) => {
      await cancelMutation.mutateAsync(knowledgeRequestId);
    },
    refreshAll,
  };
}
