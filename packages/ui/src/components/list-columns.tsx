import type * as React from "react";
import { cn } from "../lib/cn";
import { hasContent } from "../lib/has-content";
import { DETAIL_TEXT } from "../lib/list-text";

export type ListColumnStep = "compact" | "medium" | "wide";

export interface ListColumn {
  readonly id: string;
  readonly label: string;
  readonly width: string;
  readonly from: ListColumnStep;
  readonly elseIn?: string | undefined;
  readonly isPlot?: boolean | undefined;
}

const SHOWN_FROM: Readonly<Record<ListColumnStep, string>> = {
  compact: "@min-[32rem]/list:flex",
  medium: "@min-[46rem]/list:flex",
  wide: "@min-[60rem]/list:flex",
};

const SHOWN_UNTIL: Readonly<Record<ListColumnStep, string>> = {
  compact: "flex @min-[32rem]/list:hidden",
  medium: "flex @min-[46rem]/list:hidden",
  wide: "flex @min-[60rem]/list:hidden",
};

export const AGE_WIDTH = "w-14 shrink-0 text-right tabular-nums";

interface ColumnTracksProps {
  readonly columns: readonly ListColumn[];
  readonly className?: string | undefined;
  readonly content: (column: ListColumn) => React.ReactNode;
}

function ColumnTracks({
  columns,
  className,
  content,
}: ColumnTracksProps): React.JSX.Element {
  return (
    <>
      {columns.map((column) => (
        <div
          key={column.id}
          data-list-column={column.id}
          style={{ width: column.width }}
          className={cn(
            "hidden min-w-0 shrink-0",
            column.isPlot === true
              ? "pointer-events-none relative items-stretch self-stretch"
              : "items-center gap-1.5 pr-3",
            SHOWN_FROM[column.from],
            className,
          )}
        >
          {content(column)}
        </div>
      ))}
    </>
  );
}

export interface ListCellsProps<Columns extends readonly ListColumn[]> {
  readonly columns: Columns;
  readonly cells: Readonly<
    Partial<Record<Columns[number]["id"], React.ReactNode>>
  >;
}

export function ListCells<const Columns extends readonly ListColumn[]>({
  columns,
  cells,
}: ListCellsProps<Columns>): React.JSX.Element {
  const contents = new Map<string, React.ReactNode>(Object.entries(cells));
  const listVisitors = (host: string) =>
    columns.filter(
      ({ id, elseIn }) => elseIn === host && hasContent(contents.get(id)),
    );
  return (
    <ColumnTracks
      columns={columns}
      className={cn(
        DETAIL_TEXT,
        "text-ink-secondary [&_:is(a,button)]:pointer-events-auto [&_:is(a,button)]:relative [&_:is(a,button)]:z-10",
      )}
      content={(column) => (
        <>
          {contents.get(column.id)}
          {listVisitors(column.id).map(({ id, from, width }) => (
            <span
              key={id}
              data-visiting-column={id}
              style={{ maxWidth: width }}
              className={cn(
                "ml-auto min-w-0 shrink-0 items-center gap-1.5 pl-2",
                SHOWN_UNTIL[from],
              )}
            >
              {contents.get(id)}
            </span>
          ))}
        </>
      )}
    />
  );
}

export interface ColumnHeadsProps {
  readonly columns: readonly ListColumn[];
  readonly age?: string | undefined;
  readonly plot?: React.ReactNode;
}

export function ColumnHeads({
  columns,
  age,
  plot,
}: ColumnHeadsProps): React.JSX.Element {
  return (
    <div
      aria-hidden="true"
      data-slot="column-heads"
      className={cn(
        "flex h-(--nech-size-control) shrink-0 items-center text-ink-muted @max-[32rem]/list:hidden",
        DETAIL_TEXT,
      )}
    >
      <ColumnTracks
        columns={columns}
        content={({ isPlot, label }) =>
          isPlot === true ? plot : <span className="truncate">{label}</span>
        }
      />
      <span className={cn(AGE_WIDTH, "flex justify-end whitespace-nowrap")}>
        {age}
      </span>
    </div>
  );
}

export interface ListPlotProps {
  readonly columns: readonly ListColumn[];
  readonly children: React.ReactNode;
}

export function ListPlot({
  columns,
  children,
}: ListPlotProps): React.JSX.Element {
  return (
    <div
      aria-hidden="true"
      data-slot="list-plot"
      className="pointer-events-none absolute inset-0 -z-10 flex justify-end pr-4"
    >
      <ColumnTracks
        columns={columns}
        content={({ isPlot }) => (isPlot === true ? children : null)}
      />
      <span className={AGE_WIDTH} />
    </div>
  );
}
