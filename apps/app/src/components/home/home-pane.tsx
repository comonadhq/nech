"use client";

import { Alert, AlertDescription, Button, Label, Textarea } from "@nech/ui";
import * as React from "react";
import type { HomeRow } from "../../lib/agent-reports-model";
import type { NotDecided } from "../../lib/decision-news";
import type { HeldDraft } from "../../lib/held-draft";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import type { DecisionStore } from "./decision-store";
import { PaneFrame } from "../list-page/pane-frame";
import { HeldTextDetail } from "./held-text-detail";
import { ReportDetail } from "./report-detail";
import { WaitingDetail } from "./waiting-detail";

function LeftText({
  words,
  text,
}: NonNullable<HeldDraft["result"]>): React.JSX.Element {
  const textId = React.useId();
  return (
    <>
      <Alert tone="info">
        <AlertDescription>{words}</AlertDescription>
      </Alert>
      {text === null ? null : (
        <div className="space-y-1">
          <Label htmlFor={textId}>Your text, to copy</Label>
          <Textarea
            id={textId}
            value={text}
            readOnly
            className="field-sizing-content"
          />
        </div>
      )}
    </>
  );
}

export function MissingRow({
  left,
  isSearching,
  hasMore,
  isLoadingMore,
  loadMore,
  onLookInAll,
  headingRef,
  onClose,
}: {
  readonly left: HeldDraft["result"];
  readonly isSearching: boolean;
  readonly hasMore: boolean;
  readonly isLoadingMore: boolean;
  readonly loadMore: () => Promise<unknown>;
  readonly onLookInAll: (() => void) | null;
  readonly headingRef: React.Ref<HTMLHeadingElement>;
  readonly onClose: () => void;
}): React.JSX.Element {
  return (
    <PaneFrame
      kind="Home"
      mark="clear"
      title={isSearching ? "Looking for the row" : "This is not in the list"}
      headingRef={headingRef}
      chatHref={null}
      onClose={onClose}
    >
      {isSearching ? null : (
        <div className="mt-3 space-y-3">
          {left === null ? (
            <p className="text-ink-secondary">
              Perhaps somebody decided it, or it expired.
            </p>
          ) : (
            <LeftText {...left} />
          )}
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
          )}
        </div>
      )}
    </PaneFrame>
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
  onShowNext,
  onClose,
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
  readonly onShowNext: (() => void) | null;
  readonly onClose: () => void;
  readonly onDecided: (text: string) => void;
  readonly onNotDecided: (news: NotDecided) => void;
  readonly onChanged: () => void;
}): React.JSX.Element {
  if (row.kind === "held")
    return (
      <HeldTextDetail
        held={row.held}
        isGone={isListed ? row.isGone : isListComplete}
        isReadOnly={isReadOnly}
        mayUseKeys={mayUseKeys}
        view={view}
        nowMs={nowMs}
        memory={store.heldTexts}
        headingRef={headingRef}
        onShowNext={onShowNext}
        onClose={onClose}
        onDecided={onDecided}
        onNotDecided={onNotDecided}
        onChanged={onChanged}
      />
    );
  return row.kind === "item" ? (
    <WaitingDetail
      item={row.item}
      isGone={isListed ? row.isGone : isListComplete}
      isReadOnly={isReadOnly}
      mayUseKeys={mayUseKeys}
      view={view}
      nowMs={nowMs}
      store={store}
      headingRef={headingRef}
      onShowNext={onShowNext}
      onClose={onClose}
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
      drafts={store.replies}
      onClose={onClose}
      onChanged={onChanged}
    />
  );
}
