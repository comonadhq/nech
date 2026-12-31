"use client";

import { Alert, ColumnHeads, CompactButton, ListPage } from "@nech/ui";
import * as React from "react";
import {
  describeWorkFilters,
  type WorkPlace,
  type WorkRows as Windows,
} from "../../lib/work-address";
import {
  poolAvailability,
  uncheckedDependency,
} from "../../lib/work-dependencies";
import { findWorkRow } from "../../lib/work-order";
import type { WorkRowReader } from "../../lib/work-row";
import type {
  WorkGroupDto,
  WorkGroupId,
  WorkRowDto,
} from "../../lib/work-words";
import { formatConversationName } from "../list-page/conversation-name";
import { FilterPopover } from "../list-page/filter-popover";
import { useStateForKey } from "../list-page/use-state-for-key";
import { useNow } from "../use-now";
import { NewHandoff } from "./new-handoff";
import { NewRequest } from "./new-request";
import { useWork } from "./use-work";
import { useWorkFrame, type WorkPageProps } from "./use-work-frame";
import { useWorkNames } from "./use-work-names";
import { WorkBoard } from "./work-board";
import { TaskFilters } from "./work-filters";
import { WorkBar, WorkFilterLine } from "./work-header";
import { WorkItemPane } from "./work-item";
import { WORK_COLUMNS, WorkRows } from "./work-rows";
import { WorkEmpty, WorkFailed, WorkLoading } from "./work-states";

const ROWS_AT_START = 50;
const MOST_ROWS = 1_000;
const NO_WINDOWS: Windows = { finished: 0, closed: 0 };
const CARDS_AT_START = 10;

const fillBoard = (windows: Windows): Windows => ({
  ...windows,
  finished: Math.max(CARDS_AT_START, windows.finished ?? 0),
  closed: Math.max(CARDS_AT_START, windows.closed ?? 0),
});

const placeOf = ({
  kind,
  itemId,
}: Pick<WorkRowDto, "kind" | "itemId">): WorkPlace => ({
  open: { kind, itemId },
  form: null,
});

export function TasksPage({
  view,
  address,
  isPhone,
}: WorkPageProps): React.JSX.Element {
  const { filters, viewKey, openKey, form } = address;
  const openTask =
    address.openItem?.kind === "approval" ? null : address.openItem;
  const isBoard = address.view === "board" && !isPhone;
  const [chosenWindows, changeWindows] = useStateForKey(viewKey, NO_WINDOWS);
  const windows = isBoard ? fillBoard(chosenWindows) : chosenWindows;
  const work = useWork(view.workspace.slug, filters, windows);
  const { page } = work;
  const failure = page === undefined ? "" : work.error;
  const frame = useWorkFrame<WorkRowDto, WorkGroupDto>({
    view,
    address,
    latest: page?.groups,
    isSettled: !work.isOfOtherFilters,
    orderKey: `${viewKey} ${Object.values(windows).join()}`,
    failure,
    thing: "task",
    refresh: work.refresh,
    placeOf,
  });
  const { focus, held, news, store, moveOn, readNewOrder } = frame;
  const names = useWorkNames(view, page?.groups);
  const ownNowMs = useNow();
  const observedAtMs = page === undefined ? 0 : Date.parse(page.observedAt);
  const reader: WorkRowReader = {
    dependencies: work.dependencies,
    participantId: view.viewer.participantId,
    capabilities: view.viewer.capabilities,
    nowMs: ownNowMs === null ? observedAtMs : ownNowMs + work.clockOffsetMs,
    formatChat: (conversation) => formatConversationName(conversation, view),
  };
  const openGroups = React.useMemo(
    () =>
      new Set(
        (["finished", "closed"] as const).filter(
          (group) => (chosenWindows[group] ?? 0) > 0,
        ),
      ),
    [chosenWindows],
  );
  const total = (page?.groups ?? []).reduce((sum, { count }) => sum + count, 0);

  function changeWindow(group: WorkGroupId, rows: number) {
    changeWindows((before) => ({ ...before, [group]: rows }));
  }
  function showMore({ group, rows }: WorkGroupDto) {
    changeWindow(group, Math.min(MOST_ROWS, rows.length + ROWS_AT_START));
  }
  const openForm = (place: WorkPlace) => frame.open(place, { detail: 1 });
  const askForWork = () => openForm({ open: null, form: "request" });
  const passWorkOn = () => openForm({ open: null, form: "handoff" });

  const pool = poolAvailability(page?.groups ?? [], work.dependencies);
  const dependencyAlert =
    work.dependencies.kind === "error" ? (
      <Alert
        tone="danger"
        className="m-2 flex flex-wrap items-center justify-between gap-2"
      >
        <span>{work.dependencies.message}</span>
        <CompactButton
          variant="secondary"
          size="form"
          onClick={work.retryDependencies}
        >
          Try again
        </CompactButton>
      </Alert>
    ) : null;
  const filterProps = {
    pool,
    filters,
    names,
    page,
    onChange: address.changeFilters,
    onClear: address.clearFilters,
  };
  function renderPane(): React.ReactNode {
    if (openKey === null || address.isClosing) return null;
    if (form !== null) {
      const goBack = () =>
        openTask === null
          ? address.goToList()
          : moveOn({ open: openTask, form: null });
      const common = {
        view,
        filters,
        store,
        onClose: goBack,
        onSent: (itemId: string, title: string) => {
          news.showDone(
            form === "request"
              ? `Request sent. ${title}`
              : `Passed on. ${title}`,
          );
          if (news.isOpenNow(openKey)) moveOn(placeOf({ kind: form, itemId }));
          void readNewOrder();
        },
        onNotSent: frame.tellNotDecided,
        onDiscarded: (bringBack: () => boolean) => {
          goBack();
          news.showDiscarded(() => {
            address.open({ open: openTask, form });
            return bringBack();
          });
        },
      };
      return form === "request" ? (
        <NewRequest key={openKey} {...common} />
      ) : (
        <NewHandoff key={openKey} {...common} from={openTask} />
      );
    }
    return openTask === null ? null : (
      <WorkItemPane
        key={openKey}
        open={openTask}
        unchecked={uncheckedDependency(work.dependencies)}
        note={isPhone ? dependencyAlert : null}
        groups={held.groups}
        row={findWorkRow(held.groups, openTask.itemId)}
        view={view}
        names={names}
        nowMs={reader.nowMs}
        store={store}
        headingRef={focus.headingRef}
        mayUseKeys={frame.mayUseKeys}
        onClose={address.goToList}
        onPassOn={() => openForm({ open: openTask, form: "handoff" })}
        onDone={(text) => frame.showAfter(openTask.itemId, text)}
        onNotDecided={frame.tellNotDecided}
        onChanged={readNewOrder}
      />
    );
  }

  const Rows = isBoard ? WorkBoard : WorkRows;
  return (
    <ListPage
      pane={renderPane()}
      bar={
        <WorkBar
          {...filterProps}
          titleRef={focus.summaryRef}
          onNewRequest={askForWork}
          onPassWorkOn={passWorkOn}
        />
      }
      filterLine={
        <WorkFilterLine
          chips={describeWorkFilters(filters, names, pool)}
          filter={
            <FilterPopover onClear={address.clearFilters}>
              <TaskFilters {...filterProps} />
            </FilterPopover>
          }
          onChange={address.changeFilters}
          view={address.view}
          isPhone={isPhone}
          columns={
            isBoard ? null : (
              <ColumnHeads columns={WORK_COLUMNS} age="Changed" />
            )
          }
          onChangeView={address.changeView}
          onRemoved={() => focus.summaryRef.current?.focus()}
        />
      }
      notice={frame.notice}
    >
      {dependencyAlert}
      <div ref={focus.listRef}>
        {page === undefined ? (
          work.error === "" ? (
            <WorkLoading />
          ) : (
            <WorkFailed text={work.error} onRetry={() => void work.refresh()} />
          )
        ) : total === 0 &&
          held.groups.every(({ rows }) => rows.length === 0) ? (
          <WorkEmpty
            hasFilter={address.hasFilter}
            onClearFilters={address.clearFilters}
            onNewRequest={askForWork}
          />
        ) : (
          <Rows
            groups={held.groups}
            reader={reader}
            activeId={form === null ? openKey : null}
            hrefOf={(row) => address.hrefOf(placeOf(row))}
            openGroups={openGroups}
            unknownResults={frame.unknownResults}
            isReading={work.isReading && work.isOfOtherFilters}
            hasMoreOpenItems={page.hasMoreOpenItems}
            onToggleGroup={(group, isOpen) =>
              changeWindow(group, isOpen ? ROWS_AT_START : 0)
            }
            onShowMore={showMore}
            onOpen={(row, event) => frame.open(placeOf(row), event)}
          />
        )}
      </div>
    </ListPage>
  );
}
