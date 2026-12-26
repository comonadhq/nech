"use client";

import {
  CompactButton,
  ListCells,
  ListGroup,
  ListRow,
  ParticipantAvatar,
  StateMark,
  type ListColumn,
  type StateMarkState,
} from "@nech/ui";
import { ArrowRight, Check, Clock } from "lucide-react";
import type * as React from "react";
import {
  APPROVAL_GROUP_WORDS,
  describeAnswer,
  type ApprovalAnswer,
  type ApprovalGroup,
  type ApprovalGroupId,
  type ApprovalRow,
} from "../../lib/approval-rows";
import { showHiddenCharacters } from "../../lib/approval-text";
import { formatWorkParty } from "../../lib/work-row";
import { formatShortTime, type WorkRowDto } from "../../lib/work-words";
import { Name, UNKNOWN_RESULT, WorkRowLink } from "./work-row-parts";

export const APPROVAL_MARKS: Readonly<Record<ApprovalGroupId, StateMarkState>> =
  {
    needs_you: "need",
    waits_for_others: "waiting",
    decided: "done",
  };

export const APPROVAL_COLUMNS = [
  { id: "starter", label: "Asked by", width: "9rem", from: "medium" },
  { id: "holder", label: "Decides", width: "7.5rem", from: "compact" },
  { id: "answer", label: "Answer", width: "7rem", from: "compact" },
  { id: "chat", label: "Chat", width: "8rem", from: "wide" },
  { id: "action", label: "", width: "7rem", from: "wide" },
] as const satisfies readonly ListColumn[];

export interface ApprovalRowsReader {
  readonly viewerId: string;
  readonly nowMs: number;
  readonly partyOf: (participantId: string) => WorkRowDto["starter"];
  readonly chatOf: (conversationId: string) => string;
}

const ANSWER_ICONS = { yes: Check, ends: Clock, other: null } as const;

function Answer({
  answer: { kind, text, isUrgent },
}: {
  readonly answer: ApprovalAnswer;
}): React.JSX.Element {
  const Icon = ANSWER_ICONS[kind];
  return (
    <span
      className={
        isUrgent
          ? "shrink-0 font-medium text-danger"
          : "shrink-0 text-ink-secondary"
      }
    >
      {Icon === null ? null : (
        <Icon
          aria-hidden="true"
          className={
            kind === "yes"
              ? "mr-1 inline h-3.5 w-3.5 align-[-3px] text-success"
              : "mr-1 inline h-3 w-3 align-[-2px]"
          }
        />
      )}
      {text}
    </span>
  );
}

function ApprovalListRow({
  row,
  reader,
  href,
  isCurrent,
  hasUnknownResult,
  onOpen,
}: {
  readonly row: ApprovalRow;
  readonly reader: ApprovalRowsReader;
  readonly href: string;
  readonly isCurrent: boolean;
  readonly hasUnknownResult: boolean;
  readonly onOpen: (event: { readonly detail: number }) => void;
}): React.JSX.Element {
  const { viewerId, nowMs, partyOf, chatOf } = reader;
  const requester = partyOf(row.requesterId);
  const starterName = formatWorkParty(requester, viewerId);
  const holderName = formatWorkParty(partyOf(row.approverId), viewerId);
  const isForViewer = row.group === "needs_you";
  const isOpen = row.group !== "decided";
  const isQuestion = row.status === "clarification_requested";
  const starter = { name: starterName, mustAct: isOpen && isQuestion };
  const holder = { name: holderName, mustAct: isOpen && !isQuestion };
  const answer = describeAnswer(row, nowMs);
  const chat = chatOf(row.conversationId);
  const quietText = hasUnknownResult
    ? UNKNOWN_RESULT
    : row.quietText === null
      ? null
      : showHiddenCharacters(row.quietText);
  return (
    <ListRow
      id={row.itemId}
      title={showHiddenCharacters(row.title)}
      link={<WorkRowLink href={href} onOpen={onOpen} />}
      state={APPROVAL_GROUP_WORDS[row.group].toLowerCase()}
      description={`Asked by ${starterName}. ${holderName === "You" ? "You decide" : `${holderName} decides`}. ${answer.text}. ${chat}.`}
      lead={
        <ParticipantAvatar
          size="row"
          displayName={requester.displayName}
          participantId={requester.participantId}
          senderKind={requester.kind}
          primaryProvider={requester.primaryProvider}
        />
      }
      quietText={quietText}
      narrowNote={
        <>
          <span className="flex min-w-0 flex-1 items-center gap-1.5">
            {hasUnknownResult ? (
              <span className="truncate">{UNKNOWN_RESULT}</span>
            ) : (
              <>
                <Name {...starter} />
                <ArrowRight aria-hidden="true" className="h-3 w-3 shrink-0" />
                <Name {...holder} />
              </>
            )}
          </span>
          {isForViewer ? (
            <StateMark state="need" className="h-3 w-3" />
          ) : (
            <Answer answer={answer} />
          )}
        </>
      }
      cells={
        <ListCells
          columns={APPROVAL_COLUMNS}
          cells={{
            starter: <Name {...starter} />,
            holder: <Name {...holder} />,
            answer: <Answer answer={answer} />,
            chat: <span className="truncate text-ink-muted">{chat}</span>,
            action: isForViewer ? (
              <CompactButton
                variant="attention"
                tabIndex={-1}
                aria-hidden="true"
                className="w-24"
                onClick={onOpen}
              >
                {row.requesterId === viewerId ? "Answer" : "Decide"}
              </CompactButton>
            ) : null,
          }}
        />
      }
      age={
        <time dateTime={row.changedAt} title={row.changedAt}>
          {formatShortTime(Math.max(0, nowMs - Date.parse(row.changedAt)))}
        </time>
      }
      isCurrent={isCurrent}
      isQuiet={!isOpen}
    />
  );
}

export function ApprovalRows({
  groups,
  reader,
  activeId,
  hasMore,
  unknownResults,
  hrefOf,
  onOpen,
}: {
  readonly groups: readonly ApprovalGroup[];
  readonly reader: ApprovalRowsReader;
  readonly activeId: string | null;
  readonly hasMore: boolean;
  readonly unknownResults: ReadonlySet<string>;
  readonly hrefOf: (row: ApprovalRow) => string;
  readonly onOpen: (
    row: ApprovalRow,
    event: { readonly detail: number },
  ) => void;
}): React.JSX.Element {
  return (
    <>
      {groups
        .filter(({ count, group }) => count > 0 || group === "needs_you")
        .map(({ group, count, rows }) => (
          <ListGroup
            key={group}
            title={APPROVAL_GROUP_WORDS[group]}
            fact={
              count === 0
                ? "Nothing waits"
                : hasMore
                  ? `${count} or more`
                  : count
            }
            mark={
              <StateMark
                state={count === 0 ? "clear" : APPROVAL_MARKS[group]}
              />
            }
          >
            {rows.map((row) => (
              <ApprovalListRow
                key={row.itemId}
                row={row}
                reader={reader}
                href={hrefOf(row)}
                isCurrent={row.itemId === activeId}
                hasUnknownResult={unknownResults.has(row.itemId)}
                onOpen={(event) => onOpen(row, event)}
              />
            ))}
          </ListGroup>
        ))}
    </>
  );
}
