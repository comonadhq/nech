import { X } from "lucide-react";
import type * as React from "react";
import { cn } from "../lib/cn";
import { hasContent } from "../lib/has-content";
import { CompactButton } from "./compact-button";
import { ScrollStrip } from "./scroll-strip";

export interface FilterLineProps {
  readonly switcher?: React.ReactNode;
  readonly search?: React.ReactNode;
  readonly filter?: React.ReactNode;
  readonly chips?: React.ReactNode;
  readonly columns?: React.ReactNode;
}

export function FilterLine({
  switcher,
  search,
  filter,
  chips,
  columns,
}: FilterLineProps): React.JSX.Element {
  const hasChips = hasContent(chips);
  return (
    <div
      data-slot="filter-line"
      className={cn(
        "flex h-(--nech-size-filter-line) shrink-0 items-center gap-2 overflow-hidden border-b border-edge px-4 [scrollbar-gutter:stable] [scrollbar-width:thin]",
        hasChips ? null : "@max-[32rem]/list:h-0",
      )}
    >
      <ScrollStrip slot="filter-controls" className="gap-2">
        <div className="flex items-center gap-2 empty:hidden @max-[32rem]/list:hidden">
          {switcher}
          {search}
          {filter}
        </div>
        <div
          data-slot="filter-chips"
          className="flex items-center gap-1 touch:gap-2"
        >
          {chips}
        </div>
      </ScrollStrip>
      <div
        className={cn("shrink-0", hasChips ? "@max-[60rem]/list:hidden" : null)}
      >
        {columns}
      </div>
    </div>
  );
}

export interface FilterChipProps {
  readonly label: string;
  readonly removeLabel: string;
  readonly onRemove: () => void;
}

export function FilterChip({
  label,
  removeLabel,
  onRemove,
}: FilterChipProps): React.JSX.Element {
  return (
    <CompactButton
      variant="ghost"
      aria-label={removeLabel}
      onClick={onRemove}
      className="bg-accent-subtle pr-1.5 font-normal text-ink focus-visible:-outline-offset-2"
    >
      {label}
      <X aria-hidden="true" className="h-3.5 w-3.5 text-ink-muted" />
    </CompactButton>
  );
}
