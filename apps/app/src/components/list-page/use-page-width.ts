"use client";

import * as React from "react";
import { isPhoneWidth, type PageWidth } from "../../lib/page-width";

function readWidth(element: HTMLElement): PageWidth {
  const { fontSize } = getComputedStyle(document.documentElement);
  return {
    px: element.getBoundingClientRect().width,
    remPx: Number.parseFloat(fontSize),
  };
}

export function usePageWidth(): readonly [
  PageWidth | null,
  React.RefCallback<HTMLElement>,
] {
  const [width, setWidth] = React.useState<PageWidth | null>(null);
  const measure = React.useCallback((element: HTMLElement | null) => {
    if (element === null) return;
    const read = () => {
      const next = readWidth(element);
      setWidth((last) =>
        last?.px === next.px && last.remPx === next.remPx ? last : next,
      );
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [width, measure];
}

export function useIsPhone(): readonly [
  boolean,
  React.RefCallback<HTMLElement>,
] {
  const [width, measure] = usePageWidth();
  return [width !== null && isPhoneWidth(width), measure];
}
