"use client";

import {
  CompactButton,
  ListCells,
  ListGroup,
  ListLine,
  ListRow,
  StateMark,
  type ListColumn,
} from "@nech/ui";
import type * as React from "react";
import { showStoredText } from "../../lib/approval-text";
import { describeWorkRow, type WorkRowReader } from "../../lib/work-row";
import {
  WORK_STATE_WORDS,
  type WorkGroupDto,
  type WorkGroupId,
  type WorkRowDto,
} from "../../lib/work-words";
import {
  Hint,
  Lead,
  Name,
  UNKNOWN_RESULT,
  Way,
  WORK_MARKS,
  WorkRowLink,
  isReason,
} from "./work-row-parts";

export const WORK_COLUMNS = [
  { id: "starter", label: "Asked by", width: "10rem", from: "medium" },
  { id: "holder", label: "Has it", width: "10.5rem", from: "compact" },
  { id: "chat", label: "Chat", width: "8.5rem", from: "wide" },
  { id: "action", label: "", width: "7rem", from: "wide" },
] as const satisfies readonly ListColumn[];

function WorkListRow({
  row,
  reader,
  href,
  isCurrent,
  hasUnknownResult,
  onOpen,
}: WorkRowProps): React.JSX.Element {
  const view = describeWorkRow(row, reader);
  const { starter, holder, hint, isForViewer } = view;
  const quietText = hasUnknownResult ? UNKNOWN_RESULT : view.quietText;
  const isDone = row.group === "finished" || row.group === "closed";
  const needMark = isForViewer ? (
    <StateMark state="need" className="h-3 w-3" />
  ) : null;
  return (
    <ListRow
      id={row.itemId}
      title={showStoredText(row.title)}
      link={<WorkRowLink href={href} onOpen={onOpen} />}
      state={view.state}
      description={view.description}
      lead={<Lead row={row} />}
      quietText={quietText}
      aside={hint === null ? undefined : <Hint hint={hint} />}
      narrowNote={
        hint?.kind === "dependency" ? (
          <>
            <Hint hint={hint} />
            {needMark}
          </>
        ) : (isForViewer || hasUnknownResult) && quietText !== null ? (
          <>
            <span className="min-w-0 flex-1 truncate [unicode-bidi:plaintext]">
              {quietText}
            </span>
            {needMark}
          </>
        ) : (
          <>
            <span className="flex min-w-0 flex-1 items-center gap-1.5">
              <Name {...starter} />
              <Way starter={starter} />
              <Name {...holder} />
              {isReason(hint) ? (
                <span className="shrink-0 pl-1">
                  <Hint hint={hint} />
                </span>
              ) : null}
            </span>
            {needMark}
          </>
        )
      }
      cells={
        <ListCells
          columns={WORK_COLUMNS}
          cells={{
            starter: <Name {...starter} />,
            holder: (
              <>
                <Way starter={starter} />
                <Name {...holder} />
              </>
            ),
            chat: (
              <span className="truncate text-ink-muted">
                {reader.formatChat(row.conversation)}
              </span>
            ),
            action:
              view.button === null ? null : (
                <CompactButton
                  variant={isForViewer ? "attention" : "secondary"}
                  tabIndex={-1}
                  aria-hidden="true"
                  className="w-24"
                  onClick={onOpen}
                >
                  {view.button}
                </CompactButton>
              ),
          }}
        />
      }
      age={
        <time dateTime={row.changedAt} title={row.changedAt}>
          {view.age}
        </time>
      }
      isCurrent={isCurrent}
      isQuiet={isDone}
    />
  );
}

export interface WorkGroupsProps {
  readonly groups: readonly WorkGroupDto[];
  readonly reader: WorkRowReader;
  readonly activeId: string | null;
  readonly hrefOf: (row: WorkRowDto) => string;
  readonly openGroups: ReadonlySet<WorkGroupId>;
  readonly isReading: boolean;
  readonly hasMoreOpenItems: boolean;
  readonly unknownResults: ReadonlySet<string>;
  readonly onToggleGroup: (group: WorkGroupId, isOpen: boolean) => void;
  readonly onShowMore: (group: WorkGroupDto) => void;
  readonly onOpen: (
    row: WorkRowDto,
    event: { readonly detail: number },
  ) => void;
}

export interface WorkRowProps {
  readonly row: WorkRowDto;
  readonly reader: WorkRowReader;
  readonly href: string;
  readonly isCurrent: boolean;
  readonly hasUnknownResult: boolean;
  readonly onOpen: (event: { readonly detail: number }) => void;
}

const isOfPast = (id: WorkGroupId) => id === "finished" || id === "closed";

export function WorkGroup({
  group,
  isFolded,
  Row,
  ...page
}: Omit<WorkGroupsProps, "groups"> & {
  readonly group: WorkGroupDto;
  readonly isFolded: boolean;
  readonly Row: (props: WorkRowProps) => React.JSX.Element;
}): React.JSX.Element {
  const { group: id, count, rows } = group;
  const { isReading } = page;
  const left = count - rows.length;
  const isOpen = !isFolded || page.openGroups.has(id);
  const isFirstRead = isReading && isOfPast(id) && rows.length === 0;
  return (
    <ListGroup
      title={WORK_STATE_WORDS[id]}
      fact={
        count === 0 && id === "needs_you"
          ? "Nothing waits"
          : page.hasMoreOpenItems && !isOfPast(id)
            ? `${count} or more`
            : count
      }
      mark={
        <StateMark
          state={count === 0 && id === "needs_you" ? "clear" : WORK_MARKS[id]}
        />
      }
      fold={
        isFolded
          ? {
              isOpen,
              onOpenChange: (next) => page.onToggleGroup(id, next),
              openWord: "Show",
              closeWord: "Hide",
            }
          : undefined
      }
      after={
        isOpen && left > 0 ? (
          <ListLine
            action={
              <CompactButton
                variant="ghost"
                disabled={isReading}
                onClick={() => page.onShowMore(group)}
              >
                {isFirstRead ? "Loading" : `Show more (${left} left)`}
              </CompactButton>
            }
          />
        ) : undefined
      }
    >
      {isOpen
        ? rows.map((row) => (
            <Row
              key={row.itemId}
              row={row}
              reader={page.reader}
              href={page.hrefOf(row)}
              isCurrent={row.itemId === page.activeId}
              hasUnknownResult={page.unknownResults.has(row.itemId)}
              onOpen={(event) => page.onOpen(row, event)}
            />
          ))
        : null}
    </ListGroup>
  );
}

export function WorkRows({
  groups,
  ...page
}: WorkGroupsProps): React.JSX.Element {
  return (
    <>
      {groups
        .filter(({ count, group }) => count > 0 || group === "needs_you")
        .map((group) => (
          <WorkGroup
            key={group.group}
            {...page}
            group={group}
            isFolded={isOfPast(group.group)}
            Row={WorkListRow}
          />
        ))}
    </>
  );
}
