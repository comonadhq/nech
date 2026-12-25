"use client";

import {
  CompactButton,
  ListCells,
  ListGroup,
  ListLine,
  ListRow,
  ParticipantAvatar,
  StateMark,
  type ListColumn,
  type StateMarkState,
} from "@nech/ui";
import { ArrowLeft, ArrowRight, Check, Clock, Redo2 } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import {
  describeWorkRow,
  type WorkHint,
  type WorkPersonView,
  type WorkRowReader,
} from "../../lib/work-row";
import {
  WORK_STATE_WORDS,
  type WorkGroupDto,
  type WorkGroupId,
  type WorkRowDto,
} from "../../lib/work-words";

export const WORK_MARKS: Readonly<Record<WorkGroupId, StateMarkState>> = {
  needs_you: "need",
  in_progress: "moving",
  silent: "silent",
  waits_for_others: "waiting",
  not_started: "new",
  finished: "done",
  closed: "closed",
};

export const WORK_COLUMNS = [
  { id: "starter", label: "Asked by", width: "10rem", from: "medium" },
  { id: "holder", label: "Has it", width: "10.5rem", from: "compact" },
  { id: "chat", label: "Chat", width: "8.5rem", from: "wide" },
  { id: "action", label: "", width: "7rem", from: "wide" },
] as const satisfies readonly ListColumn[];

const UNKNOWN_RESULT = "The result is unknown. Open it, and send again.";

const HINT_ICONS = {
  ends: Clock,
  passed_on: Redo2,
  fits: Check,
  closed: null,
} as const;

function Hint({ hint }: { readonly hint: WorkHint }): React.JSX.Element {
  const Icon = HINT_ICONS[hint.kind];
  return (
    <span className={hint.isUrgent ? "font-medium text-danger" : undefined}>
      {Icon === null ? null : (
        <Icon aria-hidden="true" className="mr-1 inline h-3 w-3 align-[-2px]" />
      )}
      {hint.text}
    </span>
  );
}

function Name({ name, mustAct }: WorkPersonView): React.JSX.Element {
  return (
    <span
      className={
        mustAct
          ? "min-w-0 truncate font-medium text-ink"
          : "min-w-0 truncate text-ink-muted"
      }
    >
      {name}
    </span>
  );
}

function Way({
  starter,
}: {
  readonly starter: WorkPersonView;
}): React.JSX.Element {
  const Icon = starter.mustAct ? ArrowLeft : ArrowRight;
  return (
    <Icon aria-hidden="true" className="h-3 w-3 shrink-0 text-ink-muted" />
  );
}

function Lead({ row }: { readonly row: WorkRowDto }): React.JSX.Element {
  if (row.holder === null)
    return (
      <span
        aria-hidden="true"
        className="h-5 w-5 rounded-full border border-dashed border-edge-strong touch:h-7 touch:w-7"
      />
    );
  const { displayName, participantId, kind, primaryProvider } = row.holder;
  return (
    <ParticipantAvatar
      size="row"
      displayName={displayName}
      participantId={participantId}
      senderKind={kind}
      primaryProvider={primaryProvider}
    />
  );
}

function WorkListRow({
  row,
  reader,
  href,
  isCurrent,
  hasUnknownResult,
  onOpen,
}: {
  readonly row: WorkRowDto;
  readonly reader: WorkRowReader;
  readonly href: string;
  readonly isCurrent: boolean;
  readonly hasUnknownResult: boolean;
  readonly onOpen: (event: { readonly detail: number }) => void;
}): React.JSX.Element {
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
      title={row.title}
      link={
        <Link
          href={href}
          prefetch={false}
          data-testid="work-row"
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey) return;
            event.preventDefault();
            onOpen(event);
          }}
        />
      }
      state={view.state}
      description={view.description}
      lead={<Lead row={row} />}
      quietText={quietText}
      aside={hint === null ? undefined : <Hint hint={hint} />}
      narrowNote={
        (isForViewer || hasUnknownResult) && quietText !== null ? (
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
              {hint?.kind === "ends" ? (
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

export function WorkRows({
  groups,
  reader,
  activeId,
  hrefOf,
  openGroups,
  isReading,
  hasMoreOpenItems,
  unknownResults,
  onToggleGroup,
  onShowMore,
  onOpen,
}: {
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
}): React.JSX.Element {
  return (
    <>
      {groups.map((group) => {
        const { group: id, count, rows } = group;
        const isFolded = id === "finished" || id === "closed";
        if (count === 0 && id !== "needs_you") return null;
        const left = count - rows.length;
        const isOpen = !isFolded || openGroups.has(id);
        return (
          <ListGroup
            key={id}
            title={WORK_STATE_WORDS[id]}
            fact={
              count === 0
                ? "Nothing waits"
                : hasMoreOpenItems && !isFolded
                  ? `${count} or more`
                  : count
            }
            mark={<StateMark state={count === 0 ? "clear" : WORK_MARKS[id]} />}
            fold={
              isFolded
                ? {
                    isOpen,
                    onOpenChange: (next) => onToggleGroup(id, next),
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
                      onClick={() => onShowMore(group)}
                    >
                      {isReading && isFolded && rows.length === 0
                        ? "Loading"
                        : `Show more (${left} left)`}
                    </CompactButton>
                  }
                />
              ) : undefined
            }
          >
            {isOpen
              ? rows.map((row) => (
                  <WorkListRow
                    key={row.itemId}
                    row={row}
                    reader={reader}
                    href={hrefOf(row)}
                    isCurrent={row.itemId === activeId}
                    hasUnknownResult={unknownResults.has(row.itemId)}
                    onOpen={(event) => onOpen(row, event)}
                  />
                ))
              : null}
          </ListGroup>
        );
      })}
    </>
  );
}
