import type { NextRequest, NextResponse } from "next/server";
import { readWorkspaceData } from "../../../../../lib/api-client";
import {
  jsonError,
  relayApiResult,
  requireUniqueQueryParams,
  resolveWorkspaceRouteContext,
} from "../../../../../lib/route-helpers";
import {
  checkWorkQuery,
  parseReadWorkResponse,
} from "../../../../../lib/work-doors";

interface WorkRouteParams {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

export async function GET(
  request: NextRequest,
  context: WorkRouteParams,
): Promise<NextResponse> {
  const denied = requireUniqueQueryParams(request);
  if (denied) return denied;
  const { workspaceSlug } = await context.params;
  const query = new URLSearchParams(request.nextUrl.searchParams);
  if (!checkWorkQuery(query))
    return jsonError(400, "INVALID_INPUT", "Invalid work filters");
  const resolved = await resolveWorkspaceRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!resolved.ok) return resolved.response;
  return relayApiResult(
    await readWorkspaceData(
      resolved,
      request.signal,
      "/v1/work",
      query,
      parseReadWorkResponse,
    ),
  );
}
