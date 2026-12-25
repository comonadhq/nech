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
type ScrollAreaSdkOptionKey =
  "controller" | "debug" | "scrollHideDelay" | "stickToEnd" | "type";
type ScrollAreaSdkOptions = Pick<UiScrollAreaProps, ScrollAreaSdkOptionKey>;
type ScrollAreaDomProps = Omit<
  React.ComponentPropsWithRef<"div">,
  "children" | "className"
>;

export interface ScrollAreaProps
  extends ScrollAreaDomProps, ScrollAreaSdkOptions {
  readonly children?: React.ReactNode;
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
  id,
  controller,
  debug,
  scrollHideDelay,
  stickToEnd,
  type,
  ...domProps
}: ScrollAreaProps): React.ReactElement | null {
  const canObserve = useCanObserveResize();
  const rootClass = cn(
    "relative flex min-h-0 min-w-0 flex-col overflow-hidden",
    className,
  );
  const viewportClass =
    "min-h-0 w-full flex-auto overflow-y-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus-ring";

  if (!canObserve) {
    return (
      <div
        {...domProps}
        {...(id !== undefined ? { id } : {})}
        data-slot="scroll-area"
        className={rootClass}
      >
        <div
          data-slot="scroll-area-viewport"
          tabIndex={0}
          className={viewportClass}
        >
          <div data-slot="scroll-area-content" className="w-full min-w-0">
            {children}
          </div>
        </div>
      </div>
    );
  }

  return (
    <UiScrollArea
      {...domProps}
      {...(id !== undefined ? { id } : {})}
      {...(controller !== undefined ? { controller } : {})}
      {...(debug !== undefined ? { debug } : {})}
      {...(scrollHideDelay !== undefined ? { scrollHideDelay } : {})}
      {...(stickToEnd !== undefined ? { stickToEnd } : {})}
      {...(type !== undefined ? { type } : {})}
      className={rootClass}
    >
      <UiScrollAreaViewport className={viewportClass}>
        <UiScrollAreaContent className="w-full min-w-0">
          {children}
        </UiScrollAreaContent>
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
