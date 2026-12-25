"use client";

import type * as React from "react";
import { cn } from "../lib/cn";

export interface ScrollStripProps {
  readonly slot: string;
  readonly className?: string | undefined;
  readonly children?: React.ReactNode;
}

export function ScrollStrip({
  slot,
  className,
  children,
}: ScrollStripProps): React.JSX.Element {
  return (
    <div
      data-slot={slot}
      onFocus={(event) =>
        event.target.scrollIntoView({ block: "nearest", inline: "nearest" })
      }
      className={cn(
        "-ml-1 flex h-full min-w-0 flex-1 scroll-pr-6 scroll-pl-1 items-center overflow-x-auto overflow-y-hidden pr-6 pl-1 [mask-image:linear-gradient(to_right,black_calc(100%-1.5rem),transparent)] [scrollbar-width:none] *:shrink-0",
        className,
      )}
    >
      {children}
    </div>
  );
}
