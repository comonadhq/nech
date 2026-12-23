"use client";

import type { TextBlockDto } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  Avatar,
  AvatarFallback,
  Badge,
} from "@nech/ui";
import * as React from "react";
import { formatUtcTime, initialsFor } from "../../lib/shared";
import {
  buildEditedMessageBlocks,
  canRedactCorrelatedMessage,
  canViewerDeleteMessage,
  selectExplicitEditMentions,
  type WebConversationMessage,
  type WorkspaceShellView,
} from "../../lib/workspace-shell-model";
import type { ActiveMemberOption } from "../message-composer";
import {
  canEditMessageCard,
  isMessageRedacted,
  MessageCardBody,
} from "./message-block-renderer";
import { MessageCardActions } from "./message-card-actions";
import {
  submitMessageDelete,
  submitMessageEdit,
  submitMessageRedaction,
} from "./message-card-api";
import { MessageEditForm } from "./message-edit-form";
import { SenderBadge } from "./sender-badge";

export interface MessageCardProps {
  readonly workspaceSlug: string;
  readonly view: WorkspaceShellView;
  readonly message: WebConversationMessage;
  readonly members: readonly ActiveMemberOption[];
  readonly activeThreadRootId?: string | null;
  readonly inThreadView?: boolean | undefined;
  readonly onOpenThread?: ((rootMessageId: string) => void) | undefined;
  readonly onOpenRevisions: (messageId: string) => void;
  readonly onMutated: () => Promise<void>;
}

export function MessageCard({
  workspaceSlug,
  view,
  message,
  members,
  activeThreadRootId = null,
  inThreadView = false,
  onOpenThread,
  onOpenRevisions,
  onMutated,
}: MessageCardProps): React.JSX.Element {
  const isArchived =
    view.activeChannel !== null && view.activeChannel.archivedAt !== null;
  const isAuthor = message.senderParticipantId === view.viewer.participantId;
  const [choosingReason, setChoosingReason] = React.useState(false);
  const [redacted, setRedacted] = React.useState(false);
  const isRedacted = isMessageRedacted(message.blocks, redacted);
  const canEdit = canEditMessageCard({
    status: message.status,
    kind: message.kind,
    isAuthor,
    canSend: view.viewer.canSend,
    isArchived,
    isRedacted,
  });
  const canDelete = canViewerDeleteMessage(view, message);

  const [isEditing, setIsEditing] = React.useState(false);
  const [editText, setEditText] = React.useState("");
  const [editMentions, setEditMentions] = React.useState<readonly string[]>([]);
  const [editOriginalBlocks, setEditOriginalBlocks] = React.useState<
    readonly [TextBlockDto, ...TextBlockDto[]] | null
  >(null);
  const [editExpectedRevision, setEditExpectedRevision] = React.useState<
    number | null
  >(null);
  const [confirmingDelete, setConfirmingDelete] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setIsEditing(false);
    setEditOriginalBlocks(null);
    setEditExpectedRevision(null);
    setConfirmingDelete(false);
    setChoosingReason(false);
    setRedacted(false);
    setActionError(null);
  }, [message.id]);

  async function redact(reason: string): Promise<void> {
    setBusy(true);
    setActionError(null);
    try {
      const result = await submitMessageRedaction({
        workspaceSlug,
        expectedWorkspaceId: view.workspace.id,
        messageId: message.id,
        reason,
      });
      if (!result.ok) {
        if (!result.unauthorized) setActionError(result.message);
        return;
      }
      setRedacted(true);
      setChoosingReason(false);
      await onMutated();
    } finally {
      setBusy(false);
    }
  }

  function startEdit(): void {
    if (!canEdit) return;
    const textBlocks: TextBlockDto[] = [];
    for (const block of message.blocks) {
      if (block.type === "text") {
        textBlocks.push(block);
      }
    }
    const [firstText, ...restText] = textBlocks;
    setEditText(textBlocks.map((block) => block.text).join("\n"));
    setEditMentions(selectExplicitEditMentions(message.mentions));
    setEditOriginalBlocks(
      firstText === undefined ? null : [firstText, ...restText],
    );
    setEditExpectedRevision(message.revisionCount);
    setActionError(null);
    setConfirmingDelete(false);
    setIsEditing(true);
  }

  async function handleSaveEdit(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (
      message.status !== "live" ||
      message.kind !== "message" ||
      isRedacted ||
      busy
    ) {
      return;
    }
    const builtBlocks = buildEditedMessageBlocks(
      editText,
      editOriginalBlocks ?? undefined,
    );
    if (!builtBlocks.ok) {
      setActionError(builtBlocks.reason);
      return;
    }
    setBusy(true);
    setActionError(null);
    try {
      const result = await submitMessageEdit({
        workspaceSlug,
        expectedWorkspaceId: view.workspace.id,
        conversationId: message.conversationId,
        messageId: message.id,
        blocks: builtBlocks.blocks,
        expectedRevision: editExpectedRevision ?? message.revisionCount,
        explicitMentionIds: editMentions,
      });
      if (!result.ok) {
        if (result.unauthorized) {
          window.location.assign("/login");
        } else {
          setActionError(result.message);
        }
        return;
      }
      try {
        await onMutated();
      } finally {
        setIsEditing(false);
        setEditOriginalBlocks(null);
        setEditExpectedRevision(null);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmDelete(): Promise<void> {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    try {
      const result = await submitMessageDelete({
        workspaceSlug,
        expectedWorkspaceId: view.workspace.id,
        conversationId: message.conversationId,
        messageId: message.id,
      });
      if (!result.ok) {
        if (result.unauthorized) {
          window.location.assign("/login");
        } else {
          setActionError(result.message);
        }
        return;
      }
      try {
        await onMutated();
      } finally {
        setConfirmingDelete(false);
      }
    } finally {
      setBusy(false);
    }
  }

  const threadTargetId =
    message.threadRootMessageId !== null
      ? message.threadRootMessageId
      : message.id;
  const showThreadButton =
    !inThreadView &&
    onOpenThread !== undefined &&
    (message.status === "live" || message.replyCount > 0);
  const canRedact =
    !isRedacted &&
    canRedactCorrelatedMessage(view.viewer.canManageWorkspace, message);

  return (
    <li
      data-testid={inThreadView ? "thread-message-item" : "message-item"}
      data-message-id={message.id}
      data-sequence={message.sequence}
      data-status={message.status}
      aria-current={
        !inThreadView && message.id === activeThreadRootId ? "true" : undefined
      }
      className="border-b border-edge px-3 py-3 hover:bg-surface-subtle aria-current:rounded-lg aria-current:border-l-2 aria-current:border-l-accent aria-current:bg-surface-subtle"
    >
      <div className="flex items-start gap-3">
        <Avatar className="mt-0.5 h-8 w-8">
          <AvatarFallback>
            {initialsFor(message.senderDisplayName)}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1">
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
              {message.senderHandle
                ? "@" + message.senderHandle
                : "@Former Member"}
            </span>
            <time
              dateTime={message.postedAt}
              className="text-xs text-ink-muted"
            >
              {formatUtcTime(message.postedAt)} UTC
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

          {message.status === "deleted" ? (
            <p
              data-testid="deleted-tombstone"
              className="mt-1.5 text-sm italic text-ink-muted"
            >
              This message was deleted.
            </p>
          ) : isEditing ? (
            <MessageEditForm
              messageId={message.id}
              members={members}
              editText={editText}
              busy={busy}
              onChangeText={setEditText}
              onSubmit={(e) => void handleSaveEdit(e)}
              onCancel={() => {
                setIsEditing(false);
                setEditExpectedRevision(null);
                setActionError(null);
              }}
            />
          ) : (
            <MessageCardBody
              workspaceSlug={workspaceSlug}
              accessibleChannelSlugs={view.channels.map(
                (channel) => channel.slug,
              )}
              viewerParticipantId={view.viewer.participantId}
              message={message}
              participants={view.participants}
              inThreadView={inThreadView}
              isRedacted={isRedacted}
            />
          )}

          {!inThreadView && message.latestReply ? (
            <p
              data-testid="latest-reply"
              className="mt-1 truncate text-sm text-ink-muted"
            >
              {message.latestReply.senderDisplayName} ·{" "}
              {message.latestReply.snippet}
            </p>
          ) : null}

          {actionError !== null ? (
            <div className="mt-2">
              <Alert tone="danger">
                <AlertDescription>{actionError}</AlertDescription>
              </Alert>
            </div>
          ) : null}

          <MessageCardActions
            message={message}
            isEditing={isEditing}
            busy={busy}
            canRedact={canRedact}
            choosingReason={choosingReason}
            showThreadButton={showThreadButton}
            threadTargetId={threadTargetId}
            canEdit={canEdit}
            canDelete={canDelete}
            confirmingDelete={confirmingDelete}
            onToggleRedactReasons={() => setChoosingReason(!choosingReason)}
            onSelectRedactReason={(reason) => void redact(reason)}
            onOpenThread={onOpenThread}
            onOpenRevisions={onOpenRevisions}
            onStartEdit={startEdit}
            onStartDelete={() => {
              setActionError(null);
              setConfirmingDelete(true);
            }}
            onConfirmDelete={() => void handleConfirmDelete()}
            onCancelDelete={() => setConfirmingDelete(false)}
          />
        </div>
      </div>
    </li>
  );
}
