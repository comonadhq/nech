"use client";

import type {
  GetRequestStatusResponseDto,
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
import { useOptionalWorkspaceId } from "../providers";
import { useWorkspaceChrome, useWorkspaceEvent } from "../workspace-chrome";
import {
  fetchRequestDetail,
  fetchRequestsList,
  submitRequestCreate,
  submitRequestTransition,
} from "./requests-api";
import {
  buildCreateRequestPayload,
  evaluatePoolLeaseGuard,
  INITIAL_REQUEST_FILTER,
  isLeaseBoundRequestAction,
  resolveRequestTransitionError,
  type CreateRequestSubmission,
  type RequestListFilter,
} from "./requests-model";

export type { CreateRequestSubmission };

export interface UseRequestsDataParams {
  readonly workspaceSlug: string;
  readonly lockedId?: string | undefined;
  readonly initialRequests: readonly RequestSummaryDto[];
  readonly initialHasMore: boolean;
  readonly initialNextCursor: string | null;
  readonly selectedId: string | null;
  readonly onSelectRequest: (nextId: string | null) => void;
}

function requestListQueryKey(
  workspaceScope: string,
  lockedId: string | undefined,
  filter: RequestListFilter,
) {
  return [
    "requests",
    workspaceScope,
    lockedId ?? "",
    filter.role,
    filter.status,
    filter.match,
  ] as const;
}

export function useRequestsData({
  workspaceSlug,
  lockedId,
  initialRequests,
  initialHasMore,
  initialNextCursor,
  selectedId,
  onSelectRequest,
}: UseRequestsDataParams) {
  const chrome = useWorkspaceChrome();
  const queryClient = useQueryClient();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const [filter, setFilter] = React.useState<RequestListFilter>(
    INITIAL_REQUEST_FILTER,
  );
  const [observed, setObserved] = React.useState<number | null | undefined>(
    undefined,
  );
  const [stale, setStale] = React.useState(false);
  const [missing, setMissing] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [actionNotice, setActionNotice] = React.useState<string | null>(null);
  const [createError, setCreateError] = React.useState<string | null>(null);
  const [transitionNote, setTransitionNote] = React.useState("");
  const [responseText, setResponseText] = React.useState("");

  const rebindNextRef = React.useRef(false);
  const selectedIdRef = React.useRef(selectedId);
  selectedIdRef.current = selectedId;
  const pendingCreateRef = React.useRef<PendingSubmissionKey | null>(null);
  const pendingTransitionRef = React.useRef<PendingSubmissionKey | null>(null);

  const isInitialFilter =
    filter.role === INITIAL_REQUEST_FILTER.role &&
    filter.status === INITIAL_REQUEST_FILTER.status &&
    filter.match === INITIAL_REQUEST_FILTER.match;

  const listQueryKey = requestListQueryKey(workspaceScope, lockedId, filter);

  const listQuery = useInfiniteQuery({
    queryKey: listQueryKey,
    initialPageParam: "",
    retry: false,
    refetchOnMount: !lockedId && isInitialFilter ? false : "always",
    ...(isInitialFilter
      ? {
          initialData: {
            pages: [
              {
                requests: [...initialRequests],
                hasMore: initialHasMore,
                nextCursor: initialNextCursor,
              },
            ],
            pageParams: [""],
          },
        }
      : {}),
    queryFn: ({ pageParam, signal }) =>
      fetchRequestsList({
        workspaceSlug,
        lockedId,
        filter,
        cursor: pageParam !== "" ? pageParam : undefined,
        signal,
      }),
    getNextPageParam: (lastPage) =>
      lastPage.hasMore && lastPage.nextCursor !== null
        ? lastPage.nextCursor
        : undefined,
  });

  const detailQuery = useQuery<GetRequestStatusResponseDto, Error>({
    queryKey: ["request-detail", workspaceScope, selectedId] as const,
    enabled: selectedId !== null,
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) => {
      if (selectedId === null) throw new Error("No request selected.");
      return fetchRequestDetail({
        workspaceSlug,
        requestId: selectedId,
        signal,
      });
    },
  });

  const detailData = detailQuery.isError ? undefined : detailQuery.data;
  const prevSelectedIdRef = React.useRef(selectedId);
  React.useEffect(() => {
    if (prevSelectedIdRef.current !== selectedId) {
      prevSelectedIdRef.current = selectedId;
      rebindNextRef.current = false;
      setObserved(undefined);
      setStale(false);
      setMissing(false);
    }
    if (detailData === undefined || detailData.request.id !== selectedId) {
      return;
    }
    if (rebindNextRef.current) {
      rebindNextRef.current = false;
      setObserved(detailData.request.lease?.token ?? null);
      setStale(false);
      setMissing(false);
      return;
    }
    setObserved((prev) =>
      prev === undefined ? (detailData.request.lease?.token ?? null) : prev,
    );
  }, [detailData, detailQuery.dataUpdatedAt, selectedId]);

  const requests = React.useMemo(() => {
    let merged: readonly RequestSummaryDto[] = [];
    for (const page of listQuery.data?.pages ?? []) {
      merged = mergePaginatedItems(merged, page.requests, (item) => item.id);
    }
    return merged;
  }, [listQuery.data?.pages]);

  const activeDetail = resolveActiveDetail(
    detailData ?? null,
    selectedId,
    (d) => d.request.id,
  );
  const req = activeDetail?.request ?? null;
  const changed = evaluatePoolLeaseGuard({
    claimable: req?.claimable ?? false,
    stale,
    observedToken: observed,
    currentToken: req?.lease?.token ?? null,
  });

  const selectRequest = React.useCallback(
    (nextId: string | null): void => {
      if (selectedIdRef.current === nextId) return;
      setActionError(null);
      setActionNotice(null);
      setTransitionNote("");
      setResponseText("");
      onSelectRequest(nextId);
    },
    [onSelectRequest],
  );

  const applyFilter = React.useCallback(
    (nextFilter: RequestListFilter): void => {
      queryClient.removeQueries({
        queryKey: requestListQueryKey(workspaceScope, lockedId, nextFilter),
      });
      setFilter(nextFilter);
    },
    [queryClient, workspaceScope, lockedId],
  );

  const reloadDetail = React.useCallback(
    async (rebind = false): Promise<void> => {
      if (selectedId === null) return;
      if (rebind) rebindNextRef.current = true;
      setActionError(null);
      const res = await detailQuery.refetch();
      if (res.isError) rebindNextRef.current = false;
    },
    [selectedId, detailQuery],
  );

  useWorkspaceEvent(
    ["requests", "request-detail"],
    (intents) => {
      void listQuery.refetch();
      if (selectedId !== null && intents.has("request-detail")) {
        void detailQuery.refetch();
      }
    },
    { requestId: selectedId },
  );

  const createMutation = useMutation({
    mutationFn: async (input: CreateRequestSubmission) => {
      const payload = buildCreateRequestPayload(input);
      const submission = resolveSubmissionKey(
        pendingCreateRef.current,
        JSON.stringify(payload),
        () => crypto.randomUUID(),
      );
      pendingCreateRef.current = submission;
      setCreateError(null);
      setActionNotice(null);
      const result = await submitRequestCreate({
        workspaceSlug,
        payload,
        idempotencyKey: submission.key,
      });
      if (!result.ok) {
        if (!isAmbiguousSubmissionStatus(result.status)) {
          pendingCreateRef.current = null;
        }
        setCreateError(result.message);
        return null;
      }
      pendingCreateRef.current = null;
      if (selectedIdRef.current === result.request.id) {
        void detailQuery.refetch();
      } else {
        selectRequest(result.request.id);
      }
      setActionNotice(`Created request "${result.request.title}".`);
      await listQuery.refetch();
      return result.request;
    },
  });

  const transitionMutation = useMutation({
    mutationFn: async (params: {
      readonly targetRequestId: string;
      readonly action: string;
      readonly extra: Readonly<Record<string, unknown>>;
    }) => {
      if (selectedIdRef.current !== params.targetRequestId) return;
      const needsToken = isLeaseBoundRequestAction(
        req?.claimable ?? false,
        params.action,
      );
      if (needsToken && (!observed || changed)) return;
      const leaseToken =
        needsToken && typeof observed === "number" ? observed : undefined;
      const lease = leaseToken !== undefined ? { leaseToken } : {};
      const signature = JSON.stringify({
        targetRequestId: params.targetRequestId,
        action: params.action,
        extra: params.extra,
        lease,
      });
      const submission = resolveSubmissionKey(
        pendingTransitionRef.current,
        signature,
        () => crypto.randomUUID(),
      );
      pendingTransitionRef.current = submission;
      setActionError(null);
      setActionNotice(null);

      const result = await submitRequestTransition({
        workspaceSlug,
        requestId: params.targetRequestId,
        action: params.action,
        idempotencyKey: submission.key,
        leaseToken,
        extra: params.extra,
      });
      if (!result.ok) {
        if (!isAmbiguousSubmissionStatus(result.status)) {
          pendingTransitionRef.current = null;
        }
        if (selectedIdRef.current === params.targetRequestId) {
          if (result.status === null) {
            setActionError("Network error while updating request.");
          } else {
            const info = resolveRequestTransitionError({
              status: result.status,
              raw: result.raw,
              claimable: req?.claimable ?? false,
              needsToken,
              requiredCapabilities: req?.requiredCapabilities ?? [],
              viewerCapabilities:
                chrome.status === "ready" ? chrome.viewer.capabilities : [],
            });
            if (info.markStale) setStale(true);
            setMissing(info.markMissing);
            setActionError(info.message);
          }
        }
        return;
      }

      pendingTransitionRef.current = null;
      const stillSelected = selectedIdRef.current === params.targetRequestId;
      if (
        stillSelected &&
        (params.action === "release" || params.action === "claim")
      ) {
        rebindNextRef.current = true;
        setObserved(undefined);
        setStale(false);
        setMissing(false);
      }
      if (stillSelected) {
        setTransitionNote("");
        setResponseText("");
        setActionNotice(`Action "${params.action}" recorded.`);
      }
      await Promise.all([
        listQuery.refetch(),
        stillSelected ? detailQuery.refetch() : Promise.resolve(),
      ]);
    },
  });

  return {
    filter,
    requests,
    hasMore: listQuery.hasNextPage,
    loadingList: listQuery.isFetching && !listQuery.isFetchingNextPage,
    loadingMore: listQuery.isFetchingNextPage,
    listError: listQuery.isError ? listQuery.error.message : null,
    activeDetail,
    loadingDetail: detailQuery.isFetching,
    actionError:
      actionError ?? (detailQuery.isError ? detailQuery.error.message : null),
    actionNotice,
    createError,
    setCreateError,
    creating: createMutation.isPending,
    busyAction: transitionMutation.isPending,
    changed,
    missing,
    transitionNote,
    setTransitionNote,
    responseText,
    setResponseText,
    selectRequest,
    applyFilter,
    refreshList: () => listQuery.refetch(),
    loadMore: () => listQuery.fetchNextPage(),
    reloadDetail,
    createRequest: (input: CreateRequestSubmission) =>
      createMutation.mutateAsync(input),
    runTransition: (
      targetRequestId: string,
      action: string,
      extra: Readonly<Record<string, unknown>> = {},
    ) => transitionMutation.mutateAsync({ targetRequestId, action, extra }),
  };
}
