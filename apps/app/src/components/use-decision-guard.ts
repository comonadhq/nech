"use client";

import * as React from "react";
import {
  NOTHING_SHOWN,
  READY_AFTER_MS,
  reduceDecisionGuard,
  type DecisionGuard,
  type DecisionGuardEvent,
} from "../lib/decision-guard";

export function useDecisionGuard(shownItemId: string | null): {
  readonly guard: DecisionGuard;
  readonly tellGuard: (type: DecisionGuardEvent["type"]) => void;
} {
  const [guard, dispatch] = React.useReducer(
    reduceDecisionGuard,
    NOTHING_SHOWN,
  );
  React.useEffect(() => {
    if (shownItemId !== null) dispatch({ type: "shown", itemId: shownItemId });
  }, [shownItemId]);
  const { itemId, turn } = guard;
  React.useEffect(() => {
    if (itemId === null) return;
    const timer = setTimeout(
      () => dispatch({ type: "ready", itemId }),
      READY_AFTER_MS,
    );
    return () => clearTimeout(timer);
  }, [itemId, turn]);
  return {
    guard,
    tellGuard: React.useCallback(
      (type) => {
        if (shownItemId !== null) dispatch({ type, itemId: shownItemId });
      },
      [shownItemId],
    ),
  };
}
