"use client";

import {
  areNamed,
  describeNewReaders,
  describeNotSent,
  findReaders,
  type QuestionReaders,
} from "../../lib/question-readers";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { readNewestProfile, useKeepProfile } from "./use-profile";

type ReadersCheck = (isAgain: boolean) => Promise<string | null>;

export function useReadersCheck({
  view,
  participantId,
  named,
  thing,
}: {
  readonly view: WorkspaceShellView;
  readonly participantId: string;
  readonly named: QuestionReaders | null;
  readonly thing: string;
}): ReadersCheck {
  const workspaceSlug = view.workspace.slug;
  const keepProfile = useKeepProfile(workspaceSlug, participantId);
  return async (isAgain) => {
    if (named === null || named.kind === "person") return null;
    const newest = await readNewestProfile({ workspaceSlug, participantId });
    if (newest === null) return describeNotSent(thing, isAgain);
    if (areNamed(named, newest)) return null;
    keepProfile(newest);
    return describeNewReaders(named, findReaders(view, newest), isAgain);
  };
}
