import type * as React from "react";
import { cn } from "../lib/cn";
import { hasContent } from "../lib/has-content";

export interface ListPageProps {
  readonly bar: React.ReactNode;
  readonly filterLine?: React.ReactNode;
  readonly pane?: React.ReactNode;
  readonly notice?: React.ReactNode;
  readonly plot?: React.ReactNode;
  readonly children: React.ReactNode;
}

const NOTICE_ROOM = cn(
  "[--notice-room:calc(var(--nech-size-notice)+0.25rem)]",
  "@max-[40rem]/page:[--notice-room:calc(var(--nech-size-notice)+1rem)]",
);

const LIST_WITH_PANE = cn(
  "@max-[40rem]/page:invisible",
  "@min-[40rem]/page:@max-[60rem]/page:col-end-3",
  "@max-[60rem]/page:[&_:is([data-list-column],[data-slot=answer-source])]:invisible",
  "@min-[40rem]/page:@max-[60rem]/page:[&_[data-slot=filter-line]]:pr-[calc(var(--nech-size-pane)+1rem)]",
);

const PANE = cn(
  "z-20 row-start-1 row-end-5 grid min-h-0 min-w-0 border-edge bg-surface",
  "@max-[40rem]/page:col-start-1 @max-[40rem]/page:row-end-3",
  "tall:@max-[40rem]/page:row-end-5 tall:@max-[40rem]/page:grid-rows-subgrid",
  "@min-[40rem]/page:col-start-2 @min-[40rem]/page:border-l",
  "@min-[40rem]/page:@max-[60rem]/page:mt-(--nech-size-page-bar) @min-[40rem]/page:@max-[60rem]/page:shadow-dialog",
);

export function ListPage({
  bar,
  filterLine,
  pane,
  notice,
  plot,
  children,
}: ListPageProps): React.JSX.Element {
  const isPaneOpen = hasContent(pane);
  return (
    <div
      data-slot="list-page"
      className="@container/page isolate h-full min-h-0 w-full min-w-0 overflow-hidden bg-canvas text-ink"
    >
      <div
        className={cn(
          NOTICE_ROOM,
          "grid h-full grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto_auto]",
          isPaneOpen
            ? "@min-[40rem]/page:grid-cols-[minmax(0,1fr)_var(--nech-size-pane)]"
            : null,
        )}
      >
        <div
          data-slot="list-column"
          className={cn(
            "@container/list col-start-1 row-span-4 row-start-1 flex min-h-0 min-w-0 flex-col",
            isPaneOpen ? LIST_WITH_PANE : null,
          )}
        >
          {bar}
          {filterLine}
          <div
            data-slot="list-scroller"
            style={{
              scrollPaddingBottom: "var(--notice-room)",
              scrollPaddingTop: "calc(var(--nech-size-group-header) + 0.25rem)",
            }}
            className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto [scrollbar-color:var(--nech-color-edge-strong)_transparent] [scrollbar-gutter:stable] [scrollbar-width:thin]"
          >
            <div className="relative isolate min-h-full pb-(--notice-room)">
              {plot}
              {children}
            </div>
          </div>
        </div>
        {isPaneOpen ? (
          <div data-slot="list-pane" className={PANE}>
            {pane}
          </div>
        ) : null}
        <div
          data-slot="list-notice"
          className="z-30 col-start-1 row-start-3 min-w-0"
        >
          {notice}
        </div>
      </div>
    </div>
  );
}
