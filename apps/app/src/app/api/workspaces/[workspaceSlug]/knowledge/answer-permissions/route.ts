import type { NextRequest } from "next/server";
import {
  readWorkspaceData,
  writeWorkspaceData,
} from "../../../../../../lib/api-client";
import * as model from "../../../../../../lib/m5-client-model";
import { UUID_PATTERN } from "../../../../../../lib/return-url";
import {
  jsonError,
  readJsonBody,
  relayApiResult,
  requireSameOrigin,
  requireUniqueQueryParams,
  resolveWorkspaceRouteContext,
} from "../../../../../../lib/route-helpers";

interface RouteParams {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

export async function GET(request: NextRequest, context: RouteParams) {
  const denied = requireUniqueQueryParams(request);
  if (denied) return denied;
  const agentParticipantId =
    request.nextUrl.searchParams.get("agentParticipantId");
  if (agentParticipantId === null || !UUID_PATTERN.test(agentParticipantId))
    return jsonError(400, "INVALID_INPUT", "Invalid AI");
  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;
  return relayApiResult(
    await readWorkspaceData(
      ctx,
      request.signal,
      "/v1/knowledge/answer-permissions",
      new URLSearchParams({ agentParticipantId }),
      model.parseListAnswerPermissionsResponse,
    ),
  );
}

export async function POST(request: NextRequest, context: RouteParams) {
  const denied = requireSameOrigin(request);
  if (denied) return denied;
  const { workspaceSlug } = await context.params;
  const payload = await readJsonBody(request);
  if (!payload.ok) return payload.response;
  const input = model.parseEndAnswerPermissionInput(payload.body);
  if (!input) return jsonError(400, "INVALID_INPUT", "Invalid permission");
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;
  return relayApiResult(
    await writeWorkspaceData(
      ctx,
      request.signal,
      "/v1/knowledge/answer-permissions/end",
      input,
      model.parseEndAnswerPermissionResponse,
    ),
  );
}
