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

type UiScrollAreaProps = React.ComponentProps<typeof UiScrollArea>;
export interface ScrollAreaProps extends Omit<UiScrollAreaProps, "className"> {
  readonly className?: string | undefined;
}

export function ScrollArea({
  className,
  children,
  ...props
}: ScrollAreaProps): React.ReactElement | null {
  return (
    <UiScrollArea
      className={cn("relative overflow-hidden", className)}
      {...props}
    >
      <UiScrollAreaViewport className="h-full w-full overflow-y-auto">
        <UiScrollAreaContent>{children}</UiScrollAreaContent>
      </UiScrollAreaViewport>
      <UiScrollAreaScrollbar
        orientation="vertical"
        className="flex w-2 touch-none select-none p-0.5 transition-colors"
      >
        <UiScrollAreaThumb className="relative flex-1 rounded-full bg-edge-strong/70" />
      </UiScrollAreaScrollbar>
    </UiScrollArea>
  );
}
