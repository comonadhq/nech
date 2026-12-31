"use client";

import type { PoolAvailability } from "../../lib/work-dependencies";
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
  readonly pool: PoolAvailability;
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

export function TaskFilters({
  pool,
  filters,
  names,
  page,
  onChange,
}: Omit<WorkFilterProps, "onClear">): React.JSX.Element {
  const unknown = pool === "unknown";
  const counts = page?.openCounts ?? null;
  const numbers = page?.numbers ?? { openToClaim: 0, fits: 0 };
  const personOf = namePerson(names);
  const chatOf = nameChat(names);
  const fitsViewer = filters.show === "fits" && filters.who === names.viewerId;
  return (
    <>
      <Choice
        label={unknown ? "Assignment" : "Free tasks"}
        value={fitsViewer ? "fits" : filters.show === "open" ? "open" : EVERY}
        options={[
          {
            id: EVERY,
            label: unknown ? "Every task" : "Every task, free or not",
          },
          {
            id: "open",
            label: `${pool === "free" ? "Free to take" : "Unassigned"} (${numbers.openToClaim})`,
          },
          {
            id: "fits",
            label: `${unknown ? "Fits you" : "Free, and it fits you"} (${numbers.fits})`,
          },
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
