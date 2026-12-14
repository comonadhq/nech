import * as model from "../../../../../../lib/m5-client-model";
import { writeWorkspaceData } from "../../../../../../lib/api-client";
import type { NextRequest } from "next/server";
import {
  jsonError,
  relayApiResult,
  resolveWorkspaceRouteContext,
  requireSameOrigin,
  readJsonBody,
} from "../../../../../../lib/route-helpers";
interface RouteParams {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}
export async function POST(request: NextRequest, context: RouteParams) {
  const denied = requireSameOrigin(request);
  if (denied) return denied;
  const { workspaceSlug } = await context.params;
  const payload = await readJsonBody(request);
  if (!payload.ok) return payload.response;
  const input = model.parseExtractMemoriesInput(payload.body);
  if (!input)
    return jsonError(400, "INVALID_INPUT", "Invalid memories/extract body");
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;
  return relayApiResult(
    await writeWorkspaceData(
      ctx,
      request.signal,
      "/v1/memories/extract",
      input,
      model.parseExtractMemoriesResponse,
    ),
  );
}
