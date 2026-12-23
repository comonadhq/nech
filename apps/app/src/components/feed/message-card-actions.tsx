"use client";

import { Button } from "@nech/ui";
import { History, MessageSquareText, Pencil, Trash2 } from "lucide-react";
import type * as React from "react";
import { reasons } from "../../lib/compliance-model";
import type { WebConversationMessage } from "../../lib/workspace-shell-model";

export interface MessageCardActionsProps {
  readonly message: WebConversationMessage;
  readonly isEditing: boolean;
  readonly busy: boolean;
  readonly canRedact: boolean;
  readonly choosingReason: boolean;
  readonly showThreadButton: boolean;
  readonly threadTargetId: string;
  readonly canEdit: boolean;
  readonly canDelete: boolean;
  readonly confirmingDelete: boolean;
  readonly onToggleRedactReasons: () => void;
  readonly onSelectRedactReason: (reason: string) => void;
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
  canRedact,
  choosingReason,
  showThreadButton,
  threadTargetId,
  canEdit,
  canDelete,
  confirmingDelete,
  onToggleRedactReasons,
  onSelectRedactReason,
  onOpenThread,
  onOpenRevisions,
  onStartEdit,
  onStartDelete,
  onConfirmDelete,
  onCancelDelete,
}: MessageCardActionsProps): React.JSX.Element {
  const showHistoryButton =
    message.status === "live" && message.revisionCount > 0;
  const hasActionButtons =
    (showThreadButton && onOpenThread !== undefined) ||
    showHistoryButton ||
    canEdit ||
    canDelete;
  const keepToolbarVisible = confirmingDelete || choosingReason;

  return (
    <>
      {canRedact ? (
        <div className="mt-2">
          <Button
            variant="secondary"
            disabled={busy}
            onClick={onToggleRedactReasons}
          >
            Redact
          </Button>
          {choosingReason ? (
            <div role="group" aria-label="Redaction reason">
              {reasons.map((reason) => (
                <Button
                  key={reason}
                  disabled={busy}
                  onClick={() => onSelectRedactReason(reason)}
                >
                  {reason}
                </Button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {!isEditing && hasActionButtons ? (
        <div
          data-testid="message-actions-toolbar"
          className={
            keepToolbarVisible
              ? "mt-2 flex flex-wrap items-center gap-1 sm:absolute sm:right-3 sm:top-1.5 sm:z-10 sm:mt-0 sm:rounded-lg sm:border sm:border-edge sm:bg-surface sm:px-1 sm:py-0.5 sm:shadow-card sm:opacity-100 [@media(hover:none)]:static [@media(hover:none)]:mt-2 [@media(hover:none)]:border-0 [@media(hover:none)]:bg-transparent [@media(hover:none)]:p-0 [@media(hover:none)]:shadow-none"
              : "mt-2 flex flex-wrap items-center gap-1 sm:absolute sm:right-3 sm:top-1.5 sm:z-10 sm:mt-0 sm:rounded-lg sm:border sm:border-edge sm:bg-surface sm:px-1 sm:py-0.5 sm:shadow-card sm:opacity-0 sm:group-hover/msg:opacity-100 sm:group-focus-within/msg:opacity-100 sm:focus-within:opacity-100 [@media(hover:none)]:static [@media(hover:none)]:mt-2 [@media(hover:none)]:border-0 [@media(hover:none)]:bg-transparent [@media(hover:none)]:p-0 [@media(hover:none)]:shadow-none [@media(hover:none)]:opacity-100"
          }
        >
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
              <Button
                type="button"
                size="sm"
                variant="danger"
                className="h-7 px-2 text-xs"
                disabled={busy}
                onClick={onConfirmDelete}
              >
                {busy ? "Deleting..." : "Confirm delete"}
              </Button>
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
      ) : null}
    </>
  );
}
