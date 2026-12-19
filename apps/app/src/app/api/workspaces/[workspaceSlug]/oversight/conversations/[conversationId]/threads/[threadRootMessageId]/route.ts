import type { NextRequest, NextResponse } from "next/server";
import { listOversightThread } from "../../../../../../../../../lib/api-client";
import { UUID_PATTERN } from "../../../../../../../../../lib/return-url";
import {
  jsonError,
  relayApiResult,
  requireUniqueQueryParams,
  resolveWorkspaceRouteContext,
} from "../../../../../../../../../lib/route-helpers";

interface RouteParams {
  readonly params: Promise<{
    readonly workspaceSlug: string;
    readonly conversationId: string;
    readonly threadRootMessageId: string;
  }>;
}

const SEQUENCE_PATTERN = /^[1-9]\d{0,18}$/;

export async function GET(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const dup = requireUniqueQueryParams(request);
  if (dup !== null) return dup;

  for (const key of request.nextUrl.searchParams.keys()) {
    if (key !== "afterSequence" && key !== "limit") {
      return jsonError(400, "INVALID_INPUT", "unknown query parameter");
    }
  }

  const { workspaceSlug, conversationId, threadRootMessageId } =
    await context.params;
  if (
    !UUID_PATTERN.test(conversationId) ||
    !UUID_PATTERN.test(threadRootMessageId)
  ) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "invalid conversationId or threadRootMessageId",
    );
  }

  let afterSequence: string | undefined;
  const rawAfter = request.nextUrl.searchParams.get("afterSequence");
  if (rawAfter !== null) {
    if (!SEQUENCE_PATTERN.test(rawAfter)) {
      return jsonError(400, "INVALID_INPUT", "invalid afterSequence");
    }
    afterSequence = rawAfter;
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

  const result = await listOversightThread(
    ctx.accessToken,
    ctx.workspaceId,
    {
      conversationId: conversationId.toLowerCase(),
      threadRootMessageId: threadRootMessageId.toLowerCase(),
      ...(afterSequence !== undefined ? { afterSequence } : {}),
      ...(limit !== undefined ? { limit } : {}),
    },
    { signal: request.signal },
  );
  return relayApiResult(result);
}
