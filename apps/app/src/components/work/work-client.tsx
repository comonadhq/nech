"use client";

import {
  ColumnHeads,
  CompactButton,
  ListPage,
  NoticeLine,
  useShortcut,
} from "@nech/ui";
import * as React from "react";
import type { WorkNames, WorkRows as Windows } from "../../lib/work-address";
import {
  describeNotDecided,
  type NotDecidedItem,
} from "../../lib/decision-news";
import { findWorkRow } from "../../lib/work-order";
import { formatWorkParty, type WorkRowReader } from "../../lib/work-row";
import type {
  WorkGroupDto,
  WorkGroupId,
  WorkRowDto,
} from "../../lib/work-words";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { formatDirectMessageLabel } from "../chrome/mobile-shell-model";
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
import { WorkBar, WorkFilterLine } from "./work-header";
import { WORK_COLUMNS, WorkRows } from "./work-rows";
import { WorkItemPane } from "./work-item";
import { WorkEmpty, WorkFailed, WorkLoading } from "./work-states";

const ROWS_AT_START = 50;
const MOST_ROWS = 1_000;
const PHONE_BELOW_PX = 512;
const NO_WINDOWS: Windows = { finished: 0, closed: 0 };

type News =
  | { readonly kind: "done"; readonly text: string }
  | { readonly kind: "not_decided"; readonly item: NotDecidedItem };
const NO_NEWS: News = { kind: "done", text: "" };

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

function useWorkNames(
  view: WorkspaceShellView,
  groups: readonly WorkGroupDto[] | undefined,
): WorkNames {
  return React.useMemo(() => {
    const viewerId = view.viewer.participantId;
    const people = new Map<string, WorkRowDto["starter"]>();
    for (const {
      participantId,
      displayName,
      kind,
      directory,
    } of view.participants)
      people.set(participantId, {
        participantId,
        displayName,
        kind,
        primaryProvider: null,
        ownerParticipantId: directory?.ownerParticipantId ?? null,
        ownerDisplayName: directory?.ownerDisplayName ?? null,
      });
    for (const { starter, holder } of (groups ?? []).flatMap(
      ({ rows }) => rows,
    ))
      for (const person of holder === null ? [starter] : [starter, holder])
        people.set(person.participantId, person);
    const chats = new Map([
      ...view.channels.map(
        ({ conversationId, slug }) => [conversationId, `#${slug}`] as const,
      ),
      ...view.directMessages.map(
        (chat) =>
          [
            chat.conversationId,
            formatDirectMessageLabel(chat, viewerId),
          ] as const,
      ),
    ]);
    return {
      viewerId,
      person: (id) => {
        const person = people.get(id);
        return person === undefined ? null : formatWorkParty(person, viewerId);
      },
      chat: (id) => chats.get(id) ?? null,
    };
  }, [view, groups]);
}

export function WorkClient({
  view,
}: {
  readonly view: WorkspaceShellView;
}): React.JSX.Element {
  const address = useWorkAddress();
  const { filters, viewKey, openItem } = address;
  const openId = openItem?.itemId ?? null;
  const [windows, changeWindows] = useStateForKey(viewKey, NO_WINDOWS);
  const work = useWork(view.workspace.slug, filters, windows);
  const { page } = work;
  const focus = useListFocus({ openId, hasRows: page !== undefined });
  const held = useHeldWork({
    latest: page?.groups,
    isSettled: !work.isOfOtherFilters,
    viewKey: `${viewKey} ${Object.values(windows).join()}`,
    isItemOpen: openId !== null && !address.isClosing,
    listRef: focus.listRef,
  });
  const names = useWorkNames(view, page?.groups);
  const mayUseKeys = useMayUseKeys();
  useRowKeys(focus.listRef, openId, mayUseKeys);
  useShortcut("escape", address.goToList, { when: () => openId !== null });
  const [pageWidth, measurePage] = usePageWidth();
  const isPhone = pageWidth !== null && pageWidth < PHONE_BELOW_PX;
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
          (group) => (windows[group] ?? 0) > 0,
        ),
      ),
    [windows],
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
  const [news, setNews] = React.useState(NO_NEWS);
  const latestOpenId = React.useRef(openId);
  React.useLayoutEffect(() => {
    latestOpenId.current = openId;
  });
  const workspaceId = view.workspace.id;
  React.useEffect(
    () =>
      stores.tellOnHome({
        workspaceId,
        show: (item) => {
          if (latestOpenId.current !== item.itemId)
            setNews({ kind: "not_decided", item });
        },
      }),
    [stores, workspaceId],
  );
  React.useEffect(() => {
    if (openId !== null) stores.forgetNotDecided(openId);
  }, [stores, openId]);
  function openRow(
    { kind, itemId }: WorkRowDto,
    { detail }: { readonly detail: number },
  ) {
    if (detail > 0) focus.openWithOnePress();
    setNews(NO_NEWS);
    address.open({ kind, itemId });
  }
  const isWaitingForViewer =
    filters.show === "waiting" && filters.who === view.viewer.participantId;
  function showAfter(itemId: string, text: string) {
    setNews({ kind: "done", text });
    if (!isWaitingForViewer || latestOpenId.current !== itemId) return;
    const waiting = held.groups.flatMap(({ rows }) => rows);
    const place = waiting.findIndex((row) => row.itemId === itemId);
    const next = waiting[place + 1] ?? waiting[place - 1];
    if (next === undefined) return;
    focus.readNextRow();
    focus.keepOnNextMove();
    address.moveOpenTo({ kind: next.kind, itemId: next.itemId });
  }
  const newsText =
    news.kind === "done" ? news.text : describeNotDecided(news.item, false);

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

  function renderNoticeAction(): React.ReactNode {
    const [label, onPress] =
      news.kind === "not_decided"
        ? ([
            "Open",
            () => {
              const { itemId, href } = news.item;
              setNews(NO_NEWS);
              address.open({
                kind: href.includes("handoffId") ? "handoff" : "request",
                itemId,
              });
            },
          ] as const)
        : failure !== ""
          ? (["Try again", () => void work.refresh()] as const)
          : held.changes > 0
            ? (["Show", held.takeNewOrder] as const)
            : [null, () => undefined];
    return label === null ? null : (
      <CompactButton variant="inverse" onClick={onPress}>
        {label}
      </CompactButton>
    );
  }

  return (
    <div ref={measurePage} className="h-full">
      <ListPage
        pane={
          openItem === null || address.isClosing ? null : (
            <WorkItemPane
              key={openItem.itemId}
              open={openItem}
              row={findWorkRow(held.groups, openItem.itemId)}
              view={view}
              names={names}
              nowMs={reader.nowMs}
              store={store}
              headingRef={focus.headingRef}
              mayUseKeys={mayUseKeys}
              onClose={address.goToList}
              onDone={(text) => showAfter(openItem.itemId, text)}
              onNotDecided={(notDecided) =>
                stores.tellNotDecided({
                  ...notDecided,
                  workspaceId,
                  itemId: openItem.itemId,
                  href: `/w/${view.workspace.slug}/work${address.hrefOf(openItem)}`,
                })
              }
              onChanged={async () => {
                await work.refresh();
                held.takeNewOrder();
              }}
            />
          )
        }
        bar={
          <WorkBar
            {...filterProps}
            titleRef={focus.summaryRef}
            onNewRequest={null}
          />
        }
        filterLine={
          <WorkFilterLine
            {...filterProps}
            view={address.view}
            isPhone={isPhone}
            columns={<ColumnHeads columns={WORK_COLUMNS} age="Changed" />}
            onChangeView={address.changeView}
            onRemoved={() => focus.summaryRef.current?.focus()}
          />
        }
        notice={
          <NoticeLine
            text={[newsText, failure, changesText]
              .filter((part) => part !== "")
              .join(" ")}
            action={renderNoticeAction()}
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
              onNewRequest={null}
            />
          ) : (
            <WorkRows
              groups={held.groups}
              reader={reader}
              activeId={openId}
              hrefOf={({ kind, itemId }) => address.hrefOf({ kind, itemId })}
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
