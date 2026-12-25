"use client";

import * as React from "react";
import {
  isPlaceSteady,
  NOWHERE,
  observePlace,
  type SeenPlace,
} from "../lib/steady-place";

const LOOK_EACH_MS = 100;
const SCROLL_ENDS_AFTER_MS = 200;
const SCROLL_KEYS: ReadonlySet<string> = new Set([
  "ArrowDown",
  "ArrowUp",
  "PageDown",
  "PageUp",
  "Home",
  "End",
  " ",
]);

function isOnScrollbar({ target, clientX, clientY }: PointerEvent): boolean {
  if (!(target instanceof Element)) return false;
  const { left, top } = target.getBoundingClientRect();
  const isPage = target === document.documentElement;
  return (
    clientX > (isPage ? 0 : left) + target.clientLeft + target.clientWidth ||
    clientY > (isPage ? 0 : top) + target.clientTop + target.clientHeight
  );
}

const LISTEN = { capture: true, passive: true } as const;

function findPlace(element: HTMLElement | null): SeenPlace | null {
  if (element === null) return null;
  const { left, top, width, height } = element.getBoundingClientRect();
  if (width === 0 || height === 0) return null;
  let scrolledLeft = window.scrollX;
  let scrolledTop = window.scrollY;
  for (
    let parent = element.parentElement;
    parent !== null && parent !== document.body;
    parent = parent.parentElement
  ) {
    scrolledLeft += parent.scrollLeft;
    scrolledTop += parent.scrollTop;
  }
  return {
    onScreen: { left, top, width, height },
    onPage: {
      left: left + scrolledLeft,
      top: top + scrolledTop,
      width,
      height,
    },
  };
}

export interface PressCheck {
  readonly placeRef: React.RefObject<HTMLDivElement | null>;
  readonly readinessRef: React.RefObject<HTMLParagraphElement | null>;
  readonly hint: string | null;
  readonly setHint: (hint: string | null) => void;
  readonly isMeant: (event: { readonly detail: number }) => boolean;
}

export function usePressCheck(isActive: boolean): PressCheck {
  const placeRef = React.useRef<HTMLDivElement>(null);
  const readinessRef = React.useRef<HTMLParagraphElement>(null);
  const [hint, setHint] = React.useState<string | null>(null);
  const steady = React.useRef(NOWHERE);
  const personScrolledAt = React.useRef(Number.NEGATIVE_INFINITY);
  const look = React.useCallback(() => {
    const nowMs = performance.now();
    steady.current = observePlace(
      steady.current,
      findPlace(placeRef.current),
      nowMs,
      nowMs - personScrolledAt.current < SCROLL_ENDS_AFTER_MS,
    );
  }, []);
  React.useEffect(() => {
    if (!isActive) return;
    look();
    const timer = setInterval(look, LOOK_EACH_MS);
    const noteScroll = () => {
      personScrolledAt.current = performance.now();
    };
    const noteKey = (event: KeyboardEvent) => {
      if (SCROLL_KEYS.has(event.key)) noteScroll();
    };
    const notePointer = (event: PointerEvent) => {
      if (isOnScrollbar(event)) noteScroll();
    };
    const followScroll = () => {
      const isSamePush =
        performance.now() - personScrolledAt.current < SCROLL_ENDS_AFTER_MS;
      if (isSamePush) noteScroll();
      look();
    };
    window.addEventListener("wheel", noteScroll, LISTEN);
    window.addEventListener("touchmove", noteScroll, LISTEN);
    window.addEventListener("keydown", noteKey, LISTEN);
    window.addEventListener("pointerdown", notePointer, LISTEN);
    window.addEventListener("scroll", followScroll, LISTEN);
    return () => {
      clearInterval(timer);
      window.removeEventListener("wheel", noteScroll, LISTEN);
      window.removeEventListener("touchmove", noteScroll, LISTEN);
      window.removeEventListener("keydown", noteKey, LISTEN);
      window.removeEventListener("pointerdown", notePointer, LISTEN);
      window.removeEventListener("scroll", followScroll, LISTEN);
    };
  }, [isActive, look]);
  return {
    placeRef,
    readinessRef,
    hint,
    setHint,
    isMeant: (event) => {
      const isFromKeyboard = !(event.detail > 0);
      if (!isFromKeyboard) {
        look();
        if (!isPlaceSteady(steady.current, performance.now())) {
          setHint("The page moved. Select again.");
          readinessRef.current?.focus({ preventScroll: true });
          return false;
        }
      }
      setHint(null);
      return true;
    },
  };
}
