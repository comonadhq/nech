"use client";

import { ColumnHeads, ListPage, PageFactFilter } from "@nech/ui";
import { useQueryClient } from "@tanstack/react-query";
import type * as React from "react";
import {
  APPROVAL_ANSWERS,
  type ApprovalGroup,
  type ApprovalRow,
} from "../../lib/approval-rows";
import { statuses } from "../../lib/approvals-model";
import type { WorkChip, WorkPlace } from "../../lib/work-address";
import { formatWorkParty } from "../../lib/work-row";
import { forgetDecidedItem, useKnownReports } from "../home/use-agent-reports";
import { FramePageBar } from "../chrome/frame-page-bar";
import { FilterPopover } from "../list-page/filter-popover";
import { useOptionalWorkspaceId } from "../providers";
import { Choice } from "../workspace-chrome";
import { ApprovalPane } from "./approval-pane";
import { APPROVAL_COLUMNS, ApprovalRows } from "./approval-rows";
import { useApprovals } from "./use-approvals";
import { useParties } from "./use-parties";
import { useWorkFrame, type WorkPageProps } from "./use-work-frame";
import { useWorkNames } from "./use-work-names";
import { buildOptions, EVERY, nameChat, readChoice } from "./work-filters";
import { WorkFilterLine } from "./work-header";
import { ApprovalsEmpty, WorkFailed, WorkLoading } from "./work-states";

const placeOf = ({ itemId }: Pick<ApprovalRow, "itemId">): WorkPlace => ({
  open: { kind: "approval", itemId },
  form: null,
});

function countIds(ids: readonly string[]) {
  const counts = new Map<string, number>();
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts].map(([id, count]) => ({ id, count }));
}

export function ApprovalsPage({
  view,
  address,
  isPhone,
}: WorkPageProps): React.JSX.Element {
  const { filters, viewKey, openKey, openItem, changeFilters } = address;
  const workspaceSlug = view.workspace.slug;
  const viewerId = view.viewer.participantId;
  const queryClient = useQueryClient();
  const scope = useOptionalWorkspaceId() ?? workspaceSlug;
  const { find } = useKnownReports(queryClient, scope);
  const waitsFor = filters.show === "waiting" ? filters.who : null;
  const list = useApprovals(workspaceSlug, viewerId, { ...filters, waitsFor });
  const { groups, approvals, nowMs } = list;
  const failure = groups === undefined ? "" : list.error;
  const frame = useWorkFrame<ApprovalRow, ApprovalGroup>({
    view,
    address,
    latest: groups,
    isSettled: !list.isOfOtherFilters,
    orderKey: viewKey,
    failure,
    thing: "approval",
    refresh: list.refresh,
    placeOf,
  });
  const { focus, held } = frame;
  const partyOf = useParties(view);
  const names = useWorkNames(view, undefined);
  const chatOf = nameChat(names);
  const personOf = (id: string) => formatWorkParty(partyOf(id), viewerId);
  const reader = { viewerId, nowMs, partyOf, chatOf };
  const isMine = waitsFor === viewerId;
  const needsViewer =
    groups?.find(({ group }) => group === "needs_you")?.count ?? 0;

  const chips: readonly WorkChip[] = [
    filters.answer === null
      ? null
      : {
          label: APPROVAL_ANSWERS[filters.answer],
          removed: { answer: null },
        },
    filters.chat === null
      ? null
      : { label: chatOf(filters.chat), removed: { chat: null } },
    filters.starter === null
      ? null
      : {
          label: `Asked by ${filters.starter === viewerId ? "you" : personOf(filters.starter)}`,
          removed: { starter: null },
        },
    filters.holder === null
      ? null
      : {
          label:
            filters.holder === viewerId
              ? "You decide"
              : `${personOf(filters.holder)} decides`,
          removed: { holder: null },
        },
    waitsFor === null
      ? null
      : {
          label: `Waits for ${isMine ? "you" : personOf(waitsFor)}`,
          removed: { show: null, who: null },
        },
  ].filter((chip) => chip !== null);

  const renderFilter = (isIcon: boolean) => (
    <FilterPopover isIcon={isIcon} onClear={address.clearFilters}>
      <Choice
        label="Asked by"
        value={filters.starter ?? EVERY}
        options={buildOptions(
          "Every person and AI",
          countIds((approvals ?? []).map((one) => one.requesterParticipantId)),
          filters.starter,
          personOf,
        )}
        onChange={(value) => changeFilters({ starter: readChoice(value) })}
      />
      <Choice
        label="Decides"
        value={filters.holder ?? EVERY}
        options={buildOptions(
          "Every person",
          countIds(
            (approvals ?? []).map((one) => one.requiredApproverParticipantId),
          ),
          filters.holder,
          personOf,
        )}
        onChange={(value) => changeFilters({ holder: readChoice(value) })}
      />
      <Choice
        label="Chat"
        value={filters.chat ?? EVERY}
        options={buildOptions(
          "Every chat",
          countIds((approvals ?? []).map((one) => one.conversationId)),
          filters.chat,
          chatOf,
        )}
        onChange={(value) => changeFilters({ chat: readChoice(value) })}
      />
      <Choice
        label="Answer"
        value={filters.answer ?? EVERY}
        options={[
          { id: EVERY, label: "Every answer" },
          ...statuses.map((id) => ({ id, label: APPROVAL_ANSWERS[id] })),
        ]}
        onChange={(value) =>
          changeFilters({ answer: statuses.find((id) => id === value) ?? null })
        }
      />
    </FilterPopover>
  );

  return (
    <ListPage
      pane={
        openItem === null || openKey === null || address.isClosing ? null : (
          <ApprovalPane
            key={openKey}
            approvalId={openItem.itemId}
            view={view}
            reader={reader}
            isWaitingForViewer={(id) => find(id).item !== undefined}
            store={frame.store}
            headingRef={focus.headingRef}
            mayUseKeys={frame.mayUseKeys}
            onClose={address.goToList}
            onDecided={(text) => {
              void forgetDecidedItem(queryClient, scope, openItem.itemId);
              frame.showAfter(openItem.itemId, text);
              void frame.readNewOrder();
            }}
            onNotDecided={frame.tellNotDecided}
            onChanged={() => void frame.readNewOrder()}
          />
        )
      }
      bar={
        <FramePageBar
          title="Work"
          wayOut="tabs"
          titleRef={focus.summaryRef}
          facts={
            needsViewer === 0 && !isMine
              ? []
              : [
                  <PageFactFilter
                    key="waiting"
                    value={needsViewer}
                    label={needsViewer === 1 ? "needs you" : "need you"}
                    isActive={isMine}
                    onPress={() =>
                      changeFilters(
                        isMine
                          ? { show: null, who: null }
                          : { show: "waiting", who: viewerId },
                      )
                    }
                  />,
                ]
          }
          narrowActions={renderFilter(true)}
        />
      }
      filterLine={
        <WorkFilterLine
          view="approvals"
          isPhone={isPhone}
          columns={<ColumnHeads columns={APPROVAL_COLUMNS} age="Changed" />}
          chips={chips}
          filter={renderFilter(false)}
          onChangeView={address.changeView}
          onChange={changeFilters}
          onRemoved={() => focus.summaryRef.current?.focus()}
        />
      }
      notice={frame.notice}
    >
      <div ref={focus.listRef}>
        {groups === undefined ? (
          list.error === "" ? (
            <WorkLoading />
          ) : (
            <WorkFailed text={list.error} onRetry={() => void list.refresh()} />
          )
        ) : held.groups.every(({ rows }) => rows.length === 0) ? (
          <ApprovalsEmpty
            hasFilter={address.hasFilter}
            onClearFilters={address.clearFilters}
          />
        ) : (
          <ApprovalRows
            groups={held.groups}
            reader={reader}
            activeId={openKey}
            hasMore={list.hasMore}
            unknownResults={frame.unknownResults}
            hrefOf={(row) => address.hrefOf(placeOf(row))}
            onOpen={(row, event) => frame.open(placeOf(row), event)}
          />
        )}
      </div>
    </ListPage>
  );
}
