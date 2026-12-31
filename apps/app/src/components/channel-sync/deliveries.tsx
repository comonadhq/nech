"use client";
import { Alert, AlertDescription, Badge, Button, announce } from "@nech/ui";
import {
  useInfiniteQuery,
  useIsMutating,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";
import {
  deliveryHistory,
  deliveryStates,
  hasOutbound,
  nextDeliveryOffset,
  parseDeliveryList,
  providers,
  waitingLabel,
  type Delivery,
  type Destination,
} from "../../lib/channel-sync";
import { formatSenderName } from "../../lib/sender-person";
import { parseListMessageRevisionsResponse } from "../../lib/workspace-shell-model";
import { readSync, saveSync, ReadError, type Sync } from "./sync-context";

function DeliveryRow({
  sync,
  item,
  destination,
  history,
}: {
  sync: Sync;
  item: Delivery;
  destination: Destination;
  history: boolean;
}) {
  const waiting = item.status === "awaiting_approval";
  const message = sync.view.messages.find((m) => m.id === item.messageId);
  const person = sync.view.participants.find(
    (p) => p.participantId === item.senderParticipantId,
  );
  const preview = useQuery({
    queryKey: ["sync-preview", ...sync.key, item.messageId],
    enabled: waiting && !message,
    queryFn: ({ signal }) =>
      readSync(
        "/api/workspaces/" +
          encodeURIComponent(sync.view.workspace.slug) +
          "/messages/revisions?conversationId=" +
          item.conversationId +
          "&messageId=" +
          item.messageId,
        signal,
        parseListMessageRevisionsResponse,
      ),
    gcTime: 0,
    retry: false,
  });
  const blocks = message ? message.blocks : preview.data?.currentBlocks;
  const text = blocks
    ?.flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("\n");
  const shareable =
    hasOutbound([destination]) &&
    !!text &&
    (message
      ? message.status === "live" && message.revisionCount === 0
      : preview.data?.revisionCount === 0);
  const mutationKey = [...sync.key, "decision", item.id];
  const busy = useIsMutating({ mutationKey }) > 0;
  const decision = useMutation({
    mutationKey,
    mutationFn: (action: "approve" | "reject") =>
      saveSync(sync.base + "/deliveries/" + item.id + "/" + action, {}),
    onSuccess: (_, action) =>
      announce(
        action === "approve" ? "Approved for sharing." : "Kept in Nech.",
      ),
    onSettled: sync.refresh,
  });
  return (
    <li className="min-w-0 space-y-2 rounded-lg border border-edge bg-surface p-3 text-sm [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <strong className="font-medium">
          {providers[destination.provider]} · {destination.displayName} (
          {destination.targetRef})
        </strong>
        {history ? <Badge>{deliveryStates[item.status]}</Badge> : null}
      </div>
      <p className="text-xs text-ink-secondary">
        {message
          ? formatSenderName(message)
          : (person?.displayName ?? "Sender not available")}
      </p>
      {text ? (
        <p className="whitespace-pre-wrap">{text}</p>
      ) : waiting ? (
        <p>
          {preview.isFetching
            ? "Checking message…"
            : "Message text unavailable."}
        </p>
      ) : null}
      {waiting ? (
        <div className="flex flex-wrap gap-2">
          {shareable ? (
            <Button
              type="button"
              size="sm"
              className="touch:min-h-11"
              variant="primary"
              disabled={busy}
              onClick={() => decision.mutate("approve")}
            >
              Approve &amp; share
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            className="touch:min-h-11"
            variant="secondary"
            disabled={busy}
            onClick={() => decision.mutate("reject")}
          >
            Keep in Nech only
          </Button>
        </div>
      ) : null}
      {decision.isError ? (
        <Alert tone="danger">
          <AlertDescription>
            Nech could not save your decision. Check the message and try again.
          </AlertDescription>
        </Alert>
      ) : null}
    </li>
  );
}

export function Deliveries({
  sync,
  history = false,
}: {
  sync: Sync;
  history?: boolean;
}) {
  const client = useQueryClient();
  const { lastSequence, conversationId } = sync.channel;
  const { id: workspaceId } = sync.view.workspace;
  const participant = sync.view.viewer.participantId;
  useEffect(() => {
    void client.invalidateQueries({
      queryKey: [
        "channel-sync",
        workspaceId,
        participant,
        conversationId,
        "deliveries",
      ],
    });
  }, [client, workspaceId, participant, conversationId, lastSequence]);
  if (!history) return <WaitingDeliveries sync={sync} />;
  return (
    <div className="mb-1 min-h-0 min-w-0 space-y-3 overflow-y-auto">
      {sync.destinations.length ? (
        sync.destinations.map((destination) => (
          <DestinationHistory
            key={destination.id}
            sync={sync}
            destination={destination}
          />
        ))
      ) : (
        <p className="text-sm text-ink-secondary">No deliveries to show.</p>
      )}
    </div>
  );
}

function DestinationHistory({
  sync,
  destination,
}: {
  sync: Sync;
  destination: Destination;
}) {
  const query = useInfiniteQuery({
    queryKey: [...sync.key, "deliveries", destination.id, "history"],
    initialPageParam: 0,
    queryFn: ({ signal, pageParam }) =>
      readSync(
        sync.base +
          "/deliveries?syncId=" +
          destination.id +
          "&offset=" +
          pageParam,
        signal,
        parseDeliveryList,
      ),
    getNextPageParam: (page, _, offset) =>
      nextDeliveryOffset(offset, page.items.length),
    refetchInterval: 30000,
    gcTime: 0,
  });
  const items = deliveryHistory(query.data?.pages ?? [], destination);
  const loadOlder = () => void query.fetchNextPage();
  const target =
    sync.destinations.length > 1 ? (
      <span className="sr-only">
        {" "}
        for {destination.displayName} ({destination.targetRef})
      </span>
    ) : null;
  return (
    <div className="space-y-2">
      {query.isError && !query.isFetchNextPageError ? (
        <ReadError retry={() => void query.refetch()} />
      ) : null}
      {items.length ? (
        <ul className="space-y-2">
          {items.map((item) => (
            <DeliveryRow
              key={item.id}
              sync={sync}
              item={item}
              destination={destination}
              history
            />
          ))}
        </ul>
      ) : !query.isError ? (
        <p className="text-sm text-ink-secondary [overflow-wrap:anywhere]">
          {sync.destinations.length > 1 ? destination.displayName + ": " : ""}
          {query.isPending ? "Checking deliveries…" : "No deliveries to show."}
        </p>
      ) : null}
      {query.isFetchNextPageError ? (
        <Alert tone="danger">
          <AlertDescription>
            Nech could not load older deliveries.{" "}
            <Button type="button" size="sm" variant="ghost" onClick={loadOlder}>
              Try again{target}
            </Button>
          </AlertDescription>
        </Alert>
      ) : query.hasNextPage ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={query.isFetching}
          onClick={loadOlder}
        >
          {query.isFetchingNextPage
            ? "Loading older deliveries…"
            : "Load older deliveries"}
          {target}
        </Button>
      ) : null}
    </div>
  );
}

function WaitingDeliveries({ sync }: { sync: Sync }) {
  const [expanded, setExpanded] = useState(false);
  const { conversationId } = sync.channel;
  const results = useQueries({
    queries: sync.destinations.map(({ id }) => ({
      queryKey: [...sync.key, "deliveries", id, "awaiting_approval"],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        readSync(
          sync.base + "/deliveries?syncId=" + id + "&status=awaiting_approval",
          signal,
          parseDeliveryList,
        ),
      refetchInterval: 30000,
    })),
  });
  const rows = results.flatMap((result, i) => {
    const destination = sync.destinations[i];
    if (!destination) return [];
    return (result.data?.items ?? [])
      .filter(
        (item) =>
          item.syncId === destination.id &&
          item.conversationId === conversationId &&
          item.status === "awaiting_approval",
      )
      .map((item) => ({ item, destination }));
  });
  const failed = results.some((r) => r.isError);
  if (!rows.length && !failed) return null;
  return (
    <div className="mb-1 min-h-0 min-w-0 overflow-y-auto">
      {failed ? <ReadError retry={() => void sync.refresh()} /> : null}
      {rows.length ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {waitingLabel(rows.length)}
          <ChevronDown
            aria-hidden="true"
            className={expanded ? "size-4 rotate-180" : "size-4"}
          />
        </Button>
      ) : null}
      {expanded ? (
        <ul className="max-h-[32dvh] space-y-2 overflow-y-auto">
          {rows.map(({ item, destination }) => (
            <DeliveryRow
              key={item.id}
              sync={sync}
              item={item}
              destination={destination}
              history={false}
            />
          ))}
        </ul>
      ) : null}
    </div>
  );
}
