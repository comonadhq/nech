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
import {
  WORK_KINDS,
  WORK_STATES,
  type WorkFilters,
  type WorkNames,
} from "../../lib/work-address";
import {
  WORK_KIND_WORDS,
  WORK_STATE_WORDS,
  type WorkPageDto,
} from "../../lib/work-words";
import { Choice } from "../workspace-chrome";

export const EVERY = "every";
export const readChoice = (value: string) => (value === EVERY ? null : value);

export interface WorkFilterProps {
  readonly filters: WorkFilters;
  readonly names: WorkNames;
  readonly page: WorkPageDto | undefined;
  readonly onChange: (next: Partial<WorkFilters>) => void;
  readonly onClear: () => void;
}

export interface CountedName {
  readonly id: string;
  readonly count: number;
}

export function buildOptions(
  every: string,
  counted: readonly CountedName[],
  selected: string | null,
  nameOf: (id: string) => string,
) {
  const missing =
    selected === null || counted.some(({ id }) => id === selected)
      ? []
      : [{ id: selected, count: 0 }];
  return [
    { id: EVERY, label: every },
    ...[...counted, ...missing]
      .map(({ id, count }) => ({
        id,
        label: count === 0 ? nameOf(id) : `${nameOf(id)} (${count})`,
      }))
      .toSorted((a, b) => a.label.localeCompare(b.label)),
  ];
}

export const namePerson = (names: WorkNames) => (id: string) =>
  id === names.viewerId
    ? "You"
    : (names.person(id) ?? "Someone you cannot see");

export const nameChat = (names: WorkNames) => (id: string) =>
  names.chat(id) ?? "A chat you cannot see";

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

export function TaskFilters({
  filters,
  names,
  page,
  onChange,
}: Omit<WorkFilterProps, "onClear">): React.JSX.Element {
  const counts = page?.openCounts ?? null;
  const numbers = page?.numbers ?? { openToClaim: 0, fits: 0 };
  const personOf = namePerson(names);
  const chatOf = nameChat(names);
  const fitsViewer = filters.show === "fits" && filters.who === names.viewerId;
  return (
    <>
      <Choice
        label="Free tasks"
        value={fitsViewer ? "fits" : filters.show === "open" ? "open" : EVERY}
        options={[
          { id: EVERY, label: "Every task, free or not" },
          { id: "open", label: `Free to take (${numbers.openToClaim})` },
          { id: "fits", label: `Free, and it fits you (${numbers.fits})` },
        ]}
        onChange={(value) =>
          onChange(
            value === "fits"
              ? { show: "fits", who: names.viewerId }
              : { show: value === "open" ? "open" : null, who: null },
          )
        }
      />
      <Choice
        label="Asked by"
        value={filters.starter ?? EVERY}
        options={buildOptions(
          "Every person and AI",
          counts?.starters ?? [],
          filters.starter,
          personOf,
        )}
        onChange={(value) => onChange({ starter: readChoice(value) })}
      />
      <Choice
        label="Has it"
        value={filters.holder ?? EVERY}
        options={buildOptions(
          "Every person and AI",
          counts?.holders ?? [],
          filters.holder,
          personOf,
        )}
        onChange={(value) => onChange({ holder: readChoice(value) })}
      />
      <Choice
        label="Chat"
        value={filters.chat ?? EVERY}
        options={buildOptions(
          "Every chat",
          counts?.conversations ?? [],
          filters.chat,
          chatOf,
        )}
        onChange={(value) => onChange({ chat: readChoice(value) })}
      />
      <Choice
        label="Where it stands"
        value={filters.state ?? EVERY}
        options={[
          { id: EVERY, label: "Every state" },
          ...WORK_STATES.map((id) => ({ id, label: WORK_STATE_WORDS[id] })),
        ]}
        onChange={(value) =>
          onChange({ state: WORK_STATES.find((id) => id === value) ?? null })
        }
      />
      <Choice
        label="Kind"
        value={filters.kind ?? EVERY}
        options={[
          { id: EVERY, label: "Requests and passed on work" },
          ...WORK_KINDS.map((id) => ({ id, label: WORK_KIND_WORDS[id] })),
        ]}
        onChange={(value) =>
          onChange({ kind: WORK_KINDS.find((id) => id === value) ?? null })
        }
      />
    </>
  );
}
