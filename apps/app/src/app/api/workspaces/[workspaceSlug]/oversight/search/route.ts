import type { NextRequest, NextResponse } from "next/server";
import { searchOversightMessages } from "../../../../../../lib/api-client";
import { UUID_PATTERN } from "../../../../../../lib/return-url";
import {
  jsonError,
  relayApiResult,
  requireUniqueQueryParams,
  resolveWorkspaceRouteContext,
} from "../../../../../../lib/route-helpers";

interface RouteParams {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

const ALLOWED_KEYS = new Set([
  "query",
  "conversationId",
  "agentParticipantId",
  "senderParticipantId",
  "limit",
]);

export async function GET(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const dup = requireUniqueQueryParams(request);
  if (dup !== null) return dup;

  for (const key of request.nextUrl.searchParams.keys()) {
    if (!ALLOWED_KEYS.has(key)) {
      return jsonError(400, "INVALID_INPUT", "unknown query parameter");
    }
  }

  const rawQuery = request.nextUrl.searchParams.get("query");
  if (
    rawQuery === null ||
    rawQuery.trim() === "" ||
    rawQuery.trim().length > 200
  ) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "query must be between 1 and 200 characters",
    );
  }

  let conversationId: string | undefined;
  const rawConv = request.nextUrl.searchParams.get("conversationId");
  if (rawConv !== null) {
    if (!UUID_PATTERN.test(rawConv)) {
      return jsonError(400, "INVALID_INPUT", "invalid conversationId");
    }
    conversationId = rawConv.toLowerCase();
  }

  let agentParticipantId: string | undefined;
  const rawAgent = request.nextUrl.searchParams.get("agentParticipantId");
  if (rawAgent !== null) {
    if (!UUID_PATTERN.test(rawAgent)) {
      return jsonError(400, "INVALID_INPUT", "invalid agentParticipantId");
    }
    agentParticipantId = rawAgent.toLowerCase();
  }

  let senderParticipantId: string | undefined;
  const rawSender = request.nextUrl.searchParams.get("senderParticipantId");
  if (rawSender !== null) {
    if (!UUID_PATTERN.test(rawSender)) {
      return jsonError(400, "INVALID_INPUT", "invalid senderParticipantId");
    }
    senderParticipantId = rawSender.toLowerCase();
  }

  let limit: number | undefined;
  const rawLimit = request.nextUrl.searchParams.get("limit");
  if (rawLimit !== null) {
    if (!/^[1-9]\d{0,1}$/.test(rawLimit)) {
      return jsonError(400, "INVALID_INPUT", "limit must be between 1 and 50");
    }
    const parsed = Number.parseInt(rawLimit, 10);
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 50) {
      return jsonError(400, "INVALID_INPUT", "limit must be between 1 and 50");
    }
    limit = parsed;
  }

  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;

  const result = await searchOversightMessages(
    ctx.accessToken,
    ctx.workspaceId,
    {
      query: rawQuery.trim(),
      ...(conversationId !== undefined ? { conversationId } : {}),
      ...(agentParticipantId !== undefined ? { agentParticipantId } : {}),
      ...(senderParticipantId !== undefined ? { senderParticipantId } : {}),
      ...(limit !== undefined ? { limit } : {}),
    },
    { signal: request.signal },
  );
  return relayApiResult(result);
}
