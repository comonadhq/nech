"use client";

import {
  Dialog as UiDialog,
  DialogBackdrop as UiDialogBackdrop,
  DialogClose as UiDialogClose,
  DialogContent as UiDialogContent,
  DialogDescription as UiDialogDescription,
  DialogTitle as UiDialogTitle,
  DialogTrigger as UiDialogTrigger,
} from "@ui-sdk/react/dialog";
import type * as React from "react";
import { cn } from "../lib/cn";

export { UiDialog as Dialog, UiDialogTrigger as DialogTrigger };

type UiDialogBackdropProps = React.ComponentProps<typeof UiDialogBackdrop>;
export interface DialogBackdropProps extends Omit<
  UiDialogBackdropProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function DialogBackdrop({
  className,
  ...props
}: DialogBackdropProps): React.JSX.Element | null {
  return (
    <UiDialogBackdrop
      className={cn(
        "fixed inset-0 z-40 bg-scrim/50 backdrop-blur-[2px]",
        className,
      )}
      {...props}
    />
  );
}

type UiDialogContentProps = React.ComponentProps<typeof UiDialogContent>;
export interface DialogContentProps extends Omit<
  UiDialogContentProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function DialogContent({
  className,
  ...props
}: DialogContentProps): React.JSX.Element | null {
  return (
    <UiDialogContent
      className={cn(
        "fixed left-(--nech-safe-center-x) top-(--nech-safe-center-y) z-50 w-[calc(var(--nech-safe-width)-2rem)] max-w-md max-h-[calc(var(--nech-safe-height)-2rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-edge bg-surface p-4 sm:p-6 text-ink shadow-dialog",
        className,
      )}
      {...props}
    />
  );
}

type UiDialogTitleProps = React.ComponentProps<typeof UiDialogTitle>;
export interface DialogTitleProps extends Omit<
  UiDialogTitleProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function DialogTitle({
  className,
  ...props
}: DialogTitleProps): React.JSX.Element | null {
  return (
    <UiDialogTitle
      className={cn("text-lg font-semibold tracking-tight text-ink", className)}
      {...props}
    />
  );
}

type UiDialogDescriptionProps = React.ComponentProps<
  typeof UiDialogDescription
>;
export interface DialogDescriptionProps extends Omit<
  UiDialogDescriptionProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function DialogDescription({
  className,
  ...props
}: DialogDescriptionProps): React.JSX.Element | null {
  return (
    <UiDialogDescription
      className={cn("mt-1.5 text-sm text-ink-muted", className)}
      {...props}
    />
  );
}

type UiDialogCloseProps = React.ComponentProps<typeof UiDialogClose>;
export interface DialogCloseProps extends Omit<
  UiDialogCloseProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function DialogClose({
  className,
  ...props
}: DialogCloseProps): React.JSX.Element | null {
  return (
    <UiDialogClose
      className={cn(
        "inline-flex h-9 items-center justify-center rounded-md border border-edge bg-surface px-3 text-sm font-medium text-ink hover:bg-surface-hover cursor-pointer",
        className,
      )}
      {...props}
    />
  );
}
