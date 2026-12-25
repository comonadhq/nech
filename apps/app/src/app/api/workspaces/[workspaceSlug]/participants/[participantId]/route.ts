import * as model from "../../../../../../lib/m5-client-model";
import {
  readWorkspaceData,
  writeWorkspaceData,
} from "../../../../../../lib/api-client";
import type { NextRequest } from "next/server";
import {
  jsonError,
  relayApiResult,
  resolveWorkspaceRouteContext,
  resolveWorkspaceAdminRouteContext,
  requireUniqueQueryParams,
  requireSameOrigin,
  readJsonBody,
} from "../../../../../../lib/route-helpers";
import { UUID_PATTERN } from "../../../../../../lib/return-url";
interface RouteParams {
  readonly params: Promise<{
    readonly workspaceSlug: string;
    readonly participantId: string;
  }>;
}

export async function GET(request: NextRequest, context: RouteParams) {
  const denied = requireUniqueQueryParams(request);
  if (denied) return denied;
  const { workspaceSlug, participantId } = await context.params;
  const query = new URLSearchParams(request.nextUrl.searchParams);
  if (!UUID_PATTERN.test(participantId) || query.has("participantId"))
    return jsonError(400, "INVALID_INPUT", "Invalid path id");
  if (query.size !== 0)
    return jsonError(400, "INVALID_INPUT", "Unexpected detail query");
  query.set("participantId", participantId);
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;
  return relayApiResult(
    await readWorkspaceData(
      ctx,
      request.signal,
      "/v1/participants/detail",
      query,
      model.parseGetParticipantResponse,
    ),
  );
}
export async function PATCH(request: NextRequest, context: RouteParams) {
  const denied = requireSameOrigin(request);
  if (denied) return denied;
  const { workspaceSlug, participantId } = await context.params;
  if (!UUID_PATTERN.test(participantId))
    return jsonError(400, "INVALID_INPUT", "Invalid path id");
  const payload = await readJsonBody(request);
  if (!payload.ok) return payload.response;
  const input = model.parseAdminProfilePatchBody(payload.body);
  if (!input)
    return jsonError(
      400,
      "INVALID_INPUT",
      "Invalid participants/[participantId] body",
    );
  const ctx = await resolveWorkspaceAdminRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!ctx.ok) return ctx.response;
  const saved = await writeWorkspaceData(
    ctx,
    request.signal,
    "/v1/participants/admin-profile",
    { ...input, participantId },
    model.parseAdminUpdateParticipantProfileResponse,
  );
  return relayApiResult(
    saved.ok
      ? { ...saved, data: model.toSavedProfileResponse(saved.data) }
      : saved,
  );
}
