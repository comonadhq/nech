import type { SendMessageInputDto, TextBlockDto } from "@nech/contracts";
import type { ChosenFile } from "./chosen-files";

export interface PendingSubmission {
  readonly idempotencyKey: string;
  readonly conversationId: string;
  readonly channelSlug: string;
  readonly channelName: string;
  readonly text: string;
  readonly threadRootMessageId?: string | undefined;
  readonly syncExternal?: boolean | undefined;
  readonly broadcastToChannel?: boolean | undefined;
  readonly mentionParticipantIds?: readonly string[] | undefined;
  readonly artefactVersionIds?: readonly string[] | undefined;
  readonly files?: readonly ChosenFile[] | undefined;
  readonly errorMessage: string | null;
}

export function createPendingSubmission(params: {
  readonly idempotencyKey: string;
  readonly conversationId: string;
  readonly channelSlug: string;
  readonly channelName: string;
  readonly text: string;
  readonly threadRootMessageId?: string | undefined;
  readonly syncExternal?: boolean | undefined;
  readonly broadcastToChannel?: boolean | undefined;
  readonly mentionParticipantIds?: readonly string[] | undefined;
  readonly artefactVersionIds?: readonly string[] | undefined;
  readonly files?: readonly ChosenFile[] | undefined;
}): PendingSubmission {
  return {
    idempotencyKey: params.idempotencyKey,
    conversationId: params.conversationId,
    channelSlug: params.channelSlug,
    channelName: params.channelName,
    text: params.text.trim(),
    ...(params.threadRootMessageId !== undefined
      ? { threadRootMessageId: params.threadRootMessageId }
      : {}),
    ...(params.syncExternal === false ? { syncExternal: false } : {}),
    ...(params.broadcastToChannel === true ? { broadcastToChannel: true } : {}),
    ...(params.mentionParticipantIds !== undefined &&
    params.mentionParticipantIds.length > 0
      ? { mentionParticipantIds: [...params.mentionParticipantIds] }
      : {}),
    ...(params.artefactVersionIds !== undefined &&
    params.artefactVersionIds.length > 0
      ? { artefactVersionIds: [...params.artefactVersionIds] }
      : {}),
    ...(params.files !== undefined && params.files.length > 0
      ? { files: [...params.files] }
      : {}),
    errorMessage: null,
  };
}

export function toTextBlocks(text: string): readonly TextBlockDto[] {
  return text === "" ? [] : [{ type: "text", text }];
}

export function toRetrySendInput(
  pending: PendingSubmission,
): SendMessageInputDto {
  return {
    conversationId: pending.conversationId,
    idempotencyKey: pending.idempotencyKey,
    blocks: toTextBlocks(pending.text),
    ...(pending.threadRootMessageId !== undefined
      ? { threadRootMessageId: pending.threadRootMessageId }
      : {}),
    ...(pending.syncExternal === false ? { syncExternal: false } : {}),
    ...(pending.broadcastToChannel === true
      ? { broadcastToChannel: true }
      : {}),
    ...(pending.mentionParticipantIds !== undefined &&
    pending.mentionParticipantIds.length > 0
      ? { mentionParticipantIds: [...pending.mentionParticipantIds] }
      : {}),
    ...(pending.artefactVersionIds !== undefined &&
    pending.artefactVersionIds.length > 0
      ? { artefactVersionIds: [...pending.artefactVersionIds] }
      : {}),
  };
}
