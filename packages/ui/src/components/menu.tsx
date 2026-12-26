"use client";

import {
  createMenuController,
  Menu as UiMenu,
  MenuCheckboxItem as UiMenuCheckboxItem,
  MenuContent as UiMenuContent,
  MenuContextTrigger as UiMenuContextTrigger,
  MenuGroup as UiMenuGroup,
  MenuGroupLabel as UiMenuGroupLabel,
  MenuItem as UiMenuItem,
  MenuItemIcon as UiMenuItemIcon,
  MenuItemIndicator as UiMenuItemIndicator,
  MenuRadioGroup as UiMenuRadioGroup,
  MenuRadioItem as UiMenuRadioItem,
  MenuSeparator as UiMenuSeparator,
  MenuShortcut as UiMenuShortcut,
  MenuSub as UiMenuSub,
  MenuSubContent as UiMenuSubContent,
  MenuSubTrigger as UiMenuSubTrigger,
  MenuTrigger as UiMenuTrigger,
} from "@ui-sdk/react/menu";
import type * as React from "react";
import { cn } from "../lib/cn";

export {
  createMenuController,
  UiMenu as Menu,
  UiMenuContextTrigger as MenuContextTrigger,
  UiMenuGroup as MenuGroup,
  UiMenuItemIcon as MenuItemIcon,
  UiMenuItemIndicator as MenuItemIndicator,
  UiMenuRadioGroup as MenuRadioGroup,
  UiMenuSub as MenuSub,
  UiMenuTrigger as MenuTrigger,
};

type UiMenuContentProps = React.ComponentProps<typeof UiMenuContent>;
export interface MenuContentProps extends Omit<
  UiMenuContentProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function MenuContent({
  className,
  ...props
}: MenuContentProps): React.JSX.Element | null {
  return (
    <UiMenuContent
      className={cn(
        "z-50 min-w-[11rem] rounded-lg border border-edge bg-surface p-1 text-ink shadow-card outline-none",
        className,
      )}
      {...props}
    />
  );
}

type UiMenuItemProps = React.ComponentProps<typeof UiMenuItem>;
export interface MenuItemProps extends Omit<UiMenuItemProps, "className"> {
  readonly className?: string | undefined;
}

export function MenuItem({
  className,
  ...props
}: MenuItemProps): React.JSX.Element | null {
  return (
    <UiMenuItem
      className={cn(
        "flex cursor-pointer select-none items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-sm text-ink outline-none touch:min-h-10 data-[highlighted]:bg-surface-hover forced-colors:data-[highlighted]:outline-2 forced-colors:data-[highlighted]:outline-solid forced-colors:data-[highlighted]:-outline-offset-2 data-[destructive]:text-danger data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

type UiMenuCheckboxItemProps = React.ComponentProps<typeof UiMenuCheckboxItem>;
export interface MenuCheckboxItemProps extends Omit<
  UiMenuCheckboxItemProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function MenuCheckboxItem({
  className,
  ...props
}: MenuCheckboxItemProps): React.JSX.Element {
  return (
    <UiMenuCheckboxItem
      className={cn(
        "flex cursor-pointer select-none items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-sm text-ink outline-none data-[highlighted]:bg-surface-hover forced-colors:data-[highlighted]:outline-2 forced-colors:data-[highlighted]:outline-solid forced-colors:data-[highlighted]:-outline-offset-2 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

type UiMenuRadioItemProps = React.ComponentProps<typeof UiMenuRadioItem>;
export interface MenuRadioItemProps extends Omit<
  UiMenuRadioItemProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function MenuRadioItem({
  className,
  ...props
}: MenuRadioItemProps): React.JSX.Element {
  return (
    <UiMenuRadioItem
      className={cn(
        "flex cursor-pointer select-none items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-sm text-ink outline-none data-[highlighted]:bg-surface-hover forced-colors:data-[highlighted]:outline-2 forced-colors:data-[highlighted]:outline-solid forced-colors:data-[highlighted]:-outline-offset-2 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

type UiMenuGroupLabelProps = React.ComponentProps<typeof UiMenuGroupLabel>;
export interface MenuGroupLabelProps extends Omit<
  UiMenuGroupLabelProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function MenuGroupLabel({
  className,
  ...props
}: MenuGroupLabelProps): React.JSX.Element | null {
  return (
    <UiMenuGroupLabel
      className={cn(
        "px-2.5 py-1 text-xs font-semibold text-ink-muted",
        className,
      )}
      {...props}
    />
  );
}

type UiMenuSeparatorProps = React.ComponentProps<typeof UiMenuSeparator>;
export interface MenuSeparatorProps extends Omit<
  UiMenuSeparatorProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function MenuSeparator({
  className,
  ...props
}: MenuSeparatorProps): React.JSX.Element | null {
  return (
    <UiMenuSeparator
      className={cn("my-1 h-px bg-edge", className)}
      {...props}
    />
  );
}

type UiMenuShortcutProps = React.ComponentProps<typeof UiMenuShortcut>;
export interface MenuShortcutProps extends Omit<
  UiMenuShortcutProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function MenuShortcut({
  className,
  ...props
}: MenuShortcutProps): React.JSX.Element | null {
  return (
    <UiMenuShortcut
      className={cn("ml-auto text-xs text-ink-muted", className)}
      {...props}
    />
  );
}

type UiMenuSubTriggerProps = React.ComponentProps<typeof UiMenuSubTrigger>;
export interface MenuSubTriggerProps extends Omit<
  UiMenuSubTriggerProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function MenuSubTrigger({
  className,
  ...props
}: MenuSubTriggerProps): React.JSX.Element | null {
  return (
    <UiMenuSubTrigger
      className={cn(
        "flex cursor-pointer select-none items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-sm text-ink outline-none data-[highlighted]:bg-surface-hover forced-colors:data-[highlighted]:outline-2 forced-colors:data-[highlighted]:outline-solid forced-colors:data-[highlighted]:-outline-offset-2",
        className,
      )}
      {...props}
    />
  );
}

type UiMenuSubContentProps = React.ComponentProps<typeof UiMenuSubContent>;
export interface MenuSubContentProps extends Omit<
  UiMenuSubContentProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function MenuSubContent({
  className,
  ...props
}: MenuSubContentProps): React.JSX.Element | null {
  return (
    <UiMenuSubContent
      className={cn(
        "z-50 min-w-[11rem] rounded-lg border border-edge bg-surface p-1 text-ink shadow-card outline-none",
        className,
      )}
      {...props}
    />
  );
}
