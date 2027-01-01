import type * as React from "react";

export function RowsLoading({
  label,
  count,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  readonly label: string;
  readonly count: number;
}): React.JSX.Element {
  return (
    <div {...props}>
      <p className="sr-only">{label}</p>
      {Array.from({ length: count }, (_, row) => (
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
