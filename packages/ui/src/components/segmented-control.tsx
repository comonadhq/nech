"use client";

import {
  createSegmentedControlController,
  SegmentedControl as UiSegmentedControl,
  SegmentedControlIndicator as UiSegmentedControlIndicator,
  SegmentedControlItem as UiSegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import type * as React from "react";
import { cn } from "../lib/cn";
import { CONTROL_TEXT } from "../lib/list-text";

export { createSegmentedControlController };

type UiSegmentedControlProps<T extends string = string> = React.ComponentProps<
  typeof UiSegmentedControl<T>
>;
export interface SegmentedControlProps<T extends string = string> extends Omit<
  UiSegmentedControlProps<T>,
  "className"
> {
  readonly className?: string | undefined;
  readonly density?: "form" | "bar" | undefined;
}

export function SegmentedControl<T extends string = string>({
  className,
  density = "form",
  ...props
}: SegmentedControlProps<T>): React.JSX.Element | null {
  return (
    <UiSegmentedControl
      data-density={density}
      className={cn(
        "group/segmented relative inline-flex items-center gap-1 rounded-lg border border-edge bg-surface-subtle p-1",
        "data-[density=bar]:h-(--nech-size-control) data-[density=bar]:shrink-0 data-[density=bar]:gap-0 data-[density=bar]:border-0 data-[density=bar]:bg-surface-hover data-[density=bar]:p-0.5 touch:data-[density=bar]:p-0",
        density === "bar" ? CONTROL_TEXT : null,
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
        "group-data-[density=bar]/segmented:h-full group-data-[density=bar]/segmented:px-2.5 group-data-[density=bar]/segmented:py-0 group-data-[density=bar]/segmented:text-[length:inherit] group-data-[density=bar]/segmented:leading-[inherit]",
        "group-data-[density=bar]/segmented:border group-data-[density=bar]/segmented:border-transparent group-data-[density=bar]/segmented:data-[checked]:border-edge-strong group-data-[density=bar]/segmented:data-[checked]:bg-selected forced-colors:data-[checked]:outline-2 forced-colors:data-[checked]:-outline-offset-3",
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
