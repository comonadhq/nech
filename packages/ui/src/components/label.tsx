"use client";

import { Label as UiLabel } from "@ui-sdk/react/label";
import type * as React from "react";
import { cn } from "../lib/cn";

type UiLabelProps = React.ComponentProps<typeof UiLabel>;

export interface LabelProps extends Omit<UiLabelProps, "className"> {
  readonly className?: string | undefined;
}

export function Label({
  className,
  ...props
}: LabelProps): React.ReactElement | null {
  return (
    <UiLabel
      className={cn(
        "block text-sm font-medium leading-none text-ink peer-disabled:cursor-not-allowed peer-disabled:opacity-60",
        className,
      )}
      {...props}
    />
  );
}
