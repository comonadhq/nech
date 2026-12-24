"use client";

import type { WorkspaceShellParticipantDto } from "@nech/contracts";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import { readApiError, readJsonSafe } from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import { parseWorkspaceShellView } from "../../lib/workspace-shell-model";
import { useOptionalWorkspaceId } from "../providers";
import { useWorkspaceEvent } from "../workspace-chrome";

const REFRESH_INTERVAL_MS = 60_000;

async function fetchPeopleDirectory(
  workspaceSlug: string,
  signal: AbortSignal,
): Promise<readonly WorkspaceShellParticipantDto[]> {
  const response = await fetchWorkspaceApi(
    `/api/workspaces/${encodeURIComponent(workspaceSlug)}/shell?directory=1`,
    { cache: "no-store", signal },
  );
  if (response.status === 401) {
    window.location.assign("/login");
    throw new Error("Session expired.");
  }
  const raw = await readJsonSafe(response);
  if (!response.ok) {
    throw new Error(readApiError(raw, "Unable to load people and AI."));
  }
  const view = parseWorkspaceShellView(raw);
  if (view === undefined) throw new Error("Invalid workspace response.");
  return view.participants;
}

export function peopleDirectoryQuery(
  workspaceSlug: string,
  workspaceScope: string,
) {
  return queryOptions({
    queryKey: ["people-directory", workspaceScope],
    queryFn: ({ signal }) => fetchPeopleDirectory(workspaceSlug, signal),
    retry: false,
  });
}

export function usePeopleDirectory(workspaceSlug: string) {
  const queryClient = useQueryClient();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const directory = useQuery({
    ...peopleDirectoryQuery(workspaceSlug, workspaceScope),
    refetchInterval: REFRESH_INTERVAL_MS,
  });
  const refresh = React.useCallback(
    () =>
      queryClient.invalidateQueries({
        queryKey: ["people-directory", workspaceScope],
      }),
    [queryClient, workspaceScope],
  );
  useWorkspaceEvent(["agents", "requests"], () => void refresh());
  return {
    participants: directory.data,
    loadedAtMs: directory.dataUpdatedAt,
    error: directory.isError ? directory.error.message : "",
    refresh,
  };
}
