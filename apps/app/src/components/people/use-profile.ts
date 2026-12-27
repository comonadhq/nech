"use client";

import type {
  ParticipantProfileDto,
  WorkspaceShellParticipantDto,
} from "@nech/contracts";
import { toast } from "@nech/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { fetchParticipantDetail, fetchSelfProfile } from "../agents/agents-api";
import { peopleDirectoryQuery } from "../agents/use-people-directory";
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

const nameNewPerson = (
  people: readonly WorkspaceShellParticipantDto[],
  { participantId, ownerParticipantId }: ParticipantProfileDto,
): readonly WorkspaceShellParticipantDto[] =>
  people.map((one) =>
    one.participantId !== participantId ||
    one.directory === undefined ||
    one.directory.ownerParticipantId === ownerParticipantId
      ? one
      : {
          ...one,
          directory: {
            ...one.directory,
            ownerParticipantId,
            ownerDisplayName:
              people.find((other) => other.participantId === ownerParticipantId)
                ?.displayName ?? null,
          },
        },
  );

export function useKeepProfile(
  workspaceSlug: string,
  participantId: string,
): (newest: ParticipantProfileDto) => void {
  const queryClient = useQueryClient();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const queryKey = profileKey(workspaceScope, participantId);
  const { queryKey: listKey } = peopleDirectoryQuery(
    workspaceSlug,
    workspaceScope,
  );
  return (participant) => {
    queryClient.setQueryData(queryKey, { participant });
    queryClient.setQueryData(listKey, (people) =>
      people === undefined ? undefined : nameNewPerson(people, participant),
    );
    void queryClient.invalidateQueries({ queryKey });
    void queryClient.invalidateQueries({ queryKey: listKey });
  };
}

export function useParticipantProfile(
  workspaceSlug: string,
  participantId: string | null,
) {
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const isAsked = participantId !== null;
  const query = useQuery({
    queryKey: profileKey(workspaceScope, participantId ?? ""),
    enabled: isAsked,
    retry: false,
    refetchInterval: REFRESH_INTERVAL_MS,
    queryFn: ({ signal }) =>
      fetchParticipantDetail({
        workspaceSlug,
        participantId: participantId ?? "",
        signal,
      }),
  });
  useWorkspaceEvent(["agents"], () => {
    if (isAsked) void query.refetch();
  });
  return {
    profile: query.data?.participant,
    isLoading: query.isLoading,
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
  const start = async (): Promise<void> => {
    if (isReading.current) return;
    isReading.current = true;
    const answer = await fetchSelfProfile({ workspaceSlug }).catch(() => null);
    isReading.current = false;
    if (answer === null)
      toast.error("Nech could not open your profile to change it", {
        description: "Check your connection.",
        action: { label: "Try again", onAction: () => void start() },
      });
    else onProfile(answer.participant);
  };
  return start;
}
