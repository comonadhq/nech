import type { NextRequest, NextResponse } from "next/server";
import { listConnectionApprovals } from "../../../../../lib/api-client";
import {
  relayApiResult,
  resolveWorkspaceRouteContext,
} from "../../../../../lib/route-helpers";

interface ConnectionApprovalsRouteParams {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

export async function GET(
  request: NextRequest,
  context: ConnectionApprovalsRouteParams,
): Promise<NextResponse> {
  const { workspaceSlug } = await context.params;
  const resolved = await resolveWorkspaceRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!resolved.ok) return resolved.response;

  const result = await listConnectionApprovals(
    resolved.accessToken,
    resolved.workspaceId,
    { signal: request.signal },
  );
  return relayApiResult(result);
}
