"use client";

import { Button, ParticipantAvatar } from "@nech/ui";
import type * as React from "react";
import type { WebThreadReplyPreview } from "../../lib/workspace-shell-model";

export interface LatestReplySummaryBarProps {
  readonly latestReply: WebThreadReplyPreview;
  readonly replyCount: number;
  readonly variant?: "ghost" | "secondary" | undefined;
  readonly testId?: string | undefined;
  readonly onOpenThread: () => void;
}

export function LatestReplySummaryBar({
  latestReply,
  replyCount,
  variant = "ghost",
  testId = "latest-reply-bar",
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
      <span
        data-testid="latest-reply"
        className="min-w-0 truncate text-xs text-ink-secondary"
      >
        {latestReply.senderDisplayName} · {latestReply.snippet}
      </span>
    </Button>
  );
}
