"use client";

import * as React from "react";
import { READY_AFTER_MS } from "../../lib/decision-guard";
import {
  endWithNextKey,
  ignoreLateClicks,
  type PressPlace,
} from "./late-clicks";

export interface ListFocus {
  readonly listRef: React.RefObject<HTMLDivElement | null>;
  readonly headingRef: React.RefObject<HTMLHeadingElement | null>;
  readonly summaryRef: React.RefObject<HTMLHeadingElement | null>;
  readonly keepOnNextMove: () => void;
  readonly readNextRow: () => void;
  readonly readOpenRowAgain: () => void;
  readonly openWithOnePress: () => void;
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

function findRowOf(control: Element, list: HTMLElement | null) {
  const row =
    control
      .closest("[data-slot=list-row]")
      ?.querySelector<HTMLElement>("[data-list-row]") ?? null;
  return {
    row,
    rowPlace: listRowLinks(list).findIndex((link) => link === row),
  };
}

function isBesidePane(control: Element): boolean {
  return control.closest("[data-slot=list-pane]") === null;
}

export function useFocusOfLeavingControl({
  listRef,
  headingRef,
  summaryRef,
}: Pick<ListFocus, "listRef" | "headingRef" | "summaryRef">): void {
  const focused = React.useRef<{
    readonly control: HTMLElement;
    readonly row: HTMLElement | null;
    readonly rowPlace: number;
  } | null>(null);
  React.useEffect(() => {
    const page =
      listRef.current?.closest<HTMLElement>("[data-slot=list-page]") ??
      listRef.current;
    if (page === null) return;
    const remember = () => {
      const { activeElement: control } = document;
      focused.current =
        control instanceof HTMLElement &&
        page.contains(control) &&
        isBesidePane(control)
          ? { control, ...findRowOf(control, listRef.current) }
          : null;
    };
    const forget = () =>
      queueMicrotask(() => {
        if (focused.current?.control.isConnected === true) remember();
      });
    page.addEventListener("focusin", remember);
    page.addEventListener("focusout", forget);
    return () => {
      page.removeEventListener("focusin", remember);
      page.removeEventListener("focusout", forget);
    };
  }, [listRef]);
  React.useLayoutEffect(() => {
    if (focused.current === null) return;
    const { control, row, rowPlace } = focused.current;
    if (control.isConnected) {
      focused.current = { control, ...findRowOf(control, listRef.current) };
      return;
    }
    focused.current = null;
    if (document.activeElement !== document.body) return;
    const rows = listRowLinks(listRef.current);
    const nextRow =
      row === null
        ? undefined
        : (rows.find(
            ({ dataset }) => dataset.listRow === row.dataset.listRow,
          ) ?? rows[Math.min(rowPlace, rows.length - 1)]);
    const title = isOnScreen(listRef.current) ? summaryRef : headingRef;
    (nextRow ?? title.current)?.focus({ preventScroll: true });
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
  useFocusOfLeavingControl({ listRef, headingRef, summaryRef });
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
