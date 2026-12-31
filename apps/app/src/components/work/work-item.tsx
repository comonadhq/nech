"use client";

import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
  CompactButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
} from "@nech/ui";
import { ChevronDown, MoreHorizontal } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { showStoredText } from "../../lib/approval-text";
import type { NotDecided } from "../../lib/decision-news";
import { buildSettingsRulesHref } from "../../lib/rules-for-ai-model";
import { isDeadlineOver, writeList } from "../../lib/item-content";
import {
  describeNeeds,
  actionsDuringEditHold,
  describePassOn,
  describeReview,
  describeWhyNot,
  lacksKnowledge,
  listWorkActions,
} from "../../lib/work-actions";
import type { OpenTask, WorkNames } from "../../lib/work-address";
import type { DependencyFact } from "../../lib/work-dependencies";
import type { NameOf } from "../../lib/work-content";
import { findWorkEnd, formatWorkParty } from "../../lib/work-row";
import { formatUtcDateTime } from "../../lib/shared";
import {
  capitalize,
  formatShortTime,
  WORK_KIND_WORDS,
  WORK_STATE_WORDS,
  type WorkRowDto,
  type WorkGroupDto,
} from "../../lib/work-words";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import type { DecisionStore } from "../home/decision-store";
import { formatConversationName } from "../list-page/conversation-name";
import { KeysHint } from "../keys-hint";
import { DetailFailure } from "../list-page/detail-states";
import { PaneFrame } from "../list-page/pane-frame";
import { PaneParty } from "../list-page/pane-party";
import { useDecisionKeys } from "../list-page/use-decision-keys";
import { useStateForKey } from "../list-page/use-state-for-key";
import { HandoffPackage } from "./handoff-package";
import { useWorkItem } from "./use-work-item";
import { History, Sections } from "./work-item-content";
import { WorkItemFoot, type ChosenAction } from "./work-item-foot";
import { WORK_MARKS } from "./work-row-parts";

export function WorkItemPane({
  open,
  row,
  groups = [],
  unchecked = null,
  view,
  names,
  nowMs,
  store,
  headingRef,
  mayUseKeys,
  note = null,
  footEnd = null,
  onClose,
  onPassOn,
  onDone,
  onNotDecided,
  onChanged,
}: {
  readonly open: OpenTask;
  readonly unchecked?: DependencyFact | null;
  readonly groups?: readonly WorkGroupDto[];
  readonly row: WorkRowDto | undefined;
  readonly view: WorkspaceShellView;
  readonly names: Pick<WorkNames, "person">;
  readonly nowMs: number;
  readonly store: DecisionStore;
  readonly headingRef: React.Ref<HTMLHeadingElement>;
  readonly mayUseKeys: () => boolean;
  readonly note?: React.ReactNode;
  readonly footEnd?: React.ReactNode;
  readonly onClose: () => void;
  readonly onPassOn: () => void;
  readonly onDone: (text: string) => void;
  readonly onNotDecided: (news: NotDecided) => void;
  readonly onChanged: () => Promise<void>;
}): React.JSX.Element {
  const workspaceSlug = view.workspace.slug;
  const viewerId = view.viewer.participantId;
  const nameOf: NameOf = React.useCallback(
    (id) => (id === null ? null : names.person(id)) ?? "Somebody",
    [names],
  );
  const {
    opened: detail,
    content,
    passedOn,
    error,
    hasAccess,
    refresh,
  } = useWorkItem(workspaceSlug, open, viewerId, nameOf);
  const opened =
    detail && content?.editHeld
      ? actionsDuringEditHold(detail, viewerId)
      : detail;
  const insideRef = React.useRef<HTMLDivElement>(null);
  useDecisionKeys(insideRef, mayUseKeys);
  const item = opened?.item ?? row;
  const dependency =
    item?.status === "requested" && unchecked ? unchecked : content?.dependency;
  const wait = dependency?.wait ?? null;
  const earlier = groups.flatMap(({ rows }) =>
    rows
      .filter(
        (row) =>
          row.kind === "request" && content?.waiting.includes(row.itemId),
      )
      .map((row) => row.title),
  );
  const actions =
    opened === undefined || content === undefined
      ? []
      : listWorkActions(opened, content.leaseToken).filter(
          ({ action }) => !wait || action !== "respond",
        );
  const [chosen, choose] = useStateForKey<ChosenAction>(open.itemId, "usual");
  const menu = actions.filter(({ place }) => place === "menu");
  const isRequest = open.kind === "request";
  const passOnLabel =
    !opened || content?.editHeld ? null : describePassOn(opened, viewerId);

  if (item === undefined)
    return (
      <PaneFrame
        kind={WORK_KIND_WORDS[open.kind]}
        mark="clear"
        title={error === null ? "Loading" : "Not here"}
        headingRef={headingRef}
        chatHref={null}
        onClose={onClose}
      >
        <div ref={insideRef} className="mt-4">
          {error === null ? null : (
            <DetailFailure
              reason={
                hasAccess
                  ? "Unable to read this now."
                  : "You cannot read this, or it is gone."
              }
              onRetry={() => void refresh()}
            />
          )}
        </div>
      </PaneFrame>
    );

  const isClosed = item.group === "finished" || item.group === "closed";
  const end = findWorkEnd(item, nowMs);
  const starter = formatWorkParty(item.starter, viewerId);
  const leaseEndsAt = item.request?.leaseExpiresAt ?? null;
  const isMyClaim =
    leaseEndsAt !== null && item.holder?.participantId === viewerId;
  const leaseLeftMs = isMyClaim ? Date.parse(leaseEndsAt) - nowMs : 0;
  const goneName =
    item.goneSide === "asker"
      ? starter
      : item.holder === null
        ? "Somebody"
        : formatWorkParty(item.holder, viewerId);
  const lines =
    opened === undefined
      ? []
      : [
          leaseLeftMs > 0
            ? `You have it for ${formatShortTime(leaseLeftMs)} more. Then it is free for everyone.`
            : null,
          describeNeeds(opened, viewerId),
          describeReview(opened, viewerId, starter),
          content !== undefined &&
          isDeadlineOver(content, nowMs) &&
          actions.some(({ renewsDeadline }) => renewsDeadline)
            ? "The deadline is over. When you send it back, it gets 3 more days."
            : null,
          item.status === "returned" && passOnLabel !== null
            ? `This work cannot go back. To ask for a change, select "${passOnLabel}" in the menu.`
            : null,
          describeWhyNot(opened, goneName),
        ].filter((line) => line !== null);
  const origin = opened?.origin ?? null;
  const { channelSlug, conversationId } = item.conversation;
  const chatPath =
    channelSlug === null
      ? `/w/${workspaceSlug}/dm/${conversationId}`
      : `/w/${workspaceSlug}/channels/${channelSlug}`;

  return (
    <PaneFrame
      kind={WORK_KIND_WORDS[item.kind]}
      state={WORK_STATE_WORDS[item.group]}
      mark={WORK_MARKS[item.group]}
      title={showStoredText(item.title)}
      headingRef={headingRef}
      chatHref={
        origin === null
          ? chatPath
          : `${chatPath}?thread=${origin.threadRootMessageId}`
      }
      more={
        menu.length === 0 && passOnLabel === null && !isRequest ? null : (
          <Menu>
            <MenuTrigger
              render={
                <CompactButton
                  variant="ghost"
                  size="bar-icon"
                  aria-label="More actions"
                >
                  <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
                </CompactButton>
              }
            />
            <MenuContent>
              {passOnLabel === null ? null : (
                <MenuItem onSelect={onPassOn}>{passOnLabel}</MenuItem>
              )}
              {isRequest ? (
                <MenuItem
                  render={
                    <Link
                      href={buildSettingsRulesHref(workspaceSlug, {
                        scope: "request",
                        requestId: open.itemId,
                      })}
                    />
                  }
                >
                  Rules for this request
                </MenuItem>
              ) : null}
              {menu.map(({ action, menuLabel }) => (
                <MenuItem key={action} onSelect={() => choose(() => action)}>
                  {menuLabel}
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
        )
      }
      onClose={onClose}
      facts={
        <>
          {dependency ? <span>{dependency.label}</span> : null}
          {item.holder === null ? (
            <span>{isClosed ? "Nobody took it" : "Nobody has it yet"}</span>
          ) : item.holder.participantId === viewerId ? (
            <span>{isClosed ? "You had it" : "You have it"}</span>
          ) : (
            <PaneParty party={item.holder} viewerParticipantId={viewerId} />
          )}
          {isRequest ? null : (
            <span className="[overflow-wrap:anywhere]">
              Passed on by {starter === "You" ? "you" : starter}
            </span>
          )}
          <span className="[overflow-wrap:anywhere]">
            {formatConversationName(item.conversation, view)}
          </span>
          {end === null ? null : (
            <time dateTime={end.at} title={`${formatUtcDateTime(end.at)} UTC`}>
              {capitalize(end.text)}
            </time>
          )}
          <time dateTime={item.changedAt}>
            {formatShortTime(Math.max(0, nowMs - Date.parse(item.changedAt)))}
          </time>
        </>
      }
      foot={
        opened === undefined || content === undefined ? (
          footEnd
        ) : (
          <>
            <WorkItemFoot
              key={open.itemId}
              item={item}
              wait={wait}
              editHeld={content.editHeld}
              actions={actions}
              chosen={chosen}
              version={content.version}
              leaseToken={content.leaseToken}
              isDeadlineOver={isDeadlineOver(content, nowMs)}
              isFresh={error === null}
              workspaceSlug={workspaceSlug}
              store={store}
              onChoose={(action) => choose(() => action)}
              onDone={onDone}
              onNotDecided={onNotDecided}
              onChanged={async () => {
                await Promise.all([refresh(), onChanged()]);
              }}
            />
            {footEnd}
          </>
        )
      }
    >
      <div ref={insideRef} data-testid="work-item" className="text-sm text-ink">
        {note}
        {lines.map((line) => (
          <p key={line} className="mt-3 text-ink-secondary">
            {line}
          </p>
        ))}
        {opened !== undefined && lacksKnowledge(opened) ? (
          <Link
            href={`/w/${workspaceSlug}/agents?participantId=${viewerId}`}
            className="mt-1 inline-block text-accent underline"
          >
            Open your profile
          </Link>
        ) : null}
        {content === undefined ? (
          error === null ? (
            <p className="mt-4 text-ink-secondary">Loading the details</p>
          ) : (
            <div className="mt-4">
              <DetailFailure
                reason={
                  hasAccess
                    ? "Unable to read this now."
                    : "You cannot read this any more, or it is gone."
                }
                onRetry={() => void refresh()}
              />
            </div>
          )
        ) : (
          <>
            <Sections sections={content.task} />
            <Sections
              sections={writeList(
                earlier.length === 1 ? "Earlier task" : "Earlier tasks",
                earlier,
              )}
            />
            {content.earlier.length === 0 ? null : (
              <Collapsible className="mt-6">
                <CollapsibleTrigger className="min-h-10 w-auto justify-start gap-1.5 text-ink-secondary">
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                  {content.earlier.length === 1
                    ? "One earlier result"
                    : `${content.earlier.length} earlier results`}
                </CollapsibleTrigger>
                <CollapsiblePanel>
                  <Sections sections={content.earlier} />
                </CollapsiblePanel>
              </Collapsible>
            )}
            <Sections sections={content.newest} />
            {passedOn === null ? null : (
              <HandoffPackage
                workspaceSlug={workspaceSlug}
                detail={passedOn}
                onChanged={refresh}
              />
            )}
            <History
              steps={content.steps}
              isCut={content.isHistoryCut}
              nowMs={nowMs}
            />
            <div className="mt-6">
              <KeysHint
                first={
                  actions.find(
                    ({ place, action }) =>
                      place === "main" &&
                      !(wait && (action === "claim" || action === "accept")),
                  )?.label ?? null
                }
                hasDecline={actions.some(
                  ({ action, place }) =>
                    action === "decline" && place !== "menu",
                )}
              />
            </div>
          </>
        )}
      </div>
    </PaneFrame>
  );
}
