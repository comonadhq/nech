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
        "flex flex-col border-b border-sidebar-border bg-sidebar text-sidebar-ink md:h-screen md:sticky md:top-0 md:border-b-0 md:border-r",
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
        "flex min-h-[var(--nech-space-header-height)] items-center justify-between gap-4 border-b border-edge bg-surface px-5 py-3",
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
