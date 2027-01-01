"use client";

import type {
  ConnectionSummaryDto,
  ListDeliveriesResponseDto,
} from "@nech/contracts";
import { useQuery } from "@tanstack/react-query";
import * as React from "react";
import { groupTasksByHolder } from "../../lib/ai-tasks";
import { findAiTrouble } from "../../lib/ai-trouble";
import { NO_WORK_FILTERS } from "../../lib/work-address";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import {
  fetchAdminConnections,
  fetchDeliveriesPage,
} from "../connections/connections-api";
import { useOptionalWorkspaceId } from "../providers";
import { useWork } from "../work/use-work";
import { useWorkspaceEvent } from "../workspace-chrome";

const REFRESH_INTERVAL_MS = 5 * 60_000;
const NO_CONNECTIONS: readonly ConnectionSummaryDto[] = [];
const NOTHING_FAILED: ListDeliveriesResponseDto = {
  items: [],
  hasMore: false,
  nextBeforeDeliveryId: null,
};
const NO_PAST_WORK = { finished: 0, closed: 0 };

export const connectionsKey = (workspaceScope: string) =>
  ["people-connections", workspaceScope] as const;

export function usePeopleFacts(view: WorkspaceShellView) {
  const workspaceSlug = view.workspace.slug;
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const connections = useQuery({
    queryKey: connectionsKey(workspaceScope),
    retry: false,
    refetchInterval: REFRESH_INTERVAL_MS,
    queryFn: ({ signal }) => fetchAdminConnections(workspaceSlug, signal),
  });
  const failed = useQuery({
    queryKey: ["people-not-sent", workspaceScope],
    retry: false,
    refetchInterval: REFRESH_INTERVAL_MS,
    queryFn: ({ signal }) =>
      fetchDeliveriesPage(
        workspaceSlug,
        { status: "dead_letter", connectionId: "all" },
        signal,
      ),
  });
  const work = useWork(workspaceSlug, NO_WORK_FILTERS, NO_PAST_WORK);
  useWorkspaceEvent(["agents"], () => void connections.refetch());

  const { participantId, role } = view.viewer;
  const known = connections.data;
  const trouble = React.useMemo(
    () =>
      findAiTrouble({
        viewer: { participantId, role },
        connections: known ?? NO_CONNECTIONS,
        failed: failed.data ?? NOTHING_FAILED,
      }),
    [participantId, role, known, failed.data],
  );
  const { page } = work;
  const tasks = React.useMemo(
    () => groupTasksByHolder(page ?? { groups: [], openCounts: null }),
    [page],
  );
  return {
    isSettled: connections.isFetched && failed.isFetched,
    readError: [
      connections.isError || failed.isError
        ? "Unable to read which of your AIs have access."
        : "",
      work.error === "" ? "" : "Unable to read what the AIs work on.",
    ]
      .filter((text) => text !== "")
      .join(" "),
    connections: known,
    trouble,
    tasks,
    refresh: async () => {
      await Promise.all([
        connections.refetch(),
        failed.refetch(),
        work.refresh(),
      ]);
    },
  };
}
