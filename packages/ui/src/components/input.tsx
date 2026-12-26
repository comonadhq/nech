"use client";

import {
  Input as UiInput,
  InputClear as UiInputClear,
  InputGroup as UiInputGroup,
} from "@ui-sdk/react/input";
import type * as React from "react";
import { cn } from "../lib/cn";
import { useOnlyTypedText } from "../lib/use-only-typed-text";

type UiInputProps = React.ComponentProps<typeof UiInput>;

export interface InputProps extends Omit<UiInputProps, "className"> {
  readonly className?: string | undefined;
}

export function Input({
  ref,
  className,
  ...props
}: InputProps): React.JSX.Element | null {
  return (
    <UiInput
      ref={useOnlyTypedText(ref)}
      autoComplete="off"
      className={cn(
        "flex h-10 w-full rounded-md border border-edge bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted transition-colors hover:border-edge-strong focus-visible:border-accent disabled:cursor-not-allowed disabled:bg-surface-subtle disabled:opacity-60",
        className,
      )}
      {...props}
    />
  );
}

type UiInputGroupProps = React.ComponentProps<typeof UiInputGroup>;

export interface InputGroupProps extends Omit<UiInputGroupProps, "className"> {
  readonly className?: string | undefined;
}

export function InputGroup({
  className,
  ...props
}: InputGroupProps): React.JSX.Element | null {
  return (
    <UiInputGroup
      className={cn("relative flex items-center gap-2", className)}
      {...props}
    />
  );
}

export { UiInputClear as InputClear };
