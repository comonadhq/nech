"use client";

import {
  createListboxController,
  Listbox as UiListbox,
  type ListboxProps as UiListboxProps,
  ListboxGroup as UiListboxGroup,
  ListboxGroupLabel as UiListboxGroupLabel,
  ListboxItem as UiListboxItem,
  ListboxItemIcon as UiListboxItemIcon,
  ListboxItemIndicator as UiListboxItemIndicator,
  ListboxSeparator as UiListboxSeparator,
} from "@ui-sdk/react/listbox";
import type * as React from "react";
import { cn } from "../lib/cn";

export {
  createListboxController,
  UiListboxGroup as ListboxGroup,
  UiListboxItemIcon as ListboxItemIcon,
  UiListboxItemIndicator as ListboxItemIndicator,
};

export type ListboxProps<
  T = string,
  Multiple extends boolean | undefined = false,
> = UiListboxProps<T, Multiple>;

export function Listbox<
  T = string,
  Multiple extends boolean | undefined = false,
>(props: ListboxProps<T, Multiple>): React.JSX.Element {
  const { className } = props;
  const base =
    "flex flex-col gap-0.5 rounded-lg border border-edge bg-surface p-1 text-ink outline-none";
  return (
    <UiListbox<T, Multiple>
      {...props}
      className={
        typeof className === "function"
          ? (state) => cn(base, className(state))
          : cn(base, className)
      }
    />
  );
}

type UiListboxItemProps<T = string> = React.ComponentProps<
  typeof UiListboxItem<T>
>;
export interface ListboxItemProps<T = string> extends Omit<
  UiListboxItemProps<T>,
  "className"
> {
  readonly className?: string | undefined;
}

export function ListboxItem<T = string>({
  className,
  ...props
}: ListboxItemProps<T>): React.ReactNode {
  return (
    <UiListboxItem
      className={cn(
        "flex cursor-pointer select-none items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-sm text-ink outline-none data-[highlighted]:bg-surface-hover data-[selected]:bg-accent-subtle data-[selected]:font-medium data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

type UiListboxGroupLabelProps = React.ComponentProps<
  typeof UiListboxGroupLabel
>;
export interface ListboxGroupLabelProps extends Omit<
  UiListboxGroupLabelProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function ListboxGroupLabel({
  className,
  ...props
}: ListboxGroupLabelProps): React.JSX.Element | null {
  return (
    <UiListboxGroupLabel
      className={cn(
        "px-2.5 py-1 text-xs font-semibold text-ink-muted",
        className,
      )}
      {...props}
    />
  );
}

type UiListboxSeparatorProps = React.ComponentProps<typeof UiListboxSeparator>;
export interface ListboxSeparatorProps extends Omit<
  UiListboxSeparatorProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function ListboxSeparator({
  className,
  ...props
}: ListboxSeparatorProps): React.JSX.Element | null {
  return (
    <UiListboxSeparator
      className={cn("my-1 h-px bg-edge", className)}
      {...props}
    />
  );
}
