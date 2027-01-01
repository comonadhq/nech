"use client";

import type {
  ArtefactListItemDto,
  GetArtefactResponseDto,
} from "@nech/contracts";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import * as React from "react";
import { mergePaginatedItems, resolveActiveDetail } from "../../lib/list-sync";
import { restartQueries } from "../../lib/restart-queries";
import { useOptionalWorkspaceId } from "../providers";
import { useWorkspaceEvent } from "../workspace-chrome";
import {
  fetchArtefactDetail,
  fetchArtefactsList,
  submitArtefactRevoke,
} from "./artefacts-api";
import {
  INITIAL_ARTEFACT_FILTER,
  type ArtefactListFilter,
} from "./artefacts-model";

export interface UseArtefactsDataParams {
  readonly workspaceSlug: string;
  readonly initialArtefacts: readonly ArtefactListItemDto[];
  readonly initialHasMore: boolean;
  readonly initialNextCursor: string | null;
  readonly initialConversationId?: string | undefined;
  readonly selectedId: string | null;
  readonly onSelectArtefact: (nextId: string | null) => void;
}

export function useArtefactsData({
  workspaceSlug,
  initialArtefacts,
  initialHasMore,
  initialNextCursor,
  initialConversationId = INITIAL_ARTEFACT_FILTER.conversationId,
  selectedId,
  onSelectArtefact,
}: UseArtefactsDataParams) {
  const queryClient = useQueryClient();
  const [filter, setFilter] = React.useState<ArtefactListFilter>(() => ({
    ...INITIAL_ARTEFACT_FILTER,
    conversationId: initialConversationId,
  }));
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [actionNotice, setActionNotice] = React.useState<string | null>(null);
  const [revokeReason, setRevokeReason] = React.useState("");

  const selectedIdRef = React.useRef(selectedId);
  selectedIdRef.current = selectedId;

  const isInitialList =
    filter.conversationId === initialConversationId &&
    filter.includeRevoked === INITIAL_ARTEFACT_FILTER.includeRevoked;

  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const listQuery = useInfiniteQuery({
    queryKey: [
      "artefacts",
      workspaceScope,
      filter.conversationId,
      filter.includeRevoked,
    ] as const,
    initialPageParam: "",
    retry: false,
    refetchOnMount: isInitialList ? false : "always",
    ...(isInitialList
      ? {
          initialData: {
            pages: [
              {
                artefacts: [...initialArtefacts],
                hasMore: initialHasMore,
                nextCursor: initialNextCursor,
              },
            ],
            pageParams: [""],
          },
        }
      : {}),
    queryFn: ({ pageParam, signal }) =>
      fetchArtefactsList({
        workspaceSlug,
        filter,
        cursor: pageParam !== "" ? pageParam : undefined,
        signal,
      }),
    getNextPageParam: (lastPage) =>
      lastPage.hasMore && lastPage.nextCursor !== null
        ? lastPage.nextCursor
        : undefined,
  });

  const detailKey = ["artefact-detail", workspaceScope, selectedId] as const;
  const detailQuery = useQuery<GetArtefactResponseDto, Error>({
    queryKey: detailKey,
    enabled: selectedId !== null,
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) => {
      if (selectedId === null) throw new Error("No artefact selected.");
      return fetchArtefactDetail({
        workspaceSlug,
        artefactId: selectedId,
        signal,
      });
    },
  });

  const artefacts = React.useMemo(() => {
    let merged: readonly ArtefactListItemDto[] = [];
    for (const page of listQuery.data?.pages ?? []) {
      merged = mergePaginatedItems(merged, page.artefacts, (item) => item.id);
    }
    return merged;
  }, [listQuery.data?.pages]);

  const activeDetail = resolveActiveDetail(
    detailQuery.isError ? null : (detailQuery.data ?? null),
    selectedId,
    (d) => d.artefact.id,
  );

  const selectArtefact = React.useCallback(
    (nextId: string | null): void => {
      if (selectedIdRef.current === nextId) return;
      setActionError(null);
      setActionNotice(null);
      setRevokeReason("");
      onSelectArtefact(nextId);
    },
    [onSelectArtefact],
  );

  const applyFilter = React.useCallback(
    (nextFilter: ArtefactListFilter): void => {
      queryClient.removeQueries({
        queryKey: [
          "artefacts",
          workspaceScope,
          nextFilter.conversationId,
          nextFilter.includeRevoked,
        ],
      });
      setFilter(nextFilter);
    },
    [queryClient, workspaceScope],
  );

  const refreshAll = () => {
    void listQuery.refetch();
    if (selectedId !== null) void restartQueries(queryClient, detailKey);
  };

  useWorkspaceEvent(["artefacts"], refreshAll);

  const revokeMutation = useMutation({
    mutationFn: async (params: {
      readonly targetArtefactId: string;
      readonly action: "revoke" | "admin_revoke";
      readonly versionNumber?: number | undefined;
    }) => {
      if (selectedIdRef.current !== params.targetArtefactId) return;
      setActionError(null);
      setActionNotice(null);

      const result = await submitArtefactRevoke({
        workspaceSlug,
        artefactId: params.targetArtefactId,
        action: params.action,
        versionNumber: params.versionNumber,
        reason: revokeReason,
      });
      if (!result.ok) {
        if (selectedIdRef.current === params.targetArtefactId) {
          setActionError(result.message);
        }
        return;
      }
      const stillSelected = selectedIdRef.current === params.targetArtefactId;
      if (stillSelected) {
        setRevokeReason("");
        setActionNotice(
          params.versionNumber !== undefined
            ? `Revoked version v${params.versionNumber}.`
            : "Revoked artefact.",
        );
      }
      await Promise.all([
        listQuery.refetch(),
        stillSelected ? detailQuery.refetch() : Promise.resolve(),
      ]);
    },
  });

  return {
    filter,
    artefacts,
    hasMore: listQuery.hasNextPage,
    loadingList: listQuery.isFetching && !listQuery.isFetchingNextPage,
    loadingMore: listQuery.isFetchingNextPage,
    listError: listQuery.isError ? listQuery.error.message : null,
    activeDetail,
    loadingDetail: detailQuery.isFetching,
    actionError:
      actionError ?? (detailQuery.isError ? detailQuery.error.message : null),
    actionNotice,
    busyAction: revokeMutation.isPending,
    revokeReason,
    setRevokeReason,
    selectArtefact,
    applyFilter,
    refreshAll,
    loadMore: () => listQuery.fetchNextPage(),
    revokeArtefact: (
      targetArtefactId: string,
      action: "revoke" | "admin_revoke",
      versionNumber?: number,
    ) =>
      revokeMutation.mutateAsync({ targetArtefactId, action, versionNumber }),
  };
}
