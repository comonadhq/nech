"use client";

import type * as React from "react";
import { cn } from "../lib/cn";

export interface ScrollRegionProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "tabIndex" | "role" | "aria-label"
> {
  readonly label: string;
  readonly className?: string | undefined;
}

export function ScrollRegion({
  label,
  className,
  children,
  ...props
}: ScrollRegionProps): React.JSX.Element {
  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      className={cn(
        "max-w-full overflow-x-auto rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}
