import type { NextRequest, NextResponse } from "next/server";
import { rotateConnectionCredential } from "../../../../../../../../../lib/api-client";
import { UUID_PATTERN } from "../../../../../../../../../lib/return-url";
import {
  jsonError,
  readJsonBody,
  relayApiResult,
  requireSameOrigin,
  resolveWorkspaceAdminRouteContext,
} from "../../../../../../../../../lib/route-helpers";
import { isRecord } from "../../../../../../../../../lib/shared";

const SECRET_RESPONSE_HEADERS: Readonly<Record<string, string>> = {
  "Referrer-Policy": "no-referrer",
};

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
  const originDenied = requireSameOrigin(request, SECRET_RESPONSE_HEADERS);
  if (originDenied !== null) return originDenied;

  const { workspaceSlug, connectionId, credentialId } = await context.params;
  if (!UUID_PATTERN.test(connectionId) || !UUID_PATTERN.test(credentialId)) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "invalid connectionId or credentialId",
      SECRET_RESPONSE_HEADERS,
    );
  }

  const resolved = await resolveWorkspaceAdminRouteContext(
    workspaceSlug,
    request.signal,
    SECRET_RESPONSE_HEADERS,
  );
  if (!resolved.ok) return resolved.response;

  let overlapSeconds: number | undefined;
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null && contentLength !== "0") {
    const parsed = await readJsonBody(request, SECRET_RESPONSE_HEADERS);
    if (!parsed.ok) return parsed.response;
    if (isRecord(parsed.body) && parsed.body.overlapSeconds !== undefined) {
      if (
        typeof parsed.body.overlapSeconds !== "number" ||
        !Number.isSafeInteger(parsed.body.overlapSeconds)
      ) {
        return jsonError(
          400,
          "INVALID_INPUT",
          "overlapSeconds must be an integer",
          SECRET_RESPONSE_HEADERS,
        );
      }
      overlapSeconds = parsed.body.overlapSeconds;
    }
  }

  const result = await rotateConnectionCredential(
    resolved.accessToken,
    resolved.workspaceId,
    {
      credentialId,
      ...(overlapSeconds !== undefined ? { overlapSeconds } : {}),
    },
    { signal: request.signal },
  );
  return relayApiResult(result, SECRET_RESPONSE_HEADERS);
}
