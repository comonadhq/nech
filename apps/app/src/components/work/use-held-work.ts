"use client";

import * as React from "react";
import { holdWorkOrder, type HeldWork } from "../../lib/work-order";
import type { WorkGroupDto } from "../../lib/work-words";
import { useStateForKey } from "../list-page/use-state-for-key";

function useHasRowFocus(listRef: React.RefObject<HTMLElement | null>): boolean {
  const [hasFocus, setHasFocus] = React.useState(false);
  React.useEffect(() => {
    const list = listRef.current;
    if (list === null) return;
    const look = () =>
      requestAnimationFrame(() => {
        const { activeElement } = document;
        setHasFocus(
          list.contains(activeElement) &&
            activeElement?.closest("[data-slot=list-row]") !== null,
        );
      });
    list.addEventListener("focusin", look);
    list.addEventListener("focusout", look);
    return () => {
      list.removeEventListener("focusin", look);
      list.removeEventListener("focusout", look);
    };
  }, [listRef]);
  return hasFocus;
}

export interface HeldWorkRows extends HeldWork {
  readonly takeNewOrder: () => void;
}

export function useHeldWork({
  latest,
  isSettled,
  viewKey,
  isItemOpen,
  listRef,
}: {
  readonly latest: readonly WorkGroupDto[] | undefined;
  readonly isSettled: boolean;
  readonly viewKey: string;
  readonly isItemOpen: boolean;
  readonly listRef: React.RefObject<HTMLElement | null>;
}): HeldWorkRows {
  const hasRowFocus = useHasRowFocus(listRef);
  const [held, changeHeld] = useStateForKey<readonly WorkGroupDto[] | null>(
    viewKey,
    null,
  );
  const shouldHold = isItemOpen || hasRowFocus;
  if (shouldHold && held === null && latest !== undefined && isSettled)
    changeHeld(() => latest);
  if (!shouldHold && held !== null) changeHeld(() => null);
  const shown = React.useMemo(
    () =>
      held === null || latest === undefined
        ? { groups: latest ?? [], changes: 0 }
        : holdWorkOrder(held, latest),
    [held, latest],
  );
  return {
    ...shown,
    takeNewOrder: () => changeHeld(() => latest ?? null),
  };
}
