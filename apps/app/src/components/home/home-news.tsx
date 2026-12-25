"use client";

import { Button } from "@nech/ui";
import type * as React from "react";

export interface News {
  readonly text: string;
  readonly isDone: boolean;
}

export const NO_NEWS: News = { text: "", isDone: true };

export function HomeNews({
  news,
  hasLeftTheList,
  isPaneShown,
  onShowNext,
}: {
  readonly news: News;
  readonly hasLeftTheList: boolean;
  readonly isPaneShown: boolean;
  readonly onShowNext: (() => void) | null;
}): React.JSX.Element {
  const isRowGone = hasLeftTheList && isPaneShown;
  return (
    <div
      className={
        news.text === "" && !hasLeftTheList
          ? "sr-only"
          : "sticky top-12 z-10 -mx-2 flex flex-wrap items-center gap-3 rounded-lg bg-canvas px-2 py-1 md:top-0"
      }
    >
      <p
        aria-live="polite"
        data-testid="home-decided"
        className={`text-sm font-medium [overflow-wrap:anywhere] ${news.isDone && !hasLeftTheList ? "text-success" : "text-ink"}`}
      >
        {isRowGone && news.text === ""
          ? "The row that you see left the list."
          : news.text}
      </p>
      {isRowGone && onShowNext !== null ? (
        <Button size="sm" variant="secondary" onClick={onShowNext}>
          Show the next one
        </Button>
      ) : null}
    </div>
  );
}
