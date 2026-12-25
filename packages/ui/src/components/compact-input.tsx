"use client";

import type * as React from "react";
import { cn } from "../lib/cn";
import { COMPACT_CONTROL } from "../lib/list-text";
import { Input, type InputProps } from "./input";

const HEIGHTS = {
  form: "h-(--nech-size-form)",
  bar: "h-(--nech-size-control)",
} as const;

export interface CompactInputProps extends InputProps {
  readonly density?: keyof typeof HEIGHTS | undefined;
}

export function CompactInput({
  density = "bar",
  className,
  ...props
}: CompactInputProps): React.JSX.Element {
  return (
    <Input
      className={cn(
        COMPACT_CONTROL,
        "px-2.5 py-0",
        HEIGHTS[density],
        className,
      )}
      {...props}
    />
  );
}
