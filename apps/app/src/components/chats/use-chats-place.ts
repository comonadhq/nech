"use client";

import * as React from "react";
import type { ChatSteps, ChatsPlace } from "../chrome/use-chat-steps";

function readScroller(list: HTMLElement | null): HTMLElement | null {
  return list?.closest<HTMLElement>("[data-slot=list-scroller]") ?? null;
}

const topIn = (scroller: HTMLElement, row: HTMLElement): number =>
  row.getBoundingClientRect().top - scroller.getBoundingClientRect().top;

function readFirstRow(scroller: HTMLElement): ChatsPlace["row"] {
  for (const row of scroller.querySelectorAll<HTMLElement>("[data-list-row]")) {
    const top = topIn(scroller, row);
    const itemId = row.dataset.listRow;
    if (top >= 0 && itemId !== undefined) return { itemId, top };
  }
  return null;
}

export function useChatsPlace(
  listRef: React.RefObject<HTMLElement | null>,
  order: readonly string[],
  steps: ChatSteps | null,
): void {
  const orderRef = React.useRef(order);
  React.useLayoutEffect(() => {
    orderRef.current = order;
  });
  React.useLayoutEffect(() => {
    const scroller = readScroller(listRef.current);
    if (scroller === null || steps === null) return;
    const place = steps.readPlace();
    if (place !== null) {
      scroller.scrollTop = place.scrollTop;
      const row = [
        ...scroller.querySelectorAll<HTMLElement>("[data-list-row]"),
      ].find(({ dataset }) => dataset.listRow === place.row?.itemId);
      if (row !== undefined && place.row !== null)
        scroller.scrollTop += topIn(scroller, row) - place.row.top;
    }
    return () =>
      steps.keepPlace({
        order: orderRef.current,
        scrollTop: scroller.scrollTop,
        row: readFirstRow(scroller),
      });
  }, [listRef, steps]);
}
