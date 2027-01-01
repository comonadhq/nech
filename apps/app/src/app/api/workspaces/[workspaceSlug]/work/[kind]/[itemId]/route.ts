import type { NextRequest, NextResponse } from "next/server";
import { readWorkspaceData } from "../../../../../../../lib/api-client";
import {
  jsonError,
  relayApiResult,
  requireUniqueQueryParams,
  resolveWorkspaceRouteContext,
} from "../../../../../../../lib/route-helpers";
import {
  parseOpenWorkItemInput,
  parseOpenWorkItemResponse,
} from "../../../../../../../lib/work-doors";

interface WorkItemRouteParams {
  readonly params: Promise<{
    readonly workspaceSlug: string;
    readonly kind: string;
    readonly itemId: string;
  }>;
}

export async function GET(
  request: NextRequest,
  context: WorkItemRouteParams,
): Promise<NextResponse> {
  const denied = requireUniqueQueryParams(request);
  if (denied) return denied;
  const { workspaceSlug, kind, itemId } = await context.params;
  const input = parseOpenWorkItemInput({ kind, itemId });
  if (!input) return jsonError(400, "INVALID_INPUT", "Invalid work item");
  const resolved = await resolveWorkspaceRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!resolved.ok) return resolved.response;
  return relayApiResult(
    await readWorkspaceData(
      resolved,
      request.signal,
      `/v1/work/${input.kind}/${input.itemId}`,
      new URLSearchParams(),
      parseOpenWorkItemResponse,
    ),
  );
}
