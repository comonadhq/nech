import * as React from "react";
import { cn } from "../lib/cn";
import { hasContent } from "../lib/has-content";
import { CONTROL_TEXT, DETAIL_TEXT } from "../lib/list-text";
import { renderRowLink, type RowLinkProps } from "./list-row";

const MORE_AT_THE_SIDES = cn(
  "bg-[linear-gradient(to_right,var(--nech-color-canvas),transparent),linear-gradient(to_left,var(--nech-color-canvas),transparent),linear-gradient(to_right,var(--nech-color-edge-strong),transparent),linear-gradient(to_left,var(--nech-color-edge-strong),transparent)]",
  "[background-attachment:local,local,scroll,scroll] [background-position:left,right,left,right] [background-repeat:no-repeat] [background-size:2.5rem_100%,2.5rem_100%,0.75rem_100%,0.75rem_100%]",
);

export interface BoardProps {
  readonly columns: readonly React.ReactNode[];
}

export function Board({ columns }: BoardProps): React.JSX.Element {
  return (
    <div
      data-slot="board"
      style={{
        scrollPaddingBottom: "var(--notice-room)",
        scrollPaddingTop: "calc(var(--nech-size-group-header) + 0.25rem)",
      }}
      className={cn(
        "absolute inset-0 overflow-auto [scrollbar-color:var(--nech-color-edge-strong)_transparent] [scrollbar-width:thin]",
        MORE_AT_THE_SIDES,
      )}
    >
      <div
        className="grid min-h-full divide-x divide-edge"
        style={{
          gridTemplateColumns: `repeat(${columns.length}, minmax(16rem, 1fr))`,
        }}
      >
        {columns.map((column, place) => (
          <div
            key={place}
            data-slot="board-column"
            className="min-w-0 pb-(--notice-room)"
          >
            {column}
          </div>
        ))}
      </div>
    </div>
  );
}

export interface BoardCardProps {
  readonly id: string;
  readonly title: string;
  readonly link: React.ReactElement<RowLinkProps>;
  readonly state?: string | undefined;
  readonly description?: string | undefined;
  readonly note?: React.ReactNode;
  readonly people?: React.ReactNode;
  readonly end?: React.ReactNode;
  readonly age?: React.ReactNode;
  readonly isCurrent?: boolean | undefined;
  readonly isQuiet?: boolean | undefined;
}

export function BoardCard({
  id,
  title,
  link,
  state,
  description,
  note,
  people,
  end,
  age,
  isCurrent = false,
  isQuiet = false,
}: BoardCardProps): React.JSX.Element {
  const descriptionId = React.useId();
  const card = React.useRef<HTMLLIElement>(null);
  React.useEffect(() => {
    if (isCurrent)
      card.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [isCurrent]);
  return (
    <li
      ref={card}
      data-slot="list-row"
      data-current={isCurrent}
      className={cn(
        "@container/card relative isolate mx-3 mb-2 scroll-mx-3 rounded-lg border border-edge bg-surface px-3 py-2 hover:border-edge-strong hover:bg-row-hover",
        "data-[current=true]:border-accent data-[current=true]:bg-row-current forced-colors:data-[current=true]:outline-2",
      )}
    >
      {renderRowLink(link, {
        id,
        text: title,
        isCurrent,
        describedBy: description === undefined ? undefined : descriptionId,
        hiddenText: state,
        className: cn(
          "line-clamp-2 text-ink after:rounded-lg [overflow-wrap:anywhere]",
          isQuiet ? "font-normal" : "font-medium",
          CONTROL_TEXT,
        ),
      })}
      {hasContent(note) ? (
        <div className={cn("flex min-w-0 gap-2 text-ink-muted", DETAIL_TEXT)}>
          {note}
        </div>
      ) : null}
      <div
        className={cn(
          "mt-1 flex min-h-(--nech-size-control) items-center gap-2 text-ink-secondary",
          DETAIL_TEXT,
        )}
      >
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          {people}
        </span>
        {hasContent(end) ? (
          <span className="relative z-10 shrink-0">{end}</span>
        ) : (
          <span className="shrink-0 text-ink-muted tabular-nums">{age}</span>
        )}
      </div>
      {description === undefined ? null : (
        <span id={descriptionId} hidden>
          {description}
        </span>
      )}
    </li>
  );
}
