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
import {
  isAmbiguousSubmissionStatus,
  resolveSubmissionKey,
  type PendingSubmissionKey,
} from "../../lib/m4-client-model";
import { useOptionalWorkspaceId } from "../providers";
import { useWorkspaceEvent } from "../workspace-chrome";
import {
  fetchArtefactDetail,
  fetchArtefactsList,
  submitArtefactRevoke,
  submitArtefactUpload,
} from "./artefacts-api";
import {
  buildUploadSignature,
  INITIAL_ARTEFACT_FILTER,
  type ArtefactListFilter,
  type UploadArtefactSubmission,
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
  const [uploadError, setUploadError] = React.useState<string | null>(null);
  const [revokeReason, setRevokeReason] = React.useState("");

  const selectedIdRef = React.useRef(selectedId);
  selectedIdRef.current = selectedId;
  const pendingUploadRef = React.useRef<PendingSubmissionKey | null>(null);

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

  const detailQuery = useQuery<GetArtefactResponseDto, Error>({
    queryKey: ["artefact-detail", workspaceScope, selectedId] as const,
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

  const refreshAll = React.useCallback(() => {
    void listQuery.refetch();
    if (selectedIdRef.current !== null) {
      void detailQuery.refetch();
    }
  }, [listQuery, detailQuery]);

  useWorkspaceEvent(["artefacts"], refreshAll);

  const uploadMutation = useMutation({
    mutationFn: async (input: UploadArtefactSubmission) => {
      const submission = resolveSubmissionKey(
        pendingUploadRef.current,
        buildUploadSignature(input),
        () => crypto.randomUUID(),
      );
      pendingUploadRef.current = submission;
      setUploadError(null);
      setActionNotice(null);

      const result = await submitArtefactUpload({
        workspaceSlug,
        input,
        idempotencyKey: submission.key,
      });
      if (!result.ok) {
        if (!isAmbiguousSubmissionStatus(result.status)) {
          pendingUploadRef.current = null;
        }
        setUploadError(result.message);
        return null;
      }
      pendingUploadRef.current = null;
      if (selectedIdRef.current === result.data.artefact.id) {
        void detailQuery.refetch();
      } else {
        selectArtefact(result.data.artefact.id);
      }
      setActionNotice(
        `Uploaded "${result.data.version.filename}" (v${result.data.version.versionNumber}, scan: ${result.data.version.scanStatus}).`,
      );
      await listQuery.refetch();
      return result.data;
    },
  });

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
    uploadError,
    setUploadError,
    uploading: uploadMutation.isPending,
    busyAction: revokeMutation.isPending,
    revokeReason,
    setRevokeReason,
    selectArtefact,
    applyFilter,
    refreshList: () => listQuery.refetch(),
    loadMore: () => listQuery.fetchNextPage(),
    uploadArtefact: (input: UploadArtefactSubmission) =>
      uploadMutation.mutateAsync(input),
    revokeArtefact: (
      targetArtefactId: string,
      action: "revoke" | "admin_revoke",
      versionNumber?: number,
    ) =>
      revokeMutation.mutateAsync({ targetArtefactId, action, versionNumber }),
  };
}
