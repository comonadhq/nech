"use client";

import type { ListPendingAnswersResponseDto } from "@nech/contracts";
import { Alert, Button } from "@nech/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import { useOptionalWorkspaceId } from "../providers";
import { useWorkspaceEvent } from "../workspace-chrome";
import { PendingAnswerCard } from "./pending-answer-card";
import { fetchPendingAnswers } from "./pending-answers-api";
import type { PendingItem } from "./pending-item";

const toPendingItems = (
  data: ListPendingAnswersResponseDto | undefined,
): readonly PendingItem[] => [
  ...(data?.items ?? []).map((item) => ({ kind: "answer" as const, item })),
  ...(data?.messages ?? []).map((item) => ({
    kind: "message" as const,
    item,
  })),
];

const countText = (count: number, hasMore: boolean): string => {
  if (count === 0) return "No text needs your yes now";
  return count === 1 && !hasMore
    ? "1 text needs your yes"
    : `${count}${hasMore ? "+" : ""} texts need your yes`;
};

export function PendingAnswers({
  workspace,
  onDecided,
}: {
  readonly workspace: { readonly slug: string; readonly name: string };
  readonly onDecided: () => void;
}): React.JSX.Element | null {
  const client = useQueryClient();
  const [decidedIds, setDecidedIds] = React.useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [seen, setSeen] = React.useState<readonly PendingItem[]>([]);
  const queryKey = [
    "pending-answers",
    useOptionalWorkspaceId() ?? workspace.slug,
  ];
  const query = useQuery({
    queryKey,
    retry: false,
    refetchOnWindowFocus: true,
    queryFn: ({ signal }) => fetchPendingAnswers(workspace.slug, signal),
  });
  const refresh = () => void client.invalidateQueries({ queryKey });
  useWorkspaceEvent(["knowledge"], refresh);

  const waiting = React.useMemo(() => toPendingItems(query.data), [query.data]);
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
          workspace={workspace}
          onDecided={() => {
            setDecidedIds((earlier) => new Set([...earlier, pending.item.id]));
            refresh();
            onDecided();
          }}
          onStale={refresh}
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
