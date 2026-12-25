"use client";

import * as React from "react";

export type EndPlace = "unknown" | "below" | "seen";

export interface SeenEnd {
  readonly place: EndPlace;
  readonly endRef: React.RefObject<HTMLSpanElement | null>;
  readonly showEnd: () => void;
}

export function useSeenEnd(isWatched: boolean, textKey: string): SeenEnd {
  const endRef = React.useRef<HTMLSpanElement>(null);
  const [found, setFound] = React.useState<{
    readonly textKey: string;
    readonly place: EndPlace;
  }>({ textKey, place: "unknown" });
  React.useEffect(() => {
    const end = endRef.current;
    if (!isWatched || end === null) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some(({ isIntersecting }) => isIntersecting)) {
        setFound({ textKey, place: "seen" });
        observer.disconnect();
      } else setFound({ textKey, place: "below" });
    });
    observer.observe(end);
    return () => observer.disconnect();
  }, [isWatched, textKey]);
  const place = found.textKey === textKey ? found.place : "unknown";
  return {
    place: isWatched ? place : "seen",
    endRef,
    showEnd: () => endRef.current?.scrollIntoView({ block: "end" }),
  };
}
