"use client";

import { Separator as UiSeparator } from "@ui-sdk/react/separator";
import type * as React from "react";
import { cn } from "../lib/cn";

type UiSeparatorProps = React.ComponentProps<typeof UiSeparator>;
export interface SeparatorProps extends Omit<UiSeparatorProps, "className"> {
  readonly className?: string | undefined;
}

export function Separator({
  orientation = "horizontal",
  className,
  ...props
}: SeparatorProps): React.ReactElement | null {
  return (
    <UiSeparator
      orientation={orientation}
      className={cn(
        "shrink-0 bg-edge",
        orientation === "horizontal" ? "h-px w-full" : "h-full w-px",
        className,
      )}
      {...props}
    />
  );
}
