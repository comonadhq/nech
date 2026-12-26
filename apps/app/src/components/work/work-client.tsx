"use client";

import {
  ColumnHeads,
  CompactButton,
  ListPage,
  NoticeLine,
  useShortcut,
} from "@nech/ui";
import * as React from "react";
import type { NotDecided } from "../../lib/decision-news";
import type { WorkPlace, WorkRows as Windows } from "../../lib/work-address";
import { findWorkRow } from "../../lib/work-order";
import type { WorkRowReader } from "../../lib/work-row";
import type {
  WorkGroupDto,
  WorkGroupId,
  WorkRowDto,
} from "../../lib/work-words";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { formatConversationName } from "../list-page/conversation-name";
import { useListFocus } from "../list-page/use-list-focus";
import { useMayUseKeys } from "../list-page/use-may-use-keys";
import { useRowKeys } from "../list-page/use-row-keys";
import { useStateForKey } from "../list-page/use-state-for-key";
import { useNow } from "../use-now";
import { useDecisionStores, useUnknownResults } from "../home/decision-store";
import { useHeldWork } from "./use-held-work";
import { useWork } from "./use-work";
import { useWorkAddress } from "./use-work-address";
import { useWorkNames } from "./use-work-names";
import { useWorkNews } from "./use-work-news";
import { NewHandoff } from "./new-handoff";
import { NewRequest } from "./new-request";
import { WorkBoard } from "./work-board";
import { WorkBar, WorkFilterLine } from "./work-header";
import { WORK_COLUMNS, WorkRows } from "./work-rows";
import { WorkItemPane } from "./work-item";
import { WorkEmpty, WorkFailed, WorkLoading } from "./work-states";

const ROWS_AT_START = 50;
const MOST_ROWS = 1_000;
const PHONE_BELOW_PX = 512;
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

function usePageWidth(): readonly [
  number | null,
  React.RefCallback<HTMLElement>,
] {
  const [width, setWidth] = React.useState<number | null>(null);
  const measure = React.useCallback((element: HTMLElement | null) => {
    if (element === null) return;
    const read = () => setWidth(element.clientWidth);
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [width, measure];
}

export function WorkClient({
  view,
}: {
  readonly view: WorkspaceShellView;
}): React.JSX.Element {
  const address = useWorkAddress();
  const { filters, viewKey, openItem, openKey, form } = address;
  const [pageWidth, measurePage] = usePageWidth();
  const isPhone = pageWidth !== null && pageWidth < PHONE_BELOW_PX;
  const isBoard = address.view === "board" && !isPhone;
  const [chosenWindows, changeWindows] = useStateForKey(viewKey, NO_WINDOWS);
  const windows = isBoard ? fillBoard(chosenWindows) : chosenWindows;
  const work = useWork(view.workspace.slug, filters, windows);
  const { page } = work;
  const focus = useListFocus({ openId: openKey, hasRows: page !== undefined });
  const held = useHeldWork({
    latest: page?.groups,
    isSettled: !work.isOfOtherFilters,
    viewKey: `${viewKey} ${Object.values(windows).join()}`,
    isItemOpen: openKey !== null && !address.isClosing,
    listRef: focus.listRef,
  });
  const names = useWorkNames(view, page?.groups);
  const mayUseKeys = useMayUseKeys();
  useRowKeys(focus.listRef, openKey, mayUseKeys);
  useShortcut("escape", address.goToList, {
    when: () => openKey !== null && form === null,
  });
  const ownNowMs = useNow();
  const observedAtMs = page === undefined ? 0 : Date.parse(page.observedAt);
  const reader: WorkRowReader = {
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
  const stores = useDecisionStores();
  const store = stores.find(view.workspace.id, view.viewer.participantId);
  const unknownResults = useUnknownResults(store);
  const workspaceId = view.workspace.id;
  const news = useWorkNews({
    stores,
    workspaceId,
    openKey,
    onOpen: address.open,
  });
  function openRow(row: WorkRowDto, { detail }: { readonly detail: number }) {
    if (detail > 0) focus.openWithOnePress();
    news.clear();
    address.open(placeOf(row));
  }
  function openForm(place: WorkPlace) {
    focus.openWithOnePress();
    news.clear();
    address.open(place);
  }
  const askForWork = () => openForm({ open: null, form: "request" });
  const passWorkOn = () => openForm({ open: null, form: "handoff" });
  const isWaitingForViewer =
    filters.show === "waiting" && filters.who === view.viewer.participantId;
  function moveOn(place: WorkPlace) {
    focus.readNextRow();
    focus.keepOnNextMove();
    address.moveOpenTo(place);
  }
  function showAfter(itemId: string, text: string) {
    news.showDone(text);
    if (!isWaitingForViewer || !news.isOpenNow(itemId)) return;
    const waiting = held.groups.flatMap(({ rows }) => rows);
    const place = waiting.findIndex((row) => row.itemId === itemId);
    const next = waiting[place + 1] ?? waiting[place - 1];
    if (next !== undefined) moveOn(placeOf(next));
  }
  async function readNewOrder() {
    await work.refresh();
    held.takeNewOrder();
  }
  const tellNotDecided = (notDecided: NotDecided) => {
    if (openKey !== null)
      stores.tellNotDecided({
        ...notDecided,
        workspaceId,
        itemId: openKey,
        href: `/w/${view.workspace.slug}/work${address.hrefOf({ open: openItem, form })}`,
      });
  };

  const filterProps = {
    filters,
    names,
    page,
    onChange: address.changeFilters,
    onClear: address.clearFilters,
  };
  const changesText =
    held.changes === 0
      ? ""
      : held.changes === 1
        ? "One task changed."
        : `${held.changes} tasks changed.`;
  const failure = page === undefined ? "" : work.error;

  const noticeAction =
    news.action ??
    (failure !== ""
      ? { label: "Try again", onPress: () => void work.refresh() }
      : held.changes > 0
        ? { label: "Show", onPress: held.takeNewOrder }
        : null);

  function renderPane(): React.ReactNode {
    if (openKey === null || address.isClosing) return null;
    if (form !== null) {
      const goBack = () =>
        openItem === null
          ? address.goToList()
          : moveOn({ open: openItem, form: null });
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
        onNotSent: tellNotDecided,
        onDiscarded: (bringBack: () => void) => {
          goBack();
          news.showDiscarded(() => {
            bringBack();
            address.open({ open: openItem, form });
          });
        },
      };
      return form === "request" ? (
        <NewRequest key={openKey} {...common} />
      ) : (
        <NewHandoff key={openKey} {...common} from={openItem} />
      );
    }
    return openItem === null ? null : (
      <WorkItemPane
        key={openKey}
        open={openItem}
        row={findWorkRow(held.groups, openItem.itemId)}
        view={view}
        names={names}
        nowMs={reader.nowMs}
        store={store}
        headingRef={focus.headingRef}
        mayUseKeys={mayUseKeys}
        onClose={address.goToList}
        onPassOn={() => openForm({ open: openItem, form: "handoff" })}
        onDone={(text) => showAfter(openItem.itemId, text)}
        onNotDecided={tellNotDecided}
        onChanged={readNewOrder}
      />
    );
  }

  const Rows = isBoard ? WorkBoard : WorkRows;
  return (
    <div ref={measurePage} className="h-full">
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
            {...filterProps}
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
        notice={
          <NoticeLine
            text={[news.text, failure, changesText]
              .filter((part) => part !== "")
              .join(" ")}
            action={
              noticeAction === null ? null : (
                <CompactButton variant="inverse" onClick={noticeAction.onPress}>
                  {noticeAction.label}
                </CompactButton>
              )
            }
          />
        }
      >
        <div ref={focus.listRef}>
          {page === undefined ? (
            work.error === "" ? (
              <WorkLoading />
            ) : (
              <WorkFailed
                text={work.error}
                onRetry={() => void work.refresh()}
              />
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
              unknownResults={unknownResults}
              isReading={work.isReading && work.isOfOtherFilters}
              hasMoreOpenItems={page.hasMoreOpenItems}
              onToggleGroup={(group, isOpen) =>
                changeWindow(group, isOpen ? ROWS_AT_START : 0)
              }
              onShowMore={showMore}
              onOpen={openRow}
            />
          )}
        </div>
      </ListPage>
    </div>
  );
}
