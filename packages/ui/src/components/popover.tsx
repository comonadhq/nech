"use client";

import {
  createPopoverController,
  Popover as UiPopover,
  PopoverArrow as UiPopoverArrow,
  PopoverClose as UiPopoverClose,
  PopoverContent as UiPopoverContent,
  PopoverDescription as UiPopoverDescription,
  PopoverShortcut as UiPopoverShortcut,
  PopoverTitle as UiPopoverTitle,
  PopoverTrigger as UiPopoverTrigger,
} from "@ui-sdk/react/popover";
import type * as React from "react";
import { cn } from "../lib/cn";

export {
  createPopoverController,
  UiPopover as Popover,
  UiPopoverArrow as PopoverArrow,
  UiPopoverShortcut as PopoverShortcut,
  UiPopoverTrigger as PopoverTrigger,
};

type UiPopoverContentProps = React.ComponentProps<typeof UiPopoverContent>;
export interface PopoverContentProps extends Omit<
  UiPopoverContentProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function PopoverContent({
  className,
  ...props
}: PopoverContentProps): React.JSX.Element | null {
  return (
    <UiPopoverContent
      className={cn(
        "z-50 w-72 rounded-lg border border-edge bg-surface p-4 text-sm text-ink shadow-card outline-none",
        className,
      )}
      {...props}
    />
  );
}

type UiPopoverTitleProps = React.ComponentProps<typeof UiPopoverTitle>;
export interface PopoverTitleProps extends Omit<
  UiPopoverTitleProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function PopoverTitle({
  className,
  ...props
}: PopoverTitleProps): React.JSX.Element | null {
  return (
    <UiPopoverTitle
      className={cn("text-sm font-semibold text-ink", className)}
      {...props}
    />
  );
}

type UiPopoverDescriptionProps = React.ComponentProps<
  typeof UiPopoverDescription
>;
export interface PopoverDescriptionProps extends Omit<
  UiPopoverDescriptionProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function PopoverDescription({
  className,
  ...props
}: PopoverDescriptionProps): React.JSX.Element | null {
  return (
    <UiPopoverDescription
      className={cn("mt-1 text-xs text-ink-muted", className)}
      {...props}
    />
  );
}

type UiPopoverCloseProps = React.ComponentProps<typeof UiPopoverClose>;
export interface PopoverCloseProps extends Omit<
  UiPopoverCloseProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function PopoverClose({
  className,
  ...props
}: PopoverCloseProps): React.JSX.Element | null {
  return (
    <UiPopoverClose
      className={cn(
        "inline-flex h-7 items-center rounded-md border border-edge bg-surface px-2.5 text-xs font-medium text-ink hover:bg-surface-hover cursor-pointer",
        className,
      )}
      {...props}
    />
  );
}
