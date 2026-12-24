"use client";

import { WORKFLOW_STATUS_TAGS, type AgentReportDto } from "@nech/contracts";
import {
  Alert,
  Button,
  SegmentedControl,
  SegmentedControlItem,
  useShortcut,
} from "@nech/ui";
import {
  createSerializer,
  parseAsString,
  parseAsStringLiteral,
  useQueryStates,
} from "nuqs";
import * as React from "react";
import {
  groupReports,
  holdReportOrder,
  parseReportId,
  STAGE_LABELS,
  type ReportFilters,
  type ReportSection,
} from "../../lib/agent-reports-model";
import type { AiSetupLinks } from "../../lib/env";
import { formatSenderName } from "../../lib/sender-person";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { AiSetupDialog } from "../ai-setup/ai-setup-dialog";
import { Choice } from "../workspace-chrome";
import { formatReportConversation } from "./report-conversation";
import { ReportDetail } from "./report-detail";
import { ReportList } from "./report-list";
import { useAgentReports } from "./use-agent-reports";

const EVERY = "every";
const MAX_SEARCHED_PAGES = 4;
const HOME_PARAMS = {
  whose: parseAsStringLiteral(["mine", "all"]).withDefault("mine"),
  ai: parseAsString.withDefault(""),
  in: parseAsString.withDefault(""),
  stage: parseAsStringLiteral(WORKFLOW_STATUS_TAGS),
  report: parseAsString.withDefault(""),
};
const serializeHome = createSerializer(HOME_PARAMS);

function ReportSkeleton(): React.JSX.Element {
  return (
    <div className="space-y-2" data-testid="reports-loading">
      <p className="sr-only">Loading the reports</p>
      {[1, 2, 3, 4].map((row) => (
        <div
          key={row}
          aria-hidden="true"
          className="h-20 rounded-xl border border-edge bg-surface-subtle"
        />
      ))}
    </div>
  );
}

export function HomeClient({
  view,
  aiSetupLinks,
}: {
  readonly view: WorkspaceShellView;
  readonly aiSetupLinks: AiSetupLinks;
}): React.JSX.Element {
  const [url, setUrl] = useQueryStates(HOME_PARAMS, {
    history: "replace",
  });
  const filters: ReportFilters = {
    whose: url.whose,
    ai: parseReportId(url.ai),
    conversation: parseReportId(url.in),
    stage: url.stage,
  };
  const hasFilter =
    filters.ai !== null ||
    filters.conversation !== null ||
    filters.stage !== null;
  const openId = parseReportId(url.report);
  const data = useAgentReports(view.workspace.slug, filters);
  const { reports, firstPage } = data;
  const [addAiOpen, setAddAiOpen] = React.useState(false);

  const [held, setHeld] = React.useState<readonly ReportSection[] | null>(null);
  if (openId !== null && held === null && reports !== undefined)
    setHeld(groupReports(reports));
  if (openId === null && held !== null) setHeld(null);
  const [lastOpened, setLastOpened] = React.useState<AgentReportDto | null>(
    null,
  );
  const openReport = reports?.find((row) => row.rootMessageId === openId);
  if (openReport !== undefined && openReport !== lastOpened)
    setLastOpened(openReport);
  const isOpenIn = (list: readonly AgentReportDto[]) =>
    list.some((report) => report.rootMessageId === openId);
  if (
    held !== null &&
    openId !== null &&
    reports !== undefined &&
    !isOpenIn(held.flatMap((section) => section.rows)) &&
    lastOpened?.rootMessageId !== openId &&
    reports.length !== held.flatMap((section) => section.rows).length
  )
    setHeld(groupReports(reports));
  const shown =
    held === null
      ? { sections: groupReports(reports ?? []), hasNewOrder: false }
      : holdReportOrder(held, reports ?? []);
  const rows = shown.sections.flatMap((section) => section.rows);

  const [pinnedId, setPinnedId] = React.useState<string | null>(null);
  const isPinnedShown = rows.some((row) => row.rootMessageId === pinnedId);
  const firstId = rows[0]?.rootMessageId ?? null;
  if (!isPinnedShown && pinnedId !== firstId) setPinnedId(firstId);
  const activeId = openId ?? (isPinnedShown ? pinnedId : firstId);
  const listed = rows.find((row) => row.rootMessageId === activeId);
  const active =
    listed ??
    (lastOpened !== null && lastOpened.rootMessageId === openId
      ? { ...lastOpened, need: null }
      : undefined);

  const isSearching =
    openId !== null &&
    active === undefined &&
    data.hasMore &&
    !data.error &&
    data.pageCount < MAX_SEARCHED_PAGES;
  const { loadMore, loadingMore } = data;
  React.useEffect(() => {
    if (isSearching && !loadingMore) void loadMore();
  }, [isSearching, loadingMore, loadMore]);

  const listRef = React.useRef<HTMLDivElement>(null);
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  const hasOwnHistoryEntry = React.useRef(false);
  const isGoingBack = React.useRef(false);
  const keepsFocus = React.useRef(false);
  const lastOpenId = React.useRef(openId);
  React.useEffect(() => {
    const closedId = lastOpenId.current;
    lastOpenId.current = openId;
    isGoingBack.current = false;
    if (keepsFocus.current || closedId === openId) {
      keepsFocus.current = false;
      return;
    }
    if (openId === null) {
      hasOwnHistoryEntry.current = false;
      listRef.current
        ?.querySelector<HTMLElement>(
          `[data-report-row="${CSS.escape(closedId ?? "")}"]`,
        )
        ?.focus();
      return;
    }
    if (listRef.current?.offsetParent === null) headingRef.current?.focus();
  }, [openId]);

  function changeFilters(next: Parameters<typeof setUrl>[0]) {
    setHeld(null);
    keepsFocus.current = openId !== null;
    hasOwnHistoryEntry.current = false;
    void setUrl({ ...next, report: null });
  }
  function open(report: AgentReportDto) {
    setPinnedId(report.rootMessageId);
    const next = { ...url, report: report.rootMessageId };
    if (openId !== null || hasOwnHistoryEntry.current) {
      void setUrl(next);
      return;
    }
    hasOwnHistoryEntry.current = true;
    const listAddress = serializeHome(window.location.href, {
      ...url,
      report: null,
    });
    window.history.replaceState(null, "", listAddress);
    window.history.pushState(null, "", serializeHome(listAddress, next));
    queueMicrotask(() => void setUrl(next));
  }
  function close() {
    if (openId === null) return;
    setPinnedId(openId);
    if (hasOwnHistoryEntry.current) {
      hasOwnHistoryEntry.current = false;
      isGoingBack.current = true;
      window.history.back();
    } else if (!isGoingBack.current) void setUrl({ report: null });
  }
  useShortcut("escape", close, { when: () => openId !== null });

  const observedAtMs =
    firstPage === undefined ? 0 : Date.parse(firstPage.observedAt);
  const total =
    firstPage === undefined
      ? 0
      : Object.values(firstPage.counts).reduce((sum, count) => sum + count, 0);
  const canAddAi = view.viewer.role !== "contact";

  return (
    <div className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
      <div
        className={openId === null ? "space-y-5" : "hidden space-y-5 lg:block"}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold">Home</h1>
            <p
              className="text-sm text-ink-secondary"
              data-testid="home-summary"
            >
              {firstPage === undefined
                ? "What each AI did, does next and needs"
                : firstPage.counts.needs_you === 1
                  ? "1 task needs you"
                  : `${firstPage.counts.needs_you} tasks need you`}
            </p>
          </div>
          {shown.hasNewOrder ? (
            <Button
              variant="secondary"
              onClick={() => setHeld(groupReports(reports ?? []))}
            >
              Show new order
            </Button>
          ) : null}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <SegmentedControl<"mine" | "all">
            aria-label="Whose AI"
            value={filters.whose}
            onValueChange={(whose) => {
              if (whose !== null)
                changeFilters({ whose, ai: null, in: null, stage: null });
            }}
          >
            <SegmentedControlItem value="mine">For you</SegmentedControlItem>
            <SegmentedControlItem value="all">All AI</SegmentedControlItem>
          </SegmentedControl>
          <div className="grid w-full grid-cols-2 gap-3 sm:w-auto sm:min-w-[32rem] sm:grid-cols-3">
            <div className="col-span-2 min-w-0 sm:col-span-1">
              <Choice
                label="AI"
                value={filters.ai ?? EVERY}
                options={[
                  { id: EVERY, label: "Every AI" },
                  ...(firstPage?.ais ?? []).map((ai) => ({
                    id: ai.participantId,
                    label: formatSenderName({
                      senderDisplayName: ai.displayName,
                      senderKind: ai.kind,
                      senderOwnerDisplayName: ai.ownerDisplayName,
                    }),
                  })),
                ]}
                onChange={(ai) =>
                  changeFilters({ ai: ai === EVERY ? null : ai })
                }
              />
            </div>
            <div className="min-w-0">
              <Choice
                label="Channel"
                value={filters.conversation ?? EVERY}
                options={[
                  { id: EVERY, label: "Every chat" },
                  ...(firstPage?.conversations ?? []).map((conversation) => ({
                    id: conversation.conversationId,
                    label: formatReportConversation(conversation, view),
                  })),
                ]}
                onChange={(id) =>
                  changeFilters({ in: id === EVERY ? null : id })
                }
              />
            </div>
            <div className="min-w-0">
              <Choice
                label="Stage"
                value={filters.stage ?? EVERY}
                options={[
                  { id: EVERY, label: "Every stage" },
                  ...WORKFLOW_STATUS_TAGS.map((tag) => ({
                    id: tag,
                    label: STAGE_LABELS[tag],
                  })),
                ]}
                onChange={(id) =>
                  changeFilters({
                    stage:
                      WORKFLOW_STATUS_TAGS.find((tag) => tag === id) ?? null,
                  })
                }
              />
            </div>
          </div>
          {hasFilter ? (
            <Button
              variant="ghost"
              onClick={() => changeFilters({ ai: null, in: null, stage: null })}
            >
              Clear filters
            </Button>
          ) : null}
        </div>
        <p className="text-xs text-ink-secondary">
          &quot;For you&quot; has the tasks of your own AI, and each task whose
          newest Message mentions you.
        </p>
      </div>

      {data.error ? (
        <Alert tone="danger">
          <span>{data.error}</span>{" "}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void data.refresh()}
          >
            Try again
          </Button>
        </Alert>
      ) : null}
      {firstPage === undefined ? (
        data.error ? null : (
          <ReportSkeleton />
        )
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div
            ref={listRef}
            className={
              openId === null ? "space-y-4" : "hidden space-y-4 lg:block"
            }
          >
            {total === 0 && rows.length === 0 ? (
              <div
                data-testid="reports-empty"
                className="space-y-3 rounded-xl border border-edge bg-surface p-5"
              >
                <p className="text-sm text-ink-secondary">
                  {hasFilter
                    ? "No task matches these filters."
                    : "No reports yet. A task shows here when an AI starts a Thread with a tag, such as [START]."}
                </p>
                {hasFilter ? null : (
                  <div className="flex flex-wrap gap-2">
                    {filters.whose === "mine" ? (
                      <Button
                        variant="secondary"
                        onClick={() => changeFilters({ whose: "all" })}
                      >
                        Show all AI
                      </Button>
                    ) : null}
                    {canAddAi ? (
                      <Button onClick={() => setAddAiOpen(true)}>
                        Add your AI
                      </Button>
                    ) : null}
                  </div>
                )}
              </div>
            ) : (
              <ReportList
                sections={shown.sections}
                counts={firstPage.counts}
                view={view}
                observedAtMs={observedAtMs}
                activeId={activeId}
                onOpen={open}
              />
            )}
            {data.hasMore ? (
              <Button
                variant="secondary"
                className="w-full"
                disabled={data.loadingMore}
                onClick={async () => {
                  await data.loadMore();
                  setHeld(null);
                }}
              >
                {data.loadingMore
                  ? "Loading more"
                  : `Show more tasks (${total - (reports?.length ?? 0)} left)`}
              </Button>
            ) : null}
            {firstPage.hasOlderReports ? (
              <p className="text-xs text-ink-secondary">
                This Workspace has many Messages. Home shows only its newest
                tasks.
              </p>
            ) : null}
          </div>
          {active === undefined ? (
            openId === null ? null : isSearching ? (
              <p className="text-sm text-ink-secondary">Looking for the task</p>
            ) : (
              <div className="space-y-3 rounded-xl border border-edge bg-surface p-5">
                <p className="text-sm text-ink-secondary">
                  This task is not in the list that you see now.
                </p>
                {data.hasMore ? (
                  <Button
                    variant="secondary"
                    disabled={data.loadingMore}
                    onClick={() => void loadMore()}
                  >
                    Look further back
                  </Button>
                ) : null}{" "}
                {filters.whose === "all" && !hasFilter ? null : (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setHeld(null);
                      void setUrl({
                        whose: "all",
                        ai: null,
                        in: null,
                        stage: null,
                      });
                    }}
                  >
                    Look in all AI
                  </Button>
                )}{" "}
                <Button variant="ghost" onClick={close}>
                  Close
                </Button>
              </div>
            )
          ) : (
            <div
              className={
                openId === null
                  ? "hidden lg:sticky lg:top-4 lg:block"
                  : "lg:sticky lg:top-4"
              }
            >
              <ReportDetail
                key={active.rootMessageId}
                report={active}
                view={view}
                observedAtMs={observedAtMs}
                headingRef={headingRef}
                onBack={close}
                onWrite={() => {
                  if (openId === null) open(active);
                }}
                onChanged={() => void data.refresh()}
              />
            </div>
          )}
        </div>
      )}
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
