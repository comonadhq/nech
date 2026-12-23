"use client";

import { useEffect, useRef, type ReactNode } from "react";

const PINNED_VIEWPORT =
  "(min-width: 1081px) and (min-height: 700px) and (prefers-reduced-motion: no-preference)";

function scrolledShare(track: HTMLElement): number {
  const { top, height } = track.getBoundingClientRect();
  return Math.min(1, Math.max(0, -top / (height - window.innerHeight)));
}

function pinTrack(track: HTMLElement): () => void {
  let frame = 0;
  const show = () => {
    frame = 0;
    track.style.setProperty("--p", scrolledShare(track).toFixed(4));
  };
  const schedule = () => {
    frame ||= requestAnimationFrame(show);
  };
  track.dataset.pinned = "true";
  show();
  window.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", schedule);
  return () => {
    window.removeEventListener("scroll", schedule);
    window.removeEventListener("resize", schedule);
    cancelAnimationFrame(frame);
    delete track.dataset.pinned;
    track.style.removeProperty("--p");
  };
}

export function followViewport(track: HTMLElement): () => void {
  const viewport = window.matchMedia(PINNED_VIEWPORT);
  let unpin: (() => void) | undefined;
  const sync = () => {
    unpin?.();
    unpin = viewport.matches ? pinTrack(track) : undefined;
  };
  sync();
  viewport.addEventListener("change", sync);
  return () => {
    viewport.removeEventListener("change", sync);
    unpin?.();
  };
}

export function RelayProgress({
  labelledBy,
  children,
}: {
  readonly labelledBy: string;
  readonly children: ReactNode;
}) {
  const trackRef = useRef<HTMLElement>(null);

  useEffect(
    () =>
      trackRef.current === null ? undefined : followViewport(trackRef.current),
    [],
  );

  return (
    <section
      ref={trackRef}
      aria-labelledby={labelledBy}
      className="marketing-bakelite mk-relay"
    >
      {children}
    </section>
  );
}
