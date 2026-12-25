"use client";

import type { WaitingItemDto } from "@nech/contracts";
import { Badge, Button, ParticipantAvatar, useShortcut } from "@nech/ui";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { waitingItemHref } from "../../lib/agent-reports-model";
import { showHiddenCharacters } from "../../lib/approval-text";
import type { DecisionDraft } from "../../lib/approvals-model";
import { createItemMemory, type ItemMemory } from "../../lib/item-memory";
import { formatExpiry } from "../../lib/item-words";
import { parseGetKnowledgeRequestResponse } from "../../lib/m5-client-model";
import { formatSenderName } from "../../lib/sender-person";
import { formatUtcDateTime } from "../../lib/shared";
import { describeItem, itemPageHref } from "../../lib/waiting-item-view";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { ApprovalCard } from "../approvals/approval-card";
import {
  KnowledgeAnswerForm,
  type KnowledgeDraft,
} from "../knowledge/knowledge-answer-form";
import { useOptionalWorkspaceId } from "../providers";
import { useWorkspaceEvent } from "../workspace-chrome";
import { DetailFailure, NoLongerWaits, RefreshFailure } from "./detail-states";
import { ItemDecision, type ItemDraft } from "./item-decision";
import { AccessLostError, readWorkspace } from "./read-workspace";
import { formatReportConversation } from "./report-conversation";
import { focusFromShortcut } from "./use-may-use-keys";

export interface HomeMemory {
  readonly approvals: ItemMemory<DecisionDraft>;
  readonly items: ItemMemory<ItemDraft>;
  readonly questions: ItemMemory<KnowledgeDraft>;
}

export function useUnknownResults(memory: HomeMemory): ReadonlySet<string> {
  const subscribe = React.useCallback(
    (listener: () => void) => {
      const ends = Object.values(memory).map((store) =>
        store.subscribe(listener),
      );
      return () => {
        for (const end of ends) end();
      };
    },
    [memory],
  );
  const ids = React.useSyncExternalStore(
    subscribe,
    () =>
      [
        ...memory.approvals.entries().filter(([, d]) => d.unresolved !== null),
        ...memory.items.entries().filter(([, d]) => d.unresolved !== null),
        ...memory.questions.entries().filter(([, d]) => d.isUnknown),
      ]
        .map(([itemId]) => itemId)
        .join(),
    () => "",
  );
  return React.useMemo(() => new Set(ids.split(",")), [ids]);
}

export function createHomeMemory(): HomeMemory {
  return {
    approvals: createItemMemory(),
    items: createItemMemory(),
    questions: createItemMemory(),
  };
}

function QuestionToAnswer({
  item,
  isGone,
  isReadOnly,
  workspaceSlug,
  memory,
  onDecided,
  onNotDecided,
}: {
  readonly item: WaitingItemDto;
  readonly isGone: boolean;
  readonly isReadOnly: boolean;
  readonly workspaceSlug: string;
  readonly memory: ItemMemory<KnowledgeDraft>;
  readonly onDecided: (text: string) => void;
  readonly onNotDecided: (text: string) => void;
}): React.JSX.Element {
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const { data, error, refetch } = useQuery({
    queryKey: ["waiting-question", workspaceScope, item.itemId],
    retry: false,
    queryFn: ({ signal }) =>
      readWorkspace({
        workspaceSlug,
        path: `knowledge/${item.itemId}`,
        parse: parseGetKnowledgeRequestResponse,
        failure: "Unable to read this question now.",
        signal,
      }),
  });
  useWorkspaceEvent(["knowledge"], () => void refetch());
  const isAnswered = data !== undefined && data.request.status !== "open";
  React.useEffect(() => {
    if (isAnswered) memory.forget(item.itemId);
  }, [isAnswered, memory, item.itemId]);
  const hasAccess = !(error instanceof AccessLostError);
  if (!hasAccess || (error !== null && data === undefined))
    return (
      <DetailFailure
        reason={
          hasAccess
            ? "Unable to read this question now."
            : "You cannot read this any more, or it is gone."
        }
        onRetry={() => void refetch()}
      />
    );
  if (data === undefined)
    return <p className="text-sm text-ink-secondary">Loading the question</p>;
  const { request } = data;
  return (
    <div className="space-y-4">
      {[
        { label: "Question", text: request.question },
        { label: "Purpose", text: request.purpose },
      ].map(({ label, text }) => (
        <section key={label} className="space-y-1 text-sm text-ink">
          <h3 className="font-semibold">{label}</h3>
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
            {showHiddenCharacters(text)}
          </p>
        </section>
      ))}
      {isReadOnly && request.status === "open" && !isGone ? (
        <p className="text-sm font-medium text-warning">
          This Workspace is read-only now. You can answer when it is not.
        </p>
      ) : request.status === "open" && !isGone ? (
        <KnowledgeAnswerForm
          workspaceSlug={workspaceSlug}
          knowledgeRequestId={item.itemId}
          memory={memory}
          foldsDetails
          onSaved={() => onDecided(`Answer sent. ${item.title}`)}
          onNotSaved={(reason) => onNotDecided(`${item.title}: ${reason}`)}
        />
      ) : (
        <NoLongerWaits />
      )}
      {error === null ? null : (
        <RefreshFailure onRetry={() => void refetch()} />
      )}
    </div>
  );
}

export function WaitingDetail({
  item,
  isGone,
  isReadOnly,
  mayUseKeys,
  view,
  nowMs,
  memory,
  headingRef,
  onBack,
  onEngage,
  onDecided,
  onNotDecided,
  onChanged,
}: {
  readonly item: WaitingItemDto;
  readonly isGone: boolean;
  readonly isReadOnly: boolean;
  readonly mayUseKeys: () => boolean;
  readonly view: WorkspaceShellView;
  readonly nowMs: number | null;
  readonly memory: HomeMemory;
  readonly headingRef: React.Ref<HTMLHeadingElement>;
  readonly onBack: () => void;
  readonly onEngage: () => void;
  readonly onDecided: (text: string) => void;
  readonly onNotDecided: (text: string) => void;
  readonly onChanged: () => void;
}): React.JSX.Element {
  const workspaceSlug = view.workspace.slug;
  const viewerParticipantId = view.viewer.participantId;
  const { kindWord } = describeItem(item, nowMs);
  const paneRef = React.useRef<HTMLElement>(null);
  const focusButton = (...names: readonly string[]) => {
    for (const name of names) {
      const button = paneRef.current?.querySelector<HTMLButtonElement>(
        `[data-decision="${name}"]:not(:disabled)`,
      );
      if (button === null || button === undefined) continue;
      focusFromShortcut(button);
      return;
    }
  };
  const whenAllowed = { when: mayUseKeys };
  useShortcut(
    "a",
    () => focusButton("send-again", "approve", "open-text"),
    whenAllowed,
  );
  useShortcut("d", () => focusButton("decline"), whenAllowed);

  return (
    <article
      ref={paneRef}
      data-testid="waiting-detail"
      onInput={onEngage}
      className="space-y-5 rounded-xl border border-edge bg-surface p-4 sm:p-5"
    >
      <header className="space-y-2">
        <Button
          variant="ghost"
          size="lg"
          className="-ml-3 lg:hidden"
          onClick={onBack}
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to the list
        </Button>
        <h2
          ref={headingRef}
          tabIndex={-1}
          data-testid="report-title"
          className="text-xl font-semibold text-ink [overflow-wrap:anywhere]"
        >
          {showHiddenCharacters(item.title)}
        </h2>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-ink-secondary">
          <Badge tone="warning">{kindWord}</Badge>
          <span className="flex min-w-0 items-center gap-2">
            <ParticipantAvatar
              displayName={item.from.displayName}
              participantId={item.from.participantId}
              senderKind={item.from.kind}
              primaryProvider={item.from.primaryProvider}
              size="sm"
            />
            <span className="[overflow-wrap:anywhere]">
              {formatSenderName({
                senderDisplayName: item.from.displayName,
                senderKind: item.from.kind,
                senderOwnerDisplayName: item.from.ownerDisplayName,
              })}
            </span>
          </span>
          {item.closesAt === null || isGone ? null : (
            <time
              dateTime={item.closesAt}
              title={`${formatUtcDateTime(item.closesAt)} UTC`}
            >
              {formatExpiry(item.closesAt, nowMs)}
            </time>
          )}
          <Link
            href={waitingItemHref(workspaceSlug, item)}
            className="inline-flex min-h-10 items-center text-accent underline [overflow-wrap:anywhere]"
          >
            {formatReportConversation(item.conversation, view)}
          </Link>
          <Link
            href={itemPageHref(workspaceSlug, item)}
            className="inline-flex min-h-10 items-center text-accent underline"
          >
            Open the full page
          </Link>
        </div>
      </header>
      {item.kind === "approval" ? (
        <ApprovalCard
          approvalId={item.itemId}
          workspaceSlug={workspaceSlug}
          viewer={viewerParticipantId}
          place="home"
          isGone={isGone}
          memory={memory.approvals}
          onEngage={onEngage}
          onChange={onChanged}
          onDecided={onDecided}
          onNotDecided={onNotDecided}
        />
      ) : item.kind === "knowledge_request" ? (
        <QuestionToAnswer
          item={item}
          isGone={isGone}
          isReadOnly={isReadOnly}
          workspaceSlug={workspaceSlug}
          memory={memory.questions}
          onDecided={onDecided}
          onNotDecided={onNotDecided}
        />
      ) : (
        <ItemDecision
          item={item}
          isGone={isGone}
          isReadOnly={isReadOnly}
          nowMs={nowMs}
          workspaceSlug={workspaceSlug}
          viewerParticipantId={viewerParticipantId}
          memory={memory.items}
          onEngage={onEngage}
          onDecided={onDecided}
          onNotDecided={onNotDecided}
          onChanged={onChanged}
        />
      )}
    </article>
  );
}
