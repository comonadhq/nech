"use client";

import type {
  AgentReportDto,
  ListAgentReportsResponseDto,
} from "@nech/contracts";
import {
  Badge,
  Button,
  ParticipantAvatar,
  useShortcut,
  type BadgeProps,
} from "@nech/ui";
import * as React from "react";
import {
  needsViewer,
  REPORT_GROUPS,
  STAGE_LABELS,
  type HomeRow,
  type HomeSection,
} from "../../lib/agent-reports-model";
import { describeItem } from "../../lib/waiting-item-view";
import { formatLastContact } from "../../lib/people-directory-model";
import { formatSenderName } from "../../lib/sender-person";
import { formatUtcDateTime } from "../../lib/shared";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { statusTagTone } from "../rich-message/rich-inline";
import { formatReportConversation } from "./report-conversation";

function rowButtons(list: HTMLElement | null): readonly HTMLElement[] {
  return [...(list?.querySelectorAll<HTMLElement>("[data-report-row]") ?? [])];
}

interface RowView {
  readonly title: string;
  readonly badge: {
    readonly text: string;
    readonly tone: BadgeProps["tone"];
  };
  readonly party: {
    readonly participantId: string;
    readonly displayName: string;
    readonly kind: "human" | AgentReportDto["ai"]["kind"];
    readonly primaryProvider: string | null;
    readonly ownerDisplayName: string | null;
  };
  readonly conversation: AgentReportDto["conversation"];
  readonly next: string | null;
}

function viewRow(row: HomeRow, nowMs: number): RowView {
  if (row.kind === "task") {
    const { report } = row;
    return {
      title: report.title,
      badge: {
        text: STAGE_LABELS[report.stage],
        tone: statusTagTone(report.stage),
      },
      party: report.ai,
      conversation: report.conversation,
      next: report.nextAction === report.title ? null : report.nextAction,
    };
  }
  const { title, from, conversation } = row.item;
  const { kindWord, next } = describeItem(row.item, nowMs);
  return {
    title,
    badge: { text: kindWord, tone: "warning" },
    party: from,
    conversation,
    next,
  };
}

function ReportRow({
  row,
  view,
  nowMs,
  isInNeedsYou,
  hasUnknownResult,
  isSelected,
  onOpen,
}: {
  readonly row: HomeRow;
  readonly isInNeedsYou: boolean;
  readonly view: WorkspaceShellView;
  readonly nowMs: number;
  readonly hasUnknownResult: boolean;
  readonly isSelected: boolean;
  readonly onOpen: () => void;
}): React.JSX.Element {
  const { title, badge, party, conversation, next } = viewRow(row, nowMs);
  const wasDone = isInNeedsYou && !needsViewer(row);
  return (
    <li>
      <Button
        variant="ghost"
        data-report-row={row.id}
        data-row-kind={row.kind === "task" ? "task" : row.item.kind}
        data-testid="report-row"
        aria-current={isSelected ? "true" : undefined}
        className={`h-auto w-full items-start justify-start gap-3 whitespace-normal px-3 py-2.5 text-left font-normal ${isSelected ? "bg-accent-subtle" : ""}`}
        onClick={onOpen}
      >
        <ParticipantAvatar
          displayName={party.displayName}
          participantId={party.participantId}
          senderKind={party.kind}
          primaryProvider={party.primaryProvider}
          size="sm"
          className="mt-0.5"
        />
        <span className="min-w-0 flex-1 space-y-1">
          <span className="flex items-start justify-between gap-3">
            <span className="line-clamp-2 min-w-0 font-semibold text-ink [overflow-wrap:anywhere]">
              {title}
            </span>
            <time
              dateTime={row.newestAt}
              title={`${formatUtcDateTime(row.newestAt)} UTC`}
              className="shrink-0 pt-0.5 text-xs text-ink-secondary"
            >
              {nowMs - Date.parse(row.newestAt) < 60_000
                ? "now"
                : formatLastContact(row.newestAt, nowMs)}
            </time>
          </span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-secondary">
            <Badge tone={badge.tone}>{badge.text}</Badge>
            <span className="[overflow-wrap:anywhere]">
              {formatSenderName({
                senderDisplayName: party.displayName,
                senderKind: party.kind,
                senderOwnerDisplayName: party.ownerDisplayName,
              })}
            </span>
            <span className="[overflow-wrap:anywhere]">
              {formatReportConversation(conversation, view)}
            </span>
          </span>
          {hasUnknownResult ? (
            <span className="block text-xs font-medium text-warning">
              The result is unknown. Open it, and send again.
            </span>
          ) : wasDone ? (
            <span className="block text-xs text-ink-secondary">
              No longer needs you
            </span>
          ) : next === null ? null : (
            <span
              data-testid="report-next"
              className={`line-clamp-2 block text-xs text-ink-secondary [overflow-wrap:anywhere] ${row.kind === "item" ? "lg:line-clamp-1" : ""}`}
            >
              {next}
            </span>
          )}
        </span>
      </Button>
    </li>
  );
}

export function ReportList({
  sections,
  counts,
  hasFilter,
  view,
  nowMs,
  unknownResults,
  mayUseKeys,
  activeId,
  onOpen,
}: {
  readonly sections: readonly HomeSection[];
  readonly counts: ListAgentReportsResponseDto["counts"];
  readonly hasFilter: boolean;
  readonly view: WorkspaceShellView;
  readonly nowMs: number;
  readonly unknownResults: ReadonlySet<string>;
  readonly mayUseKeys: () => boolean;
  readonly activeId: string | null;
  readonly onOpen: (row: HomeRow) => void;
}): React.JSX.Element {
  const listRef = React.useRef<HTMLDivElement>(null);
  const headingPrefix = React.useId();

  function moveFocus(step: 1 | -1) {
    const rows = rowButtons(listRef.current);
    const focused = rows.findIndex((row) => row === document.activeElement);
    const current =
      focused === -1
        ? rows.findIndex((row) => row.dataset.reportRow === activeId)
        : focused;
    const target =
      focused === -1 && step === 1 && document.activeElement === document.body
        ? Math.max(0, current)
        : Math.min(rows.length - 1, Math.max(0, current + step));
    rows[target]?.focus();
  }
  const options = { repeat: true, when: mayUseKeys };
  useShortcut("j", () => moveFocus(1), options);
  useShortcut("k", () => moveFocus(-1), options);

  return (
    <div ref={listRef} className="space-y-4">
      {REPORT_GROUPS.map(({ id, title }) => {
        const rows =
          sections.find((section) => section.group === id)?.rows ?? [];
        if (rows.length === 0)
          return hasFilter || id !== "needs_you" ? null : (
            <p
              key={id}
              data-testid={`report-group-${id}`}
              className="px-5 text-sm text-ink-secondary"
            >
              Nothing needs you now.
            </p>
          );
        const headingId = `${headingPrefix}-${id}`;
        return (
          <section
            key={id}
            aria-labelledby={headingId}
            data-testid={`report-group-${id}`}
            className="rounded-xl border border-edge bg-surface p-2"
          >
            <h2
              id={headingId}
              className="flex items-center gap-2 px-3 py-1.5 text-sm font-semibold text-ink"
            >
              {title}{" "}
              <span className="font-normal text-ink-secondary">
                {counts[id]}
              </span>
            </h2>
            <ul className="divide-y divide-edge">
              {rows.map((row) => (
                <ReportRow
                  key={row.id}
                  row={row}
                  view={view}
                  nowMs={nowMs}
                  isInNeedsYou={id === "needs_you"}
                  hasUnknownResult={unknownResults.has(row.id)}
                  isSelected={row.id === activeId}
                  onOpen={() => onOpen(row)}
                />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
