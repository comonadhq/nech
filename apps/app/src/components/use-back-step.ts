"use client";

import * as React from "react";
import { isRecord } from "../lib/shared";

const STEP_KEY = "nechBackStep";

function currentState(): Readonly<Record<string, unknown>> {
  const state: unknown = window.history.state;
  return isRecord(state) ? state : {};
}

export interface BackStep {
  readonly add: () => void;
  readonly take: () => void;
}

export function useBackStep(close: () => void): BackStep {
  const step = React.useRef<string | null>(null);
  const latestClose = React.useRef(close);
  React.useLayoutEffect(() => {
    latestClose.current = close;
  });
  const [actions] = React.useState(() => {
    const isOnStep = (): boolean =>
      step.current !== null && currentState()[STEP_KEY] === step.current;
    return {
      add: () => {
        if (isOnStep()) return;
        step.current = crypto.randomUUID();
        window.history.pushState(
          { ...currentState(), [STEP_KEY]: step.current },
          "",
        );
      },
      take: () => {
        const isThere = isOnStep();
        step.current = null;
        if (isThere) window.history.back();
      },
      leave: () => {
        if (step.current === null || isOnStep()) return;
        step.current = null;
        latestClose.current();
      },
    };
  });
  React.useEffect(() => {
    window.addEventListener("popstate", actions.leave);
    return () => window.removeEventListener("popstate", actions.leave);
  }, [actions]);
  return actions;
}
