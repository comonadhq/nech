import type * as React from "react";
import { cn } from "../lib/cn";

export function ShellFrame({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>): React.JSX.Element {
  return (
    <div
      className={cn(
        "grid min-h-screen w-full grid-cols-1 bg-canvas text-ink md:grid-cols-[var(--nech-space-sidebar-width)_minmax(0,1fr)]",
        className,
      )}
      {...props}
    />
  );
}

export function ShellSidebar({
  className,
  ...props
}: React.HTMLAttributes<HTMLElement>): React.JSX.Element {
  return (
    <aside
      aria-label="Workspace navigation"
      className={cn(
        "hidden md:flex flex-col border-r border-sidebar-border bg-sidebar text-sidebar-ink md:h-screen md:sticky md:top-0",
        className,
      )}
      {...props}
    />
  );
}

export function ShellHeader({
  className,
  ...props
}: React.HTMLAttributes<HTMLElement>): React.JSX.Element {
  return (
    <header
      className={cn(
        "flex min-h-[var(--nech-space-header-height)] flex-wrap items-center justify-between gap-2 sm:gap-4 border-b border-edge bg-surface px-4 py-2.5 sm:px-5 sm:py-3",
        className,
      )}
      {...props}
    />
  );
}

export function ShellMain({
  className,
  ...props
}: React.HTMLAttributes<HTMLElement>): React.JSX.Element {
  return (
    <main
      className={cn("flex min-h-screen flex-col bg-canvas", className)}
      {...props}
    />
  );
}
