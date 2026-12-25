"use client";

import * as React from "react";
import {
  isPlaceSteady,
  NOWHERE,
  observePlace,
  type SeenPlace,
} from "../lib/steady-place";

const LOOK_EACH_MS = 100;

function findPlace(
  element: HTMLElement | null,
  countsScroll: boolean,
): SeenPlace | null {
  if (element === null) return null;
  const { left, top, width, height } = element.getBoundingClientRect();
  if (width === 0 || height === 0) return null;
  const onScreen = { left, top, width, height };
  if (countsScroll) return { onScreen, onPage: null };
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
    onScreen,
    onPage: {
      left: left + scrolledLeft,
      top: top + scrolledTop,
      width,
      height,
    },
  };
}

export function useSteadyPress(
  target: React.RefObject<HTMLElement | null>,
  {
    isActive,
    countsScroll,
  }: { readonly isActive: boolean; readonly countsScroll: boolean },
): (event: { readonly detail: number }) => boolean {
  const steady = React.useRef(NOWHERE);
  const look = React.useCallback(() => {
    steady.current = observePlace(
      steady.current,
      findPlace(target.current, countsScroll),
      performance.now(),
    );
  }, [target, countsScroll]);
  React.useEffect(() => {
    if (!isActive) return;
    look();
    const timer = setInterval(look, LOOK_EACH_MS);
    return () => clearInterval(timer);
  }, [isActive, look]);
  return (event) => {
    const isFromKeyboard = !(event.detail > 0);
    if (isFromKeyboard) return true;
    look();
    return isPlaceSteady(steady.current, performance.now());
  };
}
