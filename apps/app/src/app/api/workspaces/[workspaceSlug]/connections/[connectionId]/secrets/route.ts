import type { NextRequest, NextResponse } from "next/server";
import { listConnectionSigningSecrets } from "../../../../../../../lib/api-client";
import { handleSetSigningSecretPost } from "../../../../../../../lib/connections-bff-routes";
import { UUID_PATTERN } from "../../../../../../../lib/return-url";
import {
  jsonError,
  relayApiResult,
  resolveWorkspaceAdminRouteContext,
} from "../../../../../../../lib/route-helpers";

interface ConnectionSecretsRouteParams {
  readonly params: Promise<{
    readonly workspaceSlug: string;
    readonly connectionId: string;
  }>;
}

export async function GET(
  request: NextRequest,
  context: ConnectionSecretsRouteParams,
): Promise<NextResponse> {
  const { workspaceSlug, connectionId } = await context.params;
  if (!UUID_PATTERN.test(connectionId)) {
    return jsonError(400, "INVALID_INPUT", "invalid connectionId");
  }

  const resolved = await resolveWorkspaceAdminRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!resolved.ok) return resolved.response;

  const result = await listConnectionSigningSecrets(
    resolved.accessToken,
    resolved.workspaceId,
    connectionId,
    { signal: request.signal },
  );
  return relayApiResult(result);
}

export async function POST(
  request: NextRequest,
  context: ConnectionSecretsRouteParams,
): Promise<NextResponse> {
  const { workspaceSlug, connectionId } = await context.params;
  return handleSetSigningSecretPost(request, { workspaceSlug, connectionId });
}
