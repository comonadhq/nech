import type * as React from "react";
import { cn } from "../lib/cn";
import { CONTROL_TEXT } from "../lib/list-text";

export interface NoticeLineProps {
  readonly text?: string | undefined;
  readonly icon?: React.ReactNode;
  readonly action?: React.ReactNode;
}

export function NoticeLine({
  text = "",
  icon,
  action,
}: NoticeLineProps): React.JSX.Element {
  const isShown = text !== "";
  return (
    <div
      data-slot="notice-line"
      className={
        isShown
          ? "flex min-h-(--nech-size-notice) items-center gap-2 bg-ink pr-1 pl-4 text-canvas forced-colors:border-t"
          : undefined
      }
    >
      {isShown ? icon : null}
      <div
        role="status"
        className={cn(
          "min-w-0 flex-1 truncate @max-[40rem]/page:line-clamp-2 @max-[40rem]/page:whitespace-normal @max-[40rem]/page:wrap-anywhere",
          isShown ? "my-1" : null,
          CONTROL_TEXT,
        )}
      >
        {text}
      </div>
      {isShown ? action : null}
    </div>
  );
}
