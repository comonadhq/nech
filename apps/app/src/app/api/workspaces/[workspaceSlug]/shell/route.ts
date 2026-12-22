import type { NextRequest, NextResponse } from "next/server";
import { handleWorkspaceShellGet } from "../../../../../lib/workspace-shell-route";

interface RouteParams {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

export async function GET(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const { workspaceSlug } = await context.params;
  return handleWorkspaceShellGet(request, workspaceSlug);
}
