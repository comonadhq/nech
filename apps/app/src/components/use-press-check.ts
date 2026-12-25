"use client";

import * as React from "react";
import { READY_AFTER_MS } from "../lib/decision-guard";
import { isInField } from "../lib/focus-place";
import {
  isPlaceSteady,
  NOWHERE,
  observePlace,
  type Place,
  type SeenPlace,
} from "../lib/steady-place";
import { isLetter, isOtherLetter } from "../lib/typing-watch";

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
const LISTEN = { capture: true, passive: true } as const;

function isOnScrollbar({ target, clientX, clientY }: PointerEvent): boolean {
  if (!(target instanceof Element)) return false;
  const { left, top } = target.getBoundingClientRect();
  const isPage = target === document.documentElement;
  return (
    clientX > (isPage ? 0 : left) + target.clientLeft + target.clientWidth ||
    clientY > (isPage ? 0 : top) + target.clientTop + target.clientHeight
  );
}

function measure(element: Element): Place {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { left, top, width, height };
}

function findPlace(element: HTMLElement | null): SeenPlace | null {
  if (element === null) return null;
  const onScreen = measure(element);
  if (onScreen.width === 0 || onScreen.height === 0) return null;
  const frame = measure(element.parentElement ?? element);
  let roomToScroll = 0;
  for (
    let parent = element.parentElement;
    parent !== null;
    parent = parent.parentElement
  )
    roomToScroll += parent.scrollHeight;
  return {
    onScreen,
    inFrame: {
      ...onScreen,
      left: onScreen.left - frame.left,
      top: onScreen.top - frame.top,
    },
    roomToScroll,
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
  const isOnBar = React.useRef(false);
  const letterAt = React.useRef(Number.NEGATIVE_INFINITY);
  const isPersonScrolling = React.useCallback(
    () =>
      isOnBar.current ||
      performance.now() - personScrolledAt.current < SCROLL_ENDS_AFTER_MS,
    [],
  );
  const look = React.useCallback(() => {
    steady.current = observePlace(
      steady.current,
      findPlace(placeRef.current),
      performance.now(),
      isPersonScrolling(),
    );
  }, [isPersonScrolling]);
  React.useEffect(() => {
    if (!isActive) return;
    look();
    const timer = setInterval(look, LOOK_EACH_MS);
    const noteScroll = () => {
      personScrolledAt.current = performance.now();
    };
    const noteKey = (event: KeyboardEvent) => {
      const isTyped = isInField(event.target);
      if (!isTyped && SCROLL_KEYS.has(event.key)) noteScroll();
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTyped ? !isLetter(event.key) : !isOtherLetter(event.key)) return;
      letterAt.current = performance.now();
      const { activeElement } = document;
      if (
        activeElement instanceof HTMLElement &&
        activeElement.matches("[data-decision]") &&
        placeRef.current?.contains(activeElement) === true
      )
        activeElement.blur();
    };
    const notePointer = (event: PointerEvent) => {
      const isDown = event.type === "pointerdown";
      if (isDown) isOnBar.current = isOnScrollbar(event);
      else if (event.buttons === 0 && isOnBar.current) {
        isOnBar.current = false;
        noteScroll();
      }
    };
    const followScroll = () => {
      if (isPersonScrolling()) noteScroll();
      look();
    };
    window.addEventListener("wheel", noteScroll, LISTEN);
    window.addEventListener("touchmove", noteScroll, LISTEN);
    window.addEventListener("keydown", noteKey, LISTEN);
    window.addEventListener("pointerdown", notePointer, LISTEN);
    window.addEventListener("pointermove", notePointer, LISTEN);
    window.addEventListener("pointerup", notePointer, LISTEN);
    window.addEventListener("scroll", followScroll, LISTEN);
    return () => {
      clearInterval(timer);
      window.removeEventListener("wheel", noteScroll, LISTEN);
      window.removeEventListener("touchmove", noteScroll, LISTEN);
      window.removeEventListener("keydown", noteKey, LISTEN);
      window.removeEventListener("pointerdown", notePointer, LISTEN);
      window.removeEventListener("pointermove", notePointer, LISTEN);
      window.removeEventListener("pointerup", notePointer, LISTEN);
      window.removeEventListener("scroll", followScroll, LISTEN);
    };
  }, [isActive, isPersonScrolling, look]);
  return {
    placeRef,
    readinessRef,
    hint,
    setHint,
    isMeant: (event) => {
      const nowMs = performance.now();
      if (event.detail > 0) {
        look();
        if (!isPlaceSteady(steady.current, nowMs)) {
          setHint("The page moved. Select again.");
          readinessRef.current?.focus();
          return false;
        }
      } else if (nowMs - letterAt.current < READY_AFTER_MS) {
        setHint("You were typing. Select again.");
        return false;
      }
      setHint(null);
      return true;
    },
  };
}
