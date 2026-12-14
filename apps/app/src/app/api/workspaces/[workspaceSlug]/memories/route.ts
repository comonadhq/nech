import * as model from "../../../../../lib/m5-client-model";
import {
  readWorkspaceData,
  writeWorkspaceData,
} from "../../../../../lib/api-client";
import type { NextRequest } from "next/server";
import {
  jsonError,
  relayApiResult,
  resolveWorkspaceRouteContext,
  requireUniqueQueryParams,
  requireSameOrigin,
  readJsonBody,
} from "../../../../../lib/route-helpers";
interface RouteParams {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

export async function GET(request: NextRequest, context: RouteParams) {
  const denied = requireUniqueQueryParams(request);
  if (denied) return denied;
  const { workspaceSlug } = await context.params;
  const query = new URLSearchParams(request.nextUrl.searchParams);
  const parsed = model.parseListMemoriesInput(query);
  if (!parsed)
    return jsonError(400, "INVALID_INPUT", "Invalid memories filters");
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;
  return relayApiResult(
    await readWorkspaceData(
      ctx,
      request.signal,
      "/v1/memories",
      model.buildListQuery(parsed),
      model.parseListMemoriesResponse,
    ),
  );
}
export async function POST(request: NextRequest, context: RouteParams) {
  const denied = requireSameOrigin(request);
  if (denied) return denied;
  const { workspaceSlug } = await context.params;
  const payload = await readJsonBody(request);
  if (!payload.ok) return payload.response;
  const input = model.parseCreateMemoryInput(payload.body);
  if (!input) return jsonError(400, "INVALID_INPUT", "Invalid memories body");
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;
  return relayApiResult(
    await writeWorkspaceData(
      ctx,
      request.signal,
      "/v1/memories",
      input,
      model.parseMemoryWriteResponse,
    ),
  );
}
