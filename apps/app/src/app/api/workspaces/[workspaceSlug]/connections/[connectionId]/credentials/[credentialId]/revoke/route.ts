import type { NextRequest, NextResponse } from "next/server";
import { handleRevokeCredentialPost } from "../../../../../../../../../lib/connections-bff-routes";

interface RevokeCredentialRouteParams {
  readonly params: Promise<{
    readonly workspaceSlug: string;
    readonly connectionId: string;
    readonly credentialId: string;
  }>;
}

export async function POST(
  request: NextRequest,
  context: RevokeCredentialRouteParams,
): Promise<NextResponse> {
  return handleRevokeCredentialPost(request, await context.params);
}
