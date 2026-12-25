import * as model from "../../../../../../../lib/m5-client-model";
import { writeWorkspaceData } from "../../../../../../../lib/api-client";
import type { NextRequest } from "next/server";
import {
  jsonError,
  relayApiResult,
  resolveWorkspaceRouteContext,
  requireSameOrigin,
  readJsonBody,
} from "../../../../../../../lib/route-helpers";
import { UUID_PATTERN } from "../../../../../../../lib/return-url";
interface RouteParams {
  readonly params: Promise<{
    readonly workspaceSlug: string;
    readonly participantId: string;
  }>;
}

export async function POST(request: NextRequest, context: RouteParams) {
  const denied = requireSameOrigin(request);
  if (denied) return denied;
  const { workspaceSlug, participantId } = await context.params;
  if (!UUID_PATTERN.test(participantId))
    return jsonError(400, "INVALID_INPUT", "Invalid path id");
  const payload = await readJsonBody(request);
  if (!payload.ok) return payload.response;
  const input = model.parseDescribeAgentBody(payload.body);
  if (!input)
    return jsonError(
      400,
      "INVALID_INPUT",
      "Write one sentence and select topics.",
    );
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;
  return relayApiResult(
    await writeWorkspaceData(
      ctx,
      request.signal,
      "/v1/participants/describe-agent",
      { ...input, participantId },
      model.parseGetParticipantResponse,
    ),
  );
}
