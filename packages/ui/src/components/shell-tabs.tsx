"use client";

import type * as React from "react";
import { cn } from "../lib/cn";
import { Button, type ButtonProps } from "./button";

const TAB_CLASS = cn(
  "relative h-full min-w-0 flex-col gap-0.5 rounded-none px-0.5 pt-px text-xs/3.5 text-ink-muted hover:bg-transparent focus-visible:-outline-offset-2",
  "aria-[current=page]:font-semibold aria-[current=page]:text-ink",
  "forced-colors:aria-[current=page]:before:absolute forced-colors:aria-[current=page]:before:inset-x-3 forced-colors:aria-[current=page]:before:top-0 forced-colors:aria-[current=page]:before:h-0.5 forced-colors:aria-[current=page]:before:bg-[Highlight]",
);

export function ShellTabs({
  className,
  ...props
}: React.ComponentProps<"nav">): React.JSX.Element {
  return (
    <nav
      data-slot="shell-tabs"
      className={cn(
        "sticky bottom-0 z-20 h-(--nech-tabs-height) pb-(--nech-safe-bottom) auto-cols-fr grid-flow-col bg-surface before:absolute before:inset-x-0 before:top-0 before:border-t before:border-edge",
        className,
      )}
      {...props}
    />
  );
}

export function CornerCount({
  className,
  ...props
}: React.HTMLAttributes<HTMLSpanElement>): React.JSX.Element {
  return (
    <span
      data-slot="corner-count"
      className={cn(
        "absolute -top-1 left-[calc(100%-0.25rem)] min-w-4 rounded-full bg-ink px-1 text-center text-[0.6875rem]/4 font-semibold text-canvas tabular-nums ring-2 forced-colors:border",
        className,
      )}
      {...props}
    />
  );
}

export interface ShellTabProps extends Omit<
  ButtonProps,
  "children" | "size" | "variant"
> {
  readonly icon: React.ReactNode;
  readonly label: string;
  readonly hiddenText?: string | undefined;
  readonly count?: string | undefined;
}

export function ShellTab({
  icon,
  label,
  hiddenText,
  count,
  className,
  ...props
}: ShellTabProps): React.JSX.Element {
  return (
    <Button variant="ghost" className={cn(TAB_CLASS, className)} {...props}>
      <span aria-hidden="true" className="relative">
        {icon}
        {count === undefined ? null : (
          <CornerCount className="ring-surface">{count}</CornerCount>
        )}
      </span>
      <span className="max-w-full truncate">
        {label}
        {hiddenText === undefined ? null : (
          <span className="sr-only">{hiddenText}</span>
        )}
      </span>
    </Button>
  );
}
