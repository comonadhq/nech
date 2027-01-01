"use client";

import * as React from "react";
import { tabPerson } from "../lib/tab-person";

export function useAskBeforeLoss(hasText: () => boolean): void {
  const latest = React.useRef(hasText);
  latest.current = hasText;
  React.useEffect(() => {
    const askBeforeLoss = (event: BeforeUnloadEvent): void => {
      if (latest.current() && !tabPerson.isLeaving()) event.preventDefault();
    };
    window.addEventListener("beforeunload", askBeforeLoss);
    return () => window.removeEventListener("beforeunload", askBeforeLoss);
  }, []);
}
