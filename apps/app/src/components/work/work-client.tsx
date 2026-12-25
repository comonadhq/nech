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
import { useHeldWork } from "./use-held-work";
import { useWork } from "./use-work";
import { useWorkAddress } from "./use-work-address";
import { WorkBar, WorkFilterLine } from "./work-header";
import { WORK_COLUMNS, WorkRows } from "./work-rows";
import { WorkEmpty, WorkFailed, WorkLoading } from "./work-states";

const ROWS_AT_START = 50;
const MOST_ROWS = 1_000;
const PHONE_BELOW_PX = 512;
const NO_WINDOWS: Windows = { finished: 0, closed: 0 };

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
  const openRow = ({ kind, itemId }: WorkRowDto) =>
    address.open({ kind, itemId });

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

  return (
    <div ref={measurePage} className="h-full">
      <ListPage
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
            text={[failure, changesText]
              .filter((part) => part !== "")
              .join(" ")}
            action={
              failure !== "" ? (
                <CompactButton
                  variant="inverse"
                  onClick={() => void work.refresh()}
                >
                  Try again
                </CompactButton>
              ) : (
                <CompactButton variant="inverse" onClick={held.takeNewOrder}>
                  Show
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
              onNewRequest={null}
            />
          ) : (
            <WorkRows
              groups={held.groups}
              reader={reader}
              activeId={openId}
              hrefOf={({ kind, itemId }) => address.hrefOf({ kind, itemId })}
              openGroups={openGroups}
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
