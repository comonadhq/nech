"use client";

import { PaneSection, StateMark } from "@nech/ui";
import type * as React from "react";
import type { AiTasks } from "../../lib/ai-tasks";
import { showStoredText } from "../../lib/approval-text";
import { buildWorkHref } from "../../lib/old-work-addresses";
import { NO_WORK_FILTERS } from "../../lib/work-address";
import type { WorkDependencies } from "../../lib/work-dependencies";
import { describeWorkRow } from "../../lib/work-row";
import type {
  WorkGroupId,
  WorkPageDto,
  WorkRowDto,
} from "../../lib/work-words";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { useWork } from "../work/use-work";
import { WORK_MARKS } from "../work/work-row-parts";
import { PaneRow, PartFailed, SeeAll } from "./profile-parts";

const FIRST_TASKS = 3;
const OPEN_GROUPS = [
  "needs_you",
  "in_progress",
  "silent",
  "waits_for_others",
  "not_started",
] as const satisfies readonly WorkGroupId[];
const ROWS = {
  needs_you: FIRST_TASKS,
  in_progress: FIRST_TASKS,
  silent: FIRST_TASKS,
  waits_for_others: FIRST_TASKS,
  not_started: FIRST_TASKS,
  finished: 0,
  closed: 0,
} as const satisfies Readonly<Record<WorkGroupId, number>>;

export function pickOpenTasks({ groups }: Pick<WorkPageDto, "groups">): {
  readonly count: number;
  readonly rows: readonly WorkRowDto[];
} {
  const open = OPEN_GROUPS.flatMap(
    (id) => groups.find(({ group }) => group === id) ?? [],
  );
  return {
    count: open.reduce((sum, { count }) => sum + count, 0),
    rows: open.flatMap(({ rows }) => rows).slice(0, FIRST_TASKS),
  };
}

export function describeTaskEnd(
  row: WorkRowDto,
  viewerId: string,
  nowMs: number,
  dependencies: WorkDependencies,
): string {
  const { state, age } = describeWorkRow(row, {
    dependencies,
    participantId: viewerId,
    capabilities: [],
    nowMs,
    formatChat: () => "",
  });
  return row.group === "needs_you" ||
    row.group === "waits_for_others" ||
    nowMs === 0
    ? state
    : `${state}, ${age}`;
}

export function OpenTasks({
  title,
  view,
  participantId,
  known,
  nowMs,
}: {
  readonly title: string;
  readonly view: WorkspaceShellView;
  readonly participantId: string;
  readonly known: AiTasks | null;
  readonly nowMs: number;
}): React.JSX.Element {
  const workspaceSlug = view.workspace.slug;
  const { page, error, refresh, dependencies } = useWork(
    workspaceSlug,
    { ...NO_WORK_FILTERS, holder: participantId },
    ROWS,
  );
  const first = known?.first ?? null;
  const tasks =
    page !== undefined
      ? pickOpenTasks(page)
      : known === null
        ? undefined
        : { count: known.count, rows: first === null ? [] : [first] };
  return (
    <PaneSection
      title={title}
      fact={tasks === undefined || tasks.count === 0 ? undefined : tasks.count}
      end={
        tasks === undefined || tasks.count === 0 ? null : (
          <SeeAll
            what="open tasks"
            href={buildWorkHref(workspaceSlug, { holder: participantId })}
          />
        )
      }
    >
      {error === "" ? null : (
        <PartFailed
          text="Nech could not read the tasks."
          onRetry={() => void refresh()}
        />
      )}
      {tasks === undefined ? (
        error === "" ? (
          <p className="sr-only">Loading the tasks</p>
        ) : null
      ) : tasks.count === 0 ? (
        <p className="text-ink-secondary">No open task now.</p>
      ) : (
        <ul>
          {tasks.rows.map((row) => (
            <PaneRow
              key={row.itemId}
              lead={<StateMark state={WORK_MARKS[row.group]} />}
              title={showStoredText(row.title)}
              end={describeTaskEnd(
                row,
                view.viewer.participantId,
                nowMs,
                dependencies,
              )}
              href={buildWorkHref(workspaceSlug, {
                holder: participantId,
                [row.kind === "request" ? "requestId" : "handoffId"]:
                  row.itemId,
              })}
            />
          ))}
        </ul>
      )}
    </PaneSection>
  );
}
