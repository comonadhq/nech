"use client";

import { Alert, Button } from "@nech/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import { useOptionalWorkspaceId } from "../providers";
import { useWorkspaceEvent } from "../workspace-chrome";
import { PendingAnswerCard } from "./pending-answer-card";
import type { PendingAnswer } from "./pending-answer-text";
import { fetchPendingAnswers } from "./pending-answers-api";

const countText = (count: number, hasMore: boolean): string => {
  if (count === 0) return "No answer needs your yes now";
  return count === 1 && !hasMore
    ? "1 answer needs your yes"
    : `${count}${hasMore ? "+" : ""} answers need your yes`;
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
  const [seen, setSeen] = React.useState<readonly PendingAnswer[]>([]);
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

  const waiting = query.data?.items ?? [];
  const waitingIds = new Set(waiting.map(({ id }) => id));
  const openCount = waiting.filter(({ id }) => !decidedIds.has(id)).length;
  const shown = [
    ...seen.filter(({ id }) => !waitingIds.has(id)),
    ...waiting,
  ].sort(
    (a, b) =>
      a.waitsSince.localeCompare(b.waitsSince) || a.id.localeCompare(b.id),
  );
  if (waiting.some((item) => !seen.includes(item))) setSeen(shown);
  if (shown.length === 0 && !query.isError) return null;
  return (
    <section aria-label="Answers that need your yes" className="space-y-3">
      {shown.length === 0 ? null : (
        <div className="space-y-1">
          <h2 className="text-lg font-semibold">
            {countText(openCount, query.data?.hasMore ?? false)}
          </h2>
          <p className="text-sm text-ink-muted">
            Nech holds the answer of an AI to a question until you decide. It
            does not hold the other messages and files of an AI.
          </p>
        </div>
      )}
      {shown.map((item) => (
        <PendingAnswerCard
          key={item.id}
          item={item}
          isWaiting={waitingIds.has(item.id)}
          workspace={workspace}
          onDecided={() => {
            setDecidedIds((earlier) => new Set([...earlier, item.id]));
            refresh();
            onDecided();
          }}
          onStale={refresh}
        />
      ))}
      {query.isError ? (
        <Alert tone="danger">
          Nech could not load the answers that need your yes.{" "}
          <Button variant="secondary" onClick={() => void query.refetch()}>
            Try again
          </Button>
        </Alert>
      ) : null}
    </section>
  );
}
