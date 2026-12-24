"use client";

import { Button } from "@nech/ui";
import { CheckCheck } from "lucide-react";
import type * as React from "react";
import type { Reading } from "./use-reading";

function describeNotice(notice: Reading["notice"]): string | null {
  switch (notice.kind) {
    case "none":
      return null;
    case "above":
      return `${notice.count} unread ${notice.count === 1 ? "Message is" : "Messages are"} above`;
    case "threads":
      return `${notice.replyCount} new ${notice.replyCount === 1 ? "reply" : "replies"} in Threads`;
    default: {
      const unhandled: never = notice;
      return unhandled;
    }
  }
}

export function UnreadNoticeBar({
  reading,
  onOpenThread,
}: {
  readonly reading: Reading;
  readonly onOpenThread: (rootMessageId: string) => void;
}): React.JSX.Element | null {
  const { notice, isMarking, markError } = reading;
  const text = describeNotice(notice);
  if (text === null) return null;
  return (
    <div
      data-testid="unread-notice"
      className="flex flex-wrap items-center gap-2 border-t border-edge bg-surface-subtle px-4 py-1.5 sm:px-6"
    >
      <p className="min-w-0 flex-1 text-xs text-ink-secondary">
        {markError ?? text}
      </p>
      <Button
        type="button"
        size="sm"
        variant="secondary"
        onClick={() => {
          if (notice.kind === "threads")
            onOpenThread(notice.firstThread.rootMessageId);
          else reading.goToUnread();
        }}
      >
        {notice.kind === "threads" ? "Open Thread" : "Go to the first"}
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        data-testid="mark-read-button"
        disabled={isMarking}
        onClick={reading.markAllRead}
      >
        <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{isMarking ? "Marking..." : "Mark all as read"}</span>
      </Button>
    </div>
  );
}
