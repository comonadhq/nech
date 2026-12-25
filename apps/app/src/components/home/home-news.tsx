"use client";

import { CompactButton, NoticeLine } from "@nech/ui";
import { TriangleAlert } from "lucide-react";
import type * as React from "react";

export interface News {
  readonly text: string;
  readonly refusedId: string | null;
}

export const NO_NEWS: News = { text: "", refusedId: null };

interface NewOrder {
  readonly newNeeds: number;
  readonly onShow: () => void;
}

function describeNewOrder({ newNeeds }: NewOrder): string {
  if (newNeeds === 0) return "The order changed.";
  return `${newNeeds} more ${newNeeds === 1 ? "needs" : "need"} you.`;
}

export function HomeNotice({
  failure,
  news,
  newOrder,
  onOpenRefused,
}: {
  readonly failure: {
    readonly text: string;
    readonly onRetry: () => void;
  } | null;
  readonly news: News;
  readonly newOrder: NewOrder | null;
  readonly onOpenRefused: (id: string) => void;
}): React.JSX.Element {
  const { text, refusedId } = news;
  const action =
    refusedId !== null
      ? { label: "Open", onPress: () => onOpenRefused(refusedId) }
      : failure !== null
        ? { label: "Try again", onPress: failure.onRetry }
        : newOrder !== null
          ? { label: "Show new order", onPress: newOrder.onShow }
          : null;
  return (
    <NoticeLine
      icon={
        refusedId === null ? null : (
          <TriangleAlert aria-hidden="true" className="h-4 w-4 shrink-0" />
        )
      }
      text={[
        refusedId === null ? text : `Not done yet. ${text}`,
        failure?.text ?? "",
        newOrder === null || (text !== "" && newOrder.newNeeds === 0)
          ? ""
          : describeNewOrder(newOrder),
      ]
        .filter((part) => part !== "")
        .join(" ")}
      action={
        action === null ? null : (
          <CompactButton variant="inverse" onClick={action.onPress}>
            {action.label}
          </CompactButton>
        )
      }
    />
  );
}
