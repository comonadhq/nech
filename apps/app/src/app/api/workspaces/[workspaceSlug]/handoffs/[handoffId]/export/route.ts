import type { NextRequest, NextResponse } from "next/server";
import {
  exportHandoff,
  getHandoffExport,
} from "../../../../../../../lib/api-client";
import { UUID_PATTERN } from "../../../../../../../lib/return-url";
import {
  jsonError,
  readJsonBody,
  relayApiResult,
  requireSameOrigin,
  requireUniqueQueryParams,
  resolveWorkspaceRouteContext,
} from "../../../../../../../lib/route-helpers";
import { isRecord } from "../../../../../../../lib/shared";

interface RouteParams {
  readonly params: Promise<{
    readonly workspaceSlug: string;
    readonly handoffId: string;
  }>;
}

export async function GET(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const dup = requireUniqueQueryParams(request);
  if (dup !== null) return dup;

  const { workspaceSlug, handoffId } = await context.params;
  if (!UUID_PATTERN.test(handoffId)) {
    return jsonError(400, "INVALID_INPUT", "invalid handoffId");
  }
  const exportId = request.nextUrl.searchParams.get("exportId");
  if (exportId === null || !UUID_PATTERN.test(exportId)) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "valid exportId query parameter is required",
    );
  }

  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;

  return relayApiResult(
    await getHandoffExport(
      ctx.accessToken,
      ctx.workspaceId,
      handoffId,
      exportId,
      {
        signal: request.signal,
      },
    ),
  );
}

export async function POST(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const denied = requireSameOrigin(request);
  if (denied !== null) return denied;

  const { workspaceSlug, handoffId } = await context.params;
  if (!UUID_PATTERN.test(handoffId)) {
    return jsonError(400, "INVALID_INPUT", "invalid handoffId");
  }

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  if (
    !isRecord(parsed.body) ||
    typeof parsed.body.idempotencyKey !== "string" ||
    parsed.body.idempotencyKey.trim() === ""
  ) {
    return jsonError(400, "INVALID_INPUT", "idempotencyKey is required");
  }

  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;

  return relayApiResult(
    await exportHandoff(
      ctx.accessToken,
      ctx.workspaceId,
      { handoffId, idempotencyKey: parsed.body.idempotencyKey },
      { signal: request.signal },
    ),
  );
}
