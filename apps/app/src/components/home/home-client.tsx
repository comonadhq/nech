"use client";

import { ColumnHeads, ListPage, ListPlot, useShortcut } from "@nech/ui";
import { useRouter } from "next/navigation";
import * as React from "react";
import {
  findClockOffsetMs,
  findNextNeed,
  type HomeRow,
} from "../../lib/agent-reports-model";
import {
  isNewsOfPage,
  type NotDecided,
  type NotDecidedItem,
} from "../../lib/decision-news";
import type { AiSetupLinks } from "../../lib/env";
import { layoutHome } from "../../lib/home-layout";
import { formatClock, listTicks } from "../../lib/time-band";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { AiSetupDialog } from "../ai-setup/ai-setup-dialog";
import { AskQuestion } from "../knowledge/ask-question-dialog";
import { useIsOnPage } from "../use-is-on-page";
import { useNow } from "../use-now";
import { useDecisionStores, useUnknownResults } from "./decision-store";
import { HomeBar, HomeFilterLine } from "./home-header";
import { HomeNotice, NO_NEWS } from "./home-news";
import { HomePane, MissingRow } from "./home-pane";
import { HomeRows, HomeRowsEnd } from "./home-rows";
import {
  HomeEmpty,
  HomeFailed,
  HomeLoading,
  ReadOnlyLine,
} from "./home-states";
import { findLeftText } from "./left-text";
import { useNeedsYouCount } from "./needs-you-count";
import { BandHours, BandScale } from "./time-band";
import { useAgentReports } from "./use-agent-reports";
import { useHomeAddress } from "./use-home-address";
import { useListFocus } from "../list-page/use-list-focus";
import { useHomeRows } from "./use-home-rows";
import { useMayUseKeys } from "../list-page/use-may-use-keys";
import { useRowSearch } from "./use-row-search";
import { useStateForKey } from "../list-page/use-state-for-key";

function useLastKnown<T>(value: T | undefined): T | undefined {
  const [last, setLast] = React.useState(value);
  if (value !== undefined && value !== last) setLast(value);
  return value ?? last;
}

const NO_LAYOUT = layoutHome(0, false);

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

export function HomeClient({
  view,
  aiSetupLinks,
}: {
  readonly view: WorkspaceShellView;
  readonly aiSetupLinks: AiSetupLinks;
}): React.JSX.Element {
  const router = useRouter();
  const homePath = `/w/${view.workspace.slug}`;
  const address = useHomeAddress();
  const { filters, hasFilter, openId } = address;
  const data = useAgentReports(view.workspace.slug, filters);
  const { rows: latest, firstPage } = data;
  const list = useHomeRows({
    latest,
    readAtMs: data.readAtMs,
    isLost: data.isLost,
    isComplete: data.isComplete,
    viewKey: address.viewKey,
    openId,
  });
  const { active, carried } = list;
  const isSearching = useRowSearch(
    openId !== null &&
      !address.isClosing &&
      (carried === "missing" || (active === undefined && carried === "no")),
    data,
  );
  const focus = useListFocus({ openId, hasRows: firstPage !== undefined });
  const [news, changeNews] = useStateForKey(address.viewKey, NO_NEWS);
  const stores = useDecisionStores();
  const workspaceId = view.workspace.id;
  const store = stores.find(workspaceId, view.viewer.participantId);
  const unknownResults = useUnknownResults(store);
  const mayUseKeys = useMayUseKeys();
  const allNeeds = useNeedsYouCount();
  const [addAiOpen, setAddAiOpen] = React.useState(false);
  const [isAsking, setIsAsking] = React.useState(false);
  const ownNowMs = useNow();
  const knownPage = useLastKnown(firstPage);
  const observedAtMs =
    knownPage === undefined ? 0 : Date.parse(knownPage.observedAt);
  const isReadOnly = knownPage?.isReadOnly === true;
  const nowMs =
    ownNowMs === null || knownPage === undefined
      ? ownNowMs
      : ownNowMs + findClockOffsetMs([knownPage]);
  const [pageWidth, measurePage] = usePageWidth();

  const isCarriedInCache = carried === "stale" && latest !== undefined;
  const { refresh } = data;
  React.useEffect(() => {
    if (isCarriedInCache) void refresh();
  }, [isCarriedInCache, refresh]);
  const drop = React.useRef(address.dropOpenRow);
  React.useLayoutEffect(() => {
    drop.current = address.dropOpenRow;
  });
  React.useEffect(() => {
    if (carried === "gone") drop.current();
  }, [carried]);

  const isOnPage = useIsOnPage();
  const current = React.useRef({ sections: list.sections, openId });
  React.useLayoutEffect(() => {
    current.current = { sections: list.sections, openId };
  });

  function open(row: HomeRow, { detail }: { readonly detail: number }) {
    if (detail > 0) focus.openWithOnePress();
    changeNews(() => NO_NEWS);
    address.open(row.id);
  }
  function close() {
    if (openId !== null) address.goToList();
  }
  useShortcut("escape", close, { when: () => openId !== null });

  async function showAfterDecision(decidedId: string, text: string) {
    const { sections } = current.current;
    await data.forget(decidedId);
    if (!isOnPage.current) return;
    changeNews(() => ({ kind: "done", text }));
    list.dropRow(decidedId);
    if (current.current.openId !== decidedId) return;
    const next = findNextNeed(sections, decidedId);
    focus.readNextRow();
    if (next === null) address.goToList();
    else {
      focus.keepOnNextMove();
      address.moveOpenTo(next.id);
    }
  }
  function tellNotDecided(itemId: string, notDecided: NotDecided) {
    stores.tellNotDecided({
      ...notDecided,
      workspaceId,
      itemId,
      href: `${homePath}?report=${itemId}`,
    });
  }
  React.useEffect(
    () =>
      stores.tellOnHome({
        workspaceId,
        show: (item: NotDecidedItem) => {
          if (current.current.openId !== item.itemId)
            changeNews(() => ({ kind: "not_decided", item }));
        },
      }),
    [stores, workspaceId, changeNews],
  );
  const isNewsItemOver =
    news.kind === "not_decided" &&
    isNewsOfPage(news.item, homePath) &&
    data.isComplete &&
    !hasFilter &&
    latest?.some(({ id }) => id === news.item.itemId) === false;
  React.useEffect(() => {
    if (openId !== null) stores.forgetNotDecided(openId);
  }, [stores, openId]);

  const total = Object.values(firstPage?.counts ?? {}).reduce(
    (sum, count) => sum + count,
    0,
  );
  const canAddAi = view.viewer.role !== "contact";
  const addAi = canAddAi ? () => setAddAiOpen(true) : null;
  const ask =
    view.viewer.canSend && !isReadOnly ? () => setIsAsking(true) : null;
  const shownNowMs = nowMs ?? observedAtMs;
  const layout =
    pageWidth === null ? NO_LAYOUT : layoutHome(pageWidth, openId !== null);
  const ticks = listTicks(shownNowMs);
  const isEmpty =
    total === 0 && list.sections.every(({ rows }) => rows.length === 0);
  const filterProps = {
    view,
    filters,
    hasFilter,
    choices: firstPage,
    onChange: address.changeFilters,
  };

  const nextNeed = openId === null ? null : findNextNeed(list.sections, openId);

  function renderPane(): React.ReactNode {
    if (active !== undefined)
      return (
        <HomePane
          key={active.id}
          row={active}
          isListed={list.isActiveListed || carried !== "no"}
          isListComplete={data.isComplete}
          isReadOnly={isReadOnly}
          mayUseKeys={mayUseKeys}
          view={view}
          nowMs={nowMs}
          observedAtMs={observedAtMs}
          store={store}
          headingRef={focus.headingRef}
          onShowNext={
            nextNeed === null
              ? null
              : () => {
                  focus.readNextRow();
                  open(nextNeed, { detail: 0 });
                }
          }
          onClose={close}
          onDecided={(text) => void showAfterDecision(active.id, text)}
          onNotDecided={(news) => tellNotDecided(active.id, news)}
          onChanged={() => void data.refresh()}
        />
      );
    if (openId === null || address.isClosing) return null;
    if (firstPage === undefined) return null;
    return (
      <MissingRow
        left={findLeftText(store, openId)}
        isSearching={isSearching}
        hasMore={data.hasMore}
        isLoadingMore={data.loadingMore}
        loadMore={data.loadMore}
        onLookInAll={
          filters.whose === "all" && !hasFilter ? null : address.lookInAll
        }
        headingRef={focus.headingRef}
        onClose={close}
      />
    );
  }

  return (
    <div ref={measurePage} className="h-full">
      <ListPage
        bar={
          <HomeBar
            {...filterProps}
            titleRef={focus.summaryRef}
            needs={
              filters.whose === "mine" && !hasFilter
                ? (firstPage?.counts.needs_you ?? null)
                : allNeeds
            }
            counts={firstPage?.counts}
            onAddAi={addAi}
            onAsk={ask}
          />
        }
        filterLine={
          <HomeFilterLine
            {...filterProps}
            isPhone={layout.isPhone}
            onRemoved={() => focus.summaryRef.current?.focus()}
            columns={
              layout.bandWidth === 0 ? null : (
                <ColumnHeads
                  columns={layout.columns}
                  age={openId === null ? "Last message" : undefined}
                  plot={
                    <BandScale
                      ticks={ticks}
                      nowText={formatClock(shownNowMs)}
                      width={layout.bandWidth}
                    />
                  }
                />
              )
            }
          />
        }
        plot={
          isEmpty ? null : (
            <ListPlot columns={layout.columns}>
              <BandHours ticks={ticks} />
            </ListPlot>
          )
        }
        notice={
          <HomeNotice
            failure={
              data.error === "" || firstPage === undefined
                ? null
                : { text: data.error, onRetry: () => void data.refresh() }
            }
            news={news}
            isItemOver={isNewsItemOver}
            onOpenItem={(item) => {
              changeNews(() => NO_NEWS);
              if (isNewsOfPage(item, homePath)) address.open(item.itemId);
              else router.push(item.href);
            }}
            newOrder={
              list.hasNewOrder
                ? {
                    newNeeds: list.newNeeds,
                    isAllAi: filters.whose === "all",
                    onShow: list.takeNewOrder,
                  }
                : null
            }
          />
        }
        pane={renderPane()}
      >
        <div ref={focus.listRef}>
          {isReadOnly ? <ReadOnlyLine view={view} /> : null}
          {firstPage === undefined ? (
            data.error === "" ? (
              <HomeLoading />
            ) : (
              <HomeFailed
                text={data.error}
                onRetry={() => void data.refresh()}
              />
            )
          ) : isEmpty ? (
            <HomeEmpty
              hasFilter={hasFilter}
              onClearFilters={() =>
                address.changeFilters({
                  ai: null,
                  conversation: null,
                  stage: null,
                })
              }
              onShowAll={
                filters.whose === "mine"
                  ? () => address.changeFilters({ whose: "all" })
                  : null
              }
              onAddAi={addAi}
            />
          ) : (
            <HomeRows
              listRef={focus.listRef}
              sections={list.sections}
              counts={firstPage.counts}
              hasFilter={hasFilter}
              isAllAi={filters.whose === "all"}
              view={view}
              nowMs={shownNowMs}
              ticks={ticks}
              layout={layout}
              unknownResults={unknownResults}
              mayUseKeys={mayUseKeys}
              hrefOf={(row) => address.hrefOf(row.id)}
              activeId={openId}
              onOpen={open}
            />
          )}
          {firstPage === undefined ? null : (
            <HomeRowsEnd
              hasMore={data.hasMore}
              isLoadingMore={data.loadingMore}
              leftCount={total - (latest?.length ?? 0)}
              hasOlderReports={firstPage.hasOlderReports}
              onLoadMore={() => data.loadMore().then(list.takeNewOrder)}
            />
          )}
        </div>
      </ListPage>
      {isAsking ? (
        <AskQuestion
          view={view}
          onCreated={() =>
            changeNews(() => ({
              kind: "done",
              text: "Question sent. The answer comes to All questions.",
            }))
          }
          onClose={() => setIsAsking(false)}
        />
      ) : null}
      {canAddAi ? (
        <AiSetupDialog
          open={addAiOpen}
          onOpenChange={setAddAiOpen}
          workspaceSlug={view.workspace.slug}
          links={aiSetupLinks}
          onClosed={() => void data.refresh()}
        />
      ) : null}
    </div>
  );
}
