import type { NextRequest, NextResponse } from "next/server";
import { handleRevokeSigningSecretPost } from "../../../../../../../../../lib/connections-bff-routes";

interface RevokeSecretRouteParams {
  readonly params: Promise<{
    readonly workspaceSlug: string;
    readonly connectionId: string;
    readonly secretId: string;
  }>;
}

export async function POST(
  request: NextRequest,
  context: RevokeSecretRouteParams,
): Promise<NextResponse> {
  return handleRevokeSigningSecretPost(request, await context.params);
}
