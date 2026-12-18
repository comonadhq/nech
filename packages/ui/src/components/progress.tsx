"use client";

import {
  Progress as UiProgress,
  ProgressIndicator as UiProgressIndicator,
  ProgressLabel as UiProgressLabel,
  ProgressTrack as UiProgressTrack,
  ProgressValue as UiProgressValue,
} from "@ui-sdk/react/progress";
import type * as React from "react";
import { cn } from "../lib/cn";

type UiProgressProps = React.ComponentProps<typeof UiProgress>;
export interface ProgressProps extends Omit<UiProgressProps, "className"> {
  readonly className?: string | undefined;
}

export function Progress({
  className,
  ...props
}: ProgressProps): React.JSX.Element | null {
  return (
    <UiProgress className={cn("flex flex-col gap-1.5", className)} {...props} />
  );
}

type UiProgressLabelProps = React.ComponentProps<typeof UiProgressLabel>;
export interface ProgressLabelProps extends Omit<
  UiProgressLabelProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function ProgressLabel({
  className,
  ...props
}: ProgressLabelProps): React.JSX.Element | null {
  return (
    <UiProgressLabel
      className={cn("text-xs font-medium text-ink-secondary", className)}
      {...props}
    />
  );
}

type UiProgressTrackProps = React.ComponentProps<typeof UiProgressTrack>;
export interface ProgressTrackProps extends Omit<
  UiProgressTrackProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function ProgressTrack({
  className,
  ...props
}: ProgressTrackProps): React.JSX.Element | null {
  return (
    <UiProgressTrack
      className={cn(
        "h-2 w-full overflow-hidden rounded-full bg-surface-subtle border border-edge",
        className,
      )}
      {...props}
    />
  );
}

type UiProgressIndicatorProps = React.ComponentProps<
  typeof UiProgressIndicator
>;
export interface ProgressIndicatorProps extends Omit<
  UiProgressIndicatorProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function ProgressIndicator({
  className,
  ...props
}: ProgressIndicatorProps): React.JSX.Element | null {
  return (
    <UiProgressIndicator
      className={cn(
        "h-full rounded-full bg-accent transition-all data-[complete]:bg-success",
        className,
      )}
      {...props}
    />
  );
}

type UiProgressValueProps = React.ComponentProps<typeof UiProgressValue>;
export interface ProgressValueProps extends Omit<
  UiProgressValueProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function ProgressValue({
  className,
  ...props
}: ProgressValueProps): React.JSX.Element {
  return (
    <UiProgressValue
      className={cn("text-xs tabular-nums text-ink-muted", className)}
      {...props}
    />
  );
}
