"use client";

import * as React from "react";

export function usePageWidth(): readonly [
  number | null,
  React.RefCallback<HTMLElement>,
] {
  const [width, setWidth] = React.useState<number | null>(null);
  const measure = React.useCallback((element: HTMLElement | null) => {
    if (element === null) return;
    const read = () => setWidth(element.clientWidth);
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [width, measure];
}
