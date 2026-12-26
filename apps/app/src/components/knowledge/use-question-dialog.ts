"use client";

import * as React from "react";
import { useOpenAgain } from "../home/decision-store";

export const nameQuestion = (askedId = "anybody"): string =>
  `question ${askedId}`;

export function useQuestionDialog(
  workspaceId: string,
  askedId?: string,
): readonly [boolean, (isOpen: boolean) => void] {
  const [isOpen, setIsOpen] = React.useState(false);
  useOpenAgain({ workspaceId, itemId: nameQuestion(askedId) }, () =>
    setIsOpen(true),
  );
  return [isOpen, setIsOpen];
}
