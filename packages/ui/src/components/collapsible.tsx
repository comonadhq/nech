"use client";

import {
  Collapsible as UiCollapsible,
  CollapsiblePanel as UiCollapsiblePanel,
  CollapsibleTrigger as UiCollapsibleTrigger,
  createCollapsibleController,
} from "@ui-sdk/react/collapsible";
import type * as React from "react";
import { cn } from "../lib/cn";

export { createCollapsibleController };

type UiCollapsibleProps = React.ComponentProps<typeof UiCollapsible>;
export interface CollapsibleProps extends Omit<
  UiCollapsibleProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function Collapsible({
  className,
  ...props
}: CollapsibleProps): React.JSX.Element | null {
  return <UiCollapsible className={cn("w-full", className)} {...props} />;
}

type UiCollapsibleTriggerProps = React.ComponentProps<
  typeof UiCollapsibleTrigger
>;
export interface CollapsibleTriggerProps extends Omit<
  UiCollapsibleTriggerProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function CollapsibleTrigger({
  className,
  ...props
}: CollapsibleTriggerProps): React.JSX.Element | null {
  return (
    <UiCollapsibleTrigger
      className={cn(
        "inline-flex w-full items-center justify-between gap-2 rounded-md text-left text-sm font-medium text-ink transition-colors hover:text-accent cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
        className,
      )}
      {...props}
    />
  );
}

type UiCollapsiblePanelProps = React.ComponentProps<typeof UiCollapsiblePanel>;
export interface CollapsiblePanelProps extends Omit<
  UiCollapsiblePanelProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function CollapsiblePanel({
  className,
  ...props
}: CollapsiblePanelProps): React.JSX.Element | null {
  return (
    <UiCollapsiblePanel
      className={cn("mt-2 text-sm text-ink-secondary", className)}
      {...props}
    />
  );
}
