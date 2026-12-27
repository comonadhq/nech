"use client";

import { Alert, CompactButton } from "@nech/ui";
import { RotateCcw, Trash2 } from "lucide-react";
import type * as React from "react";
import type { ChosenFile } from "../../lib/chosen-files";
import type { OutboxEntry } from "../../lib/outbox";
import { KeepAppOpen } from "../files/large-file-steps";
import { pressOnce } from "../list-page/late-clicks";
import {
  SendWithoutFiles,
  SendWithoutStoredFiles,
  StopSend,
  UnsentFiles,
} from "./unsent-files";

export function UnsentMessage({
  entry,
  retriedCount,
  isBehindFiles,
  onRetry,
  onDelete,
  onStop,
  onStopLeaves,
  onSendWithout,
}: {
  readonly entry: OutboxEntry;
  readonly retriedCount: number;
  readonly isBehindFiles: boolean;
  readonly onRetry: () => void;
  readonly onDelete: () => void;
  readonly onStop: () => void;
  readonly onStopLeaves: () => void;
  readonly onSendWithout: (files: readonly ChosenFile[]) => void;
}): React.JSX.Element {
  const { status, submission } = entry;
  const isFailed = status.kind === "failed";
  const files = submission.files ?? [];
  const fileCount = submission.artefactVersionIds?.length ?? 0;
  return (
    <li
      data-testid="unsent-message"
      data-status={status.kind}
      data-unsent-key={submission.idempotencyKey}
      className={
        isFailed
          ? "rounded-lg border-l-2 border-l-danger bg-danger-subtle px-3 py-2"
          : "rounded-lg px-3 py-2"
      }
    >
      <div className="pl-11">
        {submission.text === "" ? null : (
          <p className="whitespace-pre-wrap break-words text-sm text-ink">
            {submission.text}
          </p>
        )}
        {fileCount > 0 ? (
          <p className="mt-1 text-xs text-ink-muted">
            {fileCount === 1
              ? "1 file attached"
              : `${fileCount} files attached`}
          </p>
        ) : null}
        {files.length > 0 ? <UnsentFiles files={files} /> : null}
        {status.kind === "sending" || status.kind === "waiting" ? (
          <KeepAppOpen files={files} until="the message is out" />
        ) : null}
        {isFailed ? (
          <Alert
            tone="danger"
            className="mt-1 border-0 bg-transparent p-0 text-xs font-medium"
          >
            {entry.mayHaveArrived ? "Not confirmed." : "Not sent."}{" "}
            {status.reason}
          </Alert>
        ) : (
          <p aria-live="polite" className="mt-1 text-xs text-ink-muted">
            {status.kind === "sent"
              ? "Sent"
              : isBehindFiles
                ? "Waits for the message before it"
                : "Sending..."}
          </p>
        )}
        {isFailed ? (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <CompactButton
              type="button"
              onClick={(press) => pressOnce(press, onRetry)}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {retriedCount > 1 ? `Retry ${retriedCount} in order` : "Retry"}
              </span>
            </CompactButton>
            <CompactButton
              type="button"
              variant="secondary"
              onClick={(press) => pressOnce(press, onDelete)}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Delete</span>
            </CompactButton>
            {status.isFileGone === true ? (
              <SendWithoutStoredFiles
                submission={submission}
                onSendWithout={() => onSendWithout([])}
              />
            ) : files.length > 0 ? (
              <SendWithoutFiles
                submission={submission}
                onSendWithout={onSendWithout}
              />
            ) : null}
          </div>
        ) : isBehindFiles || (status.kind === "sending" && files.length > 0) ? (
          <div className="mt-2 empty:hidden">
            <StopSend
              files={files}
              isWaiting={isBehindFiles}
              onStop={onStop}
              onLeave={onStopLeaves}
            />
          </div>
        ) : null}
      </div>
    </li>
  );
}

export function focusAfterUnsent({
  key,
  inputId,
  isTouch,
  focusView,
}: {
  readonly key: string | null;
  readonly inputId: string;
  readonly isTouch: boolean;
  readonly focusView: () => void;
}): void {
  requestAnimationFrame(() => {
    const nextButton =
      key === null
        ? null
        : document.querySelector<HTMLElement>(
            `[data-unsent-key="${CSS.escape(key)}"] button`,
          );
    if (nextButton !== null) nextButton.focus();
    else if (isTouch) focusView();
    else document.getElementById(inputId)?.focus();
  });
}
