"use client";

import type * as React from "react";
import { cn } from "../lib/cn";
import { COMPACT_CONTROL } from "../lib/list-text";
import { Button, type ButtonProps } from "./button";

const COMPACT = `shrink-0 gap-1.5 whitespace-nowrap ${COMPACT_CONTROL}`;

const SIZES = {
  bar: "h-(--nech-size-control) px-2.5",
  "bar-icon":
    "relative h-(--nech-size-control) w-(--nech-size-control) p-0 touch:before:absolute touch:before:-inset-0.5",
  form: "h-(--nech-size-form) px-3.5",
} as const;

const LOOKS = {
  primary: { variant: "primary" },
  secondary: { variant: "secondary" },
  ghost: { variant: "ghost" },
  attention: {
    variant: "ghost",
    className:
      "border border-warning/45 bg-warning-subtle text-warning hover:border-warning hover:bg-warning-subtle hover:text-warning",
  },
  "danger-line": {
    variant: "ghost",
    className:
      "border border-edge-strong bg-surface text-danger hover:bg-danger-subtle hover:text-danger",
  },
  inverse: {
    variant: "ghost",
    className:
      "text-canvas hover:bg-canvas/20 hover:text-canvas focus-visible:-outline-offset-2 focus-visible:outline-canvas",
  },
} as const satisfies Readonly<
  Record<string, Pick<ButtonProps, "variant" | "className">>
>;

export interface CompactButtonProps extends Omit<
  ButtonProps,
  "size" | "variant"
> {
  readonly size?: keyof typeof SIZES | undefined;
  readonly variant?: keyof typeof LOOKS | undefined;
}

export function CompactButton({
  size = "bar",
  variant = "primary",
  className,
  ...props
}: CompactButtonProps): React.JSX.Element {
  const look: Pick<ButtonProps, "variant" | "className"> = LOOKS[variant];
  return (
    <Button
      variant={look.variant}
      className={cn(COMPACT, SIZES[size], look.className, className)}
      {...props}
    />
  );
}
