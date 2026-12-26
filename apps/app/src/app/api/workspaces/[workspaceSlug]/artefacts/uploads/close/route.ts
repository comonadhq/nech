import type { NextRequest, NextResponse } from "next/server";
import { closeUpload } from "../../../../../../../lib/api-client";
import { UUID_PATTERN } from "../../../../../../../lib/return-url";
import {
  jsonError,
  readJsonBody,
  relayApiResult,
  requireSameOrigin,
  resolveWorkspaceRouteContext,
} from "../../../../../../../lib/route-helpers";
import { isRecord } from "../../../../../../../lib/shared";

interface RouteParams {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

export async function POST(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const denied = requireSameOrigin(request);
  if (denied !== null) return denied;
  const read = await readJsonBody(request);
  if (!read.ok) return read.response;
  const { body } = read;
  if (
    !isRecord(body) ||
    typeof body.conversationId !== "string" ||
    !UUID_PATTERN.test(body.conversationId) ||
    typeof body.idempotencyKey !== "string"
  )
    return jsonError(
      400,
      "INVALID_INPUT",
      "conversationId and idempotencyKey are required",
    );
  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;
  return relayApiResult(
    await closeUpload(ctx.accessToken, ctx.workspaceId, {
      conversationId: body.conversationId,
      idempotencyKey: body.idempotencyKey,
    }),
  );
}
