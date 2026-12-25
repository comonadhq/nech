import type { NextRequest, NextResponse } from "next/server";
import { handleRenameWorkspacePatch } from "../../../../lib/workspace-rename-route";

export async function PATCH(
  request: NextRequest,
  context: { readonly params: Promise<{ readonly workspaceSlug: string }> },
): Promise<NextResponse> {
  const { workspaceSlug } = await context.params;
  return handleRenameWorkspacePatch(request, workspaceSlug);
}
