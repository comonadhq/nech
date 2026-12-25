"use client";

import * as React from "react";
import { hasOpenPopup, isInField } from "../../lib/focus-place";
import { isOtherLetter, isStillTyping } from "../../lib/typing-watch";

const FROM_SHORTCUT = "data-from-shortcut";

function findShortcutButton(): HTMLElement | null {
  const { activeElement } = document;
  return activeElement instanceof HTMLElement &&
    activeElement.hasAttribute(FROM_SHORTCUT)
    ? activeElement
    : null;
}

export function focusFromShortcut(button: HTMLElement): void {
  button.setAttribute(FROM_SHORTCUT, "");
  button.addEventListener("blur", () => button.removeAttribute(FROM_SHORTCUT), {
    once: true,
  });
  button.focus();
}

export function useMayUseKeys(): () => boolean {
  const otherLetterAt = React.useRef<number | null>(null);
  React.useEffect(() => {
    const watch = (event: KeyboardEvent) => {
      if (isInField(event.target)) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === " " && findShortcutButton() !== null)
        event.preventDefault();
      if (event.type !== "keydown" || !isOtherLetter(event.key)) return;
      otherLetterAt.current = performance.now();
      findShortcutButton()?.blur();
    };
    window.addEventListener("keydown", watch, { capture: true });
    window.addEventListener("keyup", watch, { capture: true });
    return () => {
      window.removeEventListener("keydown", watch, { capture: true });
      window.removeEventListener("keyup", watch, { capture: true });
    };
  }, []);
  return React.useCallback(
    () =>
      !hasOpenPopup() &&
      !isStillTyping(otherLetterAt.current, performance.now()),
    [],
  );
}
