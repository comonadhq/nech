"use client";

import { Alert, Button, CompactButton, ListLine } from "@nech/ui";
import Link from "next/link";
import type * as React from "react";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";

const LOADING_ROWS = [1, 2, 3, 4, 5, 6];

export function HomeLoading(): React.JSX.Element {
  return (
    <div data-testid="reports-loading" className="pt-7">
      <p className="sr-only">Loading the reports</p>
      {LOADING_ROWS.map((row) => (
        <div
          key={row}
          aria-hidden="true"
          className="flex h-(--nech-size-row-two) items-center gap-2 px-4"
        >
          <span className="h-5 w-5 rounded-md bg-surface-hover" />
          <span className="h-3 w-56 rounded-sm bg-surface-hover" />
        </div>
      ))}
    </div>
  );
}

export function HomeFailed({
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

export function HomeEmpty({
  hasFilter,
  onClearFilters,
  onShowAll,
  onAddAi,
}: {
  readonly hasFilter: boolean;
  readonly onClearFilters: () => void;
  readonly onShowAll: (() => void) | null;
  readonly onAddAi: (() => void) | null;
}): React.JSX.Element {
  return (
    <div
      data-testid="reports-empty"
      className="mx-auto grid max-w-md justify-items-center gap-4 px-4 pt-24 text-center"
    >
      <p className="text-sm text-ink-secondary">
        {hasFilter
          ? "No task matches these filters."
          : "Nothing needs you now. What waits for your decision shows here, and each task that your AI starts."}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        {hasFilter ? (
          <Button variant="secondary" onClick={onClearFilters}>
            Clear filters
          </Button>
        ) : (
          <>
            {onShowAll === null ? null : (
              <Button variant="secondary" onClick={onShowAll}>
                Show all AI
              </Button>
            )}
            {onAddAi === null ? null : (
              <Button onClick={onAddAi}>Add your AI</Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function ReadOnlyLine({
  view,
}: {
  readonly view: WorkspaceShellView;
}): React.JSX.Element {
  return (
    <ListLine>
      <span className="font-medium text-warning">
        This workspace is read-only now.{" "}
        {view.viewer.canManageWorkspace ? (
          <Link
            href={`/w/${view.workspace.slug}/billing`}
            className="underline"
          >
            See the plan
          </Link>
        ) : (
          "Ask an owner to look at the plan."
        )}
      </span>
    </ListLine>
  );
}
