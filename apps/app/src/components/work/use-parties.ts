"use client";

import type { WorkspaceShellParticipantDto } from "@nech/contracts";
import { useQuery } from "@tanstack/react-query";
import * as React from "react";
import type { NamedParty } from "../../lib/work-row";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { peopleDirectoryQuery } from "../agents/use-people-directory";
import { useOptionalWorkspaceId } from "../providers";

const FRESH_MS = 5 * 60_000;
const NOBODY: readonly WorkspaceShellParticipantDto[] = [];

const toParty = ({
  participantId,
  displayName,
  kind,
  primaryProvider,
  directory,
}: WorkspaceShellParticipantDto): NamedParty => ({
  participantId,
  displayName,
  kind,
  primaryProvider: primaryProvider ?? null,
  ownerParticipantId: directory?.ownerParticipantId ?? null,
  ownerDisplayName: directory?.ownerDisplayName,
});

export function useKnownParties(
  view: WorkspaceShellView,
): ReadonlyMap<string, NamedParty> {
  const workspaceSlug = view.workspace.slug;
  const scope = useOptionalWorkspaceId() ?? workspaceSlug;
  const { data = NOBODY } = useQuery({
    ...peopleDirectoryQuery(workspaceSlug, scope),
    staleTime: FRESH_MS,
  });
  return React.useMemo(
    () =>
      new Map(
        [...view.participants, ...data].map((one) => [
          one.participantId,
          toParty(one),
        ]),
      ),
    [view.participants, data],
  );
}

export function useParties(
  view: WorkspaceShellView,
): (participantId: string) => NamedParty {
  const parties = useKnownParties(view);
  return React.useCallback(
    (participantId) =>
      parties.get(participantId) ?? {
        participantId,
        displayName: "Somebody who left",
        kind: "human",
        primaryProvider: null,
        ownerParticipantId: null,
        ownerDisplayName: null,
      },
    [parties],
  );
}
