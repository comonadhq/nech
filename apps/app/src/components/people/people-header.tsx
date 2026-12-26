"use client";

import {
  cn,
  ColumnHeads,
  CompactButton,
  CompactInput,
  FilterChip,
  FilterLine,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  PageFact,
  PageFactFilter,
  SegmentedControl,
  SegmentedControlItem,
} from "@nech/ui";
import { MoreHorizontal, Plus, Search, UserPlus } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import {
  NO_PEOPLE_FILTERS,
  type PeopleFilters,
} from "../../lib/people-address";
import { FramePageBar } from "../chrome/frame-page-bar";
import { FilterPopover } from "../list-page/filter-popover";
import { Choice } from "../workspace-chrome";
import { PEOPLE_COLUMNS } from "./people-rows";

const ONLY_WORDS = {
  needs_you: "Needs you",
  recent: "Wrote in the last 15 minutes",
} as const;
const EVERY = "every";

export interface PeopleNumbers {
  readonly needYou: number;
  readonly people: number;
  readonly ais: number;
  readonly guests: number;
}

export interface PeopleHeaderProps {
  readonly slug: string;
  readonly filters: PeopleFilters;
  readonly numbers: PeopleNumbers | undefined;
  readonly topics: readonly string[];
  readonly isPhone: boolean;
  readonly mayAddAi: boolean;
  readonly mayManageGuests: boolean;
  readonly openLinkCount: number;
  readonly inviteRef: React.Ref<HTMLButtonElement>;
  readonly onInvite: (() => void) | null;
  readonly onChipRemoved: () => void;
  readonly titleRef: React.Ref<HTMLHeadingElement>;
  readonly onChange: (next: Partial<PeopleFilters>) => void;
  readonly onClear: () => void;
  readonly onAddAi: () => void;
  readonly onEditProfile: () => void;
  readonly onOpenLinks: () => void;
}

function Filters({
  filters,
  topics,
  onChange,
}: Pick<PeopleHeaderProps, "filters" | "topics" | "onChange">) {
  const topic = topics.find((known) => known === filters.about) ?? EVERY;
  return (
    <>
      <Choice
        label="Show"
        value={filters.only ?? EVERY}
        options={[
          { id: EVERY, label: "Every person and AI" },
          { id: "needs_you", label: ONLY_WORDS.needs_you },
          { id: "recent", label: ONLY_WORDS.recent },
        ]}
        onChange={(value) =>
          onChange({
            only: value === "needs_you" || value === "recent" ? value : null,
          })
        }
      />
      <Choice
        label="Topic"
        value={topic}
        options={[
          { id: EVERY, label: "Every topic" },
          ...topics.map((known) => ({ id: known, label: known })),
        ]}
        onChange={(value) => onChange({ about: value === EVERY ? "" : value })}
      />
    </>
  );
}

function MoreMenu({
  slug,
  isPhone,
  mayManageGuests,
  openLinkCount,
  onInvite,
  onEditProfile,
  onOpenLinks,
}: PeopleHeaderProps): React.JSX.Element {
  const base = `/w/${slug}`;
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
        {isPhone && onInvite !== null ? (
          <MenuItem onSelect={onInvite}>Invite</MenuItem>
        ) : null}
        <MenuItem onSelect={onEditProfile}>Edit my profile</MenuItem>
        {mayManageGuests ? (
          <MenuItem onSelect={onOpenLinks}>
            {openLinkCount === 0
              ? "Invite links"
              : `Invite links (${openLinkCount} open)`}
          </MenuItem>
        ) : null}
        <MenuItem render={<Link href={`${base}/connections`} />}>
          Connections and keys
        </MenuItem>
        <MenuItem render={<Link href={`${base}/connections?tab=deliveries`} />}>
          Wake-ups that failed
        </MenuItem>
        <MenuItem render={<Link href={`${base}/connections?tab=held`} />}>
          Wake-ups that wait
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}

function AboutField({
  about,
  isPhone = false,
  takesFocus = false,
  onFocus,
  onChange,
}: {
  readonly about: string;
  readonly isPhone?: boolean;
  readonly takesFocus?: boolean;
  readonly onFocus?: () => void;
  readonly onChange: (next: Partial<PeopleFilters>) => void;
}): React.JSX.Element {
  const field = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    if (takesFocus) field.current?.focus();
  }, [takesFocus]);
  return (
    <div className={cn("shrink-0", isPhone ? "w-32" : "w-56")}>
      <CompactInput
        ref={field}
        type="search"
        aria-label="Who knows about"
        placeholder="Who knows about ..."
        value={about}
        onFocus={onFocus}
        onChange={({ currentTarget }) =>
          onChange({ about: currentTarget.value })
        }
      />
    </div>
  );
}

export function PeopleBar(props: PeopleHeaderProps): React.JSX.Element {
  const { filters, numbers, onChange, onAddAi, mayAddAi } = props;
  const hasNeed = numbers !== undefined && numbers.needYou > 0;
  return (
    <FramePageBar
      title="People and AI"
      titleRef={props.titleRef}
      facts={
        numbers === undefined || props.isPhone ? null : (
          <>
            {hasNeed || filters.only === "needs_you" ? (
              <PageFactFilter
                value={numbers.needYou}
                label={numbers.needYou === 1 ? "needs you" : "need you"}
                isActive={filters.only === "needs_you"}
                onPress={() =>
                  onChange(
                    filters.only === "needs_you"
                      ? { only: null }
                      : { ...NO_PEOPLE_FILTERS, only: "needs_you" },
                  )
                }
              />
            ) : null}
            <PageFact
              value={numbers.people}
              label={numbers.people === 1 ? "person" : "people"}
            />
            <PageFact
              value={numbers.ais}
              label={numbers.ais === 1 ? "AI" : "AIs"}
            />
            {numbers.guests === 0 ? null : (
              <PageFact
                value={numbers.guests}
                label={numbers.guests === 1 ? "guest" : "guests"}
              />
            )}
          </>
        )
      }
      actions={
        <>
          {props.onInvite === null ? null : (
            <CompactButton
              ref={props.inviteRef}
              variant="secondary"
              data-testid="share-trigger"
              onClick={props.onInvite}
            >
              <UserPlus aria-hidden="true" className="h-3.5 w-3.5" />
              Invite
            </CompactButton>
          )}
          {mayAddAi ? (
            <CompactButton variant="secondary" onClick={onAddAi}>
              <Plus aria-hidden="true" className="h-3.5 w-3.5" />
              Add your AI
            </CompactButton>
          ) : null}
          <MoreMenu {...props} />
        </>
      }
      narrowActions={
        <>
          <FilterPopover isIcon onClear={props.onClear}>
            <Filters {...props} />
          </FilterPopover>
          {mayAddAi ? (
            <CompactButton
              variant="ghost"
              size="bar-icon"
              aria-label="Add your AI"
              onClick={onAddAi}
            >
              <Plus aria-hidden="true" className="h-5 w-5" />
            </CompactButton>
          ) : null}
          <MoreMenu {...props} />
        </>
      }
    />
  );
}

export function PeopleFilterLine(props: PeopleHeaderProps): React.JSX.Element {
  const { filters, isPhone, onChange, onChipRemoved, onClear } = props;
  const [isSearching, setIsSearching] = React.useState(false);
  const shows = (
    <SegmentedControl<"all" | "yours" | "guests">
      density="bar"
      aria-label="Who the page shows"
      value={filters.show ?? "all"}
      onValueChange={(next) => {
        if (next !== null) onChange({ show: next === "all" ? null : next });
      }}
    >
      <SegmentedControlItem value="all">All</SegmentedControlItem>
      <SegmentedControlItem value="yours">Yours</SegmentedControlItem>
      <SegmentedControlItem value="guests">Guests</SegmentedControlItem>
    </SegmentedControl>
  );
  const chip =
    filters.only === null ? null : (
      <FilterChip
        label={ONLY_WORDS[filters.only]}
        removeLabel={`Remove the filter ${ONLY_WORDS[filters.only]}`}
        onRemove={() => {
          onChange({ only: null });
          onChipRemoved();
        }}
      />
    );
  if (isPhone)
    return (
      <FilterLine
        chips={
          <>
            {shows}
            {isSearching || filters.about !== "" ? (
              <AboutField
                isPhone
                about={filters.about}
                takesFocus={isSearching}
                onFocus={() => setIsSearching(true)}
                onChange={onChange}
              />
            ) : (
              <CompactButton
                variant="ghost"
                onClick={() => setIsSearching(true)}
              >
                <Search aria-hidden="true" className="h-4 w-4" />
                Who knows about
              </CompactButton>
            )}
            {chip}
          </>
        }
      />
    );
  return (
    <FilterLine
      switcher={shows}
      search={<AboutField about={filters.about} onChange={onChange} />}
      filter={
        <FilterPopover onClear={onClear}>
          <Filters {...props} />
        </FilterPopover>
      }
      chips={chip}
      columns={
        <ColumnHeads columns={PEOPLE_COLUMNS.slice(1)} age="Last message" />
      }
    />
  );
}
