import type { NextRequest, NextResponse } from "next/server";
import { readWorkspaceData } from "../../../../../../lib/api-client";
import {
  jsonError,
  relayApiResult,
  requireUniqueQueryParams,
  resolveWorkspaceRouteContext,
} from "../../../../../../lib/route-helpers";
import {
  parseListWorkChatsInput,
  parseListWorkChatsResponse,
} from "../../../../../../lib/work-doors";

interface WorkChatsRouteParams {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

export async function GET(
  request: NextRequest,
  context: WorkChatsRouteParams,
): Promise<NextResponse> {
  const denied = requireUniqueQueryParams(request);
  if (denied) return denied;
  const { workspaceSlug } = await context.params;
  const input = parseListWorkChatsInput(
    Object.fromEntries(request.nextUrl.searchParams),
  );
  if (!input) return jsonError(400, "INVALID_INPUT", "Name one person or AI");
  const resolved = await resolveWorkspaceRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!resolved.ok) return resolved.response;
  return relayApiResult(
    await readWorkspaceData(
      resolved,
      request.signal,
      "/v1/work/chats",
      new URLSearchParams({ with: input.with }),
      parseListWorkChatsResponse,
    ),
  );
}
