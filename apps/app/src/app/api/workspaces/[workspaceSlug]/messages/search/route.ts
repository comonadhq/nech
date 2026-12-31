import type { NextRequest, NextResponse } from "next/server";
import { searchMessages } from "../../../../../../lib/api-client";
import {
  jsonError,
  relayApiResult,
  requireUniqueQueryParams,
  resolveWorkspaceRouteContext,
} from "../../../../../../lib/route-helpers";

interface RouteParams {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

export async function GET(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const dupQuery = requireUniqueQueryParams(request);
  if (dupQuery !== null) return dupQuery;

  const query = request.nextUrl.searchParams.get("query");
  const conversationId = request.nextUrl.searchParams.get("conversationId");
  const senderParticipantId = request.nextUrl.searchParams.get(
    "senderParticipantId",
  );
  const groupPrefix = request.nextUrl.searchParams.get("groupPrefix");
  const limitParam = request.nextUrl.searchParams.get("limit");

  if (query === null || query.trim() === "") {
    return jsonError(400, "INVALID_INPUT", "query is required");
  }

  let limit: number | undefined;
  if (limitParam !== null) {
    if (!/^\d+$/.test(limitParam)) {
      return jsonError(
        400,
        "INVALID_INPUT",
        "limit must be a positive integer",
      );
    }
    const parsed = Number.parseInt(limitParam, 10);
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 50) {
      return jsonError(400, "INVALID_INPUT", "limit must be between 1 and 50");
    }
    limit = parsed;
  }

  if (conversationId !== null && conversationId.trim() === "") {
    return jsonError(400, "INVALID_INPUT", "conversationId must not be empty");
  }
  if (senderParticipantId !== null && senderParticipantId.trim() === "") {
    return jsonError(
      400,
      "INVALID_INPUT",
      "senderParticipantId must not be empty",
    );
  }

  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;

  return relayApiResult(
    await searchMessages(
      ctx.accessToken,
      ctx.workspaceId,
      {
        query: query.trim(),
        ...(groupPrefix !== null ? { groupPrefix } : {}),
        ...(conversationId !== null
          ? { conversationId: conversationId.trim() }
          : {}),
        ...(senderParticipantId !== null
          ? { senderParticipantId: senderParticipantId.trim() }
          : {}),
        ...(limit !== undefined ? { limit } : {}),
      },
      { signal: request.signal },
    ),
  );
}
