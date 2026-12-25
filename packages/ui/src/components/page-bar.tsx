import * as React from "react";
import { cn } from "../lib/cn";
import { hasContent } from "../lib/has-content";
import { ANY_DIRECTION, CONTROL_TEXT } from "../lib/list-text";
import { CompactButton } from "./compact-button";
import { ScrollStrip } from "./scroll-strip";

export interface PageBarProps {
  readonly title: string;
  readonly titleRef?: React.Ref<HTMLHeadingElement> | undefined;
  readonly back?: React.ReactNode;
  readonly facts?: React.ReactNode;
  readonly actions?: React.ReactNode;
  readonly narrowActions?: React.ReactNode;
}

const ACTIONS_CLASS = "flex shrink-0 items-center gap-1 touch:gap-2";

export function PageBar({
  title,
  titleRef,
  back,
  facts,
  actions,
  narrowActions,
}: PageBarProps): React.JSX.Element {
  const hasNarrowActions = hasContent(narrowActions);
  const titleId = React.useId();
  return (
    <header
      data-slot="page-bar"
      className="flex h-(--nech-size-page-bar) shrink-0 items-center gap-2 pr-2 pl-4"
    >
      <div className="-ml-3 hidden shrink-0 @max-[40rem]/page:block @max-[40rem]/page:empty:hidden">
        {back}
      </div>
      <h1
        id={titleId}
        ref={titleRef}
        tabIndex={-1}
        className={cn(
          "visible mb-0.5 max-w-[60%] min-w-0 truncate text-sm font-semibold text-ink outline-none touch:text-lg",
          ANY_DIRECTION,
        )}
      >
        {title}
      </h1>
      <ScrollStrip
        slot="page-facts"
        labelledBy={titleId}
        className={cn(
          "gap-1 whitespace-nowrap text-ink-muted touch:gap-2",
          CONTROL_TEXT,
        )}
      >
        {facts}
      </ScrollStrip>
      <div
        data-slot="page-actions"
        className={cn(
          ACTIONS_CLASS,
          hasNarrowActions ? "@max-[32rem]/list:hidden" : null,
        )}
      >
        {actions}
      </div>
      {hasNarrowActions ? (
        <div
          data-slot="page-narrow-actions"
          className={cn(ACTIONS_CLASS, "hidden @max-[32rem]/list:flex")}
        >
          {narrowActions}
        </div>
      ) : null}
    </header>
  );
}

export interface PageFactProps {
  readonly value?: string | number | undefined;
  readonly label: string;
}

function FactText({ value, label }: PageFactProps): React.JSX.Element {
  return (
    <span>
      {value === undefined ? null : (
        <>
          <b className="font-semibold tabular-nums text-ink">{value}</b>{" "}
        </>
      )}
      {label}
    </span>
  );
}

export function PageFact(props: PageFactProps): React.JSX.Element {
  return (
    <span className="flex h-(--nech-size-control) shrink-0 items-center px-1.5">
      <FactText {...props} />
    </span>
  );
}

export interface PageFactFilterProps extends PageFactProps {
  readonly isActive: boolean;
  readonly onPress: () => void;
}

export function PageFactFilter({
  value,
  label,
  isActive,
  onPress,
}: PageFactFilterProps): React.JSX.Element {
  return (
    <CompactButton
      variant="ghost"
      aria-pressed={isActive}
      onClick={onPress}
      className="px-1.5 font-normal text-ink-muted focus-visible:-outline-offset-2 aria-pressed:bg-accent-subtle aria-pressed:text-ink forced-colors:aria-pressed:outline-2 forced-colors:aria-pressed:-outline-offset-2"
    >
      <FactText value={value} label={label} />
    </CompactButton>
  );
}
