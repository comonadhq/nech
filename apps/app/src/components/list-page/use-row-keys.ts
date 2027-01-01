"use client";

import { useShortcut } from "@nech/ui";
import type * as React from "react";

export function useRowKeys(
  listRef: React.RefObject<HTMLElement | null>,
  activeId: string | null,
  mayUseKeys: () => boolean,
): void {
  function moveFocus(step: 1 | -1) {
    const rows = [
      ...(listRef.current?.querySelectorAll<HTMLElement>("[data-list-row]") ??
        []),
    ];
    const focused = rows.findIndex((row) => row === document.activeElement);
    const current =
      focused === -1
        ? rows.findIndex((row) => row.dataset.listRow === activeId)
        : focused;
    const target =
      focused === -1 && step === 1 && document.activeElement === document.body
        ? Math.max(0, current)
        : Math.min(rows.length - 1, Math.max(0, current + step));
    rows[target]?.focus();
  }
  const options = { repeat: true, when: mayUseKeys };
  useShortcut("j", () => moveFocus(1), options);
  useShortcut("k", () => moveFocus(-1), options);
}
