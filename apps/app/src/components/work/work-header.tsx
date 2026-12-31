"use client";

import {
  CompactButton,
  FilterChip,
  FilterLine,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  PageFactFilter,
  SegmentedControl,
  SegmentedControlItem,
} from "@nech/ui";
import { MoreHorizontal, Plus } from "lucide-react";
import type * as React from "react";
import type {
  WorkAddress,
  WorkChip,
  WorkFilters,
} from "../../lib/work-address";
import { FramePageBar } from "../chrome/frame-page-bar";
import { FilterPopover } from "../list-page/filter-popover";
import { TaskFilters, type WorkFilterProps } from "./work-filters";

const NO_SHOW = { show: null, who: null } as const;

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
          [
            "open",
            page.numbers.openToClaim,
            filter.hasWaitingPoolTask ? "open" : "free to take",
          ],
        ] as const);
  return (
    <FramePageBar
      title="Work"
      wayOut="tabs"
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
          <FilterPopover isIcon onClear={filter.onClear}>
            <TaskFilters {...filter} />
          </FilterPopover>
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
  chips,
  filter,
  onChangeView,
  onChange,
  onRemoved,
}: {
  readonly view: WorkAddress["view"];
  readonly isPhone: boolean;
  readonly columns: React.ReactNode;
  readonly chips: readonly WorkChip[];
  readonly filter: React.ReactNode;
  readonly onChangeView: (view: WorkAddress["view"]) => void;
  readonly onChange: (next: Partial<WorkFilters>) => void;
  readonly onRemoved: () => void;
}): React.JSX.Element {
  const shownChips = chips.map(({ label, removed }) => (
    <FilterChip
      key={label}
      label={label}
      removeLabel={`Remove the filter ${label}`}
      onRemove={() => {
        onChange(removed);
        onRemoved();
      }}
    />
  ));
  const viewSwitch = (
    <span data-view-switch className="contents">
      <ViewSwitch view={view} hasBoard={!isPhone} onChange={onChangeView} />
    </span>
  );
  return (
    <FilterLine
      switcher={isPhone ? null : viewSwitch}
      filter={filter}
      chips={
        isPhone ? (
          <>
            {viewSwitch}
            {shownChips}
          </>
        ) : (
          shownChips
        )
      }
      columns={columns}
    />
  );
}
