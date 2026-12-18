"use client";

import {
  createResizableController,
  Resizable as UiResizable,
  ResizableHandle as UiResizableHandle,
  ResizablePanel as UiResizablePanel,
  resizableStorageKey,
} from "@ui-sdk/react/resizable";
import type * as React from "react";
import { cn } from "../lib/cn";

export { createResizableController, resizableStorageKey };

type UiResizableProps = React.ComponentProps<typeof UiResizable>;
export interface ResizableProps extends Omit<UiResizableProps, "className"> {
  readonly className?: string | undefined;
}

export function Resizable({
  className,
  ...props
}: ResizableProps): React.JSX.Element | null {
  return (
    <UiResizable
      className={cn("flex h-full w-full min-w-0", className)}
      {...props}
    />
  );
}

type UiResizablePanelProps = React.ComponentProps<typeof UiResizablePanel>;
export interface ResizablePanelProps extends Omit<
  UiResizablePanelProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function ResizablePanel({
  className,
  ...props
}: ResizablePanelProps): React.JSX.Element | null {
  return (
    <UiResizablePanel
      className={cn("min-w-0 overflow-hidden", className)}
      {...props}
    />
  );
}

type UiResizableHandleProps = React.ComponentProps<typeof UiResizableHandle>;
export interface ResizableHandleProps extends Omit<
  UiResizableHandleProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function ResizableHandle({
  className,
  ...props
}: ResizableHandleProps): React.JSX.Element | null {
  return (
    <UiResizableHandle
      className={cn(
        "w-1.5 shrink-0 cursor-col-resize bg-edge transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-focus-ring",
        className,
      )}
      {...props}
    />
  );
}
