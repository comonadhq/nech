"use client";

import {
  Field as UiField,
  FieldDescription as UiFieldDescription,
  FieldError as UiFieldError,
  FieldLabel as UiFieldLabel,
} from "@ui-sdk/react/field";
import type * as React from "react";
import { cn } from "../lib/cn";

type UiFieldProps = React.ComponentProps<typeof UiField>;
export interface FieldProps extends Omit<UiFieldProps, "className"> {
  readonly className?: string | undefined;
}

export function Field({ className, ...props }: FieldProps): React.JSX.Element {
  return <UiField className={cn("grid gap-1.5", className)} {...props} />;
}

type UiFieldLabelProps = React.ComponentProps<typeof UiFieldLabel>;
export interface FieldLabelProps extends Omit<UiFieldLabelProps, "className"> {
  readonly className?: string | undefined;
}

export function FieldLabel({
  className,
  ...props
}: FieldLabelProps): React.JSX.Element {
  return (
    <UiFieldLabel
      className={cn("text-sm font-medium leading-none text-ink", className)}
      {...props}
    />
  );
}

type UiFieldDescriptionProps = React.ComponentProps<typeof UiFieldDescription>;
export interface FieldDescriptionProps extends Omit<
  UiFieldDescriptionProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function FieldDescription({
  className,
  ...props
}: FieldDescriptionProps): React.JSX.Element {
  return (
    <UiFieldDescription
      className={cn("text-xs text-ink-muted", className)}
      {...props}
    />
  );
}

type UiFieldErrorProps = React.ComponentProps<typeof UiFieldError>;
export interface FieldErrorProps extends Omit<UiFieldErrorProps, "className"> {
  readonly className?: string | undefined;
}

export function FieldError({
  className,
  ...props
}: FieldErrorProps): React.JSX.Element | null {
  return (
    <UiFieldError
      className={cn("text-xs font-medium text-danger", className)}
      {...props}
    />
  );
}
