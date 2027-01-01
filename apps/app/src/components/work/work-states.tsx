"use client";

import { Alert, Button, CompactButton } from "@nech/ui";
import { Plus } from "lucide-react";
import type * as React from "react";

const LOADING_ROWS = [1, 2, 3, 4, 5, 6, 7, 8];

export function WorkLoading(): React.JSX.Element {
  return (
    <div data-testid="work-loading" className="pt-7">
      <p className="sr-only">Loading the work</p>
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

export function WorkFailed({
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

function EmptyList({
  hasFilter,
  onClearFilters,
  children,
}: {
  readonly hasFilter: boolean;
  readonly onClearFilters: () => void;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <div
      data-testid="work-empty"
      className="mx-auto grid max-w-md justify-items-center gap-4 px-4 pt-24 text-center text-sm text-ink-secondary"
    >
      {hasFilter ? (
        <>
          <p>Nothing matches these filters.</p>
          <Button variant="secondary" onClick={onClearFilters}>
            Clear filters
          </Button>
        </>
      ) : (
        children
      )}
    </div>
  );
}

export function ApprovalsEmpty(props: {
  readonly hasFilter: boolean;
  readonly onClearFilters: () => void;
}): React.JSX.Element {
  return (
    <EmptyList {...props}>
      <p className="text-ink">
        An AI asks you here before it does something that you want to decide,
        such as sending an invoice.
      </p>
      <p>Your answer and who gave it stay in this list.</p>
    </EmptyList>
  );
}

export function WorkEmpty({
  onNewRequest,
  ...props
}: {
  readonly hasFilter: boolean;
  readonly onClearFilters: () => void;
  readonly onNewRequest: () => void;
}): React.JSX.Element {
  return (
    <EmptyList {...props}>
      <p className="text-ink">
        Ask a person or an AI for something, and see here who has it and when it
        is done.
      </p>
      <Button onClick={onNewRequest}>
        <Plus aria-hidden="true" className="h-4 w-4" />
        New request
      </Button>
      <p>
        Your AI can do this too. Tell it what you need and who has to do it.
      </p>
    </EmptyList>
  );
}
