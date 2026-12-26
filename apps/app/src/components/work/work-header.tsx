"use client";

import {
  CompactButton,
  FilterChip,
  FilterLine,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  PageBar,
  PageFactFilter,
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
  SegmentedControl,
  SegmentedControlItem,
} from "@nech/ui";
import { ListFilter, MoreHorizontal, Plus } from "lucide-react";
import type * as React from "react";
import {
  describeWorkFilters,
  WORK_KINDS,
  WORK_STATES,
  type WorkAddress,
  type WorkFilters,
  type WorkNames,
} from "../../lib/work-address";
import {
  WORK_KIND_WORDS,
  WORK_STATE_WORDS,
  type WorkPageDto,
} from "../../lib/work-words";
import { Choice } from "../workspace-chrome";

const EVERY = "every";
const NO_SHOW = { show: null, who: null } as const;

export interface WorkFilterProps {
  readonly filters: WorkFilters;
  readonly names: WorkNames;
  readonly page: WorkPageDto | undefined;
  readonly onChange: (next: Partial<WorkFilters>) => void;
  readonly onClear: () => void;
}

export function ViewSwitch({
  view,
  hasBoard,
  onChange,
}: {
  readonly view: WorkAddress["view"];
  readonly hasBoard: boolean;
  readonly onChange: (view: WorkAddress["view"]) => void;
}): React.JSX.Element {
  return (
    <SegmentedControl<WorkAddress["view"]>
      density="bar"
      aria-label="What the page shows"
      value={view === "board" && !hasBoard ? "list" : view}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
    >
      <SegmentedControlItem value="list">Requests</SegmentedControlItem>
      {hasBoard ? (
        <SegmentedControlItem value="board">Board</SegmentedControlItem>
      ) : null}
      <SegmentedControlItem value="approvals">Approvals</SegmentedControlItem>
    </SegmentedControl>
  );
}

interface CountedName {
  readonly id: string;
  readonly count: number;
}

function buildOptions(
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

function FilterPopover({
  filters,
  names,
  page,
  onChange,
  onClear,
  trigger,
}: WorkFilterProps & {
  readonly trigger: React.ReactNode;
}): React.JSX.Element {
  const counts = page?.openCounts ?? null;
  const personOf = (id: string) =>
    id === names.viewerId
      ? "You"
      : (names.person(id) ?? "Someone you cannot see");
  const read = (value: string) => (value === EVERY ? null : value);
  return (
    <Popover>
      {trigger}
      <PopoverContent className="space-y-3">
        <PopoverTitle>Filter</PopoverTitle>
        <Choice
          label="Asked by"
          value={filters.starter ?? EVERY}
          options={buildOptions(
            "Every person and AI",
            counts?.starters ?? [],
            filters.starter,
            personOf,
          )}
          onChange={(value) => onChange({ starter: read(value) })}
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
          onChange={(value) => onChange({ holder: read(value) })}
        />
        <Choice
          label="Chat"
          value={filters.chat ?? EVERY}
          options={buildOptions(
            "Every chat",
            counts?.conversations ?? [],
            filters.chat,
            (id) => names.chat(id) ?? "A chat you cannot see",
          )}
          onChange={(value) => onChange({ chat: read(value) })}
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
        <CompactButton variant="secondary" size="form" onClick={onClear}>
          Clear filters
        </CompactButton>
      </PopoverContent>
    </Popover>
  );
}

function MoreMenu({
  onPassWorkOn,
}: {
  readonly onPassWorkOn: () => void;
}): React.JSX.Element {
  return (
    <Menu>
      <MenuTrigger
        render={
          <CompactButton variant="ghost" size="bar-icon" aria-label="More">
            <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
          </CompactButton>
        }
      />
      <MenuContent>
        <MenuItem onSelect={onPassWorkOn}>Pass work on</MenuItem>
      </MenuContent>
    </Menu>
  );
}

export function WorkBar({
  titleRef,
  onNewRequest,
  onPassWorkOn,
  ...filter
}: WorkFilterProps & {
  readonly titleRef: React.Ref<HTMLHeadingElement>;
  readonly onNewRequest: () => void;
  readonly onPassWorkOn: () => void;
}): React.JSX.Element {
  const { filters, names, page, onChange } = filter;
  const toggle = (show: NonNullable<WorkFilters["show"]>) => () =>
    onChange(
      filters.show === show
        ? NO_SHOW
        : { show, who: show === "open" ? null : names.viewerId },
    );
  const isMine = filters.who === null || filters.who === names.viewerId;
  const facts =
    page === undefined
      ? []
      : ([
          [
            "waiting",
            page.numbers.waiting,
            page.numbers.waiting === 1 ? "needs you" : "need you",
          ],
          ["hands", page.numbers.inHands, "in your hands"],
          ["open", page.numbers.openToClaim, "free to take"],
        ] as const);
  return (
    <PageBar
      title="Work"
      titleRef={titleRef}
      facts={facts
        .filter(([show, value]) => value > 0 || filters.show === show)
        .map(([show, value, label]) => (
          <PageFactFilter
            key={show}
            value={value}
            label={label}
            isActive={filters.show === show && isMine}
            onPress={toggle(show)}
          />
        ))}
      actions={
        <>
          <CompactButton variant="secondary" onClick={onNewRequest}>
            <Plus aria-hidden="true" className="h-3.5 w-3.5" />
            New request
          </CompactButton>
          <MoreMenu onPassWorkOn={onPassWorkOn} />
        </>
      }
      narrowActions={
        <>
          <FilterPopover
            {...filter}
            trigger={
              <PopoverTrigger
                render={
                  <CompactButton
                    variant="ghost"
                    size="bar-icon"
                    aria-label="Filter"
                  >
                    <ListFilter aria-hidden="true" className="h-5 w-5" />
                  </CompactButton>
                }
              />
            }
          />
          <CompactButton
            variant="ghost"
            size="bar-icon"
            aria-label="New request"
            onClick={onNewRequest}
          >
            <Plus aria-hidden="true" className="h-5 w-5" />
          </CompactButton>
          <MoreMenu onPassWorkOn={onPassWorkOn} />
        </>
      }
    />
  );
}

export function WorkFilterLine({
  view,
  isPhone,
  columns,
  onChangeView,
  onRemoved,
  ...filter
}: WorkFilterProps & {
  readonly view: WorkAddress["view"];
  readonly isPhone: boolean;
  readonly columns: React.ReactNode;
  readonly onChangeView: (view: WorkAddress["view"]) => void;
  readonly onRemoved: () => void;
}): React.JSX.Element {
  const chips = describeWorkFilters(filter.filters, filter.names).map(
    ({ label, removed }) => (
      <FilterChip
        key={label}
        label={label}
        removeLabel={`Remove the filter ${label}`}
        onRemove={() => {
          filter.onChange(removed);
          onRemoved();
        }}
      />
    ),
  );
  const viewSwitch = (
    <ViewSwitch view={view} hasBoard={!isPhone} onChange={onChangeView} />
  );
  return (
    <FilterLine
      switcher={isPhone ? null : viewSwitch}
      filter={
        <FilterPopover
          {...filter}
          trigger={
            <PopoverTrigger
              render={
                <CompactButton variant="ghost">
                  <ListFilter aria-hidden="true" className="h-3.5 w-3.5" />
                  Filter
                </CompactButton>
              }
            />
          }
        />
      }
      chips={
        isPhone ? (
          <>
            {viewSwitch}
            {chips}
          </>
        ) : (
          chips
        )
      }
      columns={columns}
    />
  );
}
