"use client";
import {
  complianceRequest,
  parseRedaction,
  reasons,
} from "../lib/compliance-model";
import { ApprovalCard } from "./approval-card";

import type { TextBlockDto } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  Avatar,
  AvatarFallback,
  Badge,
  Button,
  Label,
} from "@nech/ui";
import {
  Download,
  ExternalLink,
  History,
  MessageSquareText,
  Paperclip,
  Pencil,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import * as React from "react";
import {
  formatByteSize,
  handoffStatusTone,
  requestStatusTone,
  type AttachableArtefactOption,
} from "../lib/m4-client-model";
import { MessageComposer, type ActiveMemberOption } from "./message-composer";
import { MessageText } from "./message-text";
import {
  segmentMessageText,
  unlinkedMentionChips,
  type MessageTextSegments,
} from "../lib/mention-render";
import {
  createFeedHistoryController,
  emptyFeedHistory,
  mergePaginatedItems,
  needsFeedHistorySync,
  resolveFeedHistoryCursor,
  type FeedHistoryViewState,
} from "../lib/list-sync";
import { parseListMessagesResponse } from "../lib/m5-client-model";
import {
  readJsonSafe,
  readApiError,
  initialsFor,
  formatUtcTime,
} from "../lib/shared";
import { useWorkspaceEvent } from "./workspace-chrome";
import {
  buildEditMessagePatchBody,
  buildEditedMessageBlocks,
  canViewerDeleteMessage,
  canRedactCorrelatedMessage,
  parseDeleteMessageResponse,
  parseEditMessageResponse,
  selectExplicitEditMentions,
  type WebConversationMessage,
  type WebStoredBlock,
  type WorkspaceShellView,
} from "../lib/workspace-shell-model";

function renderMessageBlock(
  workspaceSlug: string,
  messageId: string,
  block: WebStoredBlock,
  index: number,
  segments: MessageTextSegments,
): React.JSX.Element {
  switch (block.type) {
    case "redacted":
      return <p key={index}>Content redacted</p>;
    case "text":
      return (
        <MessageText
          key={index}
          workspaceSlug={workspaceSlug}
          segments={segments[index] ?? []}
        />
      );
    case "request_ref":
      return (
        <div
          key={`${messageId}-${index}`}
          data-testid="request-card"
          data-request-id={block.requestId}
          className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-edge bg-surface-subtle px-3 py-2"
        >
          <Badge
            tone={requestStatusTone(block.status)}
            data-testid="request-badge"
            data-request-id={block.requestId}
            data-request-action={block.action}
            data-request-status={block.status}
          >
            Request · {block.status} (at send)
          </Badge>
          <Button
            variant="secondary"
            size="sm"
            className="h-7 px-2.5 text-xs"
            render={
              <Link
                href={`/w/${encodeURIComponent(workspaceSlug)}/requests?requestId=${encodeURIComponent(block.requestId)}`}
              />
            }
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Open request</span>
          </Button>
        </div>
      );
    case "artefact_ref":
      return (
        <div
          key={`${messageId}-${index}`}
          data-testid="artefact-card"
          data-artefact-id={block.artefactId}
          data-version-id={block.versionId}
          className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-edge bg-surface-subtle px-3 py-2"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              tone="accent"
              data-testid="artefact-badge"
              data-artefact-id={block.artefactId}
              data-version-id={block.versionId}
            >
              Artefact · {block.filename} (v{block.versionNumber})
            </Badge>
            <span className="text-xs text-ink-muted">
              {block.detectedMimeType} · {formatByteSize(block.sizeBytes)}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              className="h-7 px-2.5 text-xs"
              render={
                <Link
                  href={`/w/${encodeURIComponent(workspaceSlug)}/artefacts?artefactId=${encodeURIComponent(block.artefactId)}`}
                />
              }
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Inspect</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              className="h-7 px-2.5 text-xs"
              render={
                <a
                  href={`/api/workspaces/${encodeURIComponent(workspaceSlug)}/artefacts/${encodeURIComponent(block.artefactId)}/download?version=${block.versionNumber}`}
                  download={block.filename}
                />
              }
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Download</span>
            </Button>
          </div>
        </div>
      );
    case "handoff_ref":
      return (
        <div
          key={`${messageId}-${index}`}
          data-testid="handoff-card"
          data-handoff-id={block.handoffId}
          className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-edge bg-surface-subtle px-3 py-2"
        >
          <Badge
            tone={handoffStatusTone(block.status)}
            data-testid="handoff-badge"
            data-handoff-id={block.handoffId}
            data-handoff-action={block.action}
            data-handoff-status={block.status}
          >
            Handoff · {block.status} ({block.action})
          </Badge>
          <Button
            variant="secondary"
            size="sm"
            className="h-7 px-2.5 text-xs"
            render={
              <Link
                href={`/w/${encodeURIComponent(workspaceSlug)}/handoffs?handoffId=${encodeURIComponent(block.handoffId)}`}
              />
            }
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Open handoff</span>
          </Button>
        </div>
      );
    case "knowledge_ref":
      return (
        <Link
          key={index}
          data-testid="knowledge-card"
          className="mt-2 flex w-fit gap-3 rounded-lg border border-edge bg-surface-subtle p-3 text-sm text-accent"
          href={
            "/w/" +
            workspaceSlug +
            "/knowledge?knowledgeRequestId=" +
            block.knowledgeRequestId
          }
        >
          Knowledge request · {block.outcome ?? block.status}
          <ExternalLink aria-hidden className="size-4" />
        </Link>
      );
    case "unsupported":
      return (
        <p
          key={`${messageId}-${index}`}
          data-testid="unsupported-block"
          className="text-xs italic text-ink-muted"
        >
          Unsupported content block ({block.rawType}).
        </p>
      );
    default: {
      const unhandled: never = block;
      return unhandled;
    }
  }
}

interface ArtefactAttachmentPickerProps {
  readonly artefacts: readonly AttachableArtefactOption[];
  readonly selectedVersionIds: readonly string[];
  readonly disabled?: boolean | undefined;
  readonly onChange: (nextIds: readonly string[]) => void;
}

export function ArtefactAttachmentPicker({
  artefacts,
  selectedVersionIds,
  disabled = false,
  onChange,
}: ArtefactAttachmentPickerProps): React.JSX.Element | null {
  if (artefacts.length === 0) return null;

  const selectedSet = new Set(selectedVersionIds);

  function toggleVersion(versionId: string): void {
    if (selectedSet.has(versionId)) {
      onChange(selectedVersionIds.filter((id) => id !== versionId));
    } else if (selectedVersionIds.length < 10) {
      onChange([...selectedVersionIds, versionId]);
    }
  }

  return (
    <div className="space-y-1.5" data-testid="artefact-attachment-picker">
      <p className="flex items-center gap-1 text-xs font-medium text-ink-muted">
        <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Attach clean artefacts (max 10)</span>
      </p>
      <div className="flex flex-wrap gap-1.5">
        {artefacts.map((item) => {
          const isSelected = selectedSet.has(item.versionId);
          return (
            <Button
              key={item.versionId}
              type="button"
              size="sm"
              variant={isSelected ? "primary" : "secondary"}
              aria-pressed={isSelected}
              disabled={disabled}
              className="h-7 px-2 text-xs"
              data-testid="attach-artefact-chip"
              data-version-id={item.versionId}
              onClick={() => toggleVersion(item.versionId)}
            >
              {item.filename} (v{item.versionNumber})
            </Button>
          );
        })}
      </div>
    </div>
  );
}

interface MessageCardProps {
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
  const canEdit =
    message.status === "live" &&
    message.kind === "message" &&
    isAuthor &&
    view.viewer.canSend &&
    !isArchived;
  const [choosingReason, setChoosingReason] = React.useState(false);
  const [redacted, setRedacted] = React.useState(false);
  async function redact(reason: string) {
    setBusy(true);
    setActionError(null);
    try {
      await complianceRequest(
        "/api/workspaces/" +
          encodeURIComponent(workspaceSlug) +
          "/compliance/messages/" +
          message.id +
          "/redact",
        parseRedaction,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason }),
        },
      );
      setRedacted(true);
      setChoosingReason(false);
      await onMutated();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Redaction failed");
    } finally {
      setBusy(false);
    }
  }
  const canDelete = canViewerDeleteMessage(view, message);

  const [isEditing, setIsEditing] = React.useState(false);
  const [editText, setEditText] = React.useState("");
  const [editMentions, setEditMentions] = React.useState<readonly string[]>([]);

  const [editOriginalBlocks, setEditOriginalBlocks] = React.useState<
    | readonly [
        { readonly type: "text"; readonly text: string },
        ...{ readonly type: "text"; readonly text: string }[],
      ]
    | null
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
    setActionError(null);
  }, [message.id]);

  function startEdit(): void {
    if (message.status !== "live" || message.kind !== "message") return;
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
    if (message.status !== "live" || message.kind !== "message" || busy) return;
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
      const response = await fetch(
        `/api/workspaces/${encodeURIComponent(workspaceSlug)}/messages`,
        {
          method: "PATCH",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify(
            buildEditMessagePatchBody({
              conversationId: message.conversationId,
              messageId: message.id,
              blocks: builtBlocks.blocks,
              expectedRevision: editExpectedRevision ?? message.revisionCount,
              mentionsDirty: false,
              explicitMentionIds: editMentions,
            }),
          ),
        },
      );
      if (response.status === 401) {
        window.location.assign("/login");
        return;
      }
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
      if (!response.ok) {
        setActionError(readApiError(payload, "Unable to save message edit."));
        return;
      }
      if (parseEditMessageResponse(payload) === undefined) {
        setActionError("Received an invalid edit response.");
        return;
      }
      try {
        await onMutated();
      } finally {
        setIsEditing(false);
        setEditOriginalBlocks(null);
        setEditExpectedRevision(null);
      }
    } catch {
      setActionError("Network error while saving edit.");
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmDelete(): Promise<void> {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    try {
      const url = new URL(
        `/api/workspaces/${encodeURIComponent(workspaceSlug)}/messages`,
        window.location.origin,
      );
      url.searchParams.set("conversationId", message.conversationId);
      url.searchParams.set("messageId", message.id);
      const response = await fetch(url.toString(), {
        method: "DELETE",
        headers: { accept: "application/json" },
      });
      if (response.status === 401) {
        window.location.assign("/login");
        return;
      }
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
      if (!response.ok) {
        setActionError(readApiError(payload, "Unable to delete message."));
        return;
      }
      if (parseDeleteMessageResponse(payload) === undefined) {
        setActionError("Received an invalid delete response.");
        return;
      }
      try {
        await onMutated();
      } finally {
        setConfirmingDelete(false);
      }
    } catch {
      setActionError("Network error while deleting message.");
    } finally {
      setBusy(false);
    }
  }

  const segments = message.status === "live" ? segmentMessageText(message) : [];
  const chips =
    message.status === "live"
      ? unlinkedMentionChips(message.mentions, segments)
      : [];
  const threadTargetId =
    message.threadRootMessageId !== null
      ? message.threadRootMessageId
      : message.id;
  const showThreadButton =
    !inThreadView &&
    onOpenThread !== undefined &&
    (message.status === "live" || message.replyCount > 0);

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
            <form
              onSubmit={(e) => void handleSaveEdit(e)}
              className="mt-2 space-y-2.5"
            >
              <Label htmlFor={`edit-message-${message.id}`}>Edit message</Label>
              <MessageComposer
                id={"edit-message-" + message.id}
                members={members}
                value={editText}
                onChange={setEditText}
                disabled={busy}
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="submit"
                  size="sm"
                  variant="primary"
                  disabled={busy || editText.trim() === ""}
                >
                  {busy ? "Saving..." : "Save changes"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => {
                    setIsEditing(false);

                    setEditExpectedRevision(null);
                    setActionError(null);
                  }}
                >
                  Cancel
                </Button>
              </div>
            </form>
          ) : (
            <>
              <div
                data-testid={
                  inThreadView ? "thread-message-body" : "message-body"
                }
                className={
                  inThreadView
                    ? "mt-1 text-sm text-ink-secondary"
                    : "mt-1 text-sm font-medium text-ink [&>p]:line-clamp-3"
                }
              >
                {redacted ||
                message.blocks.some((block) => block.type === "redacted") ? (
                  <p>Content redacted</p>
                ) : message.kind === "approval_request" ||
                  message.kind === "approval_response" ? (
                  <div className="space-y-2">
                    {message.kind === "approval_response"
                      ? message.blocks.map((block, index) =>
                          renderMessageBlock(
                            workspaceSlug,
                            message.id,
                            block,
                            index,
                            segments,
                          ),
                        )
                      : null}
                    {message.approvalId ? (
                      <ApprovalCard
                        key={message.approvalId}
                        approvalId={message.approvalId}
                        workspaceSlug={workspaceSlug}
                        viewer={view.viewer.participantId}
                      />
                    ) : (
                      <p>Approval details are not available.</p>
                    )}
                  </div>
                ) : (
                  message.blocks.map((block, index) =>
                    renderMessageBlock(
                      workspaceSlug,
                      message.id,
                      block,
                      index,
                      segments,
                    ),
                  )
                )}
              </div>
              {chips.length > 0 ? (
                <div
                  className="mt-2 flex flex-wrap gap-1.5"
                  aria-label="Mentioned participants"
                >
                  {chips.map((mention) => (
                    <Badge
                      key={mention.participantId}
                      tone={
                        mention.participantId === view.viewer.participantId
                          ? "accent"
                          : "neutral"
                      }
                      data-testid="mention-chip"
                    >
                      @{mention.displayName}
                    </Badge>
                  ))}
                </div>
              ) : null}
            </>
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
          {!redacted &&
            canRedactCorrelatedMessage(
              view.viewer.canManageWorkspace,
              message,
            ) && (
              <div>
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setChoosingReason(!choosingReason)}
                >
                  Redact
                </Button>
                {choosingReason && (
                  <div role="group" aria-label="Redaction reason">
                    {reasons.map((reason) => (
                      <Button
                        key={reason}
                        disabled={busy}
                        onClick={() => void redact(reason)}
                      >
                        {reason}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            )}
          {actionError !== null ? (
            <div className="mt-2">
              <Alert tone="danger">
                <AlertDescription>{actionError}</AlertDescription>
              </Alert>
            </div>
          ) : null}

          {!isEditing ? (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {showThreadButton ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 rounded-full bg-surface-subtle px-2 text-xs"
                  onClick={() => onOpenThread(threadTargetId)}
                >
                  <MessageSquareText
                    className="h-3.5 w-3.5"
                    aria-hidden="true"
                  />
                  <span>
                    {message.threadRootMessageId !== null
                      ? "View thread"
                      : message.replyCount > 0
                        ? `${message.replyCount} ${message.replyCount === 1 ? "reply" : "replies"}`
                        : "Reply in thread"}
                  </span>
                </Button>
              ) : null}

              {message.status === "live" && message.revisionCount > 0 ? (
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
                  onClick={startEdit}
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
                  onClick={() => {
                    setActionError(null);
                    setConfirmingDelete(true);
                  }}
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
                    onClick={() => void handleConfirmDelete()}
                  >
                    {busy ? "Deleting..." : "Confirm delete"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="h-7 px-2 text-xs"
                    disabled={busy}
                    onClick={() => setConfirmingDelete(false)}
                  >
                    Cancel
                  </Button>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </li>
  );
}

interface MessageFeedProps {
  readonly workspaceSlug: string;
  readonly view: WorkspaceShellView;
  readonly activeLabel: string;
  readonly members: readonly ActiveMemberOption[];
  readonly activeThreadRootId?: string | null;
  readonly refreshTick?: number | undefined;
  readonly onOpenThread: (rootMessageId: string) => void;
  readonly onOpenRevisions: (messageId: string) => void;
  readonly onMutated: () => Promise<void>;
}

export function MessageFeed({
  workspaceSlug,
  view,
  activeLabel,
  members,
  activeThreadRootId = null,
  refreshTick,
  onOpenThread,
  onOpenRevisions,
  onMutated,
}: MessageFeedProps): React.JSX.Element {
  const conversation = view.messages[0]?.conversationId ?? "";
  const headCursorRef = React.useRef<string | null>(view.nextBeforeSequence);
  headCursorRef.current = view.nextBeforeSequence;
  const refreshTickRef = React.useRef<number>(refreshTick ?? 0);
  refreshTickRef.current = refreshTick ?? 0;
  const lastRefreshRef = React.useRef<{
    headCursor: string | null;
    refreshTick: number;
  }>({
    headCursor: view.nextBeforeSequence,
    refreshTick: refreshTick ?? 0,
  });

  const fetchHistoryPage = React.useCallback(
    async (
      targetConversation: string,
      beforeSequence: string,
      signal: AbortSignal,
    ): Promise<
      | {
          readonly ok: true;
          readonly messages: readonly WebConversationMessage[];
          readonly nextBeforeSequence: string | null;
        }
      | { readonly ok: false; readonly error: string }
    > => {
      try {
        const response = await fetch(
          "/api/workspaces/" +
            workspaceSlug +
            "/messages?" +
            new URLSearchParams({
              conversationId: targetConversation,
              beforeSequence,
              limit: "50",
            }),
          { signal },
        );
        const raw = await readJsonSafe(response);
        const page = parseListMessagesResponse(raw);
        if (!response.ok || !page) {
          return {
            ok: false,
            error: readApiError(raw, "Unable to load older threads."),
          };
        }
        return {
          ok: true,
          messages: page.messages,
          nextBeforeSequence: page.nextBeforeSequence,
        };
      } catch {
        return { ok: false, error: "Unable to load older threads." };
      }
    },
    [workspaceSlug],
  );
  const fetchHistoryPageRef = React.useRef(fetchHistoryPage);
  fetchHistoryPageRef.current = fetchHistoryPage;

  const [feedState, setFeedState] = React.useState<
    FeedHistoryViewState<WebConversationMessage>
  >(() => ({
    history: emptyFeedHistory<WebConversationMessage>(conversation),
    loading: false,
    error: "",
  }));
  const [controller] = React.useState(() =>
    createFeedHistoryController<WebConversationMessage>({
      initialConversationId: conversation,
      fetchPage: (targetConversation, beforeSequence, signal) =>
        fetchHistoryPageRef.current(targetConversation, beforeSequence, signal),
      getKey: (item) => item.id,
      onChange: setFeedState,
    }),
  );

  const mountedConversationRef = React.useRef(conversation);
  const lastAutoAnchorSyncRef = React.useRef<{
    head: string | null;
    anchor: string | null;
    pages: number;
  } | null>(null);
  React.useEffect(() => {
    if (mountedConversationRef.current !== conversation) {
      mountedConversationRef.current = conversation;
      controller.reset(conversation);
      lastAutoAnchorSyncRef.current = null;
      lastRefreshRef.current = {
        headCursor: headCursorRef.current,
        refreshTick: refreshTickRef.current,
      };
    }
    return () => controller.cancel();
  }, [controller, conversation]);

  React.useEffect(() => {
    const nextTick = refreshTick ?? 0;
    const prev = lastRefreshRef.current;
    lastRefreshRef.current = {
      headCursor: view.nextBeforeSequence,
      refreshTick: nextTick,
    };
    const refreshChanged =
      prev.headCursor !== view.nextBeforeSequence ||
      prev.refreshTick !== nextTick;
    const anchorDrifted = needsFeedHistorySync(
      feedState.history,
      conversation,
      view.nextBeforeSequence,
    );
    if (!refreshChanged && !anchorDrifted) {
      return;
    }
    if (!refreshChanged && anchorDrifted) {
      const attempt = lastAutoAnchorSyncRef.current;
      if (
        attempt !== null &&
        attempt.head === view.nextBeforeSequence &&
        attempt.anchor === feedState.history.anchorHeadCursor &&
        attempt.pages === feedState.history.pagesLoaded
      ) {
        return;
      }
      lastAutoAnchorSyncRef.current = {
        head: view.nextBeforeSequence,
        anchor: feedState.history.anchorHeadCursor,
        pages: feedState.history.pagesLoaded,
      };
    } else {
      lastAutoAnchorSyncRef.current = null;
    }
    void controller.sync(conversation, view.nextBeforeSequence);
  }, [
    controller,
    conversation,
    view.nextBeforeSequence,
    refreshTick,
    feedState.history,
  ]);

  const refreshLoadedHistory = React.useCallback(async () => {
    await controller.sync(conversation, headCursorRef.current);
  }, [controller, conversation]);

  const handleMutated = React.useCallback(async () => {
    await onMutated();
    if (refreshTick === undefined) {
      await refreshLoadedHistory();
    }
  }, [onMutated, refreshTick, refreshLoadedHistory]);

  useWorkspaceEvent(["shell"], () => {
    void refreshLoadedHistory();
  });

  const { history, loading, error } = feedState;
  const older = history.conversationId === conversation ? history.items : [];
  const cursor = resolveFeedHistoryCursor(
    history,
    conversation,
    view.nextBeforeSequence,
  );
  async function loadOlder() {
    await controller.loadOlder(conversation, view.nextBeforeSequence);
  }
  if (view.messages.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-edge-strong bg-surface p-8 text-center">
        <h2 className="text-base font-semibold text-ink">
          Start the conversation in {activeLabel}
        </h2>
        <p className="mt-1 text-sm text-ink-muted">
          Messages posted here are persisted atomically through the Nech API
          with monotonic sequence numbers.
        </p>
      </div>
    );
  }

  return (
    <>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {cursor ? (
        <Button
          size="sm"
          variant="secondary"
          disabled={loading}
          onClick={() => void loadOlder()}
        >
          Load older threads
        </Button>
      ) : null}
      <ol
        data-testid="message-feed"
        aria-label="Conversation messages"
        className="space-y-1"
      >
        {mergePaginatedItems(older, view.messages, (item) => item.id).map(
          (message) => (
            <MessageCard
              key={message.id}
              workspaceSlug={workspaceSlug}
              view={view}
              message={message}
              members={members}
              activeThreadRootId={activeThreadRootId}
              onOpenThread={onOpenThread}
              onOpenRevisions={onOpenRevisions}
              onMutated={handleMutated}
            />
          ),
        )}
      </ol>
    </>
  );
}
