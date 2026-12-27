"use client";

import * as React from "react";

export function useFocusAfterRemoval(
  moveFocus: () => void,
): React.RefObject<HTMLButtonElement | null> {
  const buttonRef = React.useRef<HTMLButtonElement>(null);
  const move = React.useEffectEvent(moveFocus);
  React.useLayoutEffect(() => {
    const button = buttonRef.current;
    return () => {
      if (button !== null && button === document.activeElement) move();
    };
  }, []);
  return buttonRef;
}
