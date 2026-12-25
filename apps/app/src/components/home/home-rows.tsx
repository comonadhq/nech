"use client";

import type { AgentReportDto } from "@nech/contracts";
import {
  CompactButton,
  ListCells,
  ListGroup,
  ListLine,
  ListPlot,
  ListRow,
  ParticipantAvatar,
  StateMark,
  useShortcut,
  type StateMarkState,
} from "@nech/ui";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { formatAge } from "../../lib/age";
import {
  findWhoIsNeeded,
  NEED_WORDS,
  needsViewer,
  REPORT_GROUPS,
  type HomePage,
  type HomeRow,
  type HomeSection,
  type ReportGroup,
} from "../../lib/agent-reports-model";
import type { HomeLayout } from "../../lib/home-layout";
import { namePartyFor, type OwnedParty } from "../../lib/sender-person";
import { formatUtcDateTime } from "../../lib/shared";
import {
  buildItemBand,
  buildTimeBand,
  describeTimeBand,
  type BandState,
  type BandTick,
  type TimeBand,
} from "../../lib/time-band";
import {
  describeItem,
  findApprovalsWithEqualWords,
  verbOf,
} from "../../lib/waiting-item-view";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { formatReportConversation } from "./report-conversation";
import { PartyName } from "./party-name";
import { BandHours, TimeBandLine } from "./time-band";

export const GROUP_MARKS: Readonly<Record<ReportGroup, StateMarkState>> = {
  needs_you: "need",
  in_progress: "moving",
  quiet: "silent",
  finished: "done",
};

const BAND_STATES: Readonly<Record<AgentReportDto["group"], BandState>> = {
  needs_you: "need",
  in_progress: "moving",
  quiet: "silent",
  finished: "done",
};

const TASK_VERBS: Readonly<
  Record<NonNullable<AgentReportDto["need"]>, string>
> = {
  mention: "Read",
  question: "Answer",
  blocked: "Read",
};

interface RowView {
  readonly title: string;
  readonly party: OwnedParty & {
    readonly participantId: string;
    readonly primaryProvider: string | null;
  };
  readonly place: string;
  readonly next: string | null;
  readonly kindWord: string | null;
  readonly verb: string | null;
  readonly band: TimeBand | null;
  readonly bandState: BandState;
  readonly bandWords: string;
}

function joinSentences(parts: readonly string[]): string {
  return parts
    .filter((part) => part !== "")
    .map((part) => (/[.!?]$/u.test(part) ? part : `${part}.`))
    .join(" ");
}

function viewRow(
  row: HomeRow,
  view: WorkspaceShellView,
  nowMs: number,
  hasTwin: boolean,
): RowView {
  if (row.kind === "task") {
    const { report } = row;
    const { history, newestAt } = report;
    const state = BAND_STATES[report.group];
    return {
      title: report.title,
      party: report.ai,
      place: formatReportConversation(report.conversation, view),
      next: report.nextAction === report.title ? null : report.nextAction,
      kindWord: null,
      verb: report.need === null ? null : TASK_VERBS[report.need],
      band:
        history === undefined
          ? null
          : buildTimeBand(history, { state, newestAt }, nowMs),
      bandState: state,
      bandWords:
        history === undefined ? "" : describeTimeBand(history, state, nowMs),
    };
  }
  const { item } = row;
  const { title, kindWord, next: line } = describeItem(item, nowMs);
  const next = hasTwin
    ? joinSentences([item.title, line ?? ""]).replace(/\.$/u, "")
    : line;
  return {
    title,
    party: item.from,
    place: formatReportConversation(item.conversation, view),
    next,
    kindWord,
    verb: verbOf(item),
    band: buildItemBand(row.newestAt, kindWord, nowMs),
    bandState: row.isGone ? "moving" : "need",
    bandWords: kindWord,
  };
}

function HomeListRow({
  row,
  group,
  view,
  nowMs,
  layout,
  href,
  hasUnknownResult,
  hasTwin,
  isAllAi,
  isCurrent,
  hasPane,
  onOpen,
}: {
  readonly row: HomeRow;
  readonly group: ReportGroup;
  readonly view: WorkspaceShellView;
  readonly nowMs: number;
  readonly layout: HomeLayout;
  readonly href: string;
  readonly hasUnknownResult: boolean;
  readonly hasTwin: boolean;
  readonly isAllAi: boolean;
  readonly isCurrent: boolean;
  readonly hasPane: boolean;
  readonly onOpen: (event: { readonly detail: number }) => void;
}): React.JSX.Element {
  const needWords =
    NEED_WORDS[
      row.kind === "task" && isAllAi
        ? findWhoIsNeeded(row.report, view.viewer.participantId)
        : "viewer"
    ];
  const isWaiting = needsViewer(row);
  const wasDone = group === "needs_you" && !isWaiting;
  const isOneLine = group === "finished";
  const {
    title,
    party,
    place,
    next,
    kindWord,
    verb,
    band,
    bandState,
    bandWords,
  } = React.useMemo(
    () => viewRow(row, view, nowMs, hasTwin),
    [row, view, nowMs, hasTwin],
  );
  const viewerParticipantId = view.viewer.participantId;
  const name = (
    <PartyName party={party} viewerParticipantId={viewerParticipantId} />
  );
  const age = formatAge(nowMs - Date.parse(row.newestAt));
  const isUnknown = hasUnknownResult && isWaiting;
  const news = isUnknown
    ? "The result is unknown. Open it, and send again."
    : wasDone
      ? needWords.over
      : next;
  const noteText = (
    <>
      {isWaiting || news === null ? null : (
        <ArrowRight
          aria-hidden="true"
          className="mr-1.5 inline h-3 w-3 align-[-2px]"
        />
      )}
      <span
        data-testid={news === next ? "report-next" : undefined}
        className={isUnknown ? "font-medium text-warning" : undefined}
      >
        {news}
      </span>
    </>
  );
  return (
    <ListRow
      id={row.id}
      title={title}
      link={
        <Link
          href={href}
          prefetch={false}
          data-report-row={row.id}
          data-row-kind={row.kind === "task" ? "task" : row.item.kind}
          data-testid="report-row"
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey) return;
            event.preventDefault();
            onOpen(event);
          }}
        />
      }
      state={isWaiting ? needWords.state : undefined}
      description={joinSentences([
        news ?? "",
        namePartyFor(viewerParticipantId, party),
        place,
        bandWords,
      ])}
      lead={
        <ParticipantAvatar
          size="row"
          displayName={party.displayName}
          participantId={party.participantId}
          senderKind={party.kind}
          primaryProvider={party.primaryProvider}
        />
      }
      aside={isOneLine && !layout.hasWho ? name : undefined}
      note={
        isOneLine ? undefined : layout.hasWho ? (
          noteText
        ) : (
          <span className="flex min-w-0 gap-2.5">
            <span className="max-w-1/2 shrink-0 text-ink-secondary">
              {name}
            </span>
            <span className="min-w-0 flex-1 truncate [unicode-bidi:plaintext]">
              {noteText}
            </span>
          </span>
        )
      }
      narrowNote={
        <>
          <span className="max-w-1/2 shrink-0 text-ink-secondary">{name}</span>
          <span className="min-w-0 flex-1 truncate [unicode-bidi:plaintext]">
            {isWaiting && kindWord !== null ? `${kindWord}. ` : null}
            {news}
          </span>
          {isWaiting ? <StateMark state="need" className="h-3 w-3" /> : null}
        </>
      }
      cells={
        <ListCells
          columns={layout.columns}
          cells={{
            who: (
              <span className="grid min-w-0">
                {name}
                {isOneLine ? null : (
                  <span className="truncate text-ink-muted">{place}</span>
                )}
              </span>
            ),
            band:
              band === null ? null : (
                <TimeBandLine
                  band={band}
                  state={bandState}
                  width={layout.bandWidth}
                  isOneLine={isOneLine}
                />
              ),
            action:
              verb === null || !isWaiting || hasPane ? null : (
                <CompactButton
                  variant="attention"
                  tabIndex={-1}
                  aria-hidden="true"
                  className="ml-2 w-20"
                  onClick={onOpen}
                >
                  {verb}
                </CompactButton>
              ),
          }}
        />
      }
      age={
        <time
          dateTime={row.newestAt}
          title={`${formatUtcDateTime(row.newestAt)} UTC`}
        >
          {age}
        </time>
      }
      isCurrent={isCurrent}
      isQuiet={isOneLine}
    />
  );
}

function useRowKeys(
  listRef: React.RefObject<HTMLDivElement | null>,
  activeId: string | null,
  mayUseKeys: () => boolean,
): void {
  function moveFocus(step: 1 | -1) {
    const rows = [
      ...(listRef.current?.querySelectorAll<HTMLElement>("[data-report-row]") ??
        []),
    ];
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
}

export function HomeRows({
  listRef,
  sections,
  counts,
  hasFilter,
  isAllAi,
  view,
  nowMs,
  ticks,
  layout,
  unknownResults,
  mayUseKeys,
  hrefOf,
  activeId,
  onOpen,
}: {
  readonly listRef: React.RefObject<HTMLDivElement | null>;
  readonly sections: readonly HomeSection[];
  readonly counts: HomePage["counts"];
  readonly hasFilter: boolean;
  readonly isAllAi: boolean;
  readonly view: WorkspaceShellView;
  readonly nowMs: number;
  readonly ticks: readonly BandTick[];
  readonly layout: HomeLayout;
  readonly unknownResults: ReadonlySet<string>;
  readonly mayUseKeys: () => boolean;
  readonly hrefOf: (row: HomeRow) => string;
  readonly activeId: string | null;
  readonly onOpen: (row: HomeRow, event: { readonly detail: number }) => void;
}): React.JSX.Element {
  useRowKeys(listRef, activeId, mayUseKeys);
  const twins = React.useMemo(
    () =>
      findApprovalsWithEqualWords(
        sections.flatMap(({ rows }) =>
          rows.flatMap((row) =>
            row.kind === "item" && !row.isGone ? [row.item] : [],
          ),
        ),
      ),
    [sections],
  );
  const plot = (
    <ListPlot columns={layout.columns}>
      <BandHours ticks={ticks} />
    </ListPlot>
  );
  return (
    <>
      {REPORT_GROUPS.map(({ id, title: usualTitle }) => {
        const title =
          isAllAi && id === "needs_you" ? NEED_WORDS.person.title : usualTitle;
        const rows =
          sections.find((section) => section.group === id)?.rows ?? [];
        if (rows.length === 0 && (hasFilter || id !== "needs_you")) return null;
        const items = rows.map((row) => (
          <HomeListRow
            key={row.id}
            row={row}
            group={id}
            view={view}
            nowMs={nowMs}
            layout={layout}
            href={hrefOf(row)}
            hasUnknownResult={unknownResults.has(row.id)}
            hasTwin={twins.has(row.id)}
            isAllAi={isAllAi}
            isCurrent={row.id === activeId}
            hasPane={activeId !== null}
            onOpen={(event) => onOpen(row, event)}
          />
        ));
        if (layout.isPhone && id === "needs_you" && rows.length > 0)
          return (
            <section key={id} data-slot="list-group">
              <h2 className="sr-only">
                {title} {counts[id]}
              </h2>
              <ul role="list" aria-label={title}>
                {items}
              </ul>
            </section>
          );
        return (
          <ListGroup
            key={id}
            title={title}
            fact={rows.length === 0 ? "Nothing waits" : counts[id]}
            mark={
              <StateMark
                state={rows.length === 0 ? "clear" : GROUP_MARKS[id]}
              />
            }
            plot={plot}
          >
            {items}
          </ListGroup>
        );
      })}
    </>
  );
}

export function HomeRowsEnd({
  hasMore,
  isLoadingMore,
  leftCount,
  hasOlderReports,
  onLoadMore,
}: {
  readonly hasMore: boolean;
  readonly isLoadingMore: boolean;
  readonly leftCount: number;
  readonly hasOlderReports: boolean;
  readonly onLoadMore: () => Promise<void>;
}): React.JSX.Element {
  return (
    <>
      {hasMore ? (
        <ListLine
          action={
            <CompactButton
              variant="ghost"
              disabled={isLoadingMore}
              onClick={onLoadMore}
            >
              {isLoadingMore ? "Loading more" : `Show more (${leftCount} left)`}
            </CompactButton>
          }
        />
      ) : null}
      {hasOlderReports ? (
        <ListLine>
          This workspace has much to show. Home has only the newest part.
        </ListLine>
      ) : null}
    </>
  );
}
