import type { NextRequest, NextResponse } from "next/server";
import { previewMessageDeletion } from "../../../../../../lib/api-client";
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

  const conversationId = request.nextUrl.searchParams.get("conversationId");
  const messageId = request.nextUrl.searchParams.get("messageId");

  if (
    conversationId === null ||
    conversationId.trim() === "" ||
    messageId === null ||
    messageId.trim() === ""
  ) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "conversationId and messageId are required",
    );
  }

  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;

  return relayApiResult(
    await previewMessageDeletion(
      ctx.accessToken,
      ctx.workspaceId,
      conversationId,
      messageId,
      { signal: request.signal },
    ),
  );
}
