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
} from "@nech/ui";
import { Globe } from "lucide-react";
import * as React from "react";
import { flushSync } from "react-dom";
import { needsPerson } from "../../lib/ai-trouble";
import {
  chooseFold,
  followOpenRow,
  isFoldOpen,
  UNTOUCHED_FOLD,
} from "../../lib/group-fold";
import type { PeoplePlace } from "../../lib/people-address";
import {
  ROWS_BEFORE_BUTTON,
  rowsBeforeButton,
} from "../../lib/people-directory-model";
import type { PeopleGroup, PeopleRow } from "../../lib/people-list";
import {
  AiSign,
  DecideSign,
  describeGuestNote,
  describeTasks,
  LastMessage,
  PeopleRowLink,
  Quiet,
  Trouble,
  WorksOn,
} from "./people-row-parts";

export const PEOPLE_COLUMNS = [
  { id: "about", label: "Ask about", width: "14rem", from: "compact" },
  { id: "task", label: "Works on", width: "18rem", from: "wide" },
  { id: "note", label: "", width: "10rem", from: "medium", elseIn: "about" },
] as const satisfies readonly ListColumn[];

export interface PeopleRowsProps {
  readonly groups: readonly PeopleGroup[];
  readonly viewerId: string;
  readonly nowMs: number;
  readonly activeId: string | null;
  readonly viewKey: string;
  readonly showsEach: boolean;
  readonly openLinkCount: number;
  readonly hrefOf: (place: PeoplePlace) => string;
  readonly onOpen: (
    place: PeoplePlace,
    event: { readonly detail: number },
  ) => void;
}

const placeOf = ({ itemId }: Pick<PeopleRow, "itemId">): PeoplePlace => ({
  kind: "participant",
  participantId: itemId,
});

function Row({
  row,
  viewerId,
  nowMs,
  activeId,
  hrefOf,
  onOpen,
}: Omit<PeopleRowsProps, "groups"> & {
  readonly row: PeopleRow;
}): React.JSX.Element {
  const place = placeOf(row);
  const open = (event: { readonly detail: number }) => onOpen(place, event);
  const hasPane = activeId !== null;
  const common = {
    id: row.itemId,
    link: <PeopleRowLink href={hrefOf(place)} onOpen={open} />,
    isCurrent: activeId === row.itemId,
  };
  switch (row.type) {
    case "person": {
      const { name, isViewer, topics } = row.person;
      const about = topics.join(", ");
      return (
        <ListRow
          {...common}
          title={isViewer ? `${name}, you` : name}
          lead={
            <ParticipantAvatar
              size="row"
              displayName={name}
              participantId={row.itemId}
              senderKind="human"
            />
          }
          narrowNote={about === "" ? undefined : <Quiet>{about}</Quiet>}
          cells={
            <ListCells
              columns={PEOPLE_COLUMNS}
              cells={{ about: <Quiet>{about}</Quiet> }}
            />
          }
        />
      );
    }
    case "ai": {
      const { ai, trouble, tasks } = row;
      const about =
        ai.topics.length > 0 ? ai.topics.join(", ") : (ai.description ?? "");
      const note = trouble === null ? null : <Trouble trouble={trouble} />;
      return (
        <ListRow
          {...common}
          title={ai.name}
          description={[
            ai.personName === null || row.group === viewerId
              ? null
              : `AI of ${ai.personName}`,
            about === "" ? null : `Ask about ${about}`,
            tasks === null ? null : `Works on ${describeTasks(tasks)}`,
            trouble?.text,
          ]
            .filter(Boolean)
            .join(". ")}
          isQuiet
          lead={<AiSign ai={ai} />}
          quietText={
            row.group === "no_person" ? (ai.personName ?? undefined) : undefined
          }
          age={<LastMessage at={ai.lastMessageAt} nowMs={nowMs} />}
          noteUnderPane={
            hasPane && trouble !== null && needsPerson(trouble) ? note : null
          }
          narrowNote={
            about === "" && note === null ? undefined : (
              <>
                <span className="min-w-0 flex-1 truncate">{about}</span>
                {trouble === null ? null : (
                  <Trouble trouble={trouble} className="max-w-1/2 shrink-0" />
                )}
              </>
            )
          }
          cells={
            <ListCells
              columns={PEOPLE_COLUMNS}
              cells={{
                about: <span className="truncate">{about}</span>,
                task: tasks === null ? null : <WorksOn tasks={tasks} />,
                note,
              }}
            />
          }
        />
      );
    }
    case "guest": {
      const { guest } = row;
      const note = describeGuestNote(guest);
      const company =
        guest.isAddressKnown || guest.state === "waits" ? guest.address : null;
      return (
        <ListRow
          {...common}
          title={guest.name}
          state={guest.mayLetIn ? "waits for you" : undefined}
          description={[guest.place, company, guest.mayLetIn ? null : note]
            .filter(Boolean)
            .join(". ")}
          isQuiet={guest.state !== "waits"}
          lead={
            <ParticipantAvatar
              size="row"
              displayName={guest.name}
              participantId={guest.participantId}
              senderKind="external_contact"
            />
          }
          quietText={company ?? undefined}
          age={<LastMessage at={guest.lastMessageAt} nowMs={nowMs} />}
          noteUnderPane={hasPane && guest.mayLetIn ? <DecideSign /> : null}
          narrowNote={
            <>
              <span className="min-w-0 flex-1 truncate">
                {guest.place ?? note}
              </span>
              {guest.mayLetIn ? (
                <DecideSign />
              ) : guest.place === null ? null : (
                <span className="shrink-0">{note}</span>
              )}
            </>
          }
          cells={
            <ListCells
              columns={PEOPLE_COLUMNS}
              cells={{
                about: <span className="truncate">{guest.place}</span>,
                note: guest.mayLetIn ? (
                  <CompactButton
                    variant="attention"
                    tabIndex={-1}
                    aria-hidden="true"
                    className="w-24"
                    onClick={open}
                  >
                    Decide
                  </CompactButton>
                ) : (
                  <Quiet>{note}</Quiet>
                ),
              }}
            />
          }
        />
      );
    }
    default: {
      const unhandled: never = row;
      return unhandled;
    }
  }
}

function PersonRows({
  group,
  ...page
}: PeopleRowsProps & { readonly group: PeopleGroup }): React.JSX.Element {
  const [showsAll, setShowsAll] = React.useState(false);
  const [person, ...rows] = group.rows;
  const shown = rowsBeforeButton(rows, {
    showAll: page.showsEach || showsAll,
    selectedId: page.activeId,
    isNeeded: (row) =>
      row.type === "ai" && row.trouble !== null && needsPerson(row.trouble),
  });
  const openPlace = rows.findIndex(({ itemId }) => itemId === page.activeId);
  if (!showsAll && openPlace >= ROWS_BEFORE_BUTTON) setShowsAll(true);
  const left = rows.length - shown.length;
  const section = React.useRef<HTMLElement>(null);
  function showAll() {
    const next = rows.find((row) => !shown.includes(row));
    flushSync(() => setShowsAll(true));
    section.current
      ?.querySelector<HTMLElement>(
        `[data-list-row="${CSS.escape(next?.itemId ?? "")}"]`,
      )
      ?.focus();
  }
  return (
    <section
      ref={section}
      data-slot="list-group"
      className="relative border-edge [[data-slot=list-group]+&]:border-t"
    >
      <ul role="list">
        {person === undefined ? null : <Row {...page} row={person} />}
        {shown.map((row) => (
          <Row key={row.itemId} {...page} row={row} />
        ))}
      </ul>
      {left === 0 ? null : (
        <ListLine>
          <CompactButton variant="ghost" onClick={showAll}>
            Show {left} more {left === 1 ? "AI" : "AIs"}
            {person?.type === "person" ? (
              <span className="sr-only"> of {person.person.name}</span>
            ) : null}
          </CompactButton>
        </ListLine>
      )}
    </section>
  );
}

const HEADS = {
  waiting: { title: "Waits for you", mark: <StateMark state="need" /> },
  no_person: { title: "No active person", mark: undefined },
  guests: {
    title: "Guests",
    mark: <Globe aria-hidden="true" className="h-4 w-4 text-ink-muted" />,
  },
} as const;

function StoppedGuests({
  group,
  ...page
}: PeopleRowsProps & { readonly group: PeopleGroup }): React.JSX.Element {
  const { viewKey, activeId, showsEach } = page;
  const [last, setLast] = React.useState(UNTOUCHED_FOLD);
  const openRow = group.rows.find(({ itemId }) => itemId === activeId);
  const fold = followOpenRow(last, viewKey, openRow?.itemId ?? null);
  if (fold !== last) setLast(fold);
  return (
    <ListGroup
      title="Guests with no access"
      fact={group.rows.length}
      fold={{
        isOpen: isFoldOpen(fold, viewKey, showsEach),
        onOpenChange: (isOpen) => setLast(chooseFold(fold, viewKey, isOpen)),
        openWord: "Show",
        closeWord: "Hide",
        keptRow:
          openRow === undefined ? undefined : <Row {...page} row={openRow} />,
      }}
    >
      {group.rows.map((row) => (
        <Row key={row.itemId} {...page} row={row} />
      ))}
    </ListGroup>
  );
}

export function PeopleRows(props: PeopleRowsProps): React.JSX.Element {
  const { groups, ...page } = props;
  return (
    <>
      {groups.map((group) => {
        if (group.kind === "person")
          return <PersonRows key={group.id} {...props} group={group} />;
        if (group.kind === "stopped")
          return <StoppedGuests key={group.id} {...props} group={group} />;
        const { title, mark } = HEADS[group.kind];
        return (
          <ListGroup
            key={group.id}
            title={title}
            fact={group.rows.length}
            mark={mark}
            end={
              group.kind !== "guests" || page.openLinkCount === 0
                ? undefined
                : page.openLinkCount === 1
                  ? "1 open link"
                  : `${page.openLinkCount} open links`
            }
          >
            {group.rows.map((row) => (
              <Row key={row.itemId} {...page} row={row} />
            ))}
          </ListGroup>
        );
      })}
    </>
  );
}
