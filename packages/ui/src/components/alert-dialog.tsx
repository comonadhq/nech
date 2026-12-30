"use client";

import {
  AlertDialog as UiAlertDialog,
  AlertDialogTrigger as UiAlertDialogTrigger,
  AlertDialogBackdrop as UiAlertDialogBackdrop,
  AlertDialogContent as UiAlertDialogContent,
  AlertDialogTitle as UiAlertDialogTitle,
  AlertDialogDescription as UiAlertDialogDescription,
  AlertDialogClose as UiAlertDialogClose,
} from "@ui-sdk/react/alert-dialog";
import type * as React from "react";
import { cn } from "../lib/cn";

export {
  UiAlertDialog as AlertDialog,
  UiAlertDialogTrigger as AlertDialogTrigger,
};

type UiAlertDialogBackdropProps = React.ComponentProps<
  typeof UiAlertDialogBackdrop
>;
export interface AlertDialogBackdropProps extends Omit<
  UiAlertDialogBackdropProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function AlertDialogBackdrop({
  className,
  ...props
}: AlertDialogBackdropProps): React.JSX.Element | null {
  return (
    <UiAlertDialogBackdrop
      className={cn(
        "fixed inset-0 z-40 bg-scrim/50 backdrop-blur-[2px]",
        className,
      )}
      {...props}
    />
  );
}

type UiAlertDialogContentProps<Payload = unknown> = React.ComponentProps<
  typeof UiAlertDialogContent<Payload>
>;
export interface AlertDialogContentProps<Payload = unknown> extends Omit<
  UiAlertDialogContentProps<Payload>,
  "className"
> {
  readonly className?: string | undefined;
}

export function AlertDialogContent<Payload = unknown>({
  className,
  ...props
}: AlertDialogContentProps<Payload>): React.JSX.Element | null {
  return (
    <UiAlertDialogContent<Payload>
      className={cn(
        "fixed left-(--nech-safe-center-x) top-(--nech-safe-center-y) z-50 w-[calc(var(--nech-safe-width)-2rem)] max-w-md max-h-[calc(var(--nech-safe-height)-2rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-edge bg-surface p-4 sm:p-6 text-ink shadow-dialog",
        className,
      )}
      {...props}
    />
  );
}

type UiAlertDialogTitleProps = React.ComponentProps<typeof UiAlertDialogTitle>;
export interface AlertDialogTitleProps extends Omit<
  UiAlertDialogTitleProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function AlertDialogTitle({
  className,
  ...props
}: AlertDialogTitleProps): React.JSX.Element | null {
  return (
    <UiAlertDialogTitle
      className={cn("text-lg font-semibold tracking-tight text-ink", className)}
      {...props}
    />
  );
}

type UiAlertDialogDescriptionProps = React.ComponentProps<
  typeof UiAlertDialogDescription
>;
export interface AlertDialogDescriptionProps extends Omit<
  UiAlertDialogDescriptionProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function AlertDialogDescription({
  className,
  ...props
}: AlertDialogDescriptionProps): React.JSX.Element | null {
  return (
    <UiAlertDialogDescription
      className={cn("mt-1.5 text-sm text-ink-muted", className)}
      {...props}
    />
  );
}

type UiAlertDialogCloseProps = React.ComponentProps<typeof UiAlertDialogClose>;
export interface AlertDialogCloseProps extends Omit<
  UiAlertDialogCloseProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function AlertDialogClose({
  className,
  ...props
}: AlertDialogCloseProps): React.JSX.Element | null {
  return (
    <UiAlertDialogClose
      className={cn(
        "inline-flex h-9 cursor-pointer items-center justify-center rounded-md border border-edge bg-surface px-3 text-sm font-medium text-ink hover:bg-surface-hover",
        className,
      )}
      {...props}
    />
  );
}
