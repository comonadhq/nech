"use client";

import {
  createToaster,
  toast,
  Toast as UiToast,
  ToastAction as UiToastAction,
  ToastClose as UiToastClose,
  ToastDescription as UiToastDescription,
  ToastProgress as UiToastProgress,
  ToastRegion as UiToastRegion,
  ToastTitle as UiToastTitle,
} from "@ui-sdk/react/toast";
import type * as React from "react";
import { cn } from "../lib/cn";

export { createToaster, toast };

export const TOAST_REGION_CLASS =
  "fixed bottom-4 right-4 z-50 flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-2 outline-none";

type UiToastRegionProps = React.ComponentProps<typeof UiToastRegion>;
export interface ToastRegionProps extends Omit<
  UiToastRegionProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function ToastRegion({
  className,
  ...props
}: ToastRegionProps): React.JSX.Element {
  return (
    <UiToastRegion className={cn(TOAST_REGION_CLASS, className)} {...props} />
  );
}

type UiToastProps = React.ComponentProps<typeof UiToast>;
export interface ToastProps extends Omit<UiToastProps, "className"> {
  readonly className?: string | undefined;
}

export function Toast({
  className,
  ...props
}: ToastProps): React.JSX.Element | null {
  return (
    <UiToast
      className={cn(
        "flex items-start justify-between gap-3 rounded-lg border border-edge bg-surface px-4 py-3 text-sm text-ink shadow-card",
        className,
      )}
      {...props}
    />
  );
}

type UiToastTitleProps = React.ComponentProps<typeof UiToastTitle>;
export interface ToastTitleProps extends Omit<UiToastTitleProps, "className"> {
  readonly className?: string | undefined;
}

export function ToastTitle({
  className,
  ...props
}: ToastTitleProps): React.JSX.Element | null {
  return (
    <UiToastTitle
      className={cn("font-semibold text-ink", className)}
      {...props}
    />
  );
}

type UiToastDescriptionProps = React.ComponentProps<typeof UiToastDescription>;
export interface ToastDescriptionProps extends Omit<
  UiToastDescriptionProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function ToastDescription({
  className,
  ...props
}: ToastDescriptionProps): React.JSX.Element | null {
  return (
    <UiToastDescription
      className={cn("mt-0.5 text-xs text-ink-muted", className)}
      {...props}
    />
  );
}

type UiToastActionProps = React.ComponentProps<typeof UiToastAction>;
export interface ToastActionProps extends Omit<
  UiToastActionProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function ToastAction({
  className,
  ...props
}: ToastActionProps): React.JSX.Element | null {
  return (
    <UiToastAction
      className={cn(
        "inline-flex h-7 items-center rounded-md border border-edge bg-surface-subtle px-2.5 text-xs font-medium text-ink hover:bg-surface-hover cursor-pointer",
        className,
      )}
      {...props}
    />
  );
}

type UiToastCloseProps = React.ComponentProps<typeof UiToastClose>;
export interface ToastCloseProps extends Omit<UiToastCloseProps, "className"> {
  readonly className?: string | undefined;
}

export function ToastClose({
  className,
  ...props
}: ToastCloseProps): React.JSX.Element | null {
  return (
    <UiToastClose
      className={cn(
        "inline-flex h-7 items-center rounded-md px-2 text-xs text-ink-muted hover:bg-surface-hover hover:text-ink cursor-pointer",
        className,
      )}
      {...props}
    />
  );
}

type UiToastProgressProps = React.ComponentProps<typeof UiToastProgress>;
export interface ToastProgressProps extends Omit<
  UiToastProgressProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function ToastProgress({
  className,
  ...props
}: ToastProgressProps): React.JSX.Element | null {
  return (
    <UiToastProgress
      className={cn("h-0.5 w-full rounded-full bg-accent", className)}
      {...props}
    />
  );
}
