import type { NextRequest, NextResponse } from "next/server";
import { listThreadMessages } from "../../../../../../lib/api-client";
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
  const threadRootMessageId = request.nextUrl.searchParams.get(
    "threadRootMessageId",
  );
  const limitParam = request.nextUrl.searchParams.get("limit");
  const afterSequenceParam = request.nextUrl.searchParams.get("afterSequence");

  if (
    conversationId === null ||
    conversationId.trim() === "" ||
    threadRootMessageId === null ||
    threadRootMessageId.trim() === ""
  ) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "conversationId and threadRootMessageId are required",
    );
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
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 100) {
      return jsonError(400, "INVALID_INPUT", "limit must be between 1 and 100");
    }
    limit = parsed;
  }

  let afterSequence: string | undefined;
  if (afterSequenceParam !== null) {
    if (
      !/^(0|[1-9][0-9]*)$/.test(afterSequenceParam) ||
      BigInt(afterSequenceParam) > 9_223_372_036_854_775_807n
    ) {
      return jsonError(
        400,
        "INVALID_INPUT",
        "afterSequence must be a valid non-negative 64-bit integer string",
      );
    }
    afterSequence = afterSequenceParam;
  }

  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;

  return relayApiResult(
    await listThreadMessages(
      ctx.accessToken,
      ctx.workspaceId,
      {
        conversationId,
        threadRootMessageId,
        ...(limit !== undefined ? { limit } : {}),
        ...(afterSequence !== undefined ? { afterSequence } : {}),
      },
      { signal: request.signal },
    ),
  );
}
