import * as React from "react";
import { cn } from "../lib/cn";
import { hasContent } from "../lib/has-content";
import { ANY_DIRECTION, CONTROL_TEXT, DETAIL_TEXT } from "../lib/list-text";

export interface SidePaneProps {
  readonly kind: string;
  readonly title?: string | undefined;
  readonly titleRef?: React.Ref<HTMLHeadingElement> | undefined;
  readonly bodyRef?: React.Ref<HTMLDivElement> | undefined;
  readonly mark?: React.ReactNode;
  readonly state?: string | undefined;
  readonly back?: React.ReactNode;
  readonly actions?: React.ReactNode;
  readonly close?: React.ReactNode;
  readonly facts?: React.ReactNode;
  readonly foot?: React.ReactNode;
  readonly children?: React.ReactNode;
}

export function SidePane({
  kind,
  title,
  titleRef,
  bodyRef,
  mark,
  state,
  back,
  actions,
  close,
  facts,
  foot,
  children,
}: SidePaneProps): React.JSX.Element {
  const nameId = React.useId();
  const isNamedByKind = title === undefined;
  return (
    <section
      aria-labelledby={nameId}
      data-slot="side-pane"
      className={cn(
        "relative h-full min-h-0 min-w-0 overflow-y-auto bg-surface text-ink [scrollbar-color:var(--nech-color-edge-strong)_transparent] [scrollbar-width:thin]",
        "tall:grid tall:grid-cols-[minmax(0,1fr)] tall:grid-rows-[auto_minmax(0,1fr)_auto] tall:overflow-visible",
        "tall:@max-[40rem]/page:row-span-4 tall:@max-[40rem]/page:grid-rows-subgrid",
      )}
    >
      <header
        className={cn(
          "sticky top-0 z-10 flex h-(--nech-size-page-bar) items-center gap-1 bg-surface pr-2 pl-4 touch:gap-2",
          CONTROL_TEXT,
        )}
      >
        <div className="-ml-3 hidden shrink-0 @max-[40rem]/page:block @max-[40rem]/page:empty:hidden">
          {back}
        </div>
        <p className="flex min-w-0 flex-1 items-center gap-2">
          {mark}
          <span
            id={isNamedByKind ? nameId : undefined}
            className="min-w-0 truncate font-semibold"
          >
            {kind}
          </span>
          <span className="min-w-0 shrink-[99] truncate text-ink-muted">
            {state}
          </span>
        </p>
        <div className="flex shrink-0 items-center gap-1 touch:gap-2">
          {actions}
          <div className="empty:hidden @max-[40rem]/page:hidden">{close}</div>
        </div>
      </header>
      <div
        ref={bodyRef}
        role="group"
        aria-labelledby={nameId}
        tabIndex={0}
        data-slot="side-pane-body"
        className={cn(
          "min-h-0 px-4 pt-2 pb-4 last:pb-[calc(1rem+var(--pane-bottom,var(--nech-safe-bottom)))] wrap-anywhere [scrollbar-color:var(--nech-color-edge-strong)_transparent] [scrollbar-width:thin] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring tall:overflow-y-auto",
          CONTROL_TEXT,
        )}
      >
        {isNamedByKind ? null : (
          <h2
            id={nameId}
            ref={titleRef}
            tabIndex={-1}
            className={cn(
              "text-lg/6 font-semibold outline-none",
              ANY_DIRECTION,
            )}
          >
            {title}
          </h2>
        )}
        {hasContent(facts) ? (
          <div
            data-slot="side-pane-facts"
            className="mt-1 flex flex-wrap items-center gap-x-3 text-ink-muted"
          >
            {facts}
          </div>
        ) : null}
        {children}
      </div>
      {hasContent(foot) ? (
        <div className="min-w-0 tall:@max-[40rem]/page:row-start-4">
          <div
            data-slot="side-pane-foot"
            className={cn(
              "flex min-h-(--nech-size-pane-foot) flex-wrap items-center gap-2 border-t border-edge bg-surface px-4 pt-1.25 pb-[calc(0.375rem+var(--pane-bottom,var(--nech-safe-bottom)))] [&>p]:basis-full tall:max-h-[60dvh] tall:overflow-y-auto @max-[40rem]/page:[&>:not(button)]:basis-full @max-[40rem]/page:[&>button]:flex-1",
              CONTROL_TEXT,
            )}
          >
            {foot}
          </div>
        </div>
      ) : null}
    </section>
  );
}

export interface PaneSectionProps {
  readonly title: string;
  readonly fact?: string | number | undefined;
  readonly end?: React.ReactNode;
  readonly children: React.ReactNode;
}

export function PaneSection({
  title,
  fact,
  end,
  children,
}: PaneSectionProps): React.JSX.Element {
  return (
    <div data-slot="pane-section" className="mt-6">
      <div className="mb-1 flex items-center gap-2">
        <h3 className="font-semibold">{title}</h3>
        <span className="tabular-nums text-ink-muted">{fact}</span>
        <div className={cn("ml-auto text-ink-muted", DETAIL_TEXT)}>{end}</div>
      </div>
      <div>{children}</div>
    </div>
  );
}
