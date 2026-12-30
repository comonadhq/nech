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
  type DrawerProps as UiDrawerProps,
} from "@ui-sdk/react/drawer";
import * as React from "react";
import { cn } from "../lib/cn";

export {
  createDrawerController,
  UiDrawerOutlet as DrawerOutlet,
  UiDrawerShortcut as DrawerShortcut,
  UiDrawerTrigger as DrawerTrigger,
};

export const DRAWER_SIDES = ["left", "right", "top", "bottom"] as const;
export type DrawerSide = (typeof DRAWER_SIDES)[number];
export type DrawerSideInput = DrawerSide | undefined;

const DrawerSideContext = React.createContext<DrawerSideInput>(undefined);

function toPhysicalDrawerSide(side: UiDrawerProps["side"]): DrawerSideInput {
  switch (side) {
    case undefined:
      return "bottom";
    case "left":
    case "right":
    case "top":
    case "bottom":
      return side;
    case "start":
    case "end":
    case "inline-start":
    case "inline-end":
      return undefined;
    default: {
      const unhandled: never = side;
      return unhandled;
    }
  }
}

export type DrawerProps = UiDrawerProps;

export function Drawer(props: DrawerProps): React.JSX.Element {
  return (
    <DrawerSideContext.Provider value={toPhysicalDrawerSide(props.side)}>
      <UiDrawer {...props} />
    </DrawerSideContext.Provider>
  );
}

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
        "fixed inset-0 z-40 bg-scrim/50 backdrop-blur-[2px]",
        className,
      )}
      {...props}
    />
  );
}

const DRAWER_CONTENT_BASE_CLASS =
  "fixed z-50 flex flex-col border-edge bg-surface text-ink shadow-dialog outline-none";

const DRAWER_CONTENT_SIDE_FALLBACK_CLASS =
  "data-[side=left]:inset-y-0 data-[side=left]:left-0 data-[side=left]:w-full data-[side=left]:max-w-lg data-[side=left]:border-r data-[side=right]:inset-y-0 data-[side=right]:right-0 data-[side=right]:w-full data-[side=right]:max-w-lg data-[side=right]:border-l data-[side=top]:inset-x-0 data-[side=top]:top-0 data-[side=top]:w-full data-[side=top]:max-h-[85dvh] data-[side=top]:border-b data-[side=bottom]:inset-x-0 data-[side=bottom]:bottom-0 data-[side=bottom]:w-full data-[side=bottom]:max-h-[85dvh] data-[side=bottom]:border-t";

export function resolveDrawerContentClass(side: DrawerSideInput): string {
  if (side === undefined) {
    return `${DRAWER_CONTENT_BASE_CLASS} ${DRAWER_CONTENT_SIDE_FALLBACK_CLASS}`;
  }
  switch (side) {
    case "left":
      return `${DRAWER_CONTENT_BASE_CLASS} inset-y-0 left-0 w-full max-w-lg border-r`;
    case "right":
      return `${DRAWER_CONTENT_BASE_CLASS} inset-y-0 right-0 w-full max-w-lg border-l`;
    case "top":
      return `${DRAWER_CONTENT_BASE_CLASS} inset-x-0 top-0 w-full max-h-[85dvh] border-b`;
    case "bottom":
      return `${DRAWER_CONTENT_BASE_CLASS} inset-x-0 bottom-0 w-full max-h-[85dvh] border-t`;
    default: {
      const unhandled: never = side;
      return unhandled;
    }
  }
}

type UiDrawerContentProps = React.ComponentProps<typeof UiDrawerContent>;
export interface DrawerContentProps extends Omit<
  UiDrawerContentProps,
  "className"
> {
  readonly className?: string | undefined;
  readonly side?: DrawerSideInput;
}

export function DrawerContent({
  className,
  side,
  ...props
}: DrawerContentProps): React.JSX.Element | null {
  const inheritedSide = React.useContext(DrawerSideContext);
  return (
    <UiDrawerContent
      className={cn(
        resolveDrawerContentClass(side ?? inheritedSide),
        "pt-(--nech-safe-top) pr-(--nech-safe-right) pb-(--nech-safe-bottom) pl-(--nech-safe-left)",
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
