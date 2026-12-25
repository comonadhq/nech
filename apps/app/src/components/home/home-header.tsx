"use client";

import {
  WORKFLOW_STATUS_TAGS,
  type ListAgentReportsResponseDto,
} from "@nech/contracts";
import { Button, SegmentedControl, SegmentedControlItem } from "@nech/ui";
import Link from "next/link";
import type * as React from "react";
import {
  STAGE_LABELS,
  type ReportFilters,
} from "../../lib/agent-reports-model";
import { formatSenderName } from "../../lib/sender-person";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { Choice } from "../workspace-chrome";
import { formatReportConversation } from "./report-conversation";

const EVERY = "every";

function describeNeeds(count: number): string {
  if (count === 0) return "Nothing needs you";
  return count === 1 ? "1 needs you" : `${count} need you`;
}

export function summarizeHome({
  needs,
  total,
  allNeeds,
  isWholeView,
}: {
  readonly needs: number;
  readonly total: number;
  readonly allNeeds: number | null;
  readonly isWholeView: boolean;
}): string {
  if (isWholeView) return describeNeeds(needs);
  const list = `This list has ${total} ${total === 1 ? "row" : "rows"}.`;
  return allNeeds === null ? list : `${describeNeeds(allNeeds)}. ${list}`;
}

export function HomeHeader({
  view,
  titleRef,
  summary,
  isReadOnly,
  newOrder,
}: {
  readonly view: WorkspaceShellView;
  readonly titleRef: React.Ref<HTMLHeadingElement>;
  readonly summary: string;
  readonly isReadOnly: boolean;
  readonly newOrder: {
    readonly newNeeds: number;
    readonly onShow: () => void;
  } | null;
}): React.JSX.Element {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 ref={titleRef} tabIndex={-1} className="text-2xl font-semibold">
          Home
        </h1>
        <p className="text-sm text-ink-secondary" data-testid="home-summary">
          {summary}
        </p>
        {isReadOnly ? (
          <p className="text-sm font-medium text-warning">
            This Workspace is read-only now.{" "}
            {view.viewer.canManageWorkspace ? (
              <Link
                href={`/w/${view.workspace.slug}/billing`}
                className="underline"
              >
                See the plan
              </Link>
            ) : (
              "Ask an owner to look at the plan."
            )}
          </p>
        ) : null}
      </div>
      {newOrder === null ? null : (
        <Button variant="secondary" onClick={newOrder.onShow}>
          {newOrder.newNeeds === 0
            ? "Show new order"
            : `Show new order, ${newOrder.newNeeds} more ${newOrder.newNeeds === 1 ? "needs" : "need"} you`}
        </Button>
      )}
    </div>
  );
}

export function HomeFilters({
  view,
  filters,
  hasFilter,
  choices,
  onChange,
}: {
  readonly view: WorkspaceShellView;
  readonly filters: ReportFilters;
  readonly hasFilter: boolean;
  readonly choices:
    Pick<ListAgentReportsResponseDto, "ais" | "conversations"> | undefined;
  readonly onChange: (next: Partial<ReportFilters>) => void;
}): React.JSX.Element {
  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        <SegmentedControl<"mine" | "all">
          aria-label="Whose AI"
          value={filters.whose}
          onValueChange={(whose) => {
            if (whose !== null)
              onChange({ whose, ai: null, conversation: null, stage: null });
          }}
        >
          <SegmentedControlItem value="mine" className="max-sm:min-h-10">
            For you
          </SegmentedControlItem>
          <SegmentedControlItem value="all" className="max-sm:min-h-10">
            All AI
          </SegmentedControlItem>
        </SegmentedControl>
        <div className="grid w-full grid-cols-2 gap-3 sm:w-auto sm:min-w-[32rem] sm:grid-cols-3">
          <div className="col-span-2 min-w-0 sm:col-span-1">
            <Choice
              label="AI"
              value={filters.ai ?? EVERY}
              options={[
                { id: EVERY, label: "Every AI" },
                ...(choices?.ais ?? []).map((ai) => ({
                  id: ai.participantId,
                  label: formatSenderName({
                    senderDisplayName: ai.displayName,
                    senderKind: ai.kind,
                    senderOwnerDisplayName: ai.ownerDisplayName,
                  }),
                })),
              ]}
              onChange={(ai) => onChange({ ai: ai === EVERY ? null : ai })}
            />
          </div>
          <div className="min-w-0">
            <Choice
              label="Channel"
              value={filters.conversation ?? EVERY}
              options={[
                { id: EVERY, label: "Every chat" },
                ...(choices?.conversations ?? []).map((conversation) => ({
                  id: conversation.conversationId,
                  label: formatReportConversation(conversation, view),
                })),
              ]}
              onChange={(id) =>
                onChange({ conversation: id === EVERY ? null : id })
              }
            />
          </div>
          <div className="min-w-0">
            <Choice
              label="Stage"
              value={filters.stage ?? EVERY}
              options={[
                { id: EVERY, label: "Every stage" },
                ...WORKFLOW_STATUS_TAGS.map((tag) => ({
                  id: tag,
                  label: STAGE_LABELS[tag],
                })),
              ]}
              onChange={(id) =>
                onChange({
                  stage: WORKFLOW_STATUS_TAGS.find((tag) => tag === id) ?? null,
                })
              }
            />
          </div>
        </div>
        {hasFilter ? (
          <Button
            variant="ghost"
            onClick={() =>
              onChange({ ai: null, conversation: null, stage: null })
            }
          >
            Clear filters
          </Button>
        ) : null}
      </div>
      <p className="text-xs text-ink-secondary">
        &quot;For you&quot; has each item that waits for you, the tasks of your
        own AI, and each task whose newest Message mentions you.
      </p>
    </>
  );
}
