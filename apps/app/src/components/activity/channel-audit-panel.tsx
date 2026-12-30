"use client";

import type {
  GetAuditEventResponseDto,
  ListAuditEventsResponseDto,
} from "@nech/contracts/schemas";
import { Alert, Button, Input, Label } from "@nech/ui";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { detailFields } from "../../lib/compliance-model";
import { useOptionalQueryClient, useOptionalWorkspaceId } from "../providers";
import { fetchAuditEventDetail, fetchAuditEventsPage } from "./activity-api";

const AUDIT_FILTER_FIELDS = [
  "eventType",
  "entityType",
  "entityId",
  "actorParticipantId",
  "conversationId",
  "from",
  "to",
] as const;

type AuditCursor = { readonly id: string; readonly occurredAt: string };

export function useAuditFilters(initialQuery: string) {
  const [filters, setFilters] = useState(
    () => new URLSearchParams(initialQuery),
  );
  return {
    filters,
    controls: {
      count: AUDIT_FILTER_FIELDS.filter((field) => filters.has(field)).length,
      clear: () => setFilters(new URLSearchParams()),
      fields: (
        <div className="grid gap-3 sm:grid-cols-2">
          {AUDIT_FILTER_FIELDS.map((field) => (
            <Label key={field}>
              {field}
              <Input
                value={filters.get(field) ?? ""}
                onChange={(e) => {
                  const next = new URLSearchParams(filters);
                  if (e.target.value) next.set(field, e.target.value);
                  else next.delete(field);
                  setFilters(next);
                }}
              />
            </Label>
          ))}
        </div>
      ),
    },
  };
}

export function ChannelAuditPanel({
  workspaceSlug,
  conversationId,
  filters,
}: {
  readonly workspaceSlug: string;
  readonly conversationId?: string;
  readonly filters?: URLSearchParams;
}) {
  const queryClient = useOptionalQueryClient();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);

  const query = new URLSearchParams(filters);
  if (conversationId) query.set("conversationId", conversationId);
  query.set("limit", "20");
  const queryString = query.toString();

  useEffect(() => {
    setSelectedEventId(null);
  }, [workspaceSlug, queryString]);

  const auditQuery = useInfiniteQuery<
    ListAuditEventsResponseDto,
    Error,
    { readonly pages: readonly ListAuditEventsResponseDto[] },
    readonly [string, string, string],
    AuditCursor | undefined
  >(
    {
      queryKey: ["compliance-audit", workspaceScope, queryString],
      gcTime: 0,
      initialPageParam: undefined,
      queryFn: ({ pageParam, signal }) =>
        fetchAuditEventsPage(workspaceSlug, queryString, pageParam, signal),
      getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    },
    queryClient,
  );

  const detailQuery = useQuery<GetAuditEventResponseDto, Error>(
    {
      queryKey: ["compliance-audit-detail", workspaceScope, selectedEventId],
      enabled: selectedEventId !== null,
      gcTime: 0,
      queryFn: ({ signal }) => {
        if (selectedEventId === null) {
          return Promise.reject(new Error("Event unavailable"));
        }
        return fetchAuditEventDetail(workspaceSlug, selectedEventId, signal);
      },
    },
    queryClient,
  );

  const pages =
    auditQuery.isError && !auditQuery.isFetchNextPageError
      ? undefined
      : auditQuery.data?.pages;
  const events = pages?.flatMap((page) => page.events);
  const detail =
    selectedEventId !== null && !detailQuery.isError
      ? detailQuery.data
      : undefined;
  const error = auditQuery.isError
    ? auditQuery.error.message
    : detailQuery.isError
      ? detailQuery.error.message
      : "";
  const busy = auditQuery.isPending || auditQuery.isFetchingNextPage;

  return (
    <section className="space-y-4 md:p-4" aria-label="Audit events">
      {error && (
        <div className="space-y-2">
          <Alert tone="danger">{error}</Alert>
          {auditQuery.isError && !auditQuery.isFetchNextPageError && (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => void auditQuery.refetch()}
            >
              Retry
            </Button>
          )}
        </div>
      )}
      {events?.map((row) => (
        <div key={row.auditEventId}>
          <Button
            variant="secondary"
            className="h-auto max-w-full justify-start whitespace-normal break-words text-left"
            onClick={() => setSelectedEventId(row.auditEventId)}
          >
            {row.eventType} · {row.occurredAt}
          </Button>
        </div>
      ))}
      {events !== undefined && events.length === 0 && (
        <p>No audit events match.</p>
      )}
      {pages !== undefined && auditQuery.hasNextPage && (
        <Button disabled={busy} onClick={() => void auditQuery.fetchNextPage()}>
          Load more
        </Button>
      )}
      {detail && (
        <dl>
          {detailFields(detail).map((item) => (
            <div key={item.key}>
              <dt>{item.key}</dt>
              <dd className="break-all">{item.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
