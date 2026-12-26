"use client";

import {
  Command as UiCommand,
  CommandInput as UiCommandInput,
  CommandList as UiCommandList,
  CommandItem as UiCommandItem,
  CommandItemText as UiCommandItemText,
  CommandItemIcon as UiCommandItemIcon,
  CommandGroup as UiCommandGroup,
  CommandGroupLabel as UiCommandGroupLabel,
  CommandSeparator as UiCommandSeparator,
  CommandEmpty as UiCommandEmpty,
  CommandStatus as UiCommandStatus,
  CommandShortcut as UiCommandShortcut,
} from "@ui-sdk/react/command";
import type * as React from "react";
import { cn } from "../lib/cn";
import { useOnlyTypedText } from "../lib/use-only-typed-text";

export {
  UiCommandItemText as CommandItemText,
  UiCommandItemIcon as CommandItemIcon,
  UiCommandGroup as CommandGroup,
};

type UiCommandProps = React.ComponentProps<typeof UiCommand>;
export interface CommandProps extends Omit<UiCommandProps, "className"> {
  readonly className?: string | undefined;
}

export function Command({
  className,
  ...props
}: CommandProps): React.JSX.Element | null {
  return (
    <UiCommand
      className={cn("flex flex-col gap-2 text-ink", className)}
      {...props}
    />
  );
}

type UiCommandInputProps = React.ComponentProps<typeof UiCommandInput>;
export interface CommandInputProps extends Omit<
  UiCommandInputProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function CommandInput({
  ref,
  className,
  ...props
}: CommandInputProps): React.JSX.Element | null {
  return (
    <UiCommandInput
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

type UiCommandListProps = React.ComponentProps<typeof UiCommandList>;
export interface CommandListProps extends Omit<
  UiCommandListProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function CommandList({
  className,
  ...props
}: CommandListProps): React.JSX.Element | null {
  return (
    <UiCommandList
      className={cn("max-h-72 overflow-y-auto overscroll-contain", className)}
      {...props}
    />
  );
}

type UiCommandItemProps = React.ComponentProps<typeof UiCommandItem>;
export interface CommandItemProps extends Omit<
  UiCommandItemProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function CommandItem({
  className,
  ...props
}: CommandItemProps): React.JSX.Element | null {
  return (
    <UiCommandItem
      className={cn(
        "relative flex cursor-pointer select-none items-center gap-2 rounded-md px-2.5 py-1.5 text-sm text-ink data-[highlighted]:bg-surface-hover data-[disabled]:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

type UiCommandGroupLabelProps = React.ComponentProps<
  typeof UiCommandGroupLabel
>;
export interface CommandGroupLabelProps extends Omit<
  UiCommandGroupLabelProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function CommandGroupLabel({
  className,
  ...props
}: CommandGroupLabelProps): React.JSX.Element | null {
  return (
    <UiCommandGroupLabel
      className={cn(
        "px-2.5 py-1.5 text-xs font-medium text-ink-muted",
        className,
      )}
      {...props}
    />
  );
}

type UiCommandSeparatorProps = React.ComponentProps<typeof UiCommandSeparator>;
export interface CommandSeparatorProps extends Omit<
  UiCommandSeparatorProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function CommandSeparator({
  className,
  ...props
}: CommandSeparatorProps): React.JSX.Element | null {
  return (
    <UiCommandSeparator
      className={cn("my-1 h-px bg-edge", className)}
      {...props}
    />
  );
}

type UiCommandEmptyProps = React.ComponentProps<typeof UiCommandEmpty>;
export interface CommandEmptyProps extends Omit<
  UiCommandEmptyProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function CommandEmpty({
  className,
  ...props
}: CommandEmptyProps): React.JSX.Element | null {
  return (
    <UiCommandEmpty
      className={cn("px-3 py-4 text-center text-sm text-ink-muted", className)}
      {...props}
    />
  );
}

type UiCommandStatusProps = React.ComponentProps<typeof UiCommandStatus>;
export interface CommandStatusProps extends Omit<
  UiCommandStatusProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function CommandStatus({
  className,
  ...props
}: CommandStatusProps): React.JSX.Element | null {
  return <UiCommandStatus className={cn("sr-only", className)} {...props} />;
}

type UiCommandShortcutProps = React.ComponentProps<typeof UiCommandShortcut>;
export interface CommandShortcutProps extends Omit<
  UiCommandShortcutProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function CommandShortcut({
  className,
  ...props
}: CommandShortcutProps): React.JSX.Element | null {
  return (
    <UiCommandShortcut
      className={cn("ml-auto text-xs text-ink-muted", className)}
      {...props}
    />
  );
}
