"use client";

import type { WaitingItemDto } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  ParticipantAvatar,
  useShortcut,
} from "@nech/ui";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { waitingItemHref } from "../../lib/agent-reports-model";
import { showHiddenCharacters } from "../../lib/approval-text";
import type { DecisionMemory } from "../../lib/approvals-model";
import { formatTimeLeft } from "../../lib/item-words";
import { formatSenderName } from "../../lib/sender-person";
import { formatUtcDateTime } from "../../lib/shared";
import { describeItem, itemPageHref } from "../../lib/waiting-item-view";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { ApprovalCard } from "../approvals/approval-card";
import { fetchKnowledgeDetail } from "../knowledge/knowledge-api";
import { KnowledgeAnswerForm } from "../knowledge/knowledge-answer-form";
import { useOptionalWorkspaceId } from "../providers";
import { ItemDecision, type ItemDraft } from "./item-decision";
import { formatReportConversation } from "./report-conversation";

export interface HomeMemory {
  readonly approvals: DecisionMemory;
  readonly items: Map<string, ItemDraft>;
}

export function createHomeMemory(): HomeMemory {
  return { approvals: new Map(), items: new Map() };
}

function QuestionToAnswer({
  item,
  workspaceSlug,
  onDecided,
}: {
  readonly item: WaitingItemDto;
  readonly workspaceSlug: string;
  readonly onDecided: (text: string) => void;
}): React.JSX.Element {
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const detail = useQuery({
    queryKey: ["waiting-question", workspaceScope, item.itemId],
    retry: false,
    queryFn: ({ signal }) =>
      fetchKnowledgeDetail({
        workspaceSlug,
        knowledgeRequestId: item.itemId,
        signal,
      }),
  });
  const request = detail.data?.request;
  if (request === undefined)
    return detail.isError ? (
      <Alert tone="danger">
        <AlertDescription>
          {detail.error.message}{" "}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void detail.refetch()}
          >
            Try again
          </Button>
        </AlertDescription>
      </Alert>
    ) : (
      <p className="text-sm text-ink-secondary">Loading the question</p>
    );
  return (
    <div className="space-y-4">
      {[
        ["Question", request.question],
        ["Purpose", request.purpose],
      ].map(([label, text]) => (
        <section key={label} className="space-y-1 text-sm text-ink">
          <h3 className="font-semibold">{label}</h3>
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
            {showHiddenCharacters(text ?? "")}
          </p>
        </section>
      ))}
      {request.status === "open" ? (
        <KnowledgeAnswerForm
          workspaceSlug={workspaceSlug}
          knowledgeRequestId={item.itemId}
          onSaved={() => onDecided(`Answer sent. ${item.title}`)}
        />
      ) : (
        <Alert tone="info">
          <AlertDescription>This no longer waits for you.</AlertDescription>
        </Alert>
      )}
    </div>
  );
}

export function WaitingDetail({
  item,
  view,
  nowMs,
  memory,
  headingRef,
  onBack,
  onEngage,
  onDecided,
  onChanged,
}: {
  readonly item: WaitingItemDto;
  readonly view: WorkspaceShellView;
  readonly nowMs: number;
  readonly memory: HomeMemory;
  readonly headingRef: React.Ref<HTMLHeadingElement>;
  readonly onBack: () => void;
  readonly onEngage: () => void;
  readonly onDecided: (text: string) => void;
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
      button.focus();
      return;
    }
  };
  useShortcut("a", () => focusButton("approve", "open-text"));
  useShortcut("d", () => focusButton("decline"));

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
          {item.closesAt === null ? null : (
            <time
              dateTime={item.closesAt}
              title={`${formatUtcDateTime(item.closesAt)} UTC`}
            >
              Expires {formatTimeLeft(item.closesAt, nowMs)}
            </time>
          )}
          <Link
            href={waitingItemHref(workspaceSlug, item)}
            className="text-accent underline [overflow-wrap:anywhere]"
          >
            {formatReportConversation(item.conversation, view)}
          </Link>
          <Link
            href={itemPageHref(workspaceSlug, item)}
            className="text-accent underline"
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
          hasOwnTitle={false}
          memory={memory.approvals}
          onEngage={onEngage}
          onChange={onChanged}
          onDecided={onDecided}
        />
      ) : item.kind === "knowledge_request" ? (
        <QuestionToAnswer
          item={item}
          workspaceSlug={workspaceSlug}
          onDecided={onDecided}
        />
      ) : (
        <ItemDecision
          item={item}
          workspaceSlug={workspaceSlug}
          viewerParticipantId={viewerParticipantId}
          memory={memory.items}
          onEngage={onEngage}
          onDecided={onDecided}
          onChanged={onChanged}
        />
      )}
      {item.kind === "knowledge_request" ? null : (
        <p className="hidden text-xs text-ink-secondary lg:block">
          The keys A and D go to a button. They never decide.
        </p>
      )}
    </article>
  );
}
