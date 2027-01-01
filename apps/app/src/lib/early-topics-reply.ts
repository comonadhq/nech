import {
  readAiTopics,
  type GetKnowledgeRequestResponseDto,
} from "@nech/contracts";

export const hasTopics = (answer: string | null | undefined): boolean =>
  readAiTopics(answer ?? "").topics.length > 0;

export const isEarlyTopicsReply = (
  { request, response }: GetKnowledgeRequestResponseDto,
  nowMs: number,
): boolean =>
  response !== null &&
  response.id === response.messageId &&
  !hasTopics(response.answer) &&
  Date.parse(request.expiresAt) > nowMs;
