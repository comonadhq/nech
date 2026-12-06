import type { NextRequest, NextResponse } from "next/server";
import { createDirectMessage } from "../../../../../lib/api-client";
import {
  jsonError,
  readJsonBody,
  relayApiResult,
  requireSameOrigin,
  resolveWorkspaceRouteContext,
} from "../../../../../lib/route-helpers";
import { isRecord } from "../../../../../lib/shared";

interface RouteParams {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

export async function POST(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const originDenied = requireSameOrigin(request);
  if (originDenied !== null) return originDenied;

  const { workspaceSlug } = await context.params;
  const resolved = await resolveWorkspaceRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!resolved.ok) return resolved.response;

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const body = parsed.body;
  if (
    !isRecord(body) ||
    !Array.isArray(body.participantIds) ||
    !body.participantIds.every((id) => typeof id === "string")
  ) {
    return jsonError(400, "INVALID_INPUT", "participantIds array is required");
  }

  const result = await createDirectMessage(
    resolved.accessToken,
    resolved.workspaceId,
    { participantIds: body.participantIds },
    { signal: request.signal },
  );
  return relayApiResult(result);
}
