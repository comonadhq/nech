import type { NextRequest } from "next/server";
import { readWorkspaceData } from "../../../../../../../lib/api-client";
import { parseListHeldFilesResponse } from "../../../../../../../lib/held-files";
import {
  HELD_TEXT_QUERY_NAME,
  parseHeldTextQuery,
} from "../../../../../../../lib/held-text-query";
import {
  jsonError,
  relayApiResult,
  requireUniqueQueryParams,
  resolveWorkspaceRouteContext,
} from "../../../../../../../lib/route-helpers";

interface RouteParams {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

export async function GET(request: NextRequest, context: RouteParams) {
  const twice = requireUniqueQueryParams(request);
  if (twice !== null) return twice;
  const held = parseHeldTextQuery(request.nextUrl.searchParams);
  if (!held.ok || held.pendingAnswerId === undefined) {
    return jsonError(400, "INVALID_INPUT", `invalid ${HELD_TEXT_QUERY_NAME}`);
  }
  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;
  return relayApiResult(
    await readWorkspaceData(
      ctx,
      request.signal,
      "/v1/knowledge/pending-answers/files",
      new URLSearchParams({ [HELD_TEXT_QUERY_NAME]: held.pendingAnswerId }),
      parseListHeldFilesResponse,
    ),
  );
}
