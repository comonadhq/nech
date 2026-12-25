"use client";

import * as React from "react";

export interface HomeFocus {
  readonly listRef: React.RefObject<HTMLDivElement | null>;
  readonly headingRef: React.RefObject<HTMLHeadingElement | null>;
  readonly summaryRef: React.RefObject<HTMLHeadingElement | null>;
  readonly keepOnNextMove: () => void;
  readonly readNextRow: () => void;
}

export function useHomeFocus({
  openId,
  activeId,
}: {
  readonly openId: string | null;
  readonly activeId: string | null;
}): HomeFocus {
  const listRef = React.useRef<HTMLDivElement>(null);
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  const summaryRef = React.useRef<HTMLHeadingElement>(null);
  const keepsFocus = React.useRef(false);
  const shouldReadNext = React.useRef(false);
  const lastOpenId = React.useRef(openId);

  React.useEffect(() => {
    const closedId = lastOpenId.current;
    lastOpenId.current = openId;
    if (keepsFocus.current || closedId === openId) {
      keepsFocus.current = false;
      return;
    }
    if (openId === null)
      listRef.current
        ?.querySelector<HTMLElement>(
          `[data-report-row="${CSS.escape(closedId ?? "")}"]`,
        )
        ?.focus();
    else if (listRef.current?.offsetParent === null)
      headingRef.current?.focus();
  }, [openId]);

  React.useEffect(() => {
    if (!shouldReadNext.current) return;
    shouldReadNext.current = false;
    const title = headingRef.current;
    (title === null || title.offsetParent === null
      ? summaryRef.current
      : title
    )?.focus();
  }, [activeId]);

  return {
    listRef,
    headingRef,
    summaryRef,
    keepOnNextMove: () => {
      keepsFocus.current = true;
    },
    readNextRow: () => {
      shouldReadNext.current = true;
    },
  };
}
