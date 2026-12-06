import type { NextRequest, NextResponse } from "next/server";
import { addDirectMessageMember } from "../../../../../../lib/api-client";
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
    typeof body.conversationId !== "string" ||
    typeof body.participantId !== "string"
  ) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "conversationId and participantId are required",
    );
  }

  const result = await addDirectMessageMember(
    resolved.accessToken,
    resolved.workspaceId,
    {
      conversationId: body.conversationId,
      participantId: body.participantId,
    },
    { signal: request.signal },
  );
  return relayApiResult(result);
}
