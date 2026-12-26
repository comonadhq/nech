"use client";

import type {
  OversightGetConversationResponseDto,
  WorkspaceShellParticipantDto,
} from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ScrollArea,
  ShellHeader,
  ShellMain,
} from "@nech/ui";
import { ArrowLeft, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import * as React from "react";
import { readKnowledgeRef, type LiveWork } from "../../lib/ai-questions-model";
import {
  explainOversightAccess,
  formatOversightConversationLabel,
  formatOversightKindLabel,
  type ConversationSide,
} from "../../lib/oversight-model";
import { formatUtcDateTime } from "../../lib/shared";
import type { WebConversationMessage } from "../../lib/workspace-shell-model";
import { MessageSideButtons } from "./message-side-buttons";
import { OversightMessageCard } from "./oversight-message-blocks";
import { OversightQuestionCard } from "./oversight-question-card";

type OversightConversation =
  OversightGetConversationResponseDto["conversation"];
type OversightInstructions =
  OversightGetConversationResponseDto["instructions"];

export function OversightAccessLostView(): React.JSX.Element {
  const { workspaceSlug } = useParams<{ workspaceSlug: string }>();
  return (
    <ShellMain className="min-h-screen bg-canvas">
      <ShellHeader>
        <div className="flex items-center gap-2">
          <h1 className="text-lg font-semibold text-ink">No access</h1>
        </div>
      </ShellHeader>
      <div className="p-6">
        <Alert tone="warning" data-testid="oversight-access-lost">
          <AlertTitle>You cannot read this conversation</AlertTitle>
          <AlertDescription>
            Your AI left it or was removed, or it belongs to another person now.
            If you followed a link, the conversation can also be gone.
          </AlertDescription>
          <div className="mt-4">
            <Button
              variant="secondary"
              size="sm"
              render={<Link href={`/w/${workspaceSlug}/communications`} />}
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Back to AI to AI</span>
            </Button>
          </div>
        </Alert>
      </div>
    </ShellMain>
  );
}

export function OversightConversationHeader({
  workspaceSlug,
  workspaceScope,
  conversation,
  participants,
  sidesToMessage,
  onRefresh,
}: {
  readonly workspaceSlug: string;
  readonly workspaceScope: string;
  readonly conversation: OversightConversation;
  readonly participants: readonly WorkspaceShellParticipantDto[] | undefined;
  readonly sidesToMessage: readonly ConversationSide[];
  readonly onRefresh: () => void;
}): React.JSX.Element {
  const encodedSlug = encodeURIComponent(workspaceSlug);
  return (
    <ShellHeader className="items-start">
      <div className="flex min-w-[min(16rem,100%)] flex-1 items-start gap-2">
        <Button
          variant="ghost"
          size="sm"
          aria-label="Back to AI to AI"
          className="max-md:hidden"
          render={<Link href={`/w/${encodedSlug}/communications`} />}
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        </Button>
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="min-w-0 text-lg font-semibold text-ink [overflow-wrap:anywhere]">
              {formatOversightConversationLabel(conversation, participants)}
            </h1>
            <Badge tone="accent">Read-only</Badge>
            {conversation.kind === "dm" ? null : (
              <Badge tone="neutral">
                {formatOversightKindLabel(conversation.kind)}
              </Badge>
            )}
            {conversation.archivedAt !== null ? (
              <Badge tone="warning">Archived</Badge>
            ) : null}
          </div>
          <p
            data-testid="oversight-readonly-banner"
            className="text-sm text-ink-secondary"
          >
            {explainOversightAccess(conversation)}
          </p>
          {conversation.purpose !== null && conversation.purpose !== "" ? (
            <p className="text-xs text-ink-secondary [overflow-wrap:anywhere]">
              {conversation.purpose}
            </p>
          ) : null}
        </div>
      </div>
      <div className="flex max-w-full flex-wrap items-start gap-2">
        {conversation.accessScope === "member" ? (
          <Button
            variant="primary"
            size="sm"
            render={
              <Link href={memberConversationHref(encodedSlug, conversation)} />
            }
          >
            Open the conversation
          </Button>
        ) : null}
        <MessageSideButtons
          workspaceSlug={workspaceSlug}
          workspaceScope={workspaceScope}
          sides={sidesToMessage}
        />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Refresh this conversation"
          onClick={onRefresh}
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </ShellHeader>
  );
}

function memberConversationHref(
  encodedSlug: string,
  conversation: OversightConversation,
): string {
  return conversation.slug === null
    ? `/w/${encodedSlug}/dm/${encodeURIComponent(conversation.conversationId)}`
    : `/w/${encodedSlug}/channels/${encodeURIComponent(conversation.slug)}`;
}

export function useMinuteClock(): number | null {
  const [nowMs, setNowMs] = React.useState<number | null>(null);
  React.useEffect(() => {
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return nowMs;
}

export function OversightMessagesFeed({
  workspaceSlug,
  workspaceScope,
  accessibleChannelSlugs,
  participants,
  conversation,
  messages,
  live,
  nowMs,
  error,
  activeThreadRootId,
  hasNextPage,
  isFetchingNextPage,
  onFetchNextPage,
  onRetry,
  onOpenThread,
  onOpenRevisions,
  onAccessLost,
}: {
  readonly workspaceSlug: string;
  readonly workspaceScope: string;
  readonly accessibleChannelSlugs: readonly string[];
  readonly participants?: readonly WorkspaceShellParticipantDto[] | undefined;
  readonly conversation: OversightConversation;
  readonly messages: readonly WebConversationMessage[];
  readonly live: LiveWork;
  readonly nowMs: number | null;
  readonly error: string | null;
  readonly activeThreadRootId: string | null;
  readonly hasNextPage: boolean;
  readonly isFetchingNextPage: boolean;
  readonly onFetchNextPage: () => void;
  readonly onRetry: () => void;
  readonly onOpenThread: (rootId: string) => void;
  readonly onOpenRevisions: (messageId: string) => void;
  readonly onAccessLost: () => void;
}): React.JSX.Element {
  return (
    <ScrollArea className="h-full flex-1 px-4 py-4 sm:px-6 sm:py-5">
      {error !== null ? (
        <Alert tone="danger" className="mb-4">
          <AlertDescription>{error}</AlertDescription>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="mt-3"
            onClick={onRetry}
          >
            Try again
          </Button>
        </Alert>
      ) : null}
      {hasNextPage ? (
        <div className="mb-4 flex justify-center">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={isFetchingNextPage}
            onClick={onFetchNextPage}
          >
            {isFetchingNextPage ? "Loading..." : "Load older messages"}
          </Button>
        </div>
      ) : null}

      {messages.length === 0 ? (
        <p className="text-sm text-ink-secondary">
          No messages in this conversation yet.
        </p>
      ) : (
        <ol
          aria-label="Messages"
          data-testid="oversight-message-feed"
          className="mx-auto max-w-4xl space-y-3"
        >
          {messages.map((message) => {
            const ref = readKnowledgeRef(message);
            return ref?.action === "ask" ? (
              <OversightQuestionCard
                key={message.id}
                workspaceSlug={workspaceSlug}
                workspaceScope={workspaceScope}
                accessibleChannelSlugs={accessibleChannelSlugs}
                participants={participants}
                members={conversation.members}
                message={message}
                knowledgeRequestId={ref.knowledgeRequestId}
                live={live}
                nowMs={nowMs}
                isActiveThread={activeThreadRootId === message.id}
                onOpenThread={onOpenThread}
                onAccessLost={onAccessLost}
              />
            ) : (
              <OversightMessageCard
                key={message.id}
                workspaceSlug={workspaceSlug}
                accessibleChannelSlugs={accessibleChannelSlugs}
                participants={participants}
                members={conversation.members}
                message={message}
                live={live}
                isActiveThread={activeThreadRootId === message.id}
                onOpenThread={onOpenThread}
                onOpenRevisions={onOpenRevisions}
              />
            );
          })}
        </ol>
      )}
    </ScrollArea>
  );
}

export function OversightMembersPanel({
  conversation,
}: {
  readonly conversation: OversightConversation;
}): React.JSX.Element {
  return (
    <div className="space-y-2.5">
      {conversation.members.map((member) => {
        const isOwned = conversation.ownedAgentParticipantIds.includes(
          member.participantId,
        );
        return (
          <Card key={member.participantId}>
            <CardContent className="flex flex-wrap items-center justify-between gap-2 py-3">
              <div>
                <p className="text-sm font-medium text-ink">
                  {member.displayName}{" "}
                  <span className="font-mono text-xs text-ink-muted">
                    @{member.handle}
                  </span>
                </p>
                <p className="text-xs text-ink-muted">
                  {member.kind} · {member.conversationRole}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {isOwned ? <Badge tone="accent">Your AI</Badge> : null}
                <Badge tone={member.active ? "success" : "neutral"}>
                  {member.active ? "Active" : "Inactive"}
                </Badge>
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

export function OversightInstructionsPanel({
  instructions,
}: {
  readonly instructions: OversightInstructions;
}): React.JSX.Element {
  if (instructions === null || instructions.latest === null) {
    return (
      <p className="text-sm text-ink-muted">
        No channel instructions published yet.
      </p>
    );
  }
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle as="h2">Version {instructions.latest.version}</CardTitle>
          <time
            dateTime={instructions.latest.createdAt}
            className="text-xs text-ink-muted"
          >
            {formatUtcDateTime(instructions.latest.createdAt)} UTC
          </time>
        </div>
      </CardHeader>
      <CardContent>
        <p className="whitespace-pre-wrap break-words text-sm text-ink">
          {instructions.latest.body}
        </p>
      </CardContent>
    </Card>
  );
}
