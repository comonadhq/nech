"use client";

import { Button, NoticeLine } from "@nech/ui";
import type * as React from "react";

export interface News {
  readonly text: string;
  readonly isDone: boolean;
}

export const NO_NEWS: News = { text: "", isDone: true };

function describeNewOrder(newNeeds: number): string {
  if (newNeeds === 0) return "The order changed";
  return `${newNeeds} more ${newNeeds === 1 ? "needs" : "need"} you`;
}

export function HomeNotice({
  failure,
  news,
  newOrder,
}: {
  readonly failure: {
    readonly text: string;
    readonly onRetry: () => void;
  } | null;
  readonly news: News;
  readonly newOrder: {
    readonly newNeeds: number;
    readonly onShow: () => void;
  } | null;
}): React.JSX.Element {
  if (failure !== null)
    return (
      <NoticeLine
        text={failure.text}
        action={
          <Button variant="inverse" size="bar" onClick={failure.onRetry}>
            Try again
          </Button>
        }
      />
    );
  const orderAction =
    newOrder === null ? null : (
      <Button variant="inverse" size="bar" onClick={newOrder.onShow}>
        Show new order
      </Button>
    );
  return (
    <NoticeLine
      text={
        news.text !== ""
          ? news.text
          : newOrder === null
            ? ""
            : describeNewOrder(newOrder.newNeeds)
      }
      action={orderAction}
    />
  );
}
