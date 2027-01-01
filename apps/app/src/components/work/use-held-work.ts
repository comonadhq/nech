"use client";

import * as React from "react";
import {
  holdWorkOrder,
  type GroupOf,
  type HeldRow,
  type HeldWork,
} from "../../lib/work-order";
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

export interface HeldWorkRows<Group> extends HeldWork<Group> {
  readonly takeNewOrder: () => void;
}

export function useHeldWork<Row extends HeldRow, Group extends GroupOf<Row>>({
  latest,
  isSettled,
  viewKey,
  isItemOpen,
  listRef,
}: {
  readonly latest: readonly (Group & GroupOf<Row>)[] | undefined;
  readonly isSettled: boolean;
  readonly viewKey: string;
  readonly isItemOpen: boolean;
  readonly listRef: React.RefObject<HTMLElement | null>;
}): HeldWorkRows<Group & GroupOf<Row>> {
  const hasRowFocus = useHasRowFocus(listRef);
  const [held, changeHeld] = useStateForKey<
    readonly (Group & GroupOf<Row>)[] | null
  >(viewKey, null);
  const shouldHold = isItemOpen || hasRowFocus;
  const hasRows = latest?.some(({ rows }) => rows.length > 0) === true;
  if (shouldHold && held === null && hasRows && isSettled)
    changeHeld(() => latest);
  if (!shouldHold && held !== null) changeHeld(() => null);
  const shown = React.useMemo(
    () =>
      held === null || latest === undefined
        ? { groups: latest ?? [], changes: 0 }
        : holdWorkOrder<Row, Group & GroupOf<Row>>(held, latest),
    [held, latest],
  );
  return {
    ...shown,
    takeNewOrder: () => changeHeld(() => null),
  };
}
