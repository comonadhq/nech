"use client";

import {
  createPasswordInputController,
  PasswordInput as UiPasswordInput,
  PasswordInputControl as UiPasswordInputControl,
  PasswordInputToggle as UiPasswordInputToggle,
} from "@ui-sdk/react/password-input";
import type * as React from "react";
import { cn } from "../lib/cn";

export { createPasswordInputController };

type UiPasswordInputProps = React.ComponentProps<typeof UiPasswordInput>;
export interface PasswordInputProps extends Omit<
  UiPasswordInputProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function PasswordInput({
  className,
  ...props
}: PasswordInputProps): React.JSX.Element {
  return (
    <UiPasswordInput
      className={cn(
        "flex h-9 w-full items-center gap-1 rounded-md border border-edge bg-surface px-2 focus-within:border-accent focus-within:outline-2 focus-within:outline-offset-0 focus-within:outline-focus-ring",
        className,
      )}
      {...props}
    />
  );
}

type UiPasswordInputControlProps = React.ComponentProps<
  typeof UiPasswordInputControl
>;
export interface PasswordInputControlProps extends Omit<
  UiPasswordInputControlProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function PasswordInputControl({
  className,
  ...props
}: PasswordInputControlProps): React.JSX.Element | null {
  return (
    <UiPasswordInputControl
      className={cn(
        "h-full w-full bg-transparent px-1 text-sm text-ink placeholder:text-ink-muted outline-none disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

type UiPasswordInputToggleProps = React.ComponentProps<
  typeof UiPasswordInputToggle
>;
export interface PasswordInputToggleProps extends Omit<
  UiPasswordInputToggleProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function PasswordInputToggle({
  className,
  ...props
}: PasswordInputToggleProps): React.JSX.Element | null {
  return (
    <UiPasswordInputToggle
      className={cn(
        "inline-flex h-7 shrink-0 items-center rounded px-2 text-xs font-medium text-ink-muted hover:bg-surface-hover hover:text-ink cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
        className,
      )}
      {...props}
    />
  );
}
