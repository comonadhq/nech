"use client";

import { Badge, Button } from "@nech/ui";
import { Download, ExternalLink } from "lucide-react";
import Link from "next/link";
import type * as React from "react";
import {
  formatByteSize,
  handoffStatusTone,
  requestStatusTone,
} from "../../lib/m4-client-model";
import {
  segmentMessageText,
  unlinkedMentionChips,
  type MessageTextSegments,
} from "../../lib/mention-render";
import type {
  WebConversationMessage,
  WebStoredBlock,
} from "../../lib/workspace-shell-model";
import { ApprovalCard } from "../approval-card";
import { MessageText } from "../message-text";

export interface MessageEditGuardInput {
  readonly status: WebConversationMessage["status"];
  readonly kind: WebConversationMessage["kind"];
  readonly isAuthor: boolean;
  readonly canSend: boolean;
  readonly isArchived: boolean;
  readonly isRedacted: boolean;
}

export function isMessageRedacted(
  blocks: readonly WebStoredBlock[],
  locallyRedacted: boolean,
): boolean {
  return locallyRedacted || blocks.some((block) => block.type === "redacted");
}

export function canEditMessageCard(input: MessageEditGuardInput): boolean {
  return (
    input.status === "live" &&
    input.kind === "message" &&
    input.isAuthor &&
    input.canSend &&
    !input.isArchived &&
    !input.isRedacted
  );
}

export function renderMessageBlock(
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
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Badge
              tone="accent"
              className="max-w-full truncate"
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
            className="max-w-full truncate"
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

export interface MessageCardBodyProps {
  readonly workspaceSlug: string;
  readonly viewerParticipantId: string;
  readonly message: WebConversationMessage;
  readonly inThreadView: boolean;
  readonly isRedacted: boolean;
}

export function MessageCardBody({
  workspaceSlug,
  viewerParticipantId,
  message,
  inThreadView,
  isRedacted,
}: MessageCardBodyProps): React.JSX.Element {
  const segments = message.status === "live" ? segmentMessageText(message) : [];
  const chips =
    message.status === "live"
      ? unlinkedMentionChips(message.mentions, segments)
      : [];

  return (
    <>
      <div
        data-testid={inThreadView ? "thread-message-body" : "message-body"}
        className={
          inThreadView
            ? "mt-1 text-sm text-ink-secondary"
            : "mt-1 text-sm font-medium text-ink [&>p]:line-clamp-3"
        }
      >
        {isRedacted ? (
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
                viewer={viewerParticipantId}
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
                mention.participantId === viewerParticipantId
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
  );
}
