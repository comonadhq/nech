import type { SendMessageInputDto } from "@nech/contracts";

export interface PendingSubmission {
  readonly idempotencyKey: string;
  readonly conversationId: string;
  readonly channelSlug: string;
  readonly channelName: string;
  readonly text: string;
  readonly errorMessage: string | null;
}

export function createPendingSubmission(params: {
  readonly idempotencyKey: string;
  readonly conversationId: string;
  readonly channelSlug: string;
  readonly channelName: string;
  readonly text: string;
}): PendingSubmission {
  return {
    idempotencyKey: params.idempotencyKey,
    conversationId: params.conversationId,
    channelSlug: params.channelSlug,
    channelName: params.channelName,
    text: params.text.trim(),
    errorMessage: null,
  };
}

export function toRetrySendInput(
  pending: PendingSubmission,
): SendMessageInputDto {
  return {
    conversationId: pending.conversationId,
    idempotencyKey: pending.idempotencyKey,
    blocks: [{ type: "text", text: pending.text }],
  };
}
