"use client";

import {
  TriggerMenu as UiTriggerMenu,
  TriggerMenuInput as UiTriggerMenuInput,
  TriggerMenuContent as UiTriggerMenuContent,
  TriggerMenuList as UiTriggerMenuList,
  TriggerMenuItem as UiTriggerMenuItem,
  TriggerMenuItemIcon as UiTriggerMenuItemIcon,
  TriggerMenuEmpty as UiTriggerMenuEmpty,
  TriggerMenuStatus as UiTriggerMenuStatus,
} from "@ui-sdk/react/trigger-menu";
import { Textarea as UiTextarea } from "@ui-sdk/react/textarea";
import type * as React from "react";
import { cn } from "../lib/cn";
import { useOnlyTypedText } from "../lib/use-only-typed-text";

export {
  UiTriggerMenu as TriggerMenu,
  UiTriggerMenuItemIcon as TriggerMenuItemIcon,
};

type UiTriggerMenuInputProps = React.ComponentProps<typeof UiTriggerMenuInput>;
export interface TriggerMenuInputProps extends Omit<
  UiTriggerMenuInputProps,
  "className" | "render"
> {
  readonly className?: string | undefined;
  readonly autoResize?: boolean | undefined;
  readonly isFramed?: boolean | undefined;
}

const OWN_FRAME =
  "min-h-[84px] rounded-md border border-edge bg-surface px-3 py-2.5 hover:border-edge-strong focus-visible:border-accent disabled:bg-surface-subtle";
const FRAME_OF_FIELD =
  "min-h-10 border-0 bg-transparent px-1 py-2.5 leading-5 outline-none placeholder:truncate placeholder-shown:truncate touch:text-base touch:leading-5";

export function TriggerMenuInput({
  ref,
  className,
  autoResize = false,
  isFramed = false,
  ...props
}: TriggerMenuInputProps): React.JSX.Element | null {
  return (
    <UiTriggerMenuInput
      ref={useOnlyTypedText(ref)}
      autoComplete="off"
      className={cn(
        "flex w-full text-sm text-ink placeholder:text-ink-muted transition-colors disabled:cursor-not-allowed disabled:opacity-60",
        isFramed ? FRAME_OF_FIELD : OWN_FRAME,
        className,
      )}
      {...(autoResize ? { render: <UiTextarea autoResize /> } : {})}
      {...props}
    />
  );
}

type UiTriggerMenuContentProps = React.ComponentProps<
  typeof UiTriggerMenuContent
>;
export interface TriggerMenuContentProps extends Omit<
  UiTriggerMenuContentProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function TriggerMenuContent({
  className,
  ...props
}: TriggerMenuContentProps): React.JSX.Element | null {
  return (
    <UiTriggerMenuContent
      className={cn(
        "z-50 min-w-[12rem] rounded-lg border border-edge bg-surface p-1 text-ink shadow-card",
        className,
      )}
      {...props}
    />
  );
}

type UiTriggerMenuListProps = React.ComponentProps<typeof UiTriggerMenuList>;
export interface TriggerMenuListProps extends Omit<
  UiTriggerMenuListProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function TriggerMenuList({
  className,
  ...props
}: TriggerMenuListProps): React.JSX.Element | null {
  return (
    <UiTriggerMenuList
      className={cn("max-h-72 overflow-y-auto overscroll-contain", className)}
      {...props}
    />
  );
}

type UiTriggerMenuItemProps<T = string> = React.ComponentProps<
  typeof UiTriggerMenuItem<T>
>;
export interface TriggerMenuItemProps<T = string> extends Omit<
  UiTriggerMenuItemProps<T>,
  "className"
> {
  readonly className?: string | undefined;
}

export function TriggerMenuItem<T = string>({
  className,
  ...props
}: TriggerMenuItemProps<T>): React.JSX.Element | null {
  return (
    <UiTriggerMenuItem<T>
      className={cn(
        "relative flex cursor-pointer select-none items-center gap-2 rounded-md px-2.5 py-1.5 text-sm text-ink data-[highlighted]:bg-surface-hover data-[disabled]:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

type UiTriggerMenuEmptyProps = React.ComponentProps<typeof UiTriggerMenuEmpty>;
export interface TriggerMenuEmptyProps extends Omit<
  UiTriggerMenuEmptyProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function TriggerMenuEmpty({
  className,
  ...props
}: TriggerMenuEmptyProps): React.JSX.Element | null {
  return (
    <UiTriggerMenuEmpty
      className={cn("px-3 py-4 text-center text-sm text-ink-muted", className)}
      {...props}
    />
  );
}

type UiTriggerMenuStatusProps = React.ComponentProps<
  typeof UiTriggerMenuStatus
>;
export interface TriggerMenuStatusProps extends Omit<
  UiTriggerMenuStatusProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function TriggerMenuStatus({
  className,
  ...props
}: TriggerMenuStatusProps): React.JSX.Element | null {
  return (
    <UiTriggerMenuStatus className={cn("sr-only", className)} {...props} />
  );
}
