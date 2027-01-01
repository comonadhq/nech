import type { NextRequest, NextResponse } from "next/server";
import { readWorkspaceData } from "../../../../../lib/api-client";
import {
  buildListQuery,
  parseListAgentReportsInput,
  parseListAgentReportsResponse,
} from "../../../../../lib/m5-client-model";
import {
  jsonError,
  relayApiResult,
  requireUniqueQueryParams,
  resolveWorkspaceRouteContext,
} from "../../../../../lib/route-helpers";

interface ReportsRouteParams {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

export async function GET(
  request: NextRequest,
  context: ReportsRouteParams,
): Promise<NextResponse> {
  const denied = requireUniqueQueryParams(request);
  if (denied) return denied;
  const { workspaceSlug } = await context.params;
  const input = parseListAgentReportsInput(
    new URLSearchParams(request.nextUrl.searchParams),
  );
  if (!input) return jsonError(400, "INVALID_INPUT", "Invalid report filters");
  const resolved = await resolveWorkspaceRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!resolved.ok) return resolved.response;
  const read = (query: typeof input) =>
    readWorkspaceData(
      resolved,
      request.signal,
      "/v1/reports",
      buildListQuery(query),
      parseListAgentReportsResponse,
    );
  const { includeHeld, ...withoutHeld } = input;
  const { includeSteps, ...withoutBoth } = withoutHeld;
  const formsForAnOlderApi = [
    ...(includeHeld === true ? [withoutHeld] : []),
    ...(includeSteps === true ? [withoutBoth] : []),
  ];
  let result = await read(input);
  for (const form of formsForAnOlderApi) {
    if (result.ok || result.status !== 400) break;
    result = await read(form);
  }
  return relayApiResult(result);
}
