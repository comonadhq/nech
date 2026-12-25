"use client";

import { Button } from "@nech/ui";
import * as React from "react";
import type { HomeRow } from "../../lib/agent-reports-model";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import type { DecisionStore } from "./decision-store";
import { ReportDetail } from "./report-detail";
import { WaitingDetail } from "./waiting-detail";

const MAX_SEARCHED_PAGES = 4;

export function MissingRow({
  hasMore,
  hasFailed,
  isLoadingMore,
  pageCount,
  loadMore,
  onLookInAll,
  onClose,
}: {
  readonly hasMore: boolean;
  readonly hasFailed: boolean;
  readonly isLoadingMore: boolean;
  readonly pageCount: number;
  readonly loadMore: () => Promise<unknown>;
  readonly onLookInAll: (() => void) | null;
  readonly onClose: () => void;
}): React.JSX.Element {
  const isSearching = hasMore && !hasFailed && pageCount < MAX_SEARCHED_PAGES;
  React.useEffect(() => {
    if (isSearching && !isLoadingMore) void loadMore();
  }, [isSearching, isLoadingMore, loadMore]);

  if (isSearching)
    return <p className="text-sm text-ink-secondary">Looking for the row</p>;
  return (
    <div className="space-y-3 rounded-xl border border-edge bg-surface p-5">
      <p className="text-sm text-ink-secondary">
        This is not in the list that you see now. Perhaps somebody decided it,
        or it expired.
      </p>
      {hasMore ? (
        <Button
          variant="secondary"
          disabled={isLoadingMore}
          onClick={() => void loadMore()}
        >
          Look further back
        </Button>
      ) : null}{" "}
      {onLookInAll === null ? null : (
        <Button variant="secondary" onClick={onLookInAll}>
          Look in all AI
        </Button>
      )}{" "}
      <Button variant="ghost" onClick={onClose}>
        Close
      </Button>
    </div>
  );
}

export function HomePane({
  row,
  isListed,
  isListComplete,
  isReadOnly,
  mayUseKeys,
  view,
  nowMs,
  observedAtMs,
  store,
  headingRef,
  onBack,
  onEngage,
  onDecided,
  onNotDecided,
  onChanged,
}: {
  readonly row: HomeRow;
  readonly isListed: boolean;
  readonly isListComplete: boolean;
  readonly isReadOnly: boolean;
  readonly mayUseKeys: () => boolean;
  readonly view: WorkspaceShellView;
  readonly nowMs: number | null;
  readonly observedAtMs: number;
  readonly store: DecisionStore;
  readonly headingRef: React.Ref<HTMLHeadingElement>;
  readonly onBack: () => void;
  readonly onEngage: () => void;
  readonly onDecided: (text: string) => void;
  readonly onNotDecided: (text: string) => void;
  readonly onChanged: () => void;
}): React.JSX.Element {
  return (
    <div className="lg:sticky lg:top-12 lg:max-h-[calc(100vh-4rem)] lg:overflow-y-auto">
      {row.kind === "item" ? (
        <WaitingDetail
          item={row.item}
          isGone={isListed ? row.isGone : isListComplete}
          isReadOnly={isReadOnly}
          mayUseKeys={mayUseKeys}
          view={view}
          nowMs={nowMs}
          store={store}
          headingRef={headingRef}
          onBack={onBack}
          onEngage={onEngage}
          onDecided={onDecided}
          onNotDecided={onNotDecided}
          onChanged={onChanged}
        />
      ) : (
        <ReportDetail
          report={isListed ? row.report : { ...row.report, need: null }}
          view={view}
          observedAtMs={observedAtMs}
          headingRef={headingRef}
          onBack={onBack}
          onWrite={onEngage}
          onChanged={onChanged}
        />
      )}
    </div>
  );
}
