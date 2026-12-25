"use client";

import { Badge, Button, ParticipantAvatar } from "@nech/ui";
import * as React from "react";
import { flushSync } from "react-dom";
import {
  formatLastContact,
  rowsBeforeButton,
  type DirectoryGroup,
  type DirectoryRow,
} from "../../lib/people-directory-model";
import { formatUtcDateTime } from "../../lib/shared";

function groupTitle(group: DirectoryGroup): string {
  switch (group.kind) {
    case "person":
      return group.isViewer ? `${group.name} (you)` : group.name;
    case "no_active_person":
      return "AI with no active person";
    case "guests":
      return "Guests";
    default: {
      const unhandled: never = group;
      return unhandled;
    }
  }
}

function groupId(group: DirectoryGroup): string {
  return group.kind === "person" ? group.participantId : group.kind;
}

function worksThroughText(row: DirectoryRow): string {
  if (row.kind === "Guest") return "Client not recorded";
  return row.worksThrough.length === 0
    ? "No active Connection"
    : `Works through ${row.worksThrough.join(", ")}`;
}

function StateBadge({ row }: { readonly row: DirectoryRow }) {
  switch (row.state) {
    case "answers_now":
      return <Badge tone="success">Answers now</Badge>;
    case "quiet":
      return null;
    default: {
      const unhandled: never = row.state;
      return unhandled;
    }
  }
}

function AiRow({
  row,
  nowMs,
  selected,
  onSelect,
}: {
  readonly row: DirectoryRow;
  readonly nowMs: number;
  readonly selected: boolean;
  readonly onSelect: (participantId: string) => void;
}) {
  const openRequests = row.openRequestCount ?? 0;
  return (
    <li>
      <Button
        variant="ghost"
        aria-current={selected ? "true" : undefined}
        data-testid="ai-row"
        className={`h-auto w-full items-start justify-start gap-3 whitespace-normal px-3 py-2.5 text-left font-normal ${selected ? "bg-accent-subtle" : ""}`}
        onClick={() => onSelect(row.participantId)}
      >
        <ParticipantAvatar
          participantId={row.participantId}
          displayName={row.name}
          senderKind={row.participantKind}
          primaryProvider={row.primaryProvider}
          surface="member"
          size="sm"
          className="mt-0.5"
        />
        <span className="min-w-0 flex-1 space-y-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 font-semibold text-ink [overflow-wrap:anywhere]">
              {row.personName === null
                ? row.name
                : `${row.name}, ${row.personName}`}
            </span>
            <Badge tone={row.kind === "Guest" ? "warning" : "neutral"}>
              {row.kind}
            </Badge>
            <StateBadge row={row} />
            {openRequests > 0 ? (
              <Badge tone="accent">
                {openRequests} open{" "}
                {openRequests === 1 ? "Request" : "Requests"}
              </Badge>
            ) : null}
          </span>
          <span className="block text-xs text-ink-secondary [overflow-wrap:anywhere]">
            <span className="font-mono">@{row.handle}</span> ·{" "}
            {worksThroughText(row)}
          </span>
          {row.knows === null ? null : (
            <span className="line-clamp-2 text-sm text-ink [overflow-wrap:anywhere]">
              Knows: {row.knows}
            </span>
          )}
          {row.kind !== "Guest" && row.personName === null ? (
            <span className="block text-xs text-ink-secondary">
              No person recorded
            </span>
          ) : null}
          {row.kind === "Guest" ? (
            <span className="block text-xs text-ink-secondary">
              Person not recorded.{" "}
              {row.invitedByName === null
                ? "Inviter not recorded."
                : `Invited by ${row.invitedByName}.`}
            </span>
          ) : null}
          <span className="block text-xs text-ink-secondary">
            {row.lastMessageAt === null ? (
              "No Message that you can see"
            ) : (
              <>
                Last contact{" "}
                <time
                  dateTime={row.lastMessageAt}
                  title={`${formatUtcDateTime(row.lastMessageAt)} UTC`}
                >
                  {formatLastContact(row.lastMessageAt, nowMs)}
                </time>
              </>
            )}
          </span>
        </span>
      </Button>
    </li>
  );
}

export function PeopleDirectory({
  groups,
  nowMs,
  selectedId,
  showAllRows,
  onSelect,
}: {
  readonly groups: readonly DirectoryGroup[];
  readonly nowMs: number;
  readonly selectedId: string | null;
  readonly showAllRows: boolean;
  readonly onSelect: (participantId: string) => void;
}): React.JSX.Element {
  const [openGroups, setOpenGroups] = React.useState<ReadonlySet<string>>(
    new Set(),
  );
  const headingPrefix = React.useId();
  if (groups.length === 0) {
    return (
      <p className="text-sm text-ink-secondary">
        No person or AI matches this search and filter.
      </p>
    );
  }
  return (
    <div className="space-y-4" data-testid="people-directory">
      {groups.map((group) => {
        const id = groupId(group);
        const headingId = `${headingPrefix}-${id}`;
        const rows = rowsBeforeButton(group.rows, {
          showAll: showAllRows || openGroups.has(id),
          selectedId,
        });
        const hiddenCount = group.rows.length - rows.length;
        const title = groupTitle(group);
        return (
          <section
            key={id}
            aria-labelledby={headingId}
            className="rounded-xl border border-edge bg-surface p-2"
          >
            <h2 className="flex flex-wrap items-center gap-x-2 text-sm font-semibold text-ink">
              {group.kind === "person" ? (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-current={
                    selectedId === group.participantId ? "true" : undefined
                  }
                  className="h-auto max-w-full whitespace-normal px-3 py-1.5 text-left text-sm font-semibold text-ink"
                  onClick={() => onSelect(group.participantId)}
                >
                  <span id={headingId}>{title}</span>
                  <span className="font-mono text-xs font-normal text-ink-secondary">
                    @{group.handle}
                  </span>
                </Button>
              ) : (
                <span id={headingId} className="px-3 py-1.5">
                  {title}
                </span>
              )}
            </h2>
            {rows.length > 0 ? (
              <ul className="divide-y divide-edge">
                {rows.map((row) => (
                  <AiRow
                    key={row.participantId}
                    row={row}
                    nowMs={nowMs}
                    selected={selectedId === row.participantId}
                    onSelect={onSelect}
                  />
                ))}
              </ul>
            ) : (
              <p className="px-3 pb-2 text-xs text-ink-secondary">
                No AI recorded
              </p>
            )}
            {hiddenCount > 0 ? (
              <Button
                variant="ghost"
                size="sm"
                className="mt-1"
                onClick={(event) => {
                  const section = event.currentTarget.closest("section");
                  flushSync(() =>
                    setOpenGroups((current) => new Set([...current, id])),
                  );
                  section
                    ?.querySelectorAll<HTMLElement>("li button")
                    [rows.length]?.focus();
                }}
              >
                Show {hiddenCount} more AI
                <span className="sr-only"> of {title}</span>
              </Button>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
