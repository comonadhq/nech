"use client";

import { Board, BoardCard, CompactButton } from "@nech/ui";
import type * as React from "react";
import { showStoredText } from "../../lib/approval-text";
import { describeWorkRow } from "../../lib/work-row";
import type { WorkGroupId } from "../../lib/work-words";
import {
  Hint,
  Name,
  UNKNOWN_RESULT,
  Way,
  WorkRowLink,
  isReason,
} from "./work-row-parts";
import {
  WorkGroup,
  type WorkGroupsProps,
  type WorkRowProps,
} from "./work-rows";

const COLUMNS = [
  ["not_started"],
  ["in_progress", "silent"],
  ["needs_you", "waits_for_others"],
  ["finished", "closed"],
] as const satisfies readonly (readonly WorkGroupId[])[];

function WorkCard({
  row,
  reader,
  href,
  isCurrent,
  hasUnknownResult,
  onOpen,
}: WorkRowProps): React.JSX.Element {
  const view = describeWorkRow(row, reader);
  const { starter, holder, hint, button } = view;
  const quietText = hasUnknownResult ? UNKNOWN_RESULT : view.quietText;
  return (
    <BoardCard
      id={row.itemId}
      title={showStoredText(row.title)}
      link={<WorkRowLink href={href} onOpen={onOpen} />}
      state={view.state}
      description={view.description}
      isCurrent={isCurrent}
      isQuiet={row.group === "finished" || row.group === "closed"}
      note={
        <>
          <span className="max-w-1/2 shrink-0 truncate">
            {reader.formatChat(row.conversation)}
          </span>
          <span className="min-w-0 truncate [unicode-bidi:plaintext]">
            {hint?.kind === "dependency" && button !== null
              ? hint.text
              : quietText}
          </span>
        </>
      }
      people={
        <>
          <span className="flex min-w-0 items-center gap-1.5 @max-[15rem]/card:hidden">
            <Name {...starter} />
            <Way starter={starter} />
          </span>
          <Name {...holder} />
        </>
      }
      end={
        button !== null ? (
          <CompactButton
            variant={view.isForViewer ? "attention" : "secondary"}
            tabIndex={-1}
            aria-hidden="true"
            onClick={onOpen}
          >
            {button}
          </CompactButton>
        ) : isReason(hint) ? (
          <Hint hint={hint} />
        ) : null
      }
      age={
        <time dateTime={row.changedAt} title={row.changedAt}>
          {view.age}
        </time>
      }
    />
  );
}

export function WorkBoard({
  groups,
  ...page
}: WorkGroupsProps): React.JSX.Element {
  return (
    <Board
      columns={COLUMNS.map((column) =>
        column.flatMap((id, place) => {
          const group = groups.find((one) => one.group === id);
          return group === undefined || (group.count === 0 && place > 0)
            ? []
            : [
                <WorkGroup
                  key={id}
                  {...page}
                  group={group}
                  isFolded={false}
                  Row={WorkCard}
                />,
              ];
        }),
      )}
    />
  );
}
