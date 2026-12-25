"use client";

import { Button } from "@nech/ui";
import type * as React from "react";
import type { HomePage } from "../../lib/agent-reports-model";
import { ReportList } from "./report-list";

export function HomeListSkeleton(): React.JSX.Element {
  return (
    <div className="space-y-2" data-testid="reports-loading">
      <p className="sr-only">Loading the reports</p>
      {[1, 2, 3, 4].map((row) => (
        <div
          key={row}
          aria-hidden="true"
          className="h-20 rounded-xl border border-edge bg-surface-subtle"
        />
      ))}
    </div>
  );
}

function EmptyList({
  hasFilter,
  onShowAll,
  onAddAi,
}: {
  readonly hasFilter: boolean;
  readonly onShowAll: (() => void) | null;
  readonly onAddAi: (() => void) | null;
}): React.JSX.Element {
  return (
    <div
      data-testid="reports-empty"
      className="space-y-3 rounded-xl border border-edge bg-surface p-5"
    >
      <p className="text-sm text-ink-secondary">
        {hasFilter
          ? "No task matches these filters."
          : "Nothing needs you now. Approvals, Requests, Handoffs and questions that wait for you show here. A task of an AI shows here when the AI starts a Thread with a tag, such as [START]."}
      </p>
      {hasFilter ? null : (
        <div className="flex flex-wrap gap-2">
          {onShowAll === null ? null : (
            <Button variant="secondary" onClick={onShowAll}>
              Show all AI
            </Button>
          )}
          {onAddAi === null ? null : (
            <Button onClick={onAddAi}>Add your AI</Button>
          )}
        </div>
      )}
    </div>
  );
}

export function HomeList({
  firstPage,
  total,
  loadedCount,
  hasMore,
  isLoadingMore,
  onLoadMore,
  onShowAll,
  onAddAi,
  ...list
}: Omit<React.ComponentProps<typeof ReportList>, "counts"> & {
  readonly firstPage: HomePage;
  readonly total: number;
  readonly loadedCount: number;
  readonly hasMore: boolean;
  readonly isLoadingMore: boolean;
  readonly onLoadMore: () => Promise<void>;
  readonly onShowAll: (() => void) | null;
  readonly onAddAi: (() => void) | null;
}): React.JSX.Element {
  const isEmpty =
    total === 0 && list.sections.every(({ rows }) => rows.length === 0);
  return (
    <>
      {isEmpty ? (
        <EmptyList
          hasFilter={list.hasFilter}
          onShowAll={onShowAll}
          onAddAi={onAddAi}
        />
      ) : (
        <ReportList {...list} counts={firstPage.counts} />
      )}
      {hasMore ? (
        <Button
          variant="secondary"
          className="w-full"
          disabled={isLoadingMore}
          onClick={onLoadMore}
        >
          {isLoadingMore
            ? "Loading more"
            : `Show more (${total - loadedCount} left)`}
        </Button>
      ) : null}
      {firstPage.hasOlderReports ? (
        <p className="text-xs text-ink-secondary">
          This Workspace has much to show. Home has only the newest part.
        </p>
      ) : null}
    </>
  );
}
