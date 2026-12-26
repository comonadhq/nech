import { Alert, CompactButton } from "@nech/ui";
import type * as React from "react";
import type { PeopleFilters } from "../../lib/people-address";

const LOADING_ROWS = [1, 2, 3, 4, 5, 6, 7, 8];

export function PeopleLoading(): React.JSX.Element {
  return (
    <div data-testid="people-loading">
      <p className="sr-only">Loading people and AIs</p>
      {LOADING_ROWS.map((row) => (
        <div
          key={row}
          aria-hidden="true"
          className="flex h-(--nech-size-row-one) items-center gap-2 px-4"
        >
          <span className="h-5 w-5 rounded-md bg-surface-hover" />
          <span className="h-3 w-56 rounded-sm bg-surface-hover" />
        </div>
      ))}
    </div>
  );
}

export function PeopleFailed({
  text,
  onRetry,
}: {
  readonly text: string;
  readonly onRetry: () => void;
}): React.JSX.Element {
  return (
    <div className="mx-auto max-w-md px-4 pt-24">
      <Alert tone="danger" className="grid justify-items-start gap-3">
        <span>{text}</span>
        <CompactButton variant="secondary" size="form" onClick={onRetry}>
          Try again
        </CompactButton>
      </Alert>
    </div>
  );
}

export function NobodyMatches({
  filters: { about, show, only },
  onClearFilters,
}: {
  readonly filters: PeopleFilters;
  readonly onClearFilters: () => void;
}): React.JSX.Element {
  return (
    <div
      data-testid="people-empty"
      className="mx-auto grid max-w-md justify-items-center gap-4 px-4 pt-24 text-center text-sm text-ink-secondary"
    >
      <p>
        {about.trim() === "" || show !== null || only !== null
          ? "Nobody matches these filters."
          : `Nobody here says that they know about "${about.trim()}".`}
      </p>
      <CompactButton variant="secondary" size="form" onClick={onClearFilters}>
        Clear filters
      </CompactButton>
    </div>
  );
}
