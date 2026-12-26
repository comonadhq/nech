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
  PaneSection,
} from "@nech/ui";
import { ChevronDown, MoreHorizontal } from "lucide-react";
import * as React from "react";
import { showHiddenCharacters } from "../../lib/approval-text";
import type { NotDecided } from "../../lib/decision-news";
import { isDeadlineOver, type ItemSection } from "../../lib/item-content";
import { formatUtcDateTime } from "../../lib/shared";
import {
  describePassOn,
  describeWhyFits,
  describeWhyNot,
  findFirstField,
  listWorkActions,
} from "../../lib/work-actions";
import type { WorkAddress, WorkNames } from "../../lib/work-address";
import type { NameOf, WorkStep } from "../../lib/work-content";
import { formatWorkParty } from "../../lib/work-row";
import {
  formatShortTime,
  WORK_KIND_WORDS,
  WORK_STATE_WORDS,
  type WorkActionId,
  type WorkRowDto,
} from "../../lib/work-words";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import type { DecisionStore } from "../home/decision-store";
import { formatConversationName } from "../list-page/conversation-name";
import { DetailFailure } from "../list-page/detail-states";
import { PaneFrame } from "../list-page/pane-frame";
import { PaneParty } from "../list-page/pane-party";
import { useDecisionKeys } from "../list-page/use-decision-keys";
import { useStateForKey } from "../list-page/use-state-for-key";
import { PlainParameters } from "../plain-parameters";
import { useWorkItem } from "./use-work-item";
import { WorkItemFoot } from "./work-item-foot";
import { WORK_MARKS } from "./work-row-parts";

const DAY_MS = 86_400_000;

function formatMoment(at: string, nowMs: number): string {
  const date = new Date(at);
  const clock = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
  const isToday = date.toDateString() === new Date(nowMs).toDateString();
  if (isToday) return clock;
  const day = new Intl.DateTimeFormat(
    "en-GB",
    nowMs - date.getTime() < 6 * DAY_MS
      ? { weekday: "short" }
      : { day: "numeric", month: "short" },
  ).format(date);
  return `${day} ${clock}`;
}

function Sections({
  sections,
}: {
  readonly sections: readonly ItemSection[];
}): React.JSX.Element {
  return (
    <>
      {sections.map((section) => (
        <PaneSection key={section.label} title={section.label}>
          {section.kind === "text" ? (
            <p className="whitespace-pre-wrap [overflow-wrap:anywhere] [unicode-bidi:plaintext]">
              {showHiddenCharacters(section.text)}
            </p>
          ) : (
            <PlainParameters parameters={section.data} isOpen />
          )}
        </PaneSection>
      ))}
    </>
  );
}

function History({
  steps,
  isCut,
  nowMs,
}: {
  readonly steps: readonly WorkStep[];
  readonly isCut: boolean;
  readonly nowMs: number;
}): React.JSX.Element {
  return (
    <PaneSection title="How it got here">
      {isCut ? (
        <p className="mb-1.5 text-ink-muted">
          These are the newest steps. The chat has the earlier ones.
        </p>
      ) : null}
      <ol className="space-y-1.5" data-testid="work-steps">
        {steps.map(({ id, at, text }) => (
          <li key={id} className="flex gap-3">
            <time
              dateTime={at}
              title={`${formatUtcDateTime(at)} UTC`}
              className="w-20 shrink-0 text-ink-muted tabular-nums"
            >
              {formatMoment(at, nowMs)}
            </time>
            <span className="min-w-0 [overflow-wrap:anywhere]">{text}</span>
          </li>
        ))}
      </ol>
    </PaneSection>
  );
}

export function WorkItemPane({
  open,
  row,
  view,
  names,
  nowMs,
  store,
  headingRef,
  mayUseKeys,
  onClose,
  onPassOn,
  onDone,
  onNotDecided,
  onChanged,
}: {
  readonly open: NonNullable<WorkAddress["open"]>;
  readonly row: WorkRowDto | undefined;
  readonly view: WorkspaceShellView;
  readonly names: WorkNames;
  readonly nowMs: number;
  readonly store: DecisionStore;
  readonly headingRef: React.Ref<HTMLHeadingElement>;
  readonly mayUseKeys: () => boolean;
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
  const { opened, content, error, hasAccess, refresh } = useWorkItem(
    workspaceSlug,
    open,
    nameOf,
  );
  const insideRef = React.useRef<HTMLDivElement>(null);
  useDecisionKeys(insideRef, mayUseKeys);
  const item = opened?.item ?? row;
  const actions =
    opened === undefined || content === undefined
      ? []
      : listWorkActions(opened, content.leaseToken);
  const [chosen, choose] = useStateForKey<WorkActionId | null>(
    `${open.itemId} ${content?.version ?? ""} ${findFirstField(actions)}`,
    findFirstField(actions),
  );
  const menu = actions.filter(({ place }) => place === "menu");
  const passOnLabel =
    opened === undefined ? null : describePassOn(opened, viewerId);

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
          describeWhyFits(opened),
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
      title={showHiddenCharacters(item.title)}
      headingRef={headingRef}
      chatHref={
        origin === null
          ? chatPath
          : `${chatPath}?thread=${origin.threadRootMessageId}`
      }
      more={
        menu.length === 0 && passOnLabel === null ? null : (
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
          {item.holder === null ? (
            <span>Nobody has it yet</span>
          ) : item.holder.participantId === viewerId ? (
            <span>You have it</span>
          ) : (
            <PaneParty party={item.holder} viewerParticipantId={viewerId} />
          )}
          <span className="[overflow-wrap:anywhere]">
            {formatConversationName(item.conversation, view)}
          </span>
          <time dateTime={item.changedAt}>
            {formatShortTime(Math.max(0, nowMs - Date.parse(item.changedAt)))}
          </time>
        </>
      }
      foot={
        opened === undefined || content === undefined ? null : (
          <WorkItemFoot
            key={open.itemId}
            item={item}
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
        )
      }
    >
      <div ref={insideRef} data-testid="work-item" className="text-sm text-ink">
        {lines.map((line) => (
          <p key={line} className="mt-3 text-ink-secondary">
            {line}
          </p>
        ))}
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
            <History
              steps={content.steps}
              isCut={content.isHistoryCut}
              nowMs={nowMs}
            />
          </>
        )}
      </div>
    </PaneFrame>
  );
}
