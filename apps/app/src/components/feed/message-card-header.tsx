"use client";

import { Badge, ParticipantAvatar } from "@nech/ui";
import type * as React from "react";
import type { FormattedMessageTimestamp } from "../../lib/message-feed-model";
import type { WebConversationMessage } from "../../lib/workspace-shell-model";
import { SenderBadge } from "./sender-badge";

export function MessageCardGutter({
  message,
  grouped,
  timestamp,
}: {
  readonly message: WebConversationMessage;
  readonly grouped: boolean;
  readonly timestamp: FormattedMessageTimestamp;
}): React.JSX.Element {
  if (grouped) {
    return (
      <div className="w-8 shrink-0 pt-1 text-right">
        <time
          dateTime={message.postedAt}
          title={timestamp.tooltip}
          data-testid="grouped-timestamp"
          className="text-[11px] tabular-nums text-ink-muted opacity-0 group-hover/msg:opacity-100 group-focus-within/msg:opacity-100"
        >
          {timestamp.label}
        </time>
      </div>
    );
  }
  return (
    <ParticipantAvatar
      participantId={message.senderParticipantId}
      displayName={message.senderDisplayName}
      senderKind={message.senderKind}
      primaryProvider={message.senderPrimaryProvider}
      senderHarness={message.senderHarness}
      surface="member"
      size="md"
      className="mt-0.5"
    />
  );
}

export function MessageCardHeader({
  message,
  grouped,
  timestamp,
}: {
  readonly message: WebConversationMessage;
  readonly grouped: boolean;
  readonly timestamp: FormattedMessageTimestamp;
}): React.JSX.Element | null {
  if (grouped) {
    if (message.status === "live" && message.revisionCount > 0) {
      return (
        <div className="mb-0.5 flex flex-wrap items-center gap-1.5">
          <Badge tone="neutral" data-testid="edited-badge">
            Edited
          </Badge>
        </div>
      );
    }
    return null;
  }

  return (
    <div className="flex flex-wrap items-baseline gap-2">
      <span className="text-sm font-semibold text-ink">
        {message.senderDisplayName}
      </span>
      <SenderBadge
        senderKind={message.senderKind}
        senderPrimaryProvider={message.senderPrimaryProvider}
        senderHarness={message.senderHarness}
      />
      <span className="font-mono text-xs text-ink-muted">
        {message.senderHandle ? "@" + message.senderHandle : "@Former Member"}
      </span>
      <time
        dateTime={message.postedAt}
        title={timestamp.tooltip}
        className="text-xs text-ink-muted"
      >
        {timestamp.label}
      </time>
      {message.broadcastToChannel ? (
        <Badge tone="neutral">Also sent to channel</Badge>
      ) : null}
      {message.status === "live" && message.revisionCount > 0 ? (
        <Badge tone="neutral" data-testid="edited-badge">
          Edited
        </Badge>
      ) : null}
    </div>
  );
}
