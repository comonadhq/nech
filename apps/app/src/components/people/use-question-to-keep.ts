"use client";

import * as React from "react";
import type { ItemMemory } from "../../lib/item-memory";
import { hasQuestionText } from "../../lib/new-question";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { useKnownStore } from "../home/decision-store";
import { nameQuestion } from "../knowledge/use-question-dialog";
import { askKeyOf, type ProfileDraft } from "./profile-draft";

const isKept = (draft: ProfileDraft | undefined): boolean =>
  draft?.kind === "ask" && (draft.text !== "" || draft.refusal === null);

export function useQuestionToKeep(
  view: WorkspaceShellView,
  participantId: string,
  drafts: ItemMemory<ProfileDraft>,
): boolean {
  const inDialog = useKnownStore(
    view.workspace.id,
    view.viewer.participantId,
  )?.newQuestions;
  const subscribe = React.useCallback(
    (listener: () => void) => {
      const ends = [drafts.subscribe(listener), inDialog?.subscribe(listener)];
      return () => {
        for (const end of ends) end?.();
      };
    },
    [drafts, inDialog],
  );
  const read = () => {
    const question = inDialog?.read(nameQuestion(participantId))?.draft;
    return (
      isKept(drafts.read(askKeyOf(participantId))) ||
      (question !== undefined && hasQuestionText(question))
    );
  };
  return React.useSyncExternalStore(subscribe, read, read);
}
