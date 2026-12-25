"use client";

import * as React from "react";
import { READY_AFTER_MS } from "../../lib/decision-guard";

export interface HomeFocus {
  readonly listRef: React.RefObject<HTMLDivElement | null>;
  readonly headingRef: React.RefObject<HTMLHeadingElement | null>;
  readonly summaryRef: React.RefObject<HTMLHeadingElement | null>;
  readonly keepOnNextMove: () => void;
  readonly readNextRow: () => void;
}

function isOnScreen(element: Element | null): boolean {
  return element?.checkVisibility({ visibilityProperty: true }) === true;
}

function keepFocusInPlace(event: Event): void {
  event.preventDefault();
}

function ignoreLabelClick(event: Event): void {
  if (!(event.target instanceof Element)) return;
  if (event.target.closest("label") === null) return;
  event.preventDefault();
  event.stopPropagation();
}

function focusThroughLateClicks(target: HTMLElement): () => void {
  const pane = target.closest("[data-slot=side-pane]");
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
  const stop = () => {
    clearTimeout(timer);
    pane?.removeEventListener("mousedown", keepFocusInPlace);
    pane?.removeEventListener("click", ignoreLabelClick, true);
    target.removeEventListener("blur", takeBack);
  };
  const timer = setTimeout(stop, READY_AFTER_MS);
  pane?.addEventListener("mousedown", keepFocusInPlace);
  pane?.addEventListener("click", ignoreLabelClick, true);
  target.addEventListener("blur", takeBack);
  target.focus();
  return stop;
}

export function useHomeFocus({
  openId,
}: {
  readonly openId: string | null;
}): HomeFocus {
  const listRef = React.useRef<HTMLDivElement>(null);
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  const summaryRef = React.useRef<HTMLHeadingElement>(null);
  const keepsFocus = React.useRef(false);
  const shouldReadNext = React.useRef(false);
  const lastOpenId = React.useRef(openId);

  React.useEffect(() => {
    const closedId = lastOpenId.current;
    lastOpenId.current = openId;
    if (keepsFocus.current || closedId === openId) {
      keepsFocus.current = false;
      return;
    }
    if (openId === null)
      listRef.current
        ?.querySelector<HTMLElement>(
          `[data-report-row="${CSS.escape(closedId ?? "")}"]`,
        )
        ?.focus();
    else if (!isOnScreen(listRef.current)) headingRef.current?.focus();
  }, [openId]);

  React.useEffect(() => {
    if (!shouldReadNext.current) return;
    shouldReadNext.current = false;
    const title = headingRef.current;
    const target =
      title === null || title.offsetParent === null
        ? summaryRef.current
        : title;
    return target === null ? undefined : focusThroughLateClicks(target);
  }, [openId]);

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
  };
}
