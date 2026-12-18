"use client";

import {
  Meter as UiMeter,
  MeterIndicator as UiMeterIndicator,
  MeterLabel as UiMeterLabel,
  MeterTrack as UiMeterTrack,
  MeterValue as UiMeterValue,
} from "@ui-sdk/react/meter";
import type * as React from "react";
import { cn } from "../lib/cn";

type UiMeterProps = React.ComponentProps<typeof UiMeter>;
export interface MeterProps extends Omit<UiMeterProps, "className"> {
  readonly className?: string | undefined;
}

export function Meter({
  className,
  ...props
}: MeterProps): React.JSX.Element | null {
  return (
    <UiMeter className={cn("flex flex-col gap-1.5", className)} {...props} />
  );
}

type UiMeterLabelProps = React.ComponentProps<typeof UiMeterLabel>;
export interface MeterLabelProps extends Omit<UiMeterLabelProps, "className"> {
  readonly className?: string | undefined;
}

export function MeterLabel({
  className,
  ...props
}: MeterLabelProps): React.JSX.Element | null {
  return (
    <UiMeterLabel
      className={cn("text-xs font-medium text-ink-secondary", className)}
      {...props}
    />
  );
}

type UiMeterTrackProps = React.ComponentProps<typeof UiMeterTrack>;
export interface MeterTrackProps extends Omit<UiMeterTrackProps, "className"> {
  readonly className?: string | undefined;
}

export function MeterTrack({
  className,
  ...props
}: MeterTrackProps): React.JSX.Element | null {
  return (
    <UiMeterTrack
      className={cn(
        "h-2 w-full overflow-hidden rounded-full bg-surface-subtle border border-edge",
        className,
      )}
      {...props}
    />
  );
}

type UiMeterIndicatorProps = React.ComponentProps<typeof UiMeterIndicator>;
export interface MeterIndicatorProps extends Omit<
  UiMeterIndicatorProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function MeterIndicator({
  className,
  ...props
}: MeterIndicatorProps): React.JSX.Element | null {
  return (
    <UiMeterIndicator
      className={cn(
        "h-full rounded-full bg-accent transition-all data-[optimum]:bg-success data-[suboptimal]:bg-warning data-[even-less-good]:bg-danger",
        className,
      )}
      {...props}
    />
  );
}

type UiMeterValueProps = React.ComponentProps<typeof UiMeterValue>;
export interface MeterValueProps extends Omit<UiMeterValueProps, "className"> {
  readonly className?: string | undefined;
}

export function MeterValue({
  className,
  ...props
}: MeterValueProps): React.JSX.Element {
  return (
    <UiMeterValue
      className={cn("text-xs tabular-nums text-ink-muted", className)}
      {...props}
    />
  );
}
