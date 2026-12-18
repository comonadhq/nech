"use client";

import {
  createTooltipController,
  Tooltip as UiTooltip,
  TooltipArrow as UiTooltipArrow,
  TooltipContent as UiTooltipContent,
  TooltipShortcut as UiTooltipShortcut,
  TooltipTrigger as UiTooltipTrigger,
} from "@ui-sdk/react/tooltip";
import type * as React from "react";
import { cn } from "../lib/cn";

export {
  createTooltipController,
  UiTooltip as Tooltip,
  UiTooltipArrow as TooltipArrow,
  UiTooltipShortcut as TooltipShortcut,
  UiTooltipTrigger as TooltipTrigger,
};

type UiTooltipContentProps = React.ComponentProps<typeof UiTooltipContent>;
export interface TooltipContentProps extends Omit<
  UiTooltipContentProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function TooltipContent({
  className,
  ...props
}: TooltipContentProps): React.JSX.Element | null {
  return (
    <UiTooltipContent
      className={cn(
        "z-50 rounded-md border border-sidebar-border bg-sidebar px-2.5 py-1.5 text-xs text-sidebar-ink shadow-card",
        className,
      )}
      {...props}
    />
  );
}
