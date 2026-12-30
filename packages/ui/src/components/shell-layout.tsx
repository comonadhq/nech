import type * as React from "react";
import { cn } from "../lib/cn";

export type ShellSidebarMode = "expanded" | "minimized" | "collapsed";

export interface ShellFrameProps extends React.HTMLAttributes<HTMLDivElement> {
  readonly sidebarMode?: ShellSidebarMode | undefined;
}

const SHELL_FRAME_COLUMNS: Readonly<Record<ShellSidebarMode, string>> = {
  expanded: "md:grid-cols-[var(--nech-space-sidebar-width)_minmax(0,1fr)]",
  minimized: "md:grid-cols-[4rem_minmax(0,1fr)]",
  collapsed: "md:grid-cols-1",
};

export function ShellFrame({
  className,
  sidebarMode = "expanded",
  ...props
}: ShellFrameProps): React.JSX.Element {
  return (
    <div
      data-sidebar-mode={sidebarMode}
      className={cn(
        "grid min-h-screen w-full grid-cols-1 bg-canvas text-ink",
        SHELL_FRAME_COLUMNS[sidebarMode],
        className,
      )}
      {...props}
    />
  );
}

export interface ShellSidebarProps extends React.HTMLAttributes<HTMLElement> {
  readonly mode?: "expanded" | "minimized" | undefined;
}

export function ShellSidebar({
  className,
  mode = "expanded",
  ...props
}: ShellSidebarProps): React.JSX.Element {
  return (
    <aside
      aria-label="Workspace navigation"
      data-sidebar-mode={mode}
      className={cn(
        "hidden md:flex flex-col border-r border-sidebar-border bg-sidebar text-sidebar-ink md:h-(--nech-safe-height) md:sticky md:top-(--nech-safe-top)",
        mode === "minimized" ? "md:w-16 overflow-x-hidden" : null,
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
