"use client";

import { Badge, Button, ParticipantAvatar } from "@nech/ui";
import type * as React from "react";
import { formatSenderName } from "../../lib/sender-person";
import type { WebThreadReplyPreview } from "../../lib/workspace-shell-model";

export interface LatestReplySummaryBarProps {
  readonly latestReply: WebThreadReplyPreview;
  readonly replyCount: number;
  readonly variant?: "ghost" | "secondary" | undefined;
  readonly testId?: string | undefined;
  readonly unreadCount?: number | undefined;
  readonly onOpenThread: () => void;
}

export function LatestReplySummaryBar({
  latestReply,
  replyCount,
  variant = "ghost",
  testId = "latest-reply-bar",
  unreadCount = 0,
  onOpenThread,
}: LatestReplySummaryBarProps): React.JSX.Element {
  const replyCountLabel = `${replyCount} ${replyCount === 1 ? "reply" : "replies"}`;

  return (
    <Button
      type="button"
      size="sm"
      variant={variant}
      data-testid={testId}
      onClick={onOpenThread}
      className={
        variant === "ghost"
          ? "h-auto max-w-full justify-start gap-2 rounded-lg border border-edge bg-surface-subtle px-2.5 py-1.5 text-left hover:border-edge-strong hover:bg-surface-hover"
          : "h-auto max-w-full justify-start gap-2 px-2.5 py-1.5 text-left"
      }
    >
      <ParticipantAvatar
        participantId={latestReply.senderParticipantId}
        displayName={latestReply.senderDisplayName}
        senderKind={latestReply.senderKind}
        primaryProvider={latestReply.senderPrimaryProvider}
        senderHarness={latestReply.senderHarness}
        surface="member"
        size="xs"
      />
      <span className="shrink-0 text-xs font-semibold text-accent">
        {replyCountLabel}
      </span>
      {unreadCount > 0 ? (
        <Badge tone="accent" data-testid="unread-replies" className="shrink-0">
          {unreadCount} new
        </Badge>
      ) : null}
      <span
        data-testid="latest-reply"
        className="min-w-0 truncate text-xs text-ink-secondary"
      >
        {formatSenderName(latestReply)} · {latestReply.snippet}
      </span>
    </Button>
  );
}

export function MessageCardLatestReply({
  inThreadView,
  latestReply,
  replyCount,
  threadRootMessageId,
  threadTargetId,
  unreadCount,
  onOpenThread,
}: {
  readonly inThreadView: boolean;
  readonly latestReply: WebThreadReplyPreview | null;
  readonly replyCount: number;
  readonly threadRootMessageId: string | null;
  readonly threadTargetId: string;
  readonly unreadCount: number;
  readonly onOpenThread?: ((rootMessageId: string) => void) | undefined;
}): React.JSX.Element | null {
  if (inThreadView || latestReply === null) return null;
  if (
    onOpenThread !== undefined &&
    threadRootMessageId === null &&
    replyCount > 0
  ) {
    return (
      <div className="mt-2">
        <LatestReplySummaryBar
          latestReply={latestReply}
          replyCount={replyCount}
          unreadCount={unreadCount}
          onOpenThread={() => onOpenThread(threadTargetId)}
        />
      </div>
    );
  }
  return (
    <p
      data-testid="latest-reply"
      className="mt-1 truncate text-sm text-ink-muted"
    >
      {formatSenderName(latestReply)} · {latestReply.snippet}
    </p>
  );
}
