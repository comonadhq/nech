"use client";

import { Badge, cn, ParticipantAvatar } from "@nech/ui";
import type * as React from "react";
import type { FormattedMessageTimestamp } from "../../lib/message-feed-model";
import type { WebConversationMessage } from "../../lib/workspace-shell-model";
import { SenderBadge } from "./sender-badge";
import { SenderName } from "./sender-name";

function MessageTime({
  message,
  timestamp,
  testId,
  className,
}: {
  readonly message: WebConversationMessage;
  readonly timestamp: FormattedMessageTimestamp;
  readonly testId?: string;
  readonly className: string;
}): React.JSX.Element {
  const zone = / UTC$/.exec(timestamp.label)?.[0] ?? "";
  return (
    <time
      dateTime={message.postedAt}
      title={timestamp.tooltip}
      data-testid={testId}
      className={cn("relative whitespace-nowrap", className)}
    >
      {timestamp.label.slice(0, timestamp.label.length - zone.length)}
      {zone === "" ? null : (
        <span className="absolute left-full whitespace-pre">{zone}</span>
      )}
    </time>
  );
}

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
        <MessageTime
          message={message}
          timestamp={timestamp}
          testId="grouped-timestamp"
          className="text-[11px] tabular-nums text-ink-muted opacity-0 group-hover/msg:opacity-100 group-focus-within/msg:opacity-100"
        />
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
      <SenderName sender={message} />
      <SenderBadge
        senderKind={message.senderKind}
        senderPrimaryProvider={message.senderPrimaryProvider}
        senderHarness={message.senderHarness}
      />
      <span className="font-mono text-xs text-ink-muted">
        {message.senderHandle ? "@" + message.senderHandle : "@Former Member"}
      </span>
      <MessageTime
        message={message}
        timestamp={timestamp}
        className="text-xs text-ink-muted"
      />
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

export function FeedNewLine(): React.JSX.Element {
  return (
    <li data-testid="feed-new-line" className="py-2">
      <div
        role="separator"
        aria-label="New Messages"
        className="flex items-center gap-3"
      >
        <span aria-hidden="true" className="h-px flex-1 bg-accent" />
        <span className="text-xs font-semibold text-accent">New</span>
      </div>
    </li>
  );
}

export function FeedDayDivider({
  dayKey,
  label,
}: {
  readonly dayKey: string;
  readonly label: string;
}): React.JSX.Element {
  return (
    <li
      data-testid="feed-day-divider"
      data-day-key={dayKey}
      className="py-3 first:pt-1"
    >
      <div
        role="separator"
        aria-label={label}
        className="flex items-center gap-3"
      >
        <span aria-hidden="true" className="h-px flex-1 bg-edge" />
        <span className="rounded-full border border-edge bg-surface px-2.5 py-0.5 text-xs font-medium text-ink-muted">
          {label}
        </span>
        <span aria-hidden="true" className="h-px flex-1 bg-edge" />
      </div>
    </li>
  );
}
