"use client";

import * as React from "react";

const TOUCH_QUERY = "(hover: none) and (pointer: coarse)";

function subscribe(listener: () => void): () => void {
  if (typeof window.matchMedia !== "function") return () => undefined;
  const query = window.matchMedia(TOUCH_QUERY);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

function readTouch(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia(TOUCH_QUERY).matches
  );
}

export function useIsTouchScreen(): boolean {
  return React.useSyncExternalStore(subscribe, readTouch, () => false);
}
