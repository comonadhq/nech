"use client";

import type {
  AgentReportDto,
  ListAgentReportsResponseDto,
} from "@nech/contracts";
import { Badge, Button, ParticipantAvatar, useShortcut } from "@nech/ui";
import * as React from "react";
import {
  REPORT_GROUPS,
  STAGE_LABELS,
  type ReportSection,
} from "../../lib/agent-reports-model";
import { formatLastContact } from "../../lib/people-directory-model";
import { formatSenderName } from "../../lib/sender-person";
import { formatUtcDateTime } from "../../lib/shared";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { statusTagTone } from "../rich-message/rich-inline";
import { formatReportConversation } from "./report-conversation";

function rowButtons(list: HTMLElement | null): readonly HTMLElement[] {
  return [...(list?.querySelectorAll<HTMLElement>("[data-report-row]") ?? [])];
}

function ReportRow({
  report,
  view,
  observedAtMs,
  isSelected,
  onOpen,
}: {
  readonly report: AgentReportDto;
  readonly view: WorkspaceShellView;
  readonly observedAtMs: number;
  readonly isSelected: boolean;
  readonly onOpen: () => void;
}): React.JSX.Element {
  return (
    <li>
      <Button
        variant="ghost"
        data-report-row={report.rootMessageId}
        data-testid="report-row"
        aria-current={isSelected ? "true" : undefined}
        className={`h-auto w-full items-start justify-start gap-3 whitespace-normal px-3 py-2.5 text-left font-normal ${isSelected ? "bg-accent-subtle" : ""}`}
        onClick={onOpen}
      >
        <ParticipantAvatar
          displayName={report.ai.displayName}
          participantId={report.ai.participantId}
          senderKind={report.ai.kind}
          primaryProvider={report.ai.primaryProvider}
          size="sm"
          className="mt-0.5"
        />
        <span className="min-w-0 flex-1 space-y-1">
          <span className="flex items-start justify-between gap-3">
            <span className="line-clamp-2 min-w-0 font-semibold text-ink [overflow-wrap:anywhere]">
              {report.title}
            </span>
            <time
              dateTime={report.newestAt}
              title={`${formatUtcDateTime(report.newestAt)} UTC`}
              className="shrink-0 pt-0.5 text-xs text-ink-secondary"
            >
              {formatLastContact(report.newestAt, observedAtMs)}
            </time>
          </span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-secondary">
            <Badge tone={statusTagTone(report.stage)}>
              {STAGE_LABELS[report.stage]}
            </Badge>
            <span className="[overflow-wrap:anywhere]">
              {formatSenderName({
                senderDisplayName: report.ai.displayName,
                senderKind: report.ai.kind,
                senderOwnerDisplayName: report.ai.ownerDisplayName,
              })}
            </span>
            <span className="[overflow-wrap:anywhere]">
              {formatReportConversation(report.conversation, view)}
            </span>
          </span>
          {report.nextAction === report.title ? null : (
            <span
              data-testid="report-next"
              className="line-clamp-2 block text-xs text-ink-secondary [overflow-wrap:anywhere]"
            >
              {report.nextAction}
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
  view,
  observedAtMs,
  activeId,
  onOpen,
}: {
  readonly sections: readonly ReportSection[];
  readonly counts: ListAgentReportsResponseDto["counts"];
  readonly view: WorkspaceShellView;
  readonly observedAtMs: number;
  readonly activeId: string | null;
  readonly onOpen: (report: AgentReportDto) => void;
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
  useShortcut("j", () => moveFocus(1), { repeat: true });
  useShortcut("k", () => moveFocus(-1), { repeat: true });

  return (
    <div ref={listRef} className="space-y-4">
      {REPORT_GROUPS.map(({ id, title }) => {
        const rows =
          sections.find((section) => section.group === id)?.rows ?? [];
        if (rows.length === 0 && id !== "needs_you") return null;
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
            {rows.length === 0 ? (
              <p className="px-3 pb-2 text-sm text-ink-secondary">
                No task needs you. A task shows here when its newest Message
                mentions you, asks a question or says that it is blocked.
              </p>
            ) : (
              <ul className="divide-y divide-edge">
                {rows.map((report) => (
                  <ReportRow
                    key={report.rootMessageId}
                    report={report}
                    view={view}
                    observedAtMs={observedAtMs}
                    isSelected={report.rootMessageId === activeId}
                    onOpen={() => onOpen(report)}
                  />
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
