"use client";

import { useShortcut } from "@nech/ui";
import type * as React from "react";
import { focusFromShortcut } from "./use-may-use-keys";

const FIRST = ["send-again", "approve", "open-text", "show-rest"] as const;

export function useDecisionKeys(
  insidePaneRef: React.RefObject<HTMLElement | null>,
  mayUseKeys: () => boolean,
): void {
  const focusButton = (...names: readonly string[]) => {
    const pane = insidePaneRef.current?.closest('[data-slot="side-pane"]');
    for (const name of names) {
      const button = pane?.querySelector<HTMLButtonElement>(
        `[data-decision="${name}"]:not(:disabled)`,
      );
      if (button === null || button === undefined) continue;
      focusFromShortcut(button);
      return;
    }
  };
  const whenAllowed = { when: mayUseKeys };
  useShortcut("a", () => focusButton(...FIRST), whenAllowed);
  useShortcut("d", () => focusButton("decline"), whenAllowed);
}
