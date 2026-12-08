import type { NextRequest, NextResponse } from "next/server";
import { revokeConnectionCredential } from "../../../../../../../../../lib/api-client";
import { UUID_PATTERN } from "../../../../../../../../../lib/return-url";
import {
  jsonError,
  readJsonBody,
  relayApiResult,
  requireSameOrigin,
  resolveWorkspaceAdminRouteContext,
} from "../../../../../../../../../lib/route-helpers";
import { isRecord } from "../../../../../../../../../lib/shared";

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
  const originDenied = requireSameOrigin(request);
  if (originDenied !== null) return originDenied;

  const { workspaceSlug, connectionId, credentialId } = await context.params;
  if (!UUID_PATTERN.test(connectionId) || !UUID_PATTERN.test(credentialId)) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "invalid connectionId or credentialId",
    );
  }

  const resolved = await resolveWorkspaceAdminRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!resolved.ok) return resolved.response;

  let reason: string | undefined;
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null && contentLength !== "0") {
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return parsed.response;
    if (
      isRecord(parsed.body) &&
      typeof parsed.body.reason === "string" &&
      parsed.body.reason.trim() !== ""
    ) {
      reason = parsed.body.reason.trim();
    }
  }

  const result = await revokeConnectionCredential(
    resolved.accessToken,
    resolved.workspaceId,
    {
      credentialId,
      ...(reason !== undefined ? { reason } : {}),
    },
    { signal: request.signal },
  );
  return relayApiResult(result);
}
