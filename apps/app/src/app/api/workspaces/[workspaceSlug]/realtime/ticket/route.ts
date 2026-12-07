import type { NextRequest, NextResponse } from "next/server";
import { handleRealtimeTicketPost } from "../../../../../../lib/realtime-ticket-route";

interface RouteParams {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

export async function POST(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const { workspaceSlug } = await context.params;
  return handleRealtimeTicketPost(request, workspaceSlug);
}
