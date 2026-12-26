"use client";

import { CompactButton, NoticeLine } from "@nech/ui";
import { TriangleAlert } from "lucide-react";
import type * as React from "react";
import {
  describeNotDecided,
  type NotDecidedItem,
} from "../../lib/decision-news";

export type News =
  | { readonly kind: "done"; readonly text: string }
  | { readonly kind: "not_decided"; readonly item: NotDecidedItem };

export const NO_NEWS: News = { kind: "done", text: "" };

interface NewOrder {
  readonly newNeeds: number;
  readonly isAllAi: boolean;
  readonly onShow: () => void;
}

function describeNewOrder({ newNeeds, isAllAi }: NewOrder): string {
  if (newNeeds === 0) return "The order changed.";
  if (isAllAi)
    return `${newNeeds} more ${newNeeds === 1 ? "waits" : "wait"} for a person.`;
  return `${newNeeds} more ${newNeeds === 1 ? "needs" : "need"} you.`;
}

export function HomeNotice({
  failure,
  news,
  isItemOver,
  newOrder,
  onOpenItem,
}: {
  readonly failure: {
    readonly text: string;
    readonly onRetry: () => void;
  } | null;
  readonly news: News;
  readonly isItemOver: boolean;
  readonly newOrder: NewOrder | null;
  readonly onOpenItem: (item: NotDecidedItem) => void;
}): React.JSX.Element {
  const text =
    news.kind === "done"
      ? news.text
      : describeNotDecided(news.item, isItemOver);
  const action =
    news.kind === "not_decided"
      ? { label: "Open", onPress: () => onOpenItem(news.item) }
      : failure !== null
        ? { label: "Try again", onPress: failure.onRetry }
        : newOrder !== null
          ? { label: "Show new order", onPress: newOrder.onShow }
          : null;
  return (
    <NoticeLine
      icon={
        news.kind === "done" ? null : (
          <TriangleAlert aria-hidden="true" className="h-4 w-4 shrink-0" />
        )
      }
      text={[
        text,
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
