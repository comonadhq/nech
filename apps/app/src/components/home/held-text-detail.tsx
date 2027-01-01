"use client";

import type { HeldTextDto } from "@nech/contracts";
import { CompactButton } from "@nech/ui";
import * as React from "react";
import { waitingItemHref } from "../../lib/agent-reports-model";
import type { NotDecided } from "../../lib/decision-news";
import type { HeldDraft } from "../../lib/held-draft";
import type { ItemMemory } from "../../lib/item-memory";
import { formatExpiry } from "../../lib/item-words";
import { formatUtcDateTime } from "../../lib/shared";
import { HELD_WORDS, nameHeldText } from "../../lib/waiting-item-view";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { PendingAnswerCard } from "../knowledge/pending-answer-card";
import type { PendingItem } from "../knowledge/pending-item";
import { usePendingAnswers } from "../knowledge/use-pending-answers";
import {
  formatConversationName,
  isChatOfPerson,
} from "../list-page/conversation-name";
import {
  DetailFailure,
  NoLongerWaits,
  RefreshFailure,
} from "../list-page/detail-states";
import { PaneFrame } from "../list-page/pane-frame";
import { PaneParty } from "../list-page/pane-party";
import { useDecisionKeys } from "../list-page/use-decision-keys";

export function HeldTextDetail({
  held,
  isGone,
  isReadOnly,
  mayUseKeys,
  view,
  nowMs,
  memory,
  headingRef,
  onShowNext,
  onClose,
  onDecided,
  onNotDecided,
  onChanged,
}: {
  readonly held: HeldTextDto;
  readonly isGone: boolean;
  readonly isReadOnly: boolean;
  readonly mayUseKeys: () => boolean;
  readonly view: WorkspaceShellView;
  readonly nowMs: number | null;
  readonly memory: ItemMemory<HeldDraft>;
  readonly headingRef: React.Ref<HTMLHeadingElement>;
  readonly onShowNext: (() => void) | null;
  readonly onClose: () => void;
  readonly onDecided: (text: string) => void;
  readonly onNotDecided: (news: NotDecided) => void;
  readonly onChanged: () => void;
}): React.JSX.Element {
  const { heldTextId, form, ai, conversation, closesAt } = held;
  const { query, waiting, refresh } = usePendingAnswers(view.workspace.slug);
  const found = waiting.find(({ item }) => item.id === heldTextId);
  const [known, setKnown] = React.useState<PendingItem | undefined>(found);
  if (found !== undefined && found !== known) setKnown(found);
  const [missingId, setMissingId] = React.useState<string | null>(null);
  const isMissing =
    found === undefined &&
    (missingId === heldTextId || (query.isSuccess && !query.isFetching));
  const newMissingId = isMissing ? heldTextId : null;
  if (newMissingId !== missingId) setMissingId(newMissingId);
  const pending = found ?? known;
  const paneRef = React.useRef<HTMLDivElement>(null);
  useDecisionKeys(paneRef, mayUseKeys);
  const title = nameHeldText(held);

  const render = (body: React.ReactNode, foot: React.ReactNode) => (
    <PaneFrame
      kind={HELD_WORDS[form]}
      mark={isGone ? "closed" : "need"}
      state={isGone ? undefined : formatExpiry(closesAt, nowMs)}
      title={title}
      headingRef={headingRef}
      chatHref={
        isChatOfPerson(conversation, view)
          ? waitingItemHref(view.workspace.slug, held)
          : null
      }
      foot={
        <>
          {foot === null ? null : (
            <div className="min-w-0 basis-full">{foot}</div>
          )}
          {isGone && onShowNext !== null ? (
            <CompactButton size="form" variant="secondary" onClick={onShowNext}>
              Show the next one
            </CompactButton>
          ) : null}
        </>
      }
      onClose={onClose}
      facts={
        <>
          <PaneParty
            party={ai}
            viewerParticipantId={view.viewer.participantId}
          />
          <span className="[overflow-wrap:anywhere]">
            {formatConversationName(conversation, view)}
          </span>
          <time dateTime={closesAt}>
            Until {formatUtcDateTime(closesAt)} UTC
          </time>
        </>
      }
    >
      <div
        ref={paneRef}
        data-testid="waiting-detail"
        className="mt-4 space-y-4"
      >
        {body}
        {pending !== undefined && query.isError ? (
          <RefreshFailure onRetry={() => void query.refetch()} />
        ) : null}
      </div>
    </PaneFrame>
  );

  if (pending !== undefined)
    return (
      <PendingAnswerCard
        pending={pending}
        isWaiting={!isGone && !isMissing}
        workspace={view.workspace}
        isChatOfPerson={(chat) => isChatOfPerson(chat, view)}
        memory={memory}
        pane={{ title, isReadOnly, render }}
        onDecided={(text) => {
          refresh();
          onDecided(text);
        }}
        onNotDecided={(news) => onNotDecided({ ...news, itemName: title })}
        onStale={() => {
          refresh();
          onChanged();
        }}
      />
    );
  if (query.isError)
    return render(
      <DetailFailure
        reason={`Unable to read this ${form} now.`}
        onRetry={() => void query.refetch()}
      />,
      null,
    );
  if (query.data === undefined || !isMissing)
    return render(
      <p className="text-ink-secondary">Loading the {form}</p>,
      null,
    );
  return render(
    query.data.hasMore && !isGone ? (
      <p>
        More texts wait than Nech can open here. Decide the oldest ones first.
      </p>
    ) : (
      <NoLongerWaits />
    ),
    null,
  );
}
