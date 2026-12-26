"use client";

import type { ParticipantProfileDto } from "@nech/contracts";
import { toast } from "@nech/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { fetchParticipantDetail, fetchSelfProfile } from "../agents/agents-api";
import { useOptionalWorkspaceId } from "../providers";
import { useWorkspaceEvent } from "../workspace-chrome";

const REFRESH_INTERVAL_MS = 60_000;

const profileKey = (workspaceScope: string, participantId: string) =>
  ["agent-detail", workspaceScope, participantId] as const;

export const readNewestProfile = (place: {
  readonly workspaceSlug: string;
  readonly participantId: string;
}): Promise<ParticipantProfileDto | null> =>
  fetchParticipantDetail(place).then(
    ({ participant }) => participant,
    () => null,
  );

export function useKeepProfile(
  workspaceSlug: string,
  participantId: string,
): (newest: ParticipantProfileDto) => void {
  const queryClient = useQueryClient();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const queryKey = profileKey(workspaceScope, participantId);
  return (participant) => {
    queryClient.setQueryData(queryKey, { participant });
    void queryClient.invalidateQueries({ queryKey });
  };
}

export function useParticipantProfile(
  workspaceSlug: string,
  participantId: string,
) {
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const query = useQuery({
    queryKey: profileKey(workspaceScope, participantId),
    retry: false,
    refetchInterval: REFRESH_INTERVAL_MS,
    queryFn: ({ signal }) =>
      fetchParticipantDetail({ workspaceSlug, participantId, signal }),
  });
  useWorkspaceEvent(["agents"], () => void query.refetch());
  return {
    profile: query.data?.participant,
    hasFailed: query.isError,
    refresh: () => void query.refetch(),
  };
}

export function useStartProfileEdit(
  view: WorkspaceShellView,
  onProfile: (profile: ParticipantProfileDto) => void,
): () => Promise<void> {
  const workspaceSlug = view.workspace.slug;
  const isReading = React.useRef(false);
  return async () => {
    if (isReading.current) return;
    isReading.current = true;
    const answer = await fetchSelfProfile({ workspaceSlug }).catch(() => null);
    isReading.current = false;
    if (answer === null)
      toast.error("Nech could not open your profile to change it", {
        description: "Check your connection and try again.",
      });
    else onProfile(answer.participant);
  };
}
