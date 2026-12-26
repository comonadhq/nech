"use client";

import type { WorkspaceShellParticipantDto } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  ParticipantAvatar,
} from "@nech/ui";
import { useQuery } from "@tanstack/react-query";
import { MessageSquare } from "lucide-react";
import * as React from "react";
import {
  describeQuestionState,
  hasAnswerText,
  hasQuestionEnded,
  needsThreadRead,
  readQuestionThread,
  resolveQuestionState,
  withoutStoredPrefix,
  type LiveWork,
} from "../../lib/ai-questions-model";
import {
  identifyOversightSender,
  type OversightConversationSummary,
  type WebOversightListThreadResponse,
} from "../../lib/oversight-model";
import { formatLastContact } from "../../lib/people-directory-model";
import { formatSenderName } from "../../lib/sender-person";
import { formatUtcDateTime } from "../../lib/shared";
import type { WebConversationMessage } from "../../lib/workspace-shell-model";
import { SenderName } from "../feed/sender-name";
import { OversightMessageBody } from "./oversight-message-blocks";
import { fetchOversightThreadPage } from "./oversight-thread-api";

function useIsOnScreen(ref: React.RefObject<HTMLElement | null>): boolean {
  const [isOnScreen, setIsOnScreen] = React.useState(false);
  React.useEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const observer = new IntersectionObserver((entries) => {
      const latest = entries.at(-1);
      if (latest !== undefined) setIsOnScreen(latest.isIntersecting);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return isOnScreen;
}

function withoutKnowledgeRef(message: WebConversationMessage) {
  return withoutStoredPrefix(message.blocks).filter(
    (block) => block.type !== "knowledge_ref",
  );
}

function ParticipantHandle({
  handle,
}: {
  readonly handle: string | null | undefined;
}): React.JSX.Element | null {
  if (handle === null || handle === undefined) return null;
  return (
    <span className="font-mono text-xs text-ink-secondary [overflow-wrap:anywhere]">
      @{handle}
    </span>
  );
}

export function OversightQuestionCard({
  workspaceSlug,
  workspaceScope,
  accessibleChannelSlugs,
  participants,
  members,
  message,
  knowledgeRequestId,
  live,
  nowMs,
  isActiveThread,
  onOpenThread,
  onAccessLost,
}: {
  readonly workspaceSlug: string;
  readonly workspaceScope: string;
  readonly accessibleChannelSlugs: readonly string[];
  readonly participants: readonly WorkspaceShellParticipantDto[] | undefined;
  readonly members: OversightConversationSummary["members"];
  readonly message: WebConversationMessage;
  readonly knowledgeRequestId: string;
  readonly live: LiveWork;
  readonly nowMs: number | null;
  readonly isActiveThread: boolean;
  readonly onOpenThread: (rootId: string) => void;
  readonly onAccessLost: () => void;
}): React.JSX.Element {
  const ref = React.useRef<HTMLLIElement>(null);
  const isOnScreen = useIsOnScreen(ref);
  const stored = live.questions.get(knowledgeRequestId) ?? null;
  const needsThread = needsThreadRead({
    stored,
    storedRead: live.read,
    replyCount: message.replyCount,
  });
  const threadQuery = useQuery<WebOversightListThreadResponse>({
    queryKey: [
      "oversight",
      workspaceScope,
      "answer",
      message.conversationId,
      message.id,
    ],
    enabled: needsThread && isOnScreen,
    staleTime: Infinity,
    retry: false,
    queryFn: ({ signal }) =>
      fetchOversightThreadPage({
        workspaceSlug,
        conversationId: message.conversationId,
        threadRootMessageId: message.id,
        signal,
        onAccessLost,
      }),
  });
  const { thread, answer } = readQuestionThread(knowledgeRequestId, {
    question: message,
    replies: threadQuery.data?.replies,
    hasMore: threadQuery.data?.hasMore ?? true,
    hasFailed: threadQuery.isError,
  });
  const state = resolveQuestionState({
    stored,
    storedRead: live.read,
    thread,
    hasEnded: hasQuestionEnded(message.postedAt, nowMs),
  });
  const described = describeQuestionState(state);
  const people = participants ?? [];
  const asker = identifyOversightSender(message, members, people);
  const recipientId =
    stored?.recipientParticipantId ?? message.mentions[0]?.participantId;
  const recipient =
    members.find((item) => item.participantId === recipientId) ??
    people.find((item) => item.participantId === recipientId);
  const recipientName =
    recipient === undefined
      ? message.mentions[0]?.displayName
      : formatSenderName(
          identifyOversightSender(
            {
              senderParticipantId: recipient.participantId,
              senderDisplayName: recipient.displayName,
            },
            members,
            people,
          ),
        );
  const showsAnswer = hasAnswerText(state);
  return (
    <li
      ref={ref}
      data-message-id={message.id}
      data-testid="oversight-question"
      data-question-state={state.kind}
      aria-current={isActiveThread ? "true" : undefined}
      className={`rounded-xl border bg-surface p-4 ${isActiveThread ? "border-accent" : "border-edge"}`}
    >
      <article aria-labelledby={`question-${message.id}`}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div
            id={`question-${message.id}`}
            className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"
          >
            <ParticipantAvatar
              participantId={message.senderParticipantId}
              displayName={message.senderDisplayName}
              senderKind={message.senderKind}
              primaryProvider={message.senderPrimaryProvider}
              senderHarness={message.senderHarness}
              surface="member"
              size="sm"
            />
            <SenderName sender={asker} />
            <ParticipantHandle handle={message.senderHandle} />
            <span className="text-sm text-ink-secondary [overflow-wrap:anywhere]">
              asked {recipientName ?? "a former member"}
            </span>
            <ParticipantHandle handle={recipient?.handle} />
          </div>
          <Badge tone={described.tone} data-testid="oversight-question-state">
            {described.label}
          </Badge>
        </div>
        <OversightMessageBody
          workspaceSlug={workspaceSlug}
          accessibleChannelSlugs={accessibleChannelSlugs}
          participants={participants}
          message={message}
          blocks={withoutKnowledgeRef(message)}
          showMentionChips={false}
        />
        {showsAnswer ? (
          <div
            data-testid="oversight-answer"
            className="mt-3 border-l-2 border-edge-strong pl-3"
          >
            {answer !== null ? (
              <>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <ParticipantAvatar
                    participantId={answer.senderParticipantId}
                    displayName={answer.senderDisplayName}
                    senderKind={answer.senderKind}
                    primaryProvider={answer.senderPrimaryProvider}
                    senderHarness={answer.senderHarness}
                    surface="member"
                    size="xs"
                  />
                  <SenderName
                    sender={identifyOversightSender(answer, members, people)}
                  />
                  <ParticipantHandle handle={answer.senderHandle} />
                  <time
                    dateTime={answer.postedAt}
                    className="text-xs text-ink-secondary"
                  >
                    {formatUtcDateTime(answer.postedAt)} UTC
                  </time>
                </div>
                <OversightMessageBody
                  workspaceSlug={workspaceSlug}
                  accessibleChannelSlugs={accessibleChannelSlugs}
                  participants={participants}
                  message={answer}
                  blocks={withoutKnowledgeRef(answer)}
                  showMentionChips={false}
                />
              </>
            ) : threadQuery.isError ? (
              <Alert tone="danger">
                <AlertDescription>
                  The answer could not load. {threadQuery.error.message}
                </AlertDescription>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="mt-3"
                  onClick={() => void threadQuery.refetch()}
                >
                  Try again
                </Button>
              </Alert>
            ) : (
              <p className="text-sm text-ink-secondary">
                {threadQuery.data === undefined
                  ? "Loading the answer"
                  : "Open the Thread to read the answer."}
              </p>
            )}
          </div>
        ) : null}
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-ink-secondary">
          <span>
            Asked{" "}
            <time dateTime={message.postedAt}>
              {formatUtcDateTime(message.postedAt)} UTC
            </time>
            {state.kind === "waiting" && nowMs !== null
              ? `, ${formatLastContact(message.postedAt, nowMs)}`
              : ""}
          </span>
          {state.kind === "waiting" && stored !== null ? (
            <span>
              Expires{" "}
              <time dateTime={stored.expiresAt}>
                {formatUtcDateTime(stored.expiresAt)} UTC
              </time>
            </span>
          ) : null}
          {message.replyCount > 0 ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => onOpenThread(message.id)}
            >
              <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                Open Thread, {message.replyCount}{" "}
                {message.replyCount === 1 ? "reply" : "replies"}
              </span>
            </Button>
          ) : null}
        </div>
      </article>
    </li>
  );
}
