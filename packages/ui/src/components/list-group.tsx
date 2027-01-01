"use client";

import * as React from "react";
import { cn } from "../lib/cn";
import { hasContent } from "../lib/has-content";
import { ANY_DIRECTION, CONTROL_TEXT, DETAIL_TEXT } from "../lib/list-text";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "./collapsible";

export interface ListGroupFold {
  readonly isOpen: boolean;
  readonly onOpenChange: (isOpen: boolean) => void;
  readonly openWord: string;
  readonly closeWord: string;
  readonly keptRow?: React.ReactNode;
}

export interface ListGroupProps {
  readonly title: string;
  readonly fact?: string | number | undefined;
  readonly mark?: React.ReactNode;
  readonly end?: React.ReactNode;
  readonly plot?: React.ReactNode;
  readonly fold?: ListGroupFold | undefined;
  readonly after?: React.ReactNode;
  readonly children?: React.ReactNode;
}

const FACT_CLASS = "shrink-0 pl-2 font-normal tabular-nums text-ink-muted";

function useHeaderInView(isOpen: boolean | undefined) {
  const group = React.useRef<HTMLElement>(null);
  const wasOpen = React.useRef(isOpen);
  React.useLayoutEffect(() => {
    if (wasOpen.current === true && isOpen === false)
      group.current?.scrollIntoView({ block: "nearest" });
    wasOpen.current = isOpen;
  }, [isOpen]);
  return group;
}

export function ListGroup({
  title,
  fact,
  mark,
  end,
  plot,
  fold,
  after,
  children,
}: ListGroupProps): React.JSX.Element {
  const headingId = React.useId();
  const group = useHeaderInView(fold?.isOpen);
  const rows = React.Children.toArray(children);
  const content = (
    <>
      {rows.length === 0 ? null : (
        <ul role="list" aria-labelledby={headingId}>
          {rows}
        </ul>
      )}
      {after}
    </>
  );
  const name = (
    <>
      <span className={cn("min-w-0 truncate", ANY_DIRECTION)}>{title}</span>
      {fact === undefined ? null : <span className={FACT_CLASS}> {fact}</span>}
    </>
  );
  const header = (
    <div
      data-slot="list-group-header"
      className={cn(
        "sticky top-0 isolate z-10 flex items-center gap-2 bg-canvas px-4",
        fold === undefined
          ? "h-(--nech-size-group-header)"
          : "h-(--nech-size-control)",
        DETAIL_TEXT,
      )}
    >
      {plot}
      {mark === undefined ? null : (
        <span className="grid w-5 shrink-0 place-items-center touch:w-7">
          {mark}
        </span>
      )}
      <h2 id={headingId} className="flex min-w-0 font-semibold text-ink">
        {fold === undefined ? (
          name
        ) : (
          <CollapsibleTrigger
            className={cn(
              "h-(--nech-size-control) w-auto max-w-full justify-start gap-0 rounded-sm font-semibold focus-visible:-outline-offset-2",
              DETAIL_TEXT,
            )}
          >
            {name}
            <span className="shrink-0 pl-3 font-medium text-ink-secondary">
              {" "}
              {fold.isOpen ? fold.closeWord : fold.openWord}
            </span>
          </CollapsibleTrigger>
        )}
      </h2>
      <div className="ml-auto shrink-0 text-ink-muted">{end}</div>
    </div>
  );
  return (
    <section
      ref={group}
      data-slot="list-group"
      className="relative border-edge [[data-slot=list-group]+&]:border-t"
    >
      {fold === undefined ? (
        <>
          {header}
          {content}
        </>
      ) : (
        <Collapsible open={fold.isOpen} onOpenChange={fold.onOpenChange}>
          {header}
          <CollapsiblePanel className="mt-0 text-ink">
            {fold.isOpen ? content : null}
          </CollapsiblePanel>
          {fold.isOpen || !hasContent(fold.keptRow) ? null : (
            <ul role="list" aria-labelledby={headingId}>
              {fold.keptRow}
            </ul>
          )}
        </Collapsible>
      )}
    </section>
  );
}

export interface ListLineProps {
  readonly children?: React.ReactNode;
  readonly action?: React.ReactNode;
}

export function ListLine({
  children,
  action,
}: ListLineProps): React.JSX.Element {
  return (
    <div
      data-slot="list-line"
      className={cn(
        "flex h-(--nech-size-row-one) items-center gap-2 pr-4 pl-11 text-ink-muted touch:pl-13 [&>button:first-child]:-ml-2.5",
        CONTROL_TEXT,
      )}
    >
      {children}
      {action}
    </div>
  );
}
