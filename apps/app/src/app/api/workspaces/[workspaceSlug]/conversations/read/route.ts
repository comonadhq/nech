import type { NextRequest, NextResponse } from "next/server";
import { markConversationRead } from "../../../../../../lib/api-client";
import {
  jsonError,
  readJsonBody,
  relayApiResult,
  requireSameOrigin,
  resolveWorkspaceRouteContext,
} from "../../../../../../lib/route-helpers";
import { isRecord } from "../../../../../../lib/shared";

interface RouteParams {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

export async function POST(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const denied = requireSameOrigin(request);
  if (denied !== null) return denied;

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  if (!isRecord(body.body) || typeof body.body.conversationId !== "string") {
    return jsonError(400, "INVALID_INPUT", "conversationId is required");
  }
  if (
    body.body.lastReadSequence !== undefined &&
    typeof body.body.lastReadSequence !== "string"
  ) {
    return jsonError(400, "INVALID_INPUT", "lastReadSequence must be a string");
  }

  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;

  return relayApiResult(
    await markConversationRead(
      ctx.accessToken,
      ctx.workspaceId,
      {
        conversationId: body.body.conversationId,
        ...(body.body.lastReadSequence !== undefined
          ? { lastReadSequence: body.body.lastReadSequence }
          : {}),
      },
      { signal: request.signal },
    ),
  );
}
