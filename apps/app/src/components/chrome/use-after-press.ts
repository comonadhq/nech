"use client";

import * as React from "react";

const RELEASES = ["pointerup", "pointercancel"] as const;

export function useAfterPress(run: () => void): () => void {
  const latest = React.useRef(run);
  latest.current = run;
  const isPressed = React.useRef(false);
  const isWaiting = React.useRef(false);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const runSoon = React.useRef(() => {
    timer.current = setTimeout(() => latest.current(), 0);
  });
  React.useEffect(() => {
    const press = () => {
      isPressed.current = true;
    };
    const release = () => {
      isPressed.current = false;
      if (isWaiting.current) runSoon.current();
      isWaiting.current = false;
    };
    window.addEventListener("pointerdown", press, true);
    for (const type of RELEASES) window.addEventListener(type, release, true);
    return () => {
      window.removeEventListener("pointerdown", press, true);
      for (const type of RELEASES)
        window.removeEventListener(type, release, true);
      if (timer.current !== null) clearTimeout(timer.current);
    };
  }, []);
  return () => {
    if (isPressed.current) isWaiting.current = true;
    else runSoon.current();
  };
}
