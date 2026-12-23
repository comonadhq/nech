"use client";

import {
  ScrollArea as UiScrollArea,
  ScrollAreaContent as UiScrollAreaContent,
  ScrollAreaScrollbar as UiScrollAreaScrollbar,
  ScrollAreaThumb as UiScrollAreaThumb,
  ScrollAreaViewport as UiScrollAreaViewport,
} from "@ui-sdk/react/scroll-area";
import * as React from "react";
import { cn } from "../lib/cn";

type UiScrollAreaProps = React.ComponentProps<typeof UiScrollArea>;
export interface ScrollAreaProps extends Omit<UiScrollAreaProps, "className"> {
  readonly className?: string | undefined;
  readonly "data-testid"?: string | undefined;
}

const subscribeNoop = (): (() => void) => () => {};
const getServerCanObserveResize = (): boolean => false;
const getClientCanObserveResize = (): boolean =>
  typeof globalThis.ResizeObserver === "function";

export function useCanObserveResize(): boolean {
  return React.useSyncExternalStore(
    subscribeNoop,
    getClientCanObserveResize,
    getServerCanObserveResize,
  );
}

export function ScrollArea({
  className,
  children,
  "data-testid": testId,
  id,
  ...props
}: ScrollAreaProps): React.ReactElement | null {
  const canObserve = useCanObserveResize();
  const rootClass = cn(
    "relative flex min-h-0 min-w-0 flex-col overflow-hidden",
    className,
  );
  const viewportClass = "min-h-0 w-full flex-auto overflow-y-auto";

  if (!canObserve) {
    return (
      <div
        data-slot="scroll-area"
        data-testid={testId}
        id={id}
        className={rootClass}
      >
        <div data-slot="scroll-area-viewport" className={viewportClass}>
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
      className={rootClass}
    >
      <UiScrollAreaViewport className={viewportClass}>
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
