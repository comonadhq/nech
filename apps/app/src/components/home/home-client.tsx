"use client";

import { ColumnHeads, ListPage, ListPlot, useShortcut } from "@nech/ui";
import * as React from "react";
import { findNextNeed, type HomeRow } from "../../lib/agent-reports-model";
import type { AiSetupLinks } from "../../lib/env";
import { layoutHome } from "../../lib/home-layout";
import { formatClock, listTicks } from "../../lib/time-band";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { AiSetupDialog } from "../ai-setup/ai-setup-dialog";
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
import { useNeedsYouCount } from "./needs-you-count";
import { BandHours, BandScale } from "./time-band";
import { useAgentReports } from "./use-agent-reports";
import { useHomeAddress } from "./use-home-address";
import { useHomeFocus } from "./use-home-focus";
import { useHomeRows } from "./use-home-rows";
import { useMayUseKeys } from "./use-may-use-keys";
import { useRowSearch } from "./use-row-search";
import { useStateForKey } from "./use-state-for-key";

function useIsOnPage(): React.RefObject<boolean> {
  const isOnPage = React.useRef(false);
  React.useEffect(() => {
    isOnPage.current = true;
    return () => {
      isOnPage.current = false;
    };
  }, []);
  return isOnPage;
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
  const address = useHomeAddress();
  const { filters, hasFilter, openId } = address;
  const data = useAgentReports(view.workspace.slug, filters);
  const { rows: latest, firstPage } = data;
  const list = useHomeRows({
    latest,
    isLost: data.isLost,
    isComplete: data.isComplete,
    viewKey: address.viewKey,
    openId,
  });
  const { active, hasLeftView } = list;
  const isSearching = useRowSearch(
    openId !== null &&
      active === undefined &&
      !hasLeftView &&
      !address.isClosing,
    data,
  );
  const focus = useHomeFocus({ openId });
  const [news, changeNews] = useStateForKey(address.viewKey, NO_NEWS);
  const stores = useDecisionStores();
  const store = stores.find(view.workspace.id, view.viewer.participantId);
  const unknownResults = useUnknownResults(store);
  const mayUseKeys = useMayUseKeys();
  const allNeeds = useNeedsYouCount();
  const [addAiOpen, setAddAiOpen] = React.useState(false);
  const ownNowMs = useNow();
  const nowMs = ownNowMs === null ? null : ownNowMs + data.clockOffsetMs;
  const [pageWidth, measurePage] = usePageWidth();

  const { dropOpenRow } = address;
  const dropLatest = React.useRef(dropOpenRow);
  React.useLayoutEffect(() => {
    dropLatest.current = dropOpenRow;
  });
  React.useEffect(() => {
    if (hasLeftView) dropLatest.current();
  }, [hasLeftView]);

  const isOnPage = useIsOnPage();
  const current = React.useRef({ sections: list.sections, openId });
  React.useLayoutEffect(() => {
    current.current = { sections: list.sections, openId };
  });

  function open(row: HomeRow) {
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
    changeNews(() => ({ text, isDone: true }));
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
  function showNoDecision(itemId: string, text: string) {
    if (!isOnPage.current)
      stores.tellNotDecided({
        itemId,
        text,
        href: `/w/${view.workspace.slug}?report=${itemId}`,
      });
    else if (current.current.openId !== itemId)
      changeNews(() => ({ text, isDone: false }));
  }
  React.useEffect(() => {
    if (openId !== null) stores.forgetNotDecided(openId);
  }, [stores, openId]);

  const observedAtMs =
    firstPage === undefined ? 0 : Date.parse(firstPage.observedAt);
  const total = Object.values(firstPage?.counts ?? {}).reduce(
    (sum, count) => sum + count,
    0,
  );
  const canAddAi = view.viewer.role !== "contact";
  const addAi = canAddAi ? () => setAddAiOpen(true) : null;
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

  function renderPane(): React.ReactNode {
    if (active !== undefined)
      return (
        <HomePane
          key={active.id}
          row={active}
          isListed={list.isActiveListed}
          isListComplete={data.isComplete}
          isReadOnly={data.isReadOnly}
          mayUseKeys={mayUseKeys}
          view={view}
          nowMs={nowMs}
          observedAtMs={observedAtMs}
          store={store}
          headingRef={focus.headingRef}
          onClose={close}
          onDecided={(text) => void showAfterDecision(active.id, text)}
          onNotDecided={(text) => showNoDecision(active.id, text)}
          onChanged={() => void data.refresh()}
        />
      );
    if (openId === null || address.isClosing || hasLeftView) return null;
    if (firstPage === undefined) return null;
    return (
      <MissingRow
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
          />
        }
        filterLine={
          <HomeFilterLine
            {...filterProps}
            columns={
              layout.bandWidth === 0 ? null : (
                <ColumnHeads
                  columns={layout.columns}
                  age={openId === null ? "Last report" : undefined}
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
            newOrder={
              list.hasNewOrder
                ? { newNeeds: list.newNeeds, onShow: list.takeNewOrder }
                : null
            }
          />
        }
        pane={renderPane()}
      >
        <div ref={focus.listRef}>
          {data.isReadOnly ? <ReadOnlyLine view={view} /> : null}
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
