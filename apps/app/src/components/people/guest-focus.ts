"use client";

import * as React from "react";

export function isFocusLost(): boolean {
  const { activeElement } = document;
  return (
    activeElement === null ||
    activeElement === document.body ||
    (activeElement instanceof HTMLButtonElement && activeElement.disabled)
  );
}

export function useFocusAfterAct(
  isBusy: boolean,
  shown: string,
): React.RefObject<HTMLDivElement | null> {
  const insideRef = React.useRef<HTMLDivElement>(null);
  const hasActed = React.useRef(false);
  React.useEffect(() => {
    if (isBusy) hasActed.current = true;
    else if (hasActed.current && isFocusLost()) {
      hasActed.current = false;
      insideRef.current?.focus({ preventScroll: true });
    }
  }, [isBusy, shown]);
  return insideRef;
}
