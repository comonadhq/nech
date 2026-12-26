"use client";

import * as React from "react";
import { READY_AFTER_MS } from "../../lib/decision-guard";

const LATE_CLICK_REACH_PX = 24;

export interface ListFocus {
  readonly listRef: React.RefObject<HTMLDivElement | null>;
  readonly headingRef: React.RefObject<HTMLHeadingElement | null>;
  readonly summaryRef: React.RefObject<HTMLHeadingElement | null>;
  readonly keepOnNextMove: () => void;
  readonly readNextRow: () => void;
  readonly readOpenRowAgain: () => void;
  readonly openWithOnePress: () => void;
}

type PressPlace = Pick<MouseEvent, "clientX" | "clientY">;

function isSamePlace(one: PressPlace | null, other: PressPlace): boolean {
  return (
    one !== null &&
    Math.hypot(one.clientX - other.clientX, one.clientY - other.clientY) <=
      LATE_CLICK_REACH_PX
  );
}

function isOnScreen(element: Element | null): boolean {
  return element?.checkVisibility({ visibilityProperty: true }) === true;
}

function findRowAt(
  list: HTMLElement | null,
  { clientX, clientY }: PressPlace,
): Element | null {
  const row = document
    .elementFromPoint(clientX, clientY)
    ?.closest("[data-slot=list-row]");
  return row !== undefined && list?.contains(row) === true ? row : null;
}

function watchOtherRows(
  list: HTMLElement | null,
  pressedAt: PressPlace | null,
): (place: PressPlace) => boolean {
  const pressed = pressedAt === null ? null : findRowAt(list, pressedAt);
  return (place) => {
    if (pressedAt === null || pressed === null) return false;
    const row = findRowAt(list, place);
    return (
      row !== null && row !== pressed && findRowAt(list, pressedAt) === pressed
    );
  };
}

function ignoreLateClicks(
  pressedAt: PressPlace | null,
  isMeant: (place: PressPlace) => boolean = () => false,
): () => void {
  const ignore = (event: MouseEvent) => {
    if (!isSamePlace(pressedAt, event) || isMeant(event)) {
      if (event.type === "mousedown") stop();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };
  const stop = () => {
    clearTimeout(timer);
    window.removeEventListener("mousedown", ignore, true);
    window.removeEventListener("click", ignore, true);
  };
  const timer = setTimeout(stop, READY_AFTER_MS);
  window.addEventListener("mousedown", ignore, true);
  window.addEventListener("click", ignore, true);
  return stop;
}

function endWithNextKey(stop: () => void): void {
  window.addEventListener("keydown", stop, { capture: true, once: true });
}

function focusThroughLateClicks(
  target: HTMLElement,
  decidedAt: PressPlace | null,
): () => void {
  const isAroundTarget = (element: EventTarget | null) =>
    element instanceof Element &&
    element !== target &&
    element.contains(target);
  const takeBack = ({ relatedTarget }: FocusEvent) => {
    if (relatedTarget !== null && !isAroundTarget(relatedTarget)) return;
    requestAnimationFrame(() => {
      if (document.hasFocus() && isAroundTarget(document.activeElement))
        target.focus({ preventScroll: true });
    });
  };
  const stopIgnoring = ignoreLateClicks(decidedAt);
  const stop = () => {
    clearTimeout(timer);
    stopIgnoring();
    target.removeEventListener("blur", takeBack);
  };
  const timer = setTimeout(stop, READY_AFTER_MS);
  target.addEventListener("blur", takeBack);
  target.focus();
  return stop;
}

function useLastPress(): React.RefObject<PressPlace | null> {
  const lastPress = React.useRef<PressPlace | null>(null);
  React.useEffect(() => {
    const remember = ({ clientX, clientY }: PointerEvent) => {
      lastPress.current = { clientX, clientY };
    };
    window.addEventListener("pointerdown", remember, true);
    return () => window.removeEventListener("pointerdown", remember, true);
  }, []);
  return lastPress;
}

function isFocusLost(): boolean {
  const focused = document.activeElement;
  return (
    focused === null ||
    focused === document.body ||
    (focused instanceof HTMLButtonElement && focused.disabled)
  );
}

function listRowLinks(list: HTMLElement | null): readonly HTMLElement[] {
  return [...(list?.querySelectorAll<HTMLElement>("[data-list-row]") ?? [])];
}

function useFocusOfLeavingRow(
  listRef: React.RefObject<HTMLElement | null>,
  summaryRef: React.RefObject<HTMLElement | null>,
): void {
  const focused = React.useRef<{
    readonly row: HTMLElement;
    readonly place: number;
  } | null>(null);
  React.useEffect(() => {
    const list = listRef.current;
    if (list === null) return;
    const remember = () => {
      const place = listRowLinks(list).findIndex(
        (row) => row === document.activeElement,
      );
      const row = listRowLinks(list)[place];
      focused.current = row === undefined ? null : { row, place };
    };
    const forget = () =>
      queueMicrotask(() => {
        if (focused.current?.row.isConnected === true) remember();
      });
    list.addEventListener("focusin", remember);
    list.addEventListener("focusout", forget);
    return () => {
      list.removeEventListener("focusin", remember);
      list.removeEventListener("focusout", forget);
    };
  }, [listRef]);
  React.useLayoutEffect(() => {
    if (focused.current === null) return;
    const { row, place } = focused.current;
    const rows = listRowLinks(listRef.current);
    if (row.isConnected) {
      focused.current = { row, place: rows.indexOf(row) };
      return;
    }
    const sameRow = rows.find(
      ({ dataset }) => dataset.listRow === row.dataset.listRow,
    );
    const neighbour = rows[Math.min(place, rows.length - 1)];
    focused.current = null;
    if (document.activeElement === document.body)
      (sameRow ?? neighbour ?? summaryRef.current)?.focus({
        preventScroll: true,
      });
  });
}

function useOpenRowInView(
  listRef: React.RefObject<HTMLElement | null>,
  openId: string | null,
  hasRows: boolean,
): void {
  const isDone = React.useRef(false);
  React.useEffect(() => {
    if (isDone.current || !hasRows) return;
    const row = listRowLinks(listRef.current).find(
      ({ dataset }) => dataset.listRow === openId,
    );
    row?.scrollIntoView({ block: "center" });
    isDone.current = openId === null || row !== undefined;
  });
}

export function useListFocus({
  openId,
  hasRows,
}: {
  readonly openId: string | null;
  readonly hasRows: boolean;
}): ListFocus {
  const listRef = React.useRef<HTMLDivElement>(null);
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  const summaryRef = React.useRef<HTMLHeadingElement>(null);
  const keepsFocus = React.useRef(false);
  const shouldReadNext = React.useRef(false);
  const lastOpenId = React.useRef(openId);
  const lastPress = useLastPress();
  useFocusOfLeavingRow(listRef, summaryRef);
  useOpenRowInView(listRef, openId, hasRows);

  React.useEffect(() => {
    const closedId = lastOpenId.current;
    lastOpenId.current = openId;
    if (keepsFocus.current || closedId === openId) {
      keepsFocus.current = false;
      return;
    }
    if (openId === null) {
      const closedRow = listRef.current?.querySelector<HTMLElement>(
        `[data-list-row="${CSS.escape(closedId ?? "")}"]`,
      );
      if (closedRow !== null && closedRow !== undefined) closedRow.focus();
      else if (document.activeElement === document.body)
        summaryRef.current?.focus();
    } else if (!isOnScreen(listRef.current)) headingRef.current?.focus();
  }, [openId]);

  React.useEffect(() => {
    if (!shouldReadNext.current) return;
    shouldReadNext.current = false;
    const title = headingRef.current;
    const target =
      title === null || title.offsetParent === null
        ? summaryRef.current
        : title;
    return target === null
      ? undefined
      : focusThroughLateClicks(target, lastPress.current);
  }, [openId, lastPress]);

  return {
    listRef,
    headingRef,
    summaryRef,
    keepOnNextMove: () => {
      keepsFocus.current = true;
    },
    readNextRow: () => {
      shouldReadNext.current = true;
    },
    readOpenRowAgain: () => {
      if (isFocusLost()) headingRef.current?.focus({ preventScroll: true });
    },
    openWithOnePress: () => {
      const pressedAt = lastPress.current;
      endWithNextKey(
        ignoreLateClicks(pressedAt, watchOtherRows(listRef.current, pressedAt)),
      );
    },
  };
}
