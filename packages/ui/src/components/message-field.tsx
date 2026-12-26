"use client";

import type * as React from "react";
import { cn } from "../lib/cn";

export interface MessageFieldProps {
  readonly className?: string | undefined;
  readonly tray?: React.ReactNode;
  readonly start?: React.ReactNode;
  readonly children: React.ReactNode;
  readonly end: React.ReactNode;
  readonly note?: React.ReactNode;
}

export function MessageField({
  className,
  tray,
  start,
  children,
  end,
  note,
}: MessageFieldProps): React.JSX.Element {
  return (
    <div
      className={cn(
        "@container/field flex min-h-0 flex-col rounded-lg border border-edge-strong bg-surface transition-colors focus-within:border-accent has-[textarea:disabled]:bg-surface-subtle",
        className,
      )}
    >
      <div className="max-h-[min(11rem,27dvh)] min-h-0 shrink overflow-y-auto overscroll-contain empty:hidden">
        {tray}
      </div>
      <div className="flex shrink-0 items-end gap-1 px-1.5 touch:px-1">
        {start === undefined ? null : (
          <div className="flex shrink-0 items-center py-1.5 touch:py-0.5">
            {start}
          </div>
        )}
        <div className="min-w-0 flex-1">{children}</div>
        <div className="flex shrink-0 items-center py-1.5 touch:py-0.5">
          {end}
        </div>
      </div>
      {note === undefined || note === null ? null : (
        <div className="shrink-0 px-3 pb-2 text-xs/4 text-ink-muted">
          {note}
        </div>
      )}
    </div>
  );
}
