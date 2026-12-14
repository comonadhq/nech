import * as model from "../../../../../../lib/m5-client-model";
import { readWorkspaceData } from "../../../../../../lib/api-client";
import type { NextRequest } from "next/server";
import {
  jsonError,
  relayApiResult,
  resolveWorkspaceRouteContext,
  requireUniqueQueryParams,
} from "../../../../../../lib/route-helpers";
interface RouteParams {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

export async function GET(request: NextRequest, context: RouteParams) {
  const denied = requireUniqueQueryParams(request);
  if (denied) return denied;
  const { workspaceSlug } = await context.params;
  const query = new URLSearchParams(request.nextUrl.searchParams);
  const parsed = model.parseFindKnowledgeSourcesInput(query);
  if (!parsed)
    return jsonError(
      400,
      "INVALID_INPUT",
      "Invalid participants/knowledge-sources filters",
    );
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;
  return relayApiResult(
    await readWorkspaceData(
      ctx,
      request.signal,
      "/v1/participants/knowledge-sources",
      model.buildListQuery(parsed),
      model.parseFindKnowledgeSourcesResponse,
    ),
  );
}
