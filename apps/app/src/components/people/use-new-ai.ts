"use client";

import type { WorkspaceShellParticipantDto } from "@nech/contracts";
import * as React from "react";
import { hasOpenPopup, isInField } from "../../lib/focus-place";
import { useIsOnPage } from "../use-is-on-page";

export function useNewAi({
  openKey,
  readPeople,
  onOpen,
  onTell,
}: {
  readonly openKey: string | null;
  readonly readPeople: () => Promise<
    readonly WorkspaceShellParticipantDto[] | undefined
  >;
  readonly onOpen: (participantId: string) => void;
  readonly onTell: (participantId: string, name: string) => void;
}): (participantId: string | null) => Promise<void> {
  const isOnPage = useIsOnPage();
  const latest = React.useRef({ openKey, onOpen, onTell });
  React.useLayoutEffect(() => {
    latest.current = { openKey, onOpen, onTell };
  });
  return async (participantId) => {
    const people = await readPeople();
    if (participantId === null || !isOnPage.current) return;
    const isSamePlace =
      latest.current.openKey === openKey &&
      !hasOpenPopup() &&
      !isInField(document.activeElement);
    if (isSamePlace) {
      latest.current.onOpen(participantId);
      return;
    }
    const known = people?.find((one) => one.participantId === participantId);
    latest.current.onTell(participantId, known?.displayName ?? "Your AI");
  };
}
