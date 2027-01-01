"use client";
import { Alert, CompactButton } from "@nech/ui";
import { useInfiniteQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { EXPECTED_WORKSPACE_ID_HEADER } from "../../lib/active-workspace";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import { parseListMessagesResponse } from "../../lib/m5-client-model";
import { readJsonSafe } from "../../lib/shared";
import { useClientTimeContext } from "../../lib/message-feed-model";
import { useWorkspaceEvent } from "../workspace-chrome";
import { MessageCard, type MessageCardProps } from "./message-card";

export function FilteredThreads({
  conversationId,
  label,
  onFilterLabel,
  onMutated,
  ...card
}: Omit<MessageCardProps, "message" | "onFilterLabel"> & {
  readonly conversationId: string;
  readonly label: string;
  readonly onFilterLabel: (label: string) => void;
}) {
  const workspaceId = card.view.workspace.id;
  const query = useInfiniteQuery({
    queryKey: [
      "labeled-threads",
      workspaceId,
      card.view.viewer.participantId,
      conversationId,
      label,
    ],
    initialPageParam: "",
    retry: false,
    queryFn: async ({ pageParam, signal }) => {
      const params = new URLSearchParams({
        conversationId,
        label,
        limit: "50",
      });
      if (pageParam) params.set("beforeSequence", pageParam);
      const response = await fetchWorkspaceApi(
        `/api/workspaces/${encodeURIComponent(card.workspaceSlug)}/messages?${params}`,
        { signal, headers: { [EXPECTED_WORKSPACE_ID_HEADER]: workspaceId } },
      );
      const page = response.ok
        ? parseListMessagesResponse(await readJsonSafe(response))
        : undefined;
      if (!page) throw new Error("Could not load threads");
      return page;
    },
    getNextPageParam: (page) => page.nextBeforeSequence ?? undefined,
  });
  const { refetch } = query;
  useWorkspaceEvent(["history"], () => void refetch(), { conversationId });
  const timeContext = useClientTimeContext(label);
  const rows =
    query.data?.pages
      .slice()
      .reverse()
      .flatMap((page) => page.messages) ?? [];
  const clear = () => onFilterLabel("");
  return (
    <div className="space-y-3">
      <CompactButton
        variant="secondary"
        type="button"
        className="max-w-full rounded-full max-md:min-h-11"
        onClick={clear}
      >
        <bdi className="truncate">{label.replace("=", ": ")}</bdi>
        <X className="size-3" aria-hidden="true" />
        Clear label filter
      </CompactButton>
      {query.isPending ? <p>Loading threads…</p> : null}
      {query.isError ? (
        <Alert tone="danger">
          Nech could not load the latest threads.{" "}
          <CompactButton type="button" onClick={() => void refetch()}>
            Try again
          </CompactButton>
        </Alert>
      ) : null}
      {query.isSuccess && rows.length === 0 ? (
        <div>
          <p>No threads match this label.</p>
          <CompactButton type="button" onClick={clear}>
            Clear filters
          </CompactButton>
        </div>
      ) : null}
      {query.hasNextPage ? (
        <CompactButton
          type="button"
          disabled={query.isFetching}
          onClick={() => void query.fetchNextPage()}
        >
          Load older threads
        </CompactButton>
      ) : null}
      <ol aria-label="Matching threads">
        {rows.map((message) => (
          <MessageCard
            key={message.id}
            {...card}
            message={message}
            timeContext={timeContext}
            onFilterLabel={onFilterLabel}
            onMutated={async () => {
              await onMutated();
              await refetch();
            }}
          />
        ))}
      </ol>
    </div>
  );
}
