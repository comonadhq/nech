"use client";

import {
  createDrawerController,
  Drawer as UiDrawer,
  DrawerBackdrop as UiDrawerBackdrop,
  DrawerClose as UiDrawerClose,
  DrawerContent as UiDrawerContent,
  DrawerDescription as UiDrawerDescription,
  DrawerHandle as UiDrawerHandle,
  DrawerOutlet as UiDrawerOutlet,
  DrawerShortcut as UiDrawerShortcut,
  DrawerTitle as UiDrawerTitle,
  DrawerTrigger as UiDrawerTrigger,
} from "@ui-sdk/react/drawer";
import type * as React from "react";
import { cn } from "../lib/cn";

export {
  createDrawerController,
  UiDrawer as Drawer,
  UiDrawerOutlet as DrawerOutlet,
  UiDrawerShortcut as DrawerShortcut,
  UiDrawerTrigger as DrawerTrigger,
};

type UiDrawerBackdropProps = React.ComponentProps<typeof UiDrawerBackdrop>;
export interface DrawerBackdropProps extends Omit<
  UiDrawerBackdropProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function DrawerBackdrop({
  className,
  ...props
}: DrawerBackdropProps): React.JSX.Element | null {
  return (
    <UiDrawerBackdrop
      className={cn(
        "fixed inset-0 z-40 bg-ink/40 backdrop-blur-[2px]",
        className,
      )}
      {...props}
    />
  );
}

type UiDrawerContentProps = React.ComponentProps<typeof UiDrawerContent>;
export interface DrawerContentProps extends Omit<
  UiDrawerContentProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function DrawerContent({
  className,
  ...props
}: DrawerContentProps): React.JSX.Element | null {
  return (
    <UiDrawerContent
      className={cn(
        "fixed inset-y-0 right-0 z-50 flex w-full max-w-lg flex-col border-l border-edge bg-surface text-ink shadow-dialog outline-none",
        className,
      )}
      {...props}
    />
  );
}

type UiDrawerHandleProps = React.ComponentProps<typeof UiDrawerHandle>;
export interface DrawerHandleProps extends Omit<
  UiDrawerHandleProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function DrawerHandle({
  className,
  ...props
}: DrawerHandleProps): React.JSX.Element | null {
  return (
    <UiDrawerHandle
      className={cn(
        "mx-auto my-2 h-1.5 w-10 rounded-full bg-edge-strong cursor-grab focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
        className,
      )}
      {...props}
    />
  );
}

type UiDrawerTitleProps = React.ComponentProps<typeof UiDrawerTitle>;
export interface DrawerTitleProps extends Omit<
  UiDrawerTitleProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function DrawerTitle({
  className,
  ...props
}: DrawerTitleProps): React.JSX.Element | null {
  return (
    <UiDrawerTitle
      className={cn(
        "text-base font-semibold tracking-tight text-ink",
        className,
      )}
      {...props}
    />
  );
}

type UiDrawerDescriptionProps = React.ComponentProps<
  typeof UiDrawerDescription
>;
export interface DrawerDescriptionProps extends Omit<
  UiDrawerDescriptionProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function DrawerDescription({
  className,
  ...props
}: DrawerDescriptionProps): React.JSX.Element | null {
  return (
    <UiDrawerDescription
      className={cn("mt-1 text-sm text-ink-muted", className)}
      {...props}
    />
  );
}

type UiDrawerCloseProps = React.ComponentProps<typeof UiDrawerClose>;
export interface DrawerCloseProps extends Omit<
  UiDrawerCloseProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function DrawerClose({
  className,
  ...props
}: DrawerCloseProps): React.JSX.Element | null {
  return (
    <UiDrawerClose
      className={cn(
        "inline-flex h-8 items-center justify-center rounded-md border border-edge bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-hover cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
        className,
      )}
      {...props}
    />
  );
}
