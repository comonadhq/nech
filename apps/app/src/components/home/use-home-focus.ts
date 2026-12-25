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

function focusThroughLateClicks(
  target: HTMLElement,
  decidedAt: PressPlace | null,
): () => void {
  const pane = target.closest("article");
  const keepFocusInPlace = (event: MouseEvent) => {
    if (isSamePlace(decidedAt, event)) event.preventDefault();
  };
  const ignoreLabelClick = (event: MouseEvent) => {
    if (!(event.target instanceof Element)) return;
    if (event.target.closest("label") === null) return;
    if (!isSamePlace(decidedAt, event)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const takeBack = ({ relatedTarget }: FocusEvent) => {
    if (relatedTarget !== null) return;
    requestAnimationFrame(() => {
      if (document.hasFocus() && document.activeElement === document.body)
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
  activeId,
}: {
  readonly openId: string | null;
  readonly activeId: string | null;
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
    if (openId === null)
      listRef.current
        ?.querySelector<HTMLElement>(
          `[data-report-row="${CSS.escape(closedId ?? "")}"]`,
        )
        ?.focus();
    else if (listRef.current?.offsetParent === null)
      headingRef.current?.focus();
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
  }, [activeId, lastPress]);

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
