"use client";

import { Alert, Button } from "@nech/ui";
import * as React from "react";
import type { HeldDraft } from "../../lib/held-draft";
import type { ItemMemory } from "../../lib/item-memory";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { filesAddressFor } from "../list-page/conversation-name";
import { PendingAnswerCard } from "./pending-answer-card";
import type { PendingItem } from "./pending-item";
import { usePendingAnswers } from "./use-pending-answers";

const countText = (count: number, hasMore: boolean): string => {
  if (count === 0) return "No text needs your yes now";
  return count === 1 && !hasMore
    ? "1 text needs your yes"
    : `${count}${hasMore ? "+" : ""} texts need your yes`;
};

export function PendingAnswers({
  view,
  memory,
  onDecided,
  onChanged,
}: {
  readonly view: Pick<
    WorkspaceShellView,
    "workspace" | "channels" | "directMessages"
  >;
  readonly memory?: ItemMemory<HeldDraft>;
  readonly onDecided: (itemId: string) => void;
  readonly onChanged: () => void;
}): React.JSX.Element | null {
  const { query, waiting, refresh } = usePendingAnswers(view.workspace.slug);
  const [decidedIds, setDecidedIds] = React.useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [seen, setSeen] = React.useState<readonly PendingItem[]>([]);
  const waitingIds = new Set(waiting.map(({ item }) => item.id));
  const openCount = waiting.filter(
    ({ item }) => !decidedIds.has(item.id),
  ).length;
  const shown = [
    ...seen.filter(({ item }) => !waitingIds.has(item.id)),
    ...waiting,
  ].sort(
    ({ item: a }, { item: b }) =>
      a.waitsSince.localeCompare(b.waitsSince) || a.id.localeCompare(b.id),
  );
  if (waiting.some((pending) => !seen.includes(pending))) setSeen(shown);
  if (shown.length === 0 && !query.isError) return null;
  return (
    <section aria-label="Texts that need your yes" className="space-y-3">
      {shown.length === 0 ? null : (
        <div className="space-y-1">
          <h2 className="text-lg font-semibold">
            {countText(openCount, query.data?.hasMore ?? false)}
          </h2>
          <p className="text-sm text-ink-muted">
            Nech holds a text of an AI until you decide, when it answers a guest
            or a question of a different person. Its other messages and files go
            out at once.
          </p>
        </div>
      )}
      {shown.map((pending) => (
        <PendingAnswerCard
          key={pending.item.id}
          pending={pending}
          isWaiting={waitingIds.has(pending.item.id)}
          workspace={view.workspace}
          filesAddress={filesAddressFor(pending.item.chat, view)}
          memory={memory}
          onDecided={() => {
            setDecidedIds((earlier) => new Set([...earlier, pending.item.id]));
            refresh();
            onDecided(pending.item.id);
          }}
          onStale={() => {
            refresh();
            onChanged();
          }}
        />
      ))}
      {query.isError ? (
        <Alert tone="danger">
          Nech could not load the texts that need your yes.{" "}
          <Button variant="secondary" onClick={() => void query.refetch()}>
            Try again
          </Button>
        </Alert>
      ) : null}
    </section>
  );
}
