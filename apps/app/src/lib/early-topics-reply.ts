import {
  readAiTopics,
  type GetKnowledgeRequestResponseDto,
} from "@nech/contracts";

export const isEarlyTopicsReply = (
  { request, response }: GetKnowledgeRequestResponseDto,
  nowMs: number,
): boolean =>
  response !== null &&
  response.id === response.messageId &&
  readAiTopics(response.answer ?? "").topics.length === 0 &&
  Date.parse(request.expiresAt) > nowMs;
