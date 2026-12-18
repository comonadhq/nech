"use client";
import { useEffect, useRef, useState } from "react";
import { Alert, Button, Input, Label } from "@nech/ui";
import type {
  GetAuditEventResponseDto,
  ListAuditEventsResponseDto,
} from "@nech/contracts/schemas";
import {
  complianceRequest,
  detailFields,
  parseAuditEvent,
  parseAuditPage,
} from "../lib/compliance-model";
import { createLatestRequestGuard } from "../lib/list-sync";

export function ChannelAuditPanel({
  workspaceSlug,
  conversationId,
  initialQuery = "",
}: {
  workspaceSlug: string;
  conversationId?: string;
  initialQuery?: string;
}) {
  const fields = [
    "eventType",
    "entityType",
    "entityId",
    "actorParticipantId",
    "conversationId",
    "from",
    "to",
  ];
  const [filters, setFilters] = useState(
    () => new URLSearchParams(initialQuery),
  );
  const [loaded, setPage] = useState<
    ListAuditEventsResponseDto & { filterKey: string }
  >();
  const [detail, setDetail] = useState<GetAuditEventResponseDto>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [guard] = useState(createLatestRequestGuard);
  const [detailGuard] = useState(createLatestRequestGuard);
  const base =
    "/api/workspaces/" +
    encodeURIComponent(workspaceSlug) +
    "/compliance/audit";
  const query = new URLSearchParams(filters);
  if (conversationId) query.set("conversationId", conversationId);
  query.set("limit", "20");
  const key = base + "?" + query;
  const page = loaded?.filterKey === key ? loaded : undefined;
  const liveKey = useRef(key);
  liveKey.current = key;
  async function load(url: string, append: boolean) {
    const request = guard.begin();
    setBusy(true);
    setError("");
    try {
      const data = await complianceRequest(url, parseAuditPage, {
        signal: request.signal,
      });
      if (request.isLatest() && liveKey.current === key)
        setPage((prior) => ({
          ...data,
          filterKey: key,
          events:
            append && prior?.filterKey === key
              ? [...(prior?.events ?? []), ...data.events]
              : data.events,
        }));
    } catch (err) {
      if (request.isLatest())
        setError(err instanceof Error ? err.message : "Audit unavailable");
    } finally {
      if (request.isLatest()) setBusy(false);
    }
  }
  useEffect(() => {
    setPage(undefined);
    setDetail(undefined);
    void load(key, false);
    return () => {
      guard.cancel();
      detailGuard.cancel();
    };
  }, [key, guard, detailGuard]);
  async function open(id: string) {
    const request = detailGuard.begin();
    setDetail(undefined);
    try {
      const row = await complianceRequest(base + "/" + id, parseAuditEvent, {
        signal: request.signal,
      });
      if (request.isLatest() && key === liveKey.current) setDetail(row);
    } catch (err) {
      if (request.isLatest())
        setError(err instanceof Error ? err.message : "Event unavailable");
    }
  }
  return (
    <section className="space-y-4 p-4" aria-label="Audit events">
      {!conversationId && (
        <div className="grid gap-3 sm:grid-cols-2">
          {fields.map((field) => (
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
      )}
      {error && <Alert tone="danger">{error}</Alert>}
      {page?.events.map((row) => (
        <div key={row.auditEventId}>
          <Button
            variant="secondary"
            onClick={() => void open(row.auditEventId)}
          >
            {row.eventType} · {row.occurredAt}
          </Button>
        </div>
      ))}
      {page?.events.length === 0 && <p>No audit events match.</p>}
      {page?.nextCursor && (
        <Button
          disabled={busy}
          onClick={() => {
            const cursor = page.nextCursor;
            if (cursor) {
              query.set("afterId", cursor.id);
              query.set("afterOccurredAt", cursor.occurredAt);
              void load(base + "?" + query, true);
            }
          }}
        >
          Load more
        </Button>
      )}
      {detail && (
        <dl>
          {detailFields(detail).map((item) => (
            <div key={item.key}>
              <dt>{item.key}</dt>
              <dd>{item.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
