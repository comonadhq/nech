"use client";

import type {
  ArtefactListItemDto,
  GetHandoffResponseDto,
  HandoffSummaryDto,
  MemoryRecordDto,
  RequestSummaryDto,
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
import { readApiErrorDto } from "../../lib/shared";
import { useOptionalWorkspaceId } from "../providers";
import { useWorkspaceEvent } from "../workspace-chrome";
import {
  fetchHandoffDetail,
  fetchHandoffsList,
  fetchPickerArtefacts,
  fetchPickerRequests,
  submitHandoffCreate,
  submitHandoffExport,
  submitHandoffTransition,
} from "./handoffs-api";
import {
  buildCreateHandoffPayload,
  filterCleanHandoffArtefacts,
  INITIAL_HANDOFF_FILTER,
  type CreateHandoffSubmission,
  type HandoffDetailTab,
  type HandoffListFilter,
} from "./handoffs-model";

export interface UseHandoffsDataParams {
  readonly workspaceSlug: string;
  readonly initialHandoffs: readonly HandoffSummaryDto[];
  readonly initialHasMore: boolean;
  readonly initialNextCursor: string | null;
  readonly initialRequests: readonly RequestSummaryDto[];
  readonly initialArtefacts: readonly ArtefactListItemDto[];
  readonly selectedId: string | null;
  readonly onSelectHandoff: (nextId: string | null) => void;
  readonly onPinConflict: (
    pins: readonly MemoryRecordDto[],
    currentVersion: number,
  ) => Promise<void>;
}

export function useHandoffsData({
  workspaceSlug,
  initialHandoffs,
  initialHasMore,
  initialNextCursor,
  initialRequests,
  initialArtefacts,
  selectedId,
  onSelectHandoff,
  onPinConflict,
}: UseHandoffsDataParams) {
  const queryClient = useQueryClient();
  const [filter, setFilter] = React.useState<HandoffListFilter>(
    INITIAL_HANDOFF_FILTER,
  );
  const [detailTab, setDetailTab] =
    React.useState<HandoffDetailTab>("overview");
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [actionNotice, setActionNotice] = React.useState<string | null>(null);
  const [createError, setCreateError] = React.useState<string | null>(null);
  const [transitionNote, setTransitionNote] = React.useState("");
  const [resultSummary, setResultSummary] = React.useState("");

  const selectedIdRef = React.useRef(selectedId);
  selectedIdRef.current = selectedId;
  const pendingCreateRef = React.useRef<PendingSubmissionKey | null>(null);
  const pendingTransitionRef = React.useRef<PendingSubmissionKey | null>(null);
  const pendingExportRef = React.useRef<PendingSubmissionKey | null>(null);

  const isInitialList =
    filter.role === INITIAL_HANDOFF_FILTER.role &&
    filter.status === INITIAL_HANDOFF_FILTER.status;

  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const listQuery = useInfiniteQuery({
    queryKey: ["handoffs", workspaceScope, filter.role, filter.status] as const,
    initialPageParam: "",
    retry: false,
    refetchOnMount: isInitialList ? false : "always",
    ...(isInitialList
      ? {
          initialData: {
            pages: [
              {
                handoffs: [...initialHandoffs],
                hasMore: initialHasMore,
                nextCursor: initialNextCursor,
              },
            ],
            pageParams: [""],
          },
        }
      : {}),
    queryFn: ({ pageParam, signal }) =>
      fetchHandoffsList({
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

  const detailQuery = useQuery<GetHandoffResponseDto, Error>({
    queryKey: ["handoff-detail", workspaceScope, selectedId] as const,
    enabled: selectedId !== null,
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) => {
      if (selectedId === null) throw new Error("No handoff selected.");
      return fetchHandoffDetail({
        workspaceSlug,
        handoffId: selectedId,
        signal,
      });
    },
  });

  const pickerArtefactsQuery = useQuery({
    queryKey: ["handoffs-picker-artefacts", workspaceScope] as const,
    initialData: initialArtefacts,
    staleTime: Infinity,
    retry: false,
    queryFn: ({ signal }) => fetchPickerArtefacts(workspaceSlug, signal),
  });

  const pickerRequestsQuery = useQuery({
    queryKey: ["handoffs-picker-requests", workspaceScope] as const,
    initialData: initialRequests,
    staleTime: Infinity,
    retry: false,
    queryFn: ({ signal }) => fetchPickerRequests(workspaceSlug, signal),
  });

  const cleanArtefacts = React.useMemo(
    () => filterCleanHandoffArtefacts(pickerArtefactsQuery.data),
    [pickerArtefactsQuery.data],
  );

  const handoffs = React.useMemo(() => {
    let merged: readonly HandoffSummaryDto[] = [];
    for (const page of listQuery.data?.pages ?? []) {
      merged = mergePaginatedItems(merged, page.handoffs, (item) => item.id);
    }
    return merged;
  }, [listQuery.data?.pages]);

  const activeDetail = resolveActiveDetail(
    detailQuery.isError ? null : (detailQuery.data ?? null),
    selectedId,
    (d) => d.handoff.id,
  );

  const selectHandoff = React.useCallback(
    (nextId: string | null): void => {
      if (selectedIdRef.current === nextId) return;
      setActionError(null);
      setActionNotice(null);
      setTransitionNote("");
      setResultSummary("");
      onSelectHandoff(nextId);
    },
    [onSelectHandoff],
  );

  const applyFilter = React.useCallback(
    (nextFilter: HandoffListFilter): void => {
      queryClient.removeQueries({
        queryKey: [
          "handoffs",
          workspaceScope,
          nextFilter.role,
          nextFilter.status,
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

  useWorkspaceEvent(["requests"], () => {
    void pickerRequestsQuery.refetch();
  });
  useWorkspaceEvent(["artefacts"], () => {
    refreshAll();
    void pickerArtefactsQuery.refetch();
  });
  useWorkspaceEvent(["handoffs"], refreshAll);

  const createMutation = useMutation({
    mutationFn: async (input: CreateHandoffSubmission) => {
      const payload = buildCreateHandoffPayload(input);
      const submission = resolveSubmissionKey(
        pendingCreateRef.current,
        JSON.stringify(payload),
        () => crypto.randomUUID(),
      );
      pendingCreateRef.current = submission;
      setCreateError(null);
      setActionNotice(null);

      const result = await submitHandoffCreate({
        workspaceSlug,
        payload,
        idempotencyKey: submission.key,
      });
      if (!result.ok) {
        if (!isAmbiguousSubmissionStatus(result.status)) {
          pendingCreateRef.current = null;
        }
        const error = readApiErrorDto(result.raw);
        if (
          result.status === 409 &&
          error?.code === "MEMORY_VERSION_CONFLICT" &&
          input.pins.some((pin) => pin.id === error.details?.memoryId)
        ) {
          await onPinConflict(input.pins, error.details.currentVersion);
        } else {
          setCreateError(result.message);
        }
        return null;
      }
      pendingCreateRef.current = null;
      if (selectedIdRef.current === result.handoff.id) {
        void detailQuery.refetch();
      } else {
        selectHandoff(result.handoff.id);
      }
      setActionNotice(`Created handoff "${result.handoff.title}".`);
      await listQuery.refetch();
      return result.handoff;
    },
  });

  const transitionMutation = useMutation({
    mutationFn: async (params: {
      readonly targetHandoffId: string;
      readonly action: string;
      readonly extra: Readonly<Record<string, unknown>>;
    }) => {
      if (selectedIdRef.current !== params.targetHandoffId) return;
      const submission = resolveSubmissionKey(
        pendingTransitionRef.current,
        JSON.stringify(params),
        () => crypto.randomUUID(),
      );
      pendingTransitionRef.current = submission;
      setActionError(null);
      setActionNotice(null);

      const result = await submitHandoffTransition({
        workspaceSlug,
        handoffId: params.targetHandoffId,
        action: params.action,
        idempotencyKey: submission.key,
        extra: params.extra,
      });
      if (!result.ok) {
        if (!isAmbiguousSubmissionStatus(result.status)) {
          pendingTransitionRef.current = null;
        }
        if (selectedIdRef.current === params.targetHandoffId) {
          setActionError(result.message);
        }
        return;
      }
      pendingTransitionRef.current = null;
      const stillSelected = selectedIdRef.current === params.targetHandoffId;
      if (stillSelected) {
        setTransitionNote("");
        setResultSummary("");
        setActionNotice(`Handoff action "${params.action}" recorded.`);
      }
      await Promise.all([
        listQuery.refetch(),
        stillSelected ? detailQuery.refetch() : Promise.resolve(),
      ]);
    },
  });

  const exportMutation = useMutation({
    mutationFn: async (targetHandoffId: string) => {
      if (selectedIdRef.current !== targetHandoffId) return;
      const submission = resolveSubmissionKey(
        pendingExportRef.current,
        targetHandoffId,
        () => crypto.randomUUID(),
      );
      pendingExportRef.current = submission;
      setActionError(null);
      setActionNotice(null);

      const result = await submitHandoffExport({
        workspaceSlug,
        handoffId: targetHandoffId,
        idempotencyKey: submission.key,
      });
      if (!result.ok) {
        if (!isAmbiguousSubmissionStatus(result.status)) {
          pendingExportRef.current = null;
        }
        if (selectedIdRef.current === targetHandoffId) {
          setActionError(result.message);
        }
        return;
      }
      pendingExportRef.current = null;
      if (selectedIdRef.current === targetHandoffId) {
        setDetailTab("exports");
        setActionNotice(`ZIP export queued (${result.data.export.status}).`);
        await detailQuery.refetch();
      }
    },
  });

  return {
    filter,
    handoffs,
    cleanArtefacts,
    pickerRequests: pickerRequestsQuery.data,
    hasMore: listQuery.hasNextPage,
    loadingList: listQuery.isFetching && !listQuery.isFetchingNextPage,
    loadingMore: listQuery.isFetchingNextPage,
    listError: listQuery.isError ? listQuery.error.message : null,
    activeDetail,
    loadingDetail: detailQuery.isFetching,
    detailTab,
    setDetailTab,
    actionError:
      actionError ?? (detailQuery.isError ? detailQuery.error.message : null),
    actionNotice,
    createError,
    setCreateError,
    creating: createMutation.isPending,
    busyAction: transitionMutation.isPending || exportMutation.isPending,
    transitionNote,
    setTransitionNote,
    resultSummary,
    setResultSummary,
    selectHandoff,
    applyFilter,
    refreshList: () => listQuery.refetch(),
    refreshDetail: () => detailQuery.refetch(),
    loadMore: () => listQuery.fetchNextPage(),
    createHandoff: (input: CreateHandoffSubmission) =>
      createMutation.mutateAsync(input),
    runTransition: (
      targetHandoffId: string,
      action: string,
      extra: Readonly<Record<string, unknown>> = {},
    ) => transitionMutation.mutateAsync({ targetHandoffId, action, extra }),
    exportZip: (targetHandoffId: string) =>
      exportMutation.mutateAsync(targetHandoffId),
  };
}
