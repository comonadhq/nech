"use client";

import type {
  ConnectionSummaryDto,
  DeliverySummaryDto,
  ListDeliveriesResponseDto,
} from "@nech/contracts";
import { useInfiniteQuery, useMutation } from "@tanstack/react-query";
import * as React from "react";
import {
  areDeliveryFiltersEqual,
  runRedriveWithLiveFilterReload,
  type DeliveryFilterState,
  type DeliveryStatusFilter,
} from "../../lib/connections-model";
import { useOptionalQueryClient, useOptionalWorkspaceId } from "../providers";
import { fetchDeliveriesPage, redriveDeliveries } from "./connections-api";
import type { AdminConnectionsTab } from "./connections-view-model";

export function useDeliveriesAdmin(
  workspaceSlug: string,
  activeTab: AdminConnectionsTab,
  activeTabRef: React.RefObject<"connections" | "deliveries">,
  connections: readonly ConnectionSummaryDto[],
  initialConnectionFilter = "all",
) {
  const queryClient = useOptionalQueryClient();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const [deliveryStatusFilter, setDeliveryStatusFilter] =
    React.useState<DeliveryStatusFilter>("dead_letter");
  const [deliveryConnectionFilter, setDeliveryConnectionFilter] =
    React.useState(initialConnectionFilter);
  const [deliveriesActionError, setDeliveriesActionError] = React.useState<
    string | null
  >(null);
  const [redriveSummary, setRedriveSummary] = React.useState<string | null>(
    null,
  );
  const [redrivingKey, setRedrivingKey] = React.useState<string | null>(null);

  const deliveryFiltersRef = React.useRef<DeliveryFilterState>({
    status: deliveryStatusFilter,
    connectionId: deliveryConnectionFilter,
  });
  deliveryFiltersRef.current = {
    status: deliveryStatusFilter,
    connectionId: deliveryConnectionFilter,
  };

  const deliveriesQuery = useInfiniteQuery<
    ListDeliveriesResponseDto,
    Error,
    { readonly pages: readonly ListDeliveriesResponseDto[] },
    readonly [string, string, DeliveryStatusFilter, string],
    string | undefined
  >(
    {
      queryKey: [
        "admin-deliveries",
        workspaceScope,
        deliveryStatusFilter,
        deliveryConnectionFilter,
      ],
      enabled: activeTab === "deliveries",
      gcTime: 0,
      initialPageParam: undefined,
      queryFn: ({ pageParam, signal }) =>
        fetchDeliveriesPage(
          workspaceSlug,
          {
            status: deliveryStatusFilter,
            connectionId: deliveryConnectionFilter,
            ...(pageParam !== undefined ? { beforeDeliveryId: pageParam } : {}),
          },
          signal,
        ),
      getNextPageParam: (lastPage) =>
        lastPage.hasMore && lastPage.nextBeforeDeliveryId !== null
          ? lastPage.nextBeforeDeliveryId
          : undefined,
    },
    queryClient,
  );

  const redriveMutation = useMutation(
    {
      mutationFn: (body: Parameters<typeof redriveDeliveries>[1]) =>
        redriveDeliveries(workspaceSlug, body),
    },
    queryClient,
  );

  function handleStatusFilterChange(next: string): void {
    if (
      next !== "all" &&
      next !== "dead_letter" &&
      next !== "pending" &&
      next !== "leased" &&
      next !== "sent"
    ) {
      return;
    }
    deliveryFiltersRef.current = {
      status: next,
      connectionId: deliveryFiltersRef.current.connectionId,
    };
    setDeliveriesActionError(null);
    setRedriveSummary(null);
    setDeliveryStatusFilter(next);
  }

  function handleConnectionFilterChange(next: string): void {
    deliveryFiltersRef.current = {
      status: deliveryFiltersRef.current.status,
      connectionId: next,
    };
    setDeliveriesActionError(null);
    setRedriveSummary(null);
    setDeliveryConnectionFilter(next);
  }

  React.useEffect(() => {
    setDeliveriesActionError(null);
  }, [activeTab]);

  const reloadCurrentDeliveries = React.useCallback(
    async (filters: DeliveryFilterState): Promise<void> => {
      setDeliveriesActionError(null);
      await queryClient.invalidateQueries({
        queryKey: [
          "admin-deliveries",
          workspaceScope,
          filters.status,
          filters.connectionId,
        ],
      });
    },
    [queryClient, workspaceScope],
  );

  async function handleRedriveSingle(deliveryId: string): Promise<void> {
    if (redrivingKey !== null) return;
    const startedFilters = deliveryFiltersRef.current;
    setRedrivingKey(deliveryId);
    setDeliveriesActionError(null);
    setRedriveSummary(null);
    try {
      await runRedriveWithLiveFilterReload({
        executeRedrive: async () => {
          const outcome = await redriveMutation.mutateAsync({
            mode: "single",
            deliveryId,
          });
          if (!outcome.ok) {
            setDeliveriesActionError(outcome.error);
            return false;
          }
          if (
            outcome.data !== undefined &&
            areDeliveryFiltersEqual(startedFilters, deliveryFiltersRef.current)
          ) {
            setRedriveSummary(
              `Redriven: ${outcome.data.redriven.length}, skipped inactive: ${outcome.data.skippedInactive}, more available: ${outcome.data.hasMore ? "yes" : "no"}.`,
            );
          }
          return true;
        },
        getActiveTab: () => activeTabRef.current,
        getCurrentFilters: () => deliveryFiltersRef.current,
        reloadDeliveries: reloadCurrentDeliveries,
      });
    } finally {
      setRedrivingKey(null);
    }
  }

  async function handleRedriveBatch(connectionId: string): Promise<void> {
    if (redrivingKey !== null) return;
    const startedFilters = deliveryFiltersRef.current;
    setRedrivingKey(`batch:${connectionId}`);
    setDeliveriesActionError(null);
    setRedriveSummary(null);
    try {
      await runRedriveWithLiveFilterReload({
        executeRedrive: async () => {
          const outcome = await redriveMutation.mutateAsync({
            mode: "batch",
            connectionId,
            limit: 50,
          });
          if (!outcome.ok) {
            setDeliveriesActionError(outcome.error);
            return false;
          }
          if (
            outcome.data !== undefined &&
            areDeliveryFiltersEqual(startedFilters, deliveryFiltersRef.current)
          ) {
            setRedriveSummary(
              `Batch redrive complete — redriven: ${outcome.data.redriven.length}, skipped inactive: ${outcome.data.skippedInactive}, more available: ${outcome.data.hasMore ? "yes" : "no"}.`,
            );
          }
          return true;
        },
        getActiveTab: () => activeTabRef.current,
        getCurrentFilters: () => deliveryFiltersRef.current,
        reloadDeliveries: reloadCurrentDeliveries,
      });
    } finally {
      setRedrivingKey(null);
    }
  }

  const connectionById = React.useMemo(() => {
    const map = new Map<string, ConnectionSummaryDto>();
    for (const conn of connections) {
      map.set(conn.connectionId, conn);
    }
    return map;
  }, [connections]);

  const filteredBatchConnection =
    deliveryConnectionFilter !== "all"
      ? (connectionById.get(deliveryConnectionFilter) ?? null)
      : null;

  const hideDeliveriesOnError =
    deliveriesQuery.isError && !deliveriesQuery.isFetchNextPageError;
  const deliveries: readonly DeliverySummaryDto[] = hideDeliveriesOnError
    ? []
    : (deliveriesQuery.data?.pages.flatMap((page) => page.items) ?? []);
  const deliveriesError =
    deliveriesActionError ??
    (deliveriesQuery.isError && !deliveriesQuery.isRefetching
      ? deliveriesQuery.error.message
      : null);

  return {
    deliveryStatusFilter,
    deliveryConnectionFilter,
    handleStatusFilterChange,
    handleConnectionFilterChange,
    deliveries,
    loadingDeliveries:
      deliveriesQuery.isPending ||
      deliveriesQuery.isFetchingNextPage ||
      deliveriesQuery.isRefetching,
    deliveriesHasMore: hideDeliveriesOnError
      ? false
      : Boolean(deliveriesQuery.hasNextPage),
    deliveriesError,
    redriveSummary,
    redrivingKey,
    connectionById,
    filteredBatchConnection,
    reloadDeliveries: () =>
      void reloadCurrentDeliveries(deliveryFiltersRef.current),
    loadMoreDeliveries: () => void deliveriesQuery.fetchNextPage(),
    handleRedriveSingle,
    handleRedriveBatch,
  };
}
