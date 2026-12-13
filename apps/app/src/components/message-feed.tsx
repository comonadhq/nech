"use client";

import type { TextBlockDto } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  Avatar,
  AvatarFallback,
  Badge,
  Button,
  Label,
  Textarea,
} from "@nech/ui";
import {
  AtSign,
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
import { readApiError } from "../lib/shared";
import {
  buildEditMessagePatchBody,
  buildEditedMessageBlocks,
  canViewerDeleteMessage,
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
): React.JSX.Element {
  switch (block.type) {
    case "text":
      return (
        <p
          key={`${messageId}-${index}`}
          className="whitespace-pre-wrap break-words"
        >
          {block.text}
        </p>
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
        <p
          key={`${messageId}-${index}`}
          data-testid="unsupported-block"
          className="text-xs italic text-ink-muted"
        >
          Unsupported content block (knowledge_ref).
        </p>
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

export interface ActiveMemberOption {
  readonly participantId: string;
  readonly displayName: string;
}

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "N";
  const second = parts[1]?.[0] ?? parts[0]?.[1] ?? "";
  return `${first}${second}`.toUpperCase();
}

function formatUtcTime(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
    hour12: false,
  }).format(date);
}

interface MentionPickerProps {
  readonly members: readonly ActiveMemberOption[];
  readonly selectedIds: readonly string[];
  readonly disabled?: boolean | undefined;
  readonly onChange: (nextIds: readonly string[]) => void;
  readonly label?: string | undefined;
}

export function MentionPicker({
  members,
  selectedIds,
  disabled = false,
  onChange,
  label = "Mention co-members",
}: MentionPickerProps): React.JSX.Element | null {
  if (members.length === 0) return null;

  const selectedSet = new Set(selectedIds);

  function toggleMember(participantId: string): void {
    if (selectedSet.has(participantId)) {
      onChange(selectedIds.filter((id) => id !== participantId));
    } else if (selectedIds.length < 50) {
      onChange([...selectedIds, participantId]);
    }
  }

  return (
    <div className="space-y-1.5" data-testid="mention-picker">
      <p className="flex items-center gap-1 text-xs font-medium text-ink-muted">
        <AtSign className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{label}</span>
      </p>
      <div className="flex flex-wrap gap-1.5">
        {members.map((member) => {
          const isSelected = selectedSet.has(member.participantId);
          return (
            <Button
              key={member.participantId}
              type="button"
              size="sm"
              variant={isSelected ? "primary" : "secondary"}
              aria-pressed={isSelected}
              disabled={disabled}
              className="h-7 px-2 text-xs"
              onClick={() => toggleMember(member.participantId)}
            >
              @{member.displayName}
            </Button>
          );
        })}
      </div>
    </div>
  );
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
  const canDelete = canViewerDeleteMessage(view, message);

  const [isEditing, setIsEditing] = React.useState(false);
  const [editText, setEditText] = React.useState("");
  const [editMentions, setEditMentions] = React.useState<readonly string[]>([]);
  const [editMentionsDirty, setEditMentionsDirty] = React.useState(false);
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
    setEditMentionsDirty(false);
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
    setEditMentionsDirty(false);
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
              mentionsDirty: editMentionsDirty,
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
      className="rounded-xl border border-edge bg-surface p-4 shadow-xs"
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
              #{message.sequence}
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
              <Textarea
                id={`edit-message-${message.id}`}
                rows={3}
                value={editText}
                onChange={(e) => setEditText(e.target.value)}
                disabled={busy}
              />
              <MentionPicker
                members={members}
                selectedIds={editMentions}
                disabled={busy}
                onChange={(nextIds) => {
                  setEditMentions(nextIds);
                  setEditMentionsDirty(true);
                }}
                label="Mentions on edited message"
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
                    setEditMentionsDirty(false);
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
              <div className="mt-1.5 space-y-1 text-sm leading-relaxed text-ink-secondary">
                {message.blocks.map((block, index) =>
                  renderMessageBlock(workspaceSlug, message.id, block, index),
                )}
              </div>
              {message.mentions.length > 0 ? (
                <div
                  className="mt-2 flex flex-wrap gap-1.5"
                  aria-label="Mentioned participants"
                >
                  {message.mentions.map((mention) => (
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
                  className="h-7 px-2 text-xs"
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
  readonly onOpenThread: (rootMessageId: string) => void;
  readonly onOpenRevisions: (messageId: string) => void;
  readonly onMutated: () => Promise<void>;
}

export function MessageFeed({
  workspaceSlug,
  view,
  activeLabel,
  members,
  onOpenThread,
  onOpenRevisions,
  onMutated,
}: MessageFeedProps): React.JSX.Element {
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
    <ol aria-label="Conversation messages" className="space-y-3">
      {view.messages.map((message) => (
        <MessageCard
          key={message.id}
          workspaceSlug={workspaceSlug}
          view={view}
          message={message}
          members={members}
          onOpenThread={onOpenThread}
          onOpenRevisions={onOpenRevisions}
          onMutated={onMutated}
        />
      ))}
    </ol>
  );
}
