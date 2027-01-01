"use client";

import { Button } from "@nech/ui";
import { History, MessageSquareText, Pencil, Trash2 } from "lucide-react";
import type * as React from "react";
import { mayDecide } from "../../lib/decision-guard";
import {
  REDACTION_REASONS,
  type RedactionReason,
} from "../../lib/message-redaction";
import type { WebConversationMessage } from "../../lib/workspace-shell-model";
import { ignoreHeldEnter } from "../activity/danger-question";
import { useDecisionGuard } from "../use-decision-guard";

function ConfirmDeleteButton({
  busy,
  onConfirm,
}: {
  readonly busy: boolean;
  readonly onConfirm: () => void;
}): React.JSX.Element {
  const { guard } = useDecisionGuard("deletion");
  return (
    <Button
      type="button"
      size="sm"
      variant="danger"
      className="h-7 px-2 text-xs"
      disabled={busy || !mayDecide(guard, "deletion")}
      onClick={onConfirm}
    >
      {busy ? "Deleting..." : "Confirm delete"}
    </Button>
  );
}

export interface MessageRedactControlsProps {
  readonly busy: boolean;
  readonly canRedact: boolean;
  readonly choosingReason: boolean;
  readonly onToggleRedactReasons: () => void;
  readonly onSelectRedactReason: (reason: RedactionReason) => void;
}

export function MessageRedactControls({
  busy,
  canRedact,
  choosingReason,
  onToggleRedactReasons,
  onSelectRedactReason,
}: MessageRedactControlsProps): React.JSX.Element | null {
  if (!canRedact) return null;
  return (
    <div className="mt-2">
      <Button
        variant="secondary"
        disabled={busy}
        onClick={onToggleRedactReasons}
      >
        Redact
      </Button>
      {choosingReason ? (
        <div
          role="group"
          aria-label="Redaction reason"
          className="mt-2 flex flex-wrap gap-2"
        >
          {REDACTION_REASONS.map(({ code, label }) => (
            <Button
              key={code}
              variant="secondary"
              disabled={busy}
              onKeyDown={ignoreHeldEnter}
              onClick={() => onSelectRedactReason(code)}
            >
              {label}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export interface MessageCardActionsProps {
  readonly message: WebConversationMessage;
  readonly isEditing: boolean;
  readonly busy: boolean;
  readonly choosingReason: boolean;
  readonly showThreadButton: boolean;
  readonly threadTargetId: string;
  readonly canEdit: boolean;
  readonly canDelete: boolean;
  readonly confirmingDelete: boolean;
  readonly stackBelowBody?: boolean | undefined;
  readonly onOpenThread?: ((rootMessageId: string) => void) | undefined;
  readonly onOpenRevisions: (messageId: string) => void;
  readonly onStartEdit: () => void;
  readonly onStartDelete: () => void;
  readonly onConfirmDelete: () => void;
  readonly onCancelDelete: () => void;
}

export function MessageCardActions({
  message,
  isEditing,
  busy,
  choosingReason,
  showThreadButton,
  threadTargetId,
  canEdit,
  canDelete,
  confirmingDelete,
  stackBelowBody = false,
  onOpenThread,
  onOpenRevisions,
  onStartEdit,
  onStartDelete,
  onConfirmDelete,
  onCancelDelete,
}: MessageCardActionsProps): React.JSX.Element | null {
  const showHistoryButton =
    message.status === "live" && message.revisionCount > 0;
  const hasActionButtons =
    (showThreadButton && onOpenThread !== undefined) ||
    showHistoryButton ||
    canEdit ||
    canDelete;
  if (isEditing || !hasActionButtons) return null;

  const keepToolbarVisible = confirmingDelete || choosingReason;
  const visibilityClass = keepToolbarVisible
    ? "md:[@media(hover:hover)]:opacity-100"
    : "md:[@media(hover:hover)]:opacity-0 md:[@media(hover:hover)]:group-hover/msg:opacity-100 md:[@media(hover:hover)]:group-focus-within/msg:opacity-100 md:[@media(hover:hover)]:focus-within:opacity-100";
  const toolbarClass = stackBelowBody
    ? `col-[2/-1] mt-1.5 flex flex-wrap items-center gap-1 ${visibilityClass}`
    : `col-[2/-1] mt-2 flex flex-wrap items-center gap-1 md:[@media(hover:hover)]:col-[3/4] md:[@media(hover:hover)]:row-start-1 md:[@media(hover:hover)]:mt-0 md:[@media(hover:hover)]:self-start md:[@media(hover:hover)]:rounded-lg md:[@media(hover:hover)]:border md:[@media(hover:hover)]:border-edge md:[@media(hover:hover)]:bg-surface md:[@media(hover:hover)]:px-1 md:[@media(hover:hover)]:py-0.5 md:[@media(hover:hover)]:shadow-card ${visibilityClass}`;

  return (
    <div data-testid="message-actions-toolbar" className={toolbarClass}>
      {showThreadButton && onOpenThread !== undefined ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 rounded-md px-2 text-xs"
          onClick={() => onOpenThread(threadTargetId)}
        >
          <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
          <span>
            {message.threadRootMessageId !== null
              ? "View thread"
              : message.replyCount > 0
                ? `${message.replyCount} ${message.replyCount === 1 ? "reply" : "replies"}`
                : "Reply in thread"}
          </span>
        </Button>
      ) : null}

      {showHistoryButton ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs"
          onClick={() => onOpenRevisions(message.id)}
        >
          <History className="h-3.5 w-3.5" aria-hidden="true" />
          <span>View history</span>
        </Button>
      ) : null}

      {canEdit ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs"
          onClick={onStartEdit}
        >
          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Edit</span>
        </Button>
      ) : null}

      {canDelete && !confirmingDelete ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs"
          onClick={onStartDelete}
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Delete</span>
        </Button>
      ) : null}

      {canDelete && confirmingDelete ? (
        <>
          <ConfirmDeleteButton busy={busy} onConfirm={onConfirmDelete} />
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="h-7 px-2 text-xs"
            disabled={busy}
            onClick={onCancelDelete}
          >
            Cancel
          </Button>
        </>
      ) : null}
    </div>
  );
}
