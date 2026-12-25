"use client";

import * as React from "react";
import { READY_AFTER_MS } from "../../lib/decision-guard";

const LATE_CLICK_REACH_PX = 24;

export interface HomeFocus {
  readonly listRef: React.RefObject<HTMLDivElement | null>;
  readonly headingRef: React.RefObject<HTMLHeadingElement | null>;
  readonly summaryRef: React.RefObject<HTMLHeadingElement | null>;
  readonly keepOnNextMove: () => void;
  readonly readNextRow: () => void;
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

function focusThroughLateClicks(
  target: HTMLElement,
  decidedAt: PressPlace | null,
): () => void {
  const isAroundTarget = (element: EventTarget | null) =>
    element instanceof Element &&
    element !== target &&
    element.contains(target);
  const ignoreLateClick = (event: MouseEvent) => {
    if (!isSamePlace(decidedAt, event)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const takeBack = ({ relatedTarget }: FocusEvent) => {
    if (relatedTarget !== null && !isAroundTarget(relatedTarget)) return;
    requestAnimationFrame(() => {
      if (document.hasFocus() && isAroundTarget(document.activeElement))
        target.focus({ preventScroll: true });
    });
  };
  const stop = () => {
    clearTimeout(timer);
    window.removeEventListener("mousedown", ignoreLateClick, true);
    window.removeEventListener("click", ignoreLateClick, true);
    target.removeEventListener("blur", takeBack);
  };
  const timer = setTimeout(stop, READY_AFTER_MS);
  window.addEventListener("mousedown", ignoreLateClick, true);
  window.addEventListener("click", ignoreLateClick, true);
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
  const lastPress = useLastPress();

  React.useEffect(() => {
    const closedId = lastOpenId.current;
    lastOpenId.current = openId;
    if (keepsFocus.current || closedId === openId) {
      keepsFocus.current = false;
      return;
    }
    if (openId === null) {
      const closedRow = listRef.current?.querySelector<HTMLElement>(
        `[data-report-row="${CSS.escape(closedId ?? "")}"]`,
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
  };
}
