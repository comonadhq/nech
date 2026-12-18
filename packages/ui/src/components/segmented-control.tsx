"use client";

import {
  createSegmentedControlController,
  SegmentedControl as UiSegmentedControl,
  SegmentedControlIndicator as UiSegmentedControlIndicator,
  SegmentedControlItem as UiSegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import type * as React from "react";
import { cn } from "../lib/cn";

export { createSegmentedControlController };

type UiSegmentedControlProps<T extends string = string> = React.ComponentProps<
  typeof UiSegmentedControl<T>
>;
export interface SegmentedControlProps<T extends string = string> extends Omit<
  UiSegmentedControlProps<T>,
  "className"
> {
  readonly className?: string | undefined;
}

export function SegmentedControl<T extends string = string>({
  className,
  ...props
}: SegmentedControlProps<T>): React.JSX.Element | null {
  return (
    <UiSegmentedControl
      className={cn(
        "relative inline-flex items-center gap-1 rounded-lg border border-edge bg-surface-subtle p-1",
        className,
      )}
      {...props}
    />
  );
}

type UiSegmentedControlItemProps = React.ComponentProps<
  typeof UiSegmentedControlItem
>;
export interface SegmentedControlItemProps extends Omit<
  UiSegmentedControlItemProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function SegmentedControlItem({
  className,
  ...props
}: SegmentedControlItemProps): React.JSX.Element | null {
  return (
    <UiSegmentedControlItem
      className={cn(
        "relative z-10 inline-flex items-center justify-center rounded-md px-3 py-1 text-xs font-medium text-ink-muted transition-colors cursor-pointer hover:text-ink data-[checked]:font-semibold data-[checked]:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
        className,
      )}
      {...props}
    />
  );
}

type UiSegmentedControlIndicatorProps = React.ComponentProps<
  typeof UiSegmentedControlIndicator
>;
export interface SegmentedControlIndicatorProps extends Omit<
  UiSegmentedControlIndicatorProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function SegmentedControlIndicator({
  className,
  ...props
}: SegmentedControlIndicatorProps): React.JSX.Element | null {
  return (
    <UiSegmentedControlIndicator
      className={cn(
        "pointer-events-none absolute top-[var(--segmented-control-indicator-top)] left-[var(--segmented-control-indicator-left)] h-[var(--segmented-control-indicator-height)] w-[var(--segmented-control-indicator-width)] rounded-md bg-surface shadow-xs transition-[left,top,width,height] duration-150",
        className,
      )}
      {...props}
    />
  );
}
