"use client";

import {
  ScrollArea as UiScrollArea,
  ScrollAreaContent as UiScrollAreaContent,
  ScrollAreaScrollbar as UiScrollAreaScrollbar,
  ScrollAreaThumb as UiScrollAreaThumb,
  ScrollAreaViewport as UiScrollAreaViewport,
} from "@ui-sdk/react/scroll-area";
import type * as React from "react";
import { cn } from "../lib/cn";
import { useCanObserveResize } from "./scroll-area";

type UiScrollAreaProps = React.ComponentProps<typeof UiScrollArea>;

export interface ScrollRegionProps extends Omit<
  UiScrollAreaProps,
  "className" | "tabIndex" | "role" | "aria-label"
> {
  readonly label: string;
  readonly className?: string | undefined;
  readonly "data-testid"?: string | undefined;
}

export function ScrollRegion({
  label,
  className,
  children,
  "data-testid": testId,
  id,
  ...props
}: ScrollRegionProps): React.ReactElement | null {
  const canObserve = useCanObserveResize();
  const rootClass = cn(
    "relative min-w-0 max-w-full overflow-hidden rounded-lg",
    className,
  );
  const viewportClass =
    "w-full max-w-full overflow-x-auto rounded-lg focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus-ring";

  if (!canObserve) {
    return (
      <div
        data-slot="scroll-area"
        data-testid={testId}
        id={id}
        className={rootClass}
      >
        <div
          data-slot="scroll-area-viewport"
          role="region"
          aria-label={label}
          tabIndex={0}
          className={viewportClass}
        >
          <div data-slot="scroll-area-content">
            {typeof children === "function" ? null : children}
          </div>
        </div>
      </div>
    );
  }

  return (
    <UiScrollArea
      {...props}
      {...(id !== undefined ? { id } : {})}
      {...(testId !== undefined ? { "data-testid": testId } : {})}
      role={undefined}
      aria-label={undefined}
      tabIndex={undefined}
      className={rootClass}
    >
      <UiScrollAreaViewport
        role="region"
        aria-label={label}
        tabIndex={0}
        className={viewportClass}
      >
        <UiScrollAreaContent>{children}</UiScrollAreaContent>
      </UiScrollAreaViewport>
      <UiScrollAreaScrollbar
        orientation="horizontal"
        className="flex h-2 touch-none select-none p-0.5 transition-colors"
      >
        <UiScrollAreaThumb className="relative h-full rounded-full bg-edge-strong/70" />
      </UiScrollAreaScrollbar>
    </UiScrollArea>
  );
}
