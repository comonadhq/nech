"use client";

import { Alert, AlertDescription } from "@nech/ui";
import * as React from "react";
import {
  DEFAULT_CLIENT_TIME_CONTEXT,
  formatMessageTimestamp,
  type ClientTimeContext,
} from "../../lib/message-feed-model";
import { NOT_SENT, readSaveError } from "../../lib/draft-save";
import {
  readMessageEdit,
  startMessageEdit,
  type MessageEditDraft,
} from "../../lib/message-edit-draft";
import {
  buildEditedMessageBlocks,
  canRedactCorrelatedMessage,
  canViewerDeleteMessage,
  type WebConversationMessage,
  type WorkspaceShellView,
} from "../../lib/workspace-shell-model";
import { useKnownStore } from "../home/decision-store";
import type { ActiveMemberOption } from "../message-composer";
import { useItemDraft } from "../use-item-draft";
import { MessageCardLatestReply } from "./latest-reply-summary-bar";
import {
  canEditMessageCard,
  isMessageRedacted,
  MessageCardBody,
} from "./message-block-renderer";
import {
  MessageCardActions,
  MessageRedactControls,
} from "./message-card-actions";
import { submitMessageEdit, submitMessageRedaction } from "./message-card-api";
import { MessageCardGutter, MessageCardHeader } from "./message-card-header";
import { MessageEditForm } from "./message-edit-form";
import { useMessageDeletion } from "./use-message-deletion";

export interface MessageCardProps {
  readonly workspaceSlug: string;
  readonly view: WorkspaceShellView;
  readonly message: WebConversationMessage;
  readonly members: readonly ActiveMemberOption[];
  readonly activeThreadRootId?: string | null;
  readonly inThreadView?: boolean | undefined;
  readonly grouped?: boolean | undefined;
  readonly timeContext?: ClientTimeContext | undefined;
  readonly unreadReplyCount?: number | undefined;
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
  grouped = false,
  timeContext = DEFAULT_CLIENT_TIME_CONTEXT,
  unreadReplyCount = 0,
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

  const {
    draft: keptEdit,
    read: readEdit,
    write: writeEdit,
    forget: forgetEdit,
  } = useItemDraft<MessageEditDraft | null>(
    useKnownStore(view.workspace.id, view.viewer.participantId)?.edits,
    `${inThreadView ? "thread" : "feed"}:${message.id}`,
    null,
  );
  const [isDeciding, setIsDeciding] = React.useState(false);
  const [sentEdit, setSentEdit] = React.useState<MessageEditDraft | null>(null);
  const openEdit = readMessageEdit(keptEdit, message);
  const edit = sentEdit ?? openEdit;
  const isSaving = edit?.save.kind === "runs";
  const busy = isDeciding || isSaving;
  const isBehind =
    edit !== null && !isSaving && edit.revision !== message.revisionCount;
  React.useEffect(() => {
    if (openEdit === keptEdit) return;
    if (openEdit === null) forgetEdit();
    else writeEdit(openEdit);
  }, [openEdit, keptEdit, forgetEdit, writeEdit]);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const deletion = useMessageDeletion({
    workspaceSlug,
    view,
    message,
    busy,
    setBusy: setIsDeciding,
    setActionError,
    onMutated,
  });

  React.useEffect(() => {
    setChoosingReason(false);
    setRedacted(false);
    setActionError(null);
  }, [message.id]);

  async function redact(reason: string): Promise<void> {
    setIsDeciding(true);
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
      setIsDeciding(false);
    }
  }

  function startEdit(): void {
    if (!canEdit) return;
    setActionError(null);
    deletion.cancel();
    writeEdit(startMessageEdit(message));
  }

  async function handleSaveEdit(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (
      message.status !== "live" ||
      message.kind !== "message" ||
      isRedacted ||
      edit === null ||
      isBehind ||
      busy
    ) {
      return;
    }
    const builtBlocks = buildEditedMessageBlocks(
      edit.text,
      edit.blocks ?? undefined,
    );
    if (!builtBlocks.ok) {
      setActionError(builtBlocks.reason);
      return;
    }
    const sent: MessageEditDraft = { ...edit, save: { kind: "runs" } };
    setSentEdit(sent);
    writeEdit(sent);
    setActionError(null);
    try {
      const result = await submitMessageEdit({
        workspaceSlug,
        expectedWorkspaceId: view.workspace.id,
        conversationId: message.conversationId,
        messageId: message.id,
        blocks: builtBlocks.blocks,
        expectedRevision: edit.revision,
        explicitMentionIds: edit.mentions,
      });
      if (!result.ok) {
        if (readEdit() === sent)
          writeEdit({
            ...sent,
            save: result.unauthorized
              ? NOT_SENT
              : { kind: "failed", message: result.message },
          });
        if (result.unauthorized) window.location.assign("/login");
        return;
      }
      if (readEdit() === sent) forgetEdit();
      await onMutated();
    } finally {
      setSentEdit(null);
    }
  }

  const problem = actionError ?? readSaveError(edit?.save);
  const threadTargetId =
    message.threadRootMessageId !== null
      ? message.threadRootMessageId
      : message.id;
  const hasClickableLatestReplyBar =
    !inThreadView &&
    message.latestReply !== null &&
    onOpenThread !== undefined &&
    message.threadRootMessageId === null &&
    message.replyCount > 0;
  const showThreadButton =
    !inThreadView &&
    !hasClickableLatestReplyBar &&
    onOpenThread !== undefined &&
    (message.status === "live" || message.replyCount > 0);
  const canRedact =
    !isRedacted &&
    canRedactCorrelatedMessage(view.viewer.canManageWorkspace, message);
  const timestamp = formatMessageTimestamp(message.postedAt, timeContext);
  const stackActionsBelow = inThreadView && grouped;
  const hasHeaderRow = !grouped;
  const gridClass = stackActionsBelow
    ? "grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3"
    : "grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 md:[@media(hover:hover)]:grid-cols-[2rem_minmax(0,1fr)_auto]";
  const bodyColumnClass = hasHeaderRow
    ? "col-[2/-1] row-start-2 min-w-0"
    : "col-start-2 row-start-1 min-w-0";

  return (
    <li
      data-testid={inThreadView ? "thread-message-item" : "message-item"}
      data-message-id={message.id}
      data-sequence={message.sequence}
      data-status={message.status}
      data-grouped={grouped ? "true" : "false"}
      aria-current={
        !inThreadView && message.id === activeThreadRootId ? "true" : undefined
      }
      className={
        grouped
          ? "group/msg relative rounded-lg px-3 py-1 transition-colors hover:bg-surface-subtle/70 aria-current:border-l-2 aria-current:border-l-accent aria-current:bg-surface-subtle"
          : "group/msg relative rounded-lg px-3 pb-2 pt-3 transition-colors hover:bg-surface-subtle/70 aria-current:border-l-2 aria-current:border-l-accent aria-current:bg-surface-subtle"
      }
    >
      <div className={gridClass}>
        <div
          className={
            hasHeaderRow
              ? "col-start-1 row-[1/span_2]"
              : "col-start-1 row-start-1"
          }
        >
          <MessageCardGutter
            message={message}
            grouped={grouped}
            timestamp={timestamp}
          />
        </div>

        {hasHeaderRow ? (
          <div className="col-start-2 row-start-1 min-w-0">
            <MessageCardHeader
              message={message}
              grouped={false}
              timestamp={timestamp}
            />
          </div>
        ) : null}

        <div className={bodyColumnClass}>
          {!hasHeaderRow ? (
            <MessageCardHeader
              message={message}
              grouped
              timestamp={timestamp}
            />
          ) : null}

          {message.status === "deleted" ? (
            <p
              data-testid="deleted-tombstone"
              className="mt-1.5 text-sm italic text-ink-muted"
            >
              This message was deleted.
            </p>
          ) : edit === null || isBehind ? (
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
          ) : null}
          {edit === null ? null : (
            <MessageEditForm
              messageId={message.id}
              members={members}
              editText={edit.text}
              busy={busy}
              onKeepText={
                isBehind
                  ? () =>
                      writeEdit({
                        ...edit,
                        revision: message.revisionCount,
                        save: NOT_SENT,
                      })
                  : undefined
              }
              onChangeText={(text) => writeEdit({ ...edit, text })}
              onSubmit={(e) => void handleSaveEdit(e)}
              onCancel={() => {
                forgetEdit();
                setActionError(null);
              }}
            />
          )}

          <MessageCardLatestReply
            inThreadView={inThreadView}
            latestReply={message.latestReply}
            replyCount={message.replyCount}
            threadRootMessageId={message.threadRootMessageId}
            threadTargetId={threadTargetId}
            unreadCount={unreadReplyCount}
            onOpenThread={onOpenThread}
          />

          {problem !== null ? (
            <div className="mt-2">
              <Alert tone="danger">
                <AlertDescription>{problem}</AlertDescription>
              </Alert>
            </div>
          ) : null}

          <MessageRedactControls
            busy={busy}
            canRedact={canRedact}
            choosingReason={choosingReason}
            onToggleRedactReasons={() => setChoosingReason(!choosingReason)}
            onSelectRedactReason={(reason) => void redact(reason)}
          />
        </div>

        <MessageCardActions
          message={message}
          isEditing={edit !== null}
          busy={busy}
          choosingReason={choosingReason}
          showThreadButton={showThreadButton}
          threadTargetId={threadTargetId}
          canEdit={canEdit}
          canDelete={canDelete}
          confirmingDelete={deletion.isConfirming}
          stackBelowBody={stackActionsBelow}
          onOpenThread={onOpenThread}
          onOpenRevisions={onOpenRevisions}
          onStartEdit={startEdit}
          onStartDelete={deletion.start}
          onConfirmDelete={() => void deletion.confirm()}
          onCancelDelete={deletion.cancel}
        />
      </div>
      {deletion.dialog}
    </li>
  );
}
