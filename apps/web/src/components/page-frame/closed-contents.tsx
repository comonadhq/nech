"use client";

import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@nech/ui";
import { ChevronDown } from "lucide-react";
import { ContentsLinks, type ContentsEntry } from "./contents-links";

export function ClosedContents({
  entries,
}: {
  readonly entries: readonly ContentsEntry[];
}) {
  return (
    <Collapsible>
      <CollapsibleTrigger className="group h-13 rounded-none text-base font-medium">
        On this page
        <ChevronDown
          aria-hidden="true"
          className="size-5 text-ink-muted group-aria-expanded:rotate-180 forced-colors:text-inherit"
        />
      </CollapsibleTrigger>
      <CollapsiblePanel className="mt-0 pb-3">
        <ContentsLinks entries={entries} />
      </CollapsiblePanel>
    </Collapsible>
  );
}
