"use client";

import {
  CompactButton,
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@nech/ui";
import { ListFilter } from "lucide-react";
import type * as React from "react";

export function FilterPopover({
  isIcon = false,
  onClear,
  children,
}: {
  readonly isIcon?: boolean;
  readonly onClear: () => void;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <Popover>
      <PopoverTrigger
        render={
          isIcon ? (
            <CompactButton variant="ghost" size="bar-icon" aria-label="Filter">
              <ListFilter aria-hidden="true" className="h-5 w-5" />
            </CompactButton>
          ) : (
            <CompactButton variant="ghost">
              <ListFilter aria-hidden="true" className="h-3.5 w-3.5" />
              <span className="@max-[52rem]/list:sr-only">Filter</span>
            </CompactButton>
          )
        }
      />
      <PopoverContent className="space-y-3">
        <PopoverTitle>Filter</PopoverTitle>
        {children}
        <CompactButton variant="secondary" size="form" onClick={onClear}>
          Clear filters
        </CompactButton>
      </PopoverContent>
    </Popover>
  );
}
