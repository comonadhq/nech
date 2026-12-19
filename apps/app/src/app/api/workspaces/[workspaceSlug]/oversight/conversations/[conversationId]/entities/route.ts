import type { NextRequest, NextResponse } from "next/server";
import { listOversightEntities } from "../../../../../../../../lib/api-client";
import { UUID_PATTERN } from "../../../../../../../../lib/return-url";
import {
  jsonError,
  relayApiResult,
  requireUniqueQueryParams,
  resolveWorkspaceRouteContext,
} from "../../../../../../../../lib/route-helpers";

interface RouteParams {
  readonly params: Promise<{
    readonly workspaceSlug: string;
    readonly conversationId: string;
  }>;
}

export async function GET(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const dup = requireUniqueQueryParams(request);
  if (dup !== null) return dup;

  for (const key of request.nextUrl.searchParams.keys()) {
    if (key !== "limit") {
      return jsonError(400, "INVALID_INPUT", "unknown query parameter");
    }
  }

  const { workspaceSlug, conversationId } = await context.params;
  if (!UUID_PATTERN.test(conversationId)) {
    return jsonError(400, "INVALID_INPUT", "invalid conversationId");
  }

  let limit: number | undefined;
  const rawLimit = request.nextUrl.searchParams.get("limit");
  if (rawLimit !== null) {
    if (!/^[1-9]\d{0,2}$/.test(rawLimit)) {
      return jsonError(400, "INVALID_INPUT", "limit must be between 1 and 100");
    }
    const parsed = Number.parseInt(rawLimit, 10);
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 100) {
      return jsonError(400, "INVALID_INPUT", "limit must be between 1 and 100");
    }
    limit = parsed;
  }

  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;

  const result = await listOversightEntities(
    ctx.accessToken,
    ctx.workspaceId,
    {
      conversationId: conversationId.toLowerCase(),
      ...(limit !== undefined ? { limit } : {}),
    },
    { signal: request.signal },
  );
  return relayApiResult(result);
}
