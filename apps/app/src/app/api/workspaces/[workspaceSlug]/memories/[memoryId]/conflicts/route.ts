import * as model from "../../../../../../../lib/m5-client-model";
import { readWorkspaceData } from "../../../../../../../lib/api-client";
import type { NextRequest } from "next/server";
import {
  jsonError,
  relayApiResult,
  resolveWorkspaceRouteContext,
  requireUniqueQueryParams,
} from "../../../../../../../lib/route-helpers";
import { UUID_PATTERN } from "../../../../../../../lib/return-url";
interface RouteParams {
  readonly params: Promise<{
    readonly workspaceSlug: string;
    readonly memoryId: string;
  }>;
}

export async function GET(request: NextRequest, context: RouteParams) {
  const denied = requireUniqueQueryParams(request);
  if (denied) return denied;
  const { workspaceSlug, memoryId } = await context.params;
  const query = new URLSearchParams(request.nextUrl.searchParams);
  if (!UUID_PATTERN.test(memoryId) || query.has("memoryId"))
    return jsonError(400, "INVALID_INPUT", "Invalid path id");
  query.set("memoryId", memoryId);
  const parsed = model.parseListMemoryConflictsInput(query);
  if (!parsed)
    return jsonError(
      400,
      "INVALID_INPUT",
      "Invalid memories/[memoryId]/conflicts filters",
    );
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;
  return relayApiResult(
    await readWorkspaceData(
      ctx,
      request.signal,
      "/v1/memories/conflicts",
      model.buildListQuery(parsed),
      model.parseListMemoryConflictsResponse,
    ),
  );
}
