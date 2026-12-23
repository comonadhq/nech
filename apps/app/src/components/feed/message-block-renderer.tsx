"use client";

import type {
  RichTextDocument,
  WorkspaceShellParticipantDto,
} from "@nech/contracts";
import { Badge, Button, HarnessIcon } from "@nech/ui";
import { Download, ExternalLink } from "lucide-react";
import Link from "next/link";
import type * as React from "react";
import {
  formatByteSize,
  handoffStatusTone,
  requestStatusTone,
} from "../../lib/m4-client-model";
import {
  buildRichMessageView,
  groupMessageBlockRuns,
  richTextDocumentAt,
} from "../../lib/rich-message";
import type {
  WebConversationMessage,
  WebStoredBlock,
} from "../../lib/workspace-shell-model";
import { ApprovalCard } from "../approval-card";
import { CollapsibleMessageBody } from "../rich-message/collapsible-message-body";
import type { RichMentionParticipantInfo } from "../rich-message/rich-inline";
import { RichTextView } from "../rich-message/rich-text-view";
import { useWorkspaceOrigins } from "../rich-message/use-workspace-origins";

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
  documents: readonly (RichTextDocument | null)[],
  participantsById?: ReadonlyMap<string, RichMentionParticipantInfo>,
): React.JSX.Element {
  switch (block.type) {
    case "redacted":
      return <p key={index}>Content redacted</p>;
    case "text":
      return (
        <RichTextView
          key={index}
          document={richTextDocumentAt(documents, index, block.text)}
          participantsById={participantsById}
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
          className="mt-2 flex w-fit max-w-full gap-3 rounded-lg border border-edge bg-surface-subtle p-3 text-sm text-accent"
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
  readonly accessibleChannelSlugs?: readonly string[] | undefined;
  readonly viewerParticipantId: string;
  readonly message: WebConversationMessage;
  readonly participants?: readonly WorkspaceShellParticipantDto[] | undefined;
  readonly inThreadView: boolean;
  readonly isRedacted: boolean;
}

export function MessageCardBody({
  workspaceSlug,
  accessibleChannelSlugs = [],
  viewerParticipantId,
  message,
  participants,
  inThreadView,
  isRedacted,
}: MessageCardBodyProps): React.JSX.Element {
  const participantsById =
    participants !== undefined && participants.length > 0
      ? new Map<string, RichMentionParticipantInfo>(
          participants.map((p) => [
            p.participantId,
            { kind: p.kind, primaryProvider: p.primaryProvider },
          ]),
        )
      : undefined;
  const { origins: workspaceOrigins } = useWorkspaceOrigins();
  const isApproval =
    message.kind === "approval_request" || message.kind === "approval_response";
  const rendersRichTextBlocks =
    message.status === "live" &&
    !isRedacted &&
    message.kind !== "approval_request";
  const richView = rendersRichTextBlocks
    ? buildRichMessageView({
        cacheId: `${message.id}:${message.revisionCount}`,
        blocks: message.blocks,
        mentions: message.mentions,
        surface: {
          kind: "workspace",
          workspaceSlug,
          workspaceOrigins,
          accessibleChannelSlugs,
          linkMentions: true,
        },
      })
    : {
        documents: [],
        unlinkedChips:
          message.status === "live" && !isRedacted ? message.mentions : [],
      };
  const { documents, unlinkedChips } = richView;
  const runs = groupMessageBlockRuns(message.blocks);
  const useExternalRunBodyTestIds =
    !isRedacted &&
    !isApproval &&
    !inThreadView &&
    runs.some((run) => run.kind === "text_run");

  return (
    <>
      <div
        data-testid={
          useExternalRunBodyTestIds
            ? undefined
            : inThreadView
              ? "thread-message-body"
              : "message-body"
        }
        className={
          inThreadView
            ? "mt-1 space-y-2 text-sm text-ink-secondary"
            : "mt-1 space-y-2 text-sm text-ink"
        }
      >
        {isRedacted ? (
          <p>Content redacted</p>
        ) : isApproval ? (
          <div className="space-y-2">
            {message.kind === "approval_response"
              ? message.blocks.map((block, index) =>
                  renderMessageBlock(
                    workspaceSlug,
                    message.id,
                    block,
                    index,
                    documents,
                    participantsById,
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
          runs.map((run) =>
            run.kind === "text_run" ? (
              <CollapsibleMessageBody
                key={`${message.id}-text-${run.startIndex}`}
                enabled={!inThreadView}
                bodyTestId={
                  useExternalRunBodyTestIds ? "message-body" : undefined
                }
                contentSignature={run.signature}
              >
                {run.entries.map(({ block, index }) =>
                  renderMessageBlock(
                    workspaceSlug,
                    message.id,
                    block,
                    index,
                    documents,
                    participantsById,
                  ),
                )}
              </CollapsibleMessageBody>
            ) : (
              renderMessageBlock(
                workspaceSlug,
                message.id,
                run.block,
                run.index,
                documents,
                participantsById,
              )
            ),
          )
        )}
      </div>
      {unlinkedChips.length > 0 ? (
        <div
          className="mt-2 flex min-w-0 flex-wrap gap-1.5"
          aria-label="Mentioned participants"
        >
          {unlinkedChips.map((mention) => {
            const mentionParticipant = participantsById?.get(
              mention.participantId,
            );
            const showAgentIcon =
              mentionParticipant !== undefined &&
              (mentionParticipant.kind === "agent" ||
                mentionParticipant.kind === "service");
            return (
              <Badge
                key={mention.participantId}
                tone={
                  mention.participantId === viewerParticipantId
                    ? "accent"
                    : "neutral"
                }
                className="inline-block max-w-full shrink whitespace-normal break-words"
                data-testid="mention-chip"
              >
                {showAgentIcon ? (
                  <HarnessIcon
                    harness={mentionParticipant.primaryProvider}
                    className="mr-1 inline-block h-3 w-3 align-[-0.15em]"
                  />
                ) : null}
                @{mention.displayName}
              </Badge>
            );
          })}
        </div>
      ) : null}
    </>
  );
}
