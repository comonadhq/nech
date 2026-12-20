"use client";

import type { GetHandoffResponseDto } from "@nech/contracts";
import { Badge, Button } from "@nech/ui";
import { Download } from "lucide-react";
import * as React from "react";
import {
  formatByteSize,
  isHandoffTerminal,
  memoryStatusTone,
} from "../../lib/m4-client-model";
import { formatUtcDateTime } from "../../lib/shared";
import { memoryLiveStatusLabel } from "./handoffs-model";
import { HandoffTransitionsPanel } from "./handoff-transitions-panel";

interface HandoffOverviewTabProps {
  readonly workspaceSlug: string;
  readonly viewerParticipantId: string;
  readonly canManageWorkspace: boolean;
  readonly activeDetail: GetHandoffResponseDto;
  readonly busyAction: boolean;
  readonly transitionNote: string;
  readonly resultSummary: string;
  readonly onTransitionNoteChange: (value: string) => void;
  readonly onResultSummaryChange: (value: string) => void;
  readonly onTransition: (
    handoffId: string,
    action: string,
    extra?: Readonly<Record<string, unknown>>,
  ) => void;
}

export function HandoffOverviewTab({
  workspaceSlug,
  viewerParticipantId,
  canManageWorkspace,
  activeDetail,
  busyAction,
  transitionNote,
  resultSummary,
  onTransitionNoteChange,
  onResultSummaryChange,
  onTransition,
}: HandoffOverviewTabProps): React.JSX.Element {
  const ho = activeDetail.handoff;
  const isSender = ho.senderParticipantId === viewerParticipantId;
  const isRecipient = ho.recipientParticipantId === viewerParticipantId;
  const hoTerminal = isHandoffTerminal(ho.status);
  const pinnedMemories = activeDetail.manifest.memories ?? [];

  return (
    <div className="mt-4 space-y-4">
      <dl className="space-y-2 rounded-lg border border-edge bg-surface-subtle p-3 text-sm">
        <div>
          <dt className="text-xs font-semibold uppercase text-ink-muted">
            Objective
          </dt>
          <dd className="mt-0.5 whitespace-pre-wrap text-ink">
            {ho.objective}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-semibold uppercase text-ink-muted">
            Summary
          </dt>
          <dd className="mt-0.5 whitespace-pre-wrap text-ink">{ho.summary}</dd>
        </div>
        <div>
          <dt className="text-xs font-semibold uppercase text-ink-muted">
            Expected result
          </dt>
          <dd className="mt-0.5 whitespace-pre-wrap text-ink">
            {ho.expectedResult}
          </dd>
        </div>
        {ho.resultSummary !== null ? (
          <div>
            <dt className="text-xs font-semibold uppercase text-ink-muted">
              Returned result
            </dt>
            <dd className="mt-0.5 whitespace-pre-wrap text-ink">
              {ho.resultSummary}
            </dd>
          </div>
        ) : null}
      </dl>

      <div className="space-y-2">
        <h2 className="text-sm font-semibold text-ink">
          Evidence items ({activeDetail.items.length})
        </h2>
        {activeDetail.items.length === 0 ? (
          <p className="text-xs text-ink-muted">No bundled evidence items.</p>
        ) : (
          <ol className="space-y-2">
            {activeDetail.items.map((item) =>
              item.redacted ? (
                <li
                  key={item.itemId}
                  data-testid="redacted-evidence-item"
                  data-redaction-reason={item.reason}
                  className="rounded-lg border border-edge bg-surface-subtle p-3 text-xs"
                >
                  <Badge tone="warning">Redacted · {item.reason}</Badge>
                  <p className="mt-1 text-ink-muted">
                    Item #{item.position + 1} ({item.itemKind}) is hidden under
                    live visibility rules.
                  </p>
                </li>
              ) : item.itemKind === "message" ? (
                <li
                  key={item.itemId}
                  data-testid="evidence-message-item"
                  className="rounded-lg border border-edge p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-ink-muted">
                    <span>
                      Message #{item.sequence} by {item.senderDisplayName}
                    </span>
                    <span>{formatUtcDateTime(item.postedAt)} UTC</span>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap break-words text-ink">
                    {item.blocks
                      .filter((b) => b.type === "text")
                      .map((b) => b.text)
                      .join("\n")}
                  </p>
                </li>
              ) : (
                <li
                  key={item.itemId}
                  data-testid="evidence-artefact-item"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-edge p-3 text-xs"
                >
                  <div>
                    <p className="font-medium text-ink">
                      {item.filename} (v{item.versionNumber})
                    </p>
                    <p className="text-ink-muted">
                      {item.detectedMimeType} · {formatByteSize(item.sizeBytes)}
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="h-7 px-2 text-xs"
                    render={
                      <a
                        href={`/api/workspaces/${encodeURIComponent(workspaceSlug)}/artefacts/${encodeURIComponent(item.artefactId)}/download?version=${item.versionNumber}`}
                        download={item.filename}
                      />
                    }
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Download</span>
                  </Button>
                </li>
              ),
            )}
          </ol>
        )}
      </div>

      <section aria-labelledby="handoff-memories-heading" className="space-y-2">
        <h2
          id="handoff-memories-heading"
          className="text-sm font-semibold text-ink"
        >
          Memories ({pinnedMemories.length})
        </h2>
        {pinnedMemories.length === 0 ? (
          <p className="text-xs text-ink-muted">No pinned memories.</p>
        ) : (
          <ol className="space-y-2">
            {pinnedMemories.map((mem) =>
              mem.redacted ? (
                <li
                  key={mem.memoryItemId}
                  data-testid="redacted-memory-item"
                  data-redaction-reason={mem.reason}
                  className="rounded-lg border border-edge bg-surface-subtle p-3 text-xs"
                >
                  <Badge tone="warning">Redacted · {mem.reason}</Badge>
                  <p className="mt-1 text-ink-muted">
                    Memory #{mem.position} is hidden under live visibility
                    rules.
                  </p>
                </li>
              ) : (
                <li
                  key={mem.memoryItemId}
                  data-testid="pinned-memory-item"
                  className="rounded-lg border border-edge p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone="neutral">{mem.kind}</Badge>
                    <span className="font-medium text-ink">{mem.title}</span>
                    <span className="text-ink-muted">
                      {mem.scope} · v{mem.version}
                    </span>
                    {mem.currentStatus !== "active" ? (
                      <Badge tone={memoryStatusTone(mem.currentStatus)}>
                        {memoryLiveStatusLabel(mem.currentStatus)}
                      </Badge>
                    ) : null}
                  </div>
                  {mem.summary !== null ? (
                    <p className="mt-1 whitespace-pre-wrap text-ink-muted">
                      {mem.summary}
                    </p>
                  ) : null}
                  {mem.note !== null ? (
                    <p className="mt-1 whitespace-pre-wrap text-ink-muted">
                      Note: {mem.note}
                    </p>
                  ) : null}
                </li>
              ),
            )}
          </ol>
        )}
      </section>

      {!hoTerminal ? (
        <HandoffTransitionsPanel
          handoff={ho}
          isSender={isSender}
          isRecipient={isRecipient}
          canManageWorkspace={canManageWorkspace}
          busyAction={busyAction}
          transitionNote={transitionNote}
          resultSummary={resultSummary}
          onTransitionNoteChange={onTransitionNoteChange}
          onResultSummaryChange={onResultSummaryChange}
          onTransition={onTransition}
        />
      ) : null}
    </div>
  );
}
