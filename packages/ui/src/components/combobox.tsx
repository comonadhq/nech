"use client";

import {
  Combobox as UiCombobox,
  ComboboxInput as UiComboboxInput,
  ComboboxContent as UiComboboxContent,
  ComboboxList as UiComboboxList,
  ComboboxItem as UiComboboxItem,
  ComboboxItemText as UiComboboxItemText,
  ComboboxEmpty as UiComboboxEmpty,
  ComboboxCreate as UiComboboxCreate,
  ComboboxChips as UiComboboxChips,
  ComboboxChip as UiComboboxChip,
  ComboboxChipRemove as UiComboboxChipRemove,
} from "@ui-sdk/react/combobox";
import type * as React from "react";
import { cn } from "../lib/cn";
import { useOnlyTypedText } from "../lib/use-only-typed-text";

export { UiCombobox as Combobox, UiComboboxItemText as ComboboxItemText };

type UiComboboxInputProps = React.ComponentProps<typeof UiComboboxInput>;
export interface ComboboxInputProps extends Omit<
  UiComboboxInputProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function ComboboxInput({
  ref,
  className,
  ...props
}: ComboboxInputProps): React.JSX.Element | null {
  return (
    <UiComboboxInput
      ref={useOnlyTypedText(ref)}
      autoComplete="off"
      className={cn(
        "h-9 w-full rounded-md border border-edge bg-surface px-3 text-sm text-ink placeholder:text-ink-muted focus-visible:border-accent disabled:opacity-60",
        className,
      )}
      {...props}
    />
  );
}

type UiComboboxContentProps = React.ComponentProps<typeof UiComboboxContent>;
export interface ComboboxContentProps extends Omit<
  UiComboboxContentProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function ComboboxContent({
  className,
  ...props
}: ComboboxContentProps): React.JSX.Element | null {
  return (
    <UiComboboxContent
      className={cn(
        "z-50 min-w-[12rem] rounded-lg border border-edge bg-surface p-1 text-ink shadow-card",
        className,
      )}
      {...props}
    />
  );
}

type UiComboboxListProps = React.ComponentProps<typeof UiComboboxList>;
export interface ComboboxListProps extends Omit<
  UiComboboxListProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function ComboboxList({
  className,
  ...props
}: ComboboxListProps): React.JSX.Element | null {
  return (
    <UiComboboxList
      className={cn("max-h-72 overflow-y-auto overscroll-contain", className)}
      {...props}
    />
  );
}

type UiComboboxItemProps<T = string> = React.ComponentProps<
  typeof UiComboboxItem<T>
>;
export interface ComboboxItemProps<T = string> extends Omit<
  UiComboboxItemProps<T>,
  "className"
> {
  readonly className?: string | undefined;
}

export function ComboboxItem<T = string>({
  className,
  ...props
}: ComboboxItemProps<T>): React.JSX.Element | null {
  return (
    <UiComboboxItem<T>
      className={cn(
        "relative flex cursor-pointer select-none items-center gap-2 rounded-md px-2.5 py-1.5 text-sm text-ink data-[highlighted]:bg-surface-hover data-[disabled]:opacity-50 data-[selected]:font-medium",
        className,
      )}
      {...props}
    />
  );
}

type UiComboboxEmptyProps = React.ComponentProps<typeof UiComboboxEmpty>;
export interface ComboboxEmptyProps extends Omit<
  UiComboboxEmptyProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function ComboboxEmpty({
  className,
  ...props
}: ComboboxEmptyProps): React.JSX.Element | null {
  return (
    <UiComboboxEmpty
      className={cn("px-3 py-4 text-center text-sm text-ink-muted", className)}
      {...props}
    />
  );
}

type UiComboboxCreateProps = React.ComponentProps<typeof UiComboboxCreate>;
export interface ComboboxCreateProps extends Omit<
  UiComboboxCreateProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function ComboboxCreate({
  className,
  ...props
}: ComboboxCreateProps): React.JSX.Element | null {
  return (
    <UiComboboxCreate
      className={cn(
        "relative flex cursor-pointer select-none items-center gap-2 rounded-md px-2.5 py-1.5 text-sm text-ink data-[highlighted]:bg-surface-hover data-[disabled]:opacity-50 text-accent",
        className,
      )}
      {...props}
    />
  );
}

type UiComboboxChipsProps = React.ComponentProps<typeof UiComboboxChips>;
export interface ComboboxChipsProps extends Omit<
  UiComboboxChipsProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function ComboboxChips({
  className,
  ...props
}: ComboboxChipsProps): React.JSX.Element | null {
  return (
    <UiComboboxChips
      className={cn(
        "flex min-h-9 flex-wrap items-center gap-1 rounded-md border border-edge bg-surface p-1 focus-within:border-accent",
        className,
      )}
      {...props}
    />
  );
}

type UiComboboxChipProps<T = string> = React.ComponentProps<
  typeof UiComboboxChip<T>
>;
export interface ComboboxChipProps<T = string> extends Omit<
  UiComboboxChipProps<T>,
  "className"
> {
  readonly className?: string | undefined;
}

export function ComboboxChip<T = string>({
  className,
  ...props
}: ComboboxChipProps<T>): React.JSX.Element | null {
  return (
    <UiComboboxChip<T>
      className={cn(
        "inline-flex items-center gap-1 rounded-md bg-surface-subtle px-2 py-1 text-xs text-ink",
        className,
      )}
      {...props}
    />
  );
}

type UiComboboxChipRemoveProps = React.ComponentProps<
  typeof UiComboboxChipRemove
>;
export interface ComboboxChipRemoveProps extends Omit<
  UiComboboxChipRemoveProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function ComboboxChipRemove({
  className,
  ...props
}: ComboboxChipRemoveProps): React.JSX.Element | null {
  return (
    <UiComboboxChipRemove
      className={cn(
        "inline-flex cursor-pointer items-center rounded-sm text-ink-muted hover:text-ink",
        className,
      )}
      {...props}
    />
  );
}
