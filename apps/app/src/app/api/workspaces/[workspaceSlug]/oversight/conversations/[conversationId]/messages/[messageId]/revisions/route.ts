import type { NextRequest, NextResponse } from "next/server";
import { listOversightRevisions } from "../../../../../../../../../../lib/api-client";
import { UUID_PATTERN } from "../../../../../../../../../../lib/return-url";
import {
  jsonError,
  relayApiResult,
  requireUniqueQueryParams,
  resolveWorkspaceRouteContext,
} from "../../../../../../../../../../lib/route-helpers";

interface RouteParams {
  readonly params: Promise<{
    readonly workspaceSlug: string;
    readonly conversationId: string;
    readonly messageId: string;
  }>;
}

export async function GET(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const dup = requireUniqueQueryParams(request);
  if (dup !== null) return dup;

  if (request.nextUrl.searchParams.size > 0) {
    return jsonError(400, "INVALID_INPUT", "unexpected query parameter");
  }

  const { workspaceSlug, conversationId, messageId } = await context.params;
  if (!UUID_PATTERN.test(conversationId) || !UUID_PATTERN.test(messageId)) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "invalid conversationId or messageId",
    );
  }

  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;

  const result = await listOversightRevisions(
    ctx.accessToken,
    ctx.workspaceId,
    {
      conversationId: conversationId.toLowerCase(),
      messageId: messageId.toLowerCase(),
    },
    { signal: request.signal },
  );
  return relayApiResult(result);
}
