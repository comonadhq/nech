import type { NextRequest, NextResponse } from "next/server";
import { handleRotateCredentialPost } from "../../../../../../../../../lib/connections-bff-routes";

interface RotateCredentialRouteParams {
  readonly params: Promise<{
    readonly workspaceSlug: string;
    readonly connectionId: string;
    readonly credentialId: string;
  }>;
}

export async function POST(
  request: NextRequest,
  context: RotateCredentialRouteParams,
): Promise<NextResponse> {
  return handleRotateCredentialPost(request, await context.params);
}
