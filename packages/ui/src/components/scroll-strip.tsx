"use client";

import * as React from "react";
import { cn } from "../lib/cn";

const FOCUSABLE =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

function needsOwnTabStop(strip: HTMLElement): boolean {
  return (
    strip.scrollWidth > strip.clientWidth &&
    ![...strip.querySelectorAll(FOCUSABLE)].some(
      (control) => control.getClientRects().length > 0,
    )
  );
}

export interface ScrollStripProps {
  readonly slot: string;
  readonly labelledBy?: string | undefined;
  readonly className?: string | undefined;
  readonly children?: React.ReactNode;
}

export function ScrollStrip({
  slot,
  labelledBy,
  className,
  children,
}: ScrollStripProps): React.JSX.Element {
  const stripRef = React.useRef<HTMLDivElement>(null);
  const [isTabStop, setIsTabStop] = React.useState(false);
  React.useEffect(() => {
    const strip = stripRef.current;
    if (strip === null || typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(() =>
      setIsTabStop(needsOwnTabStop(strip)),
    );
    for (const part of [strip, ...strip.children]) observer.observe(part);
    return () => observer.disconnect();
  }, [children]);
  return (
    <div
      ref={stripRef}
      data-slot={slot}
      {...(isTabStop
        ? { tabIndex: 0, role: "group", "aria-labelledby": labelledBy }
        : {})}
      onFocus={(event) =>
        event.target.scrollIntoView({ block: "nearest", inline: "nearest" })
      }
      className={cn(
        "-ml-1 flex h-full min-w-0 flex-1 scroll-pr-6 scroll-pl-1 items-center overflow-x-auto overflow-y-hidden pr-6 pl-1 [mask-image:linear-gradient(to_right,black_calc(100%-1.5rem),transparent)] [scrollbar-width:none] *:shrink-0 focus-visible:[mask-image:none] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring",
        className,
      )}
    >
      {children}
    </div>
  );
}
