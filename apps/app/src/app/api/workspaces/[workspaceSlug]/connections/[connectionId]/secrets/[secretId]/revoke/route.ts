import type { NextRequest, NextResponse } from "next/server";
import { revokeConnectionSigningSecret } from "../../../../../../../../../lib/api-client";
import { UUID_PATTERN } from "../../../../../../../../../lib/return-url";
import {
  jsonError,
  relayApiResult,
  requireSameOrigin,
  resolveWorkspaceAdminRouteContext,
} from "../../../../../../../../../lib/route-helpers";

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
  const originDenied = requireSameOrigin(request);
  if (originDenied !== null) return originDenied;

  const { workspaceSlug, connectionId, secretId } = await context.params;
  if (!UUID_PATTERN.test(connectionId) || !UUID_PATTERN.test(secretId)) {
    return jsonError(400, "INVALID_INPUT", "invalid connectionId or secretId");
  }

  const resolved = await resolveWorkspaceAdminRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!resolved.ok) return resolved.response;

  const result = await revokeConnectionSigningSecret(
    resolved.accessToken,
    resolved.workspaceId,
    secretId,
    { signal: request.signal },
  );
  return relayApiResult(result);
}
