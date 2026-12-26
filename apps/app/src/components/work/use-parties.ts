"use client";

import type { WorkspaceShellParticipantDto } from "@nech/contracts";
import * as React from "react";
import type { WorkRowDto } from "../../lib/work-words";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { usePeopleDirectory } from "../agents/use-people-directory";

type WorkParty = WorkRowDto["starter"];

const toParty = ({
  participantId,
  displayName,
  kind,
  primaryProvider,
  directory,
}: WorkspaceShellParticipantDto): WorkParty => ({
  participantId,
  displayName,
  kind,
  primaryProvider: primaryProvider ?? null,
  ownerParticipantId: directory?.ownerParticipantId ?? null,
  ownerDisplayName: directory?.ownerDisplayName ?? null,
});

export function useParties(
  view: WorkspaceShellView,
): (participantId: string) => WorkParty {
  const { participants } = usePeopleDirectory(view.workspace.slug);
  return React.useMemo(() => {
    const parties = new Map(
      [...view.participants, ...(participants ?? [])].map((one) => [
        one.participantId,
        toParty(one),
      ]),
    );
    return (participantId) =>
      parties.get(participantId) ?? {
        participantId,
        displayName: "Somebody who left",
        kind: "human",
        primaryProvider: null,
        ownerParticipantId: null,
        ownerDisplayName: null,
      };
  }, [view.participants, participants]);
}
