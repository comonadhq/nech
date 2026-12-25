"use client";

import * as React from "react";

export interface SeenEnd {
  readonly isSeen: boolean;
  readonly endRef: React.RefObject<HTMLSpanElement | null>;
  readonly showEnd: () => void;
}

export function useSeenEnd(isWatched: boolean, textKey: string): SeenEnd {
  const endRef = React.useRef<HTMLSpanElement>(null);
  const [seenKey, setSeenKey] = React.useState<string | null>(null);
  React.useEffect(() => {
    const end = endRef.current;
    if (!isWatched || end === null) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some(({ isIntersecting }) => isIntersecting))
        setSeenKey(textKey);
    });
    observer.observe(end);
    return () => observer.disconnect();
  }, [isWatched, textKey]);
  return {
    isSeen: !isWatched || seenKey === textKey,
    endRef,
    showEnd: () => endRef.current?.scrollIntoView({ block: "end" }),
  };
}
