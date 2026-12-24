"use client";

import { Button } from "@nech/ui";
import { RotateCcw, Trash2 } from "lucide-react";
import type * as React from "react";
import type { OutboxEntry } from "../../lib/outbox";

export function UnsentMessage({
  entry,
  retriedCount,
  onRetry,
  onDelete,
}: {
  readonly entry: OutboxEntry;
  readonly retriedCount: number;
  readonly onRetry: () => void;
  readonly onDelete: () => void;
}): React.JSX.Element {
  const { status, submission } = entry;
  const isFailed = status.kind === "failed";
  return (
    <li
      data-testid="unsent-message"
      data-status={status.kind}
      className={
        isFailed
          ? "rounded-lg border-l-2 border-l-danger bg-danger-subtle px-3 py-2"
          : "rounded-lg px-3 py-2"
      }
    >
      <div className="pl-11">
        <p className="whitespace-pre-wrap break-words text-sm text-ink">
          {submission.text}
        </p>
        <p
          aria-live="polite"
          className={
            isFailed
              ? "mt-1 text-xs font-medium text-danger"
              : "mt-1 text-xs text-ink-muted"
          }
        >
          {isFailed ? `Not sent. ${status.reason}` : "Sending..."}
        </p>
        {isFailed ? (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" onClick={onRetry}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {retriedCount > 1 ? `Retry ${retriedCount} in order` : "Retry"}
              </span>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={onDelete}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Delete</span>
            </Button>
          </div>
        ) : null}
      </div>
    </li>
  );
}
