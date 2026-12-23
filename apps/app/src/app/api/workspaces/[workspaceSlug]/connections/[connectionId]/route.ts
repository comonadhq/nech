import type { NextRequest, NextResponse } from "next/server";
import {
  revokeConnection,
  updateConnection,
} from "../../../../../../lib/api-client";
import { UUID_PATTERN } from "../../../../../../lib/return-url";
import {
  jsonError,
  readJsonBody,
  relayApiResult,
  requireSameOrigin,
  resolveWorkspaceRouteContext,
} from "../../../../../../lib/route-helpers";
import { isRecord } from "../../../../../../lib/shared";

interface ConnectionItemRouteParams {
  readonly params: Promise<{
    readonly workspaceSlug: string;
    readonly connectionId: string;
  }>;
}

export async function PATCH(
  request: NextRequest,
  context: ConnectionItemRouteParams,
): Promise<NextResponse> {
  const originDenied = requireSameOrigin(request);
  if (originDenied !== null) return originDenied;

  const { workspaceSlug, connectionId } = await context.params;
  if (!UUID_PATTERN.test(connectionId)) {
    return jsonError(400, "INVALID_INPUT", "invalid connectionId");
  }

  const resolved = await resolveWorkspaceRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!resolved.ok) return resolved.response;

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;
  if (!isRecord(body)) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "request body must be a JSON object",
    );
  }
  const mode = body.deliveryPayloadMode;
  if (mode !== undefined && mode !== "full" && mode !== "pointer")
    return jsonError(400, "INVALID_INPUT", "Invalid delivery payload mode");
  const rawProvider = body.provider;
  if (
    rawProvider !== undefined &&
    (typeof rawProvider !== "string" || rawProvider.trim() === "")
  ) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "provider must be a non-empty string",
    );
  }
  const normalizedProvider =
    typeof rawProvider === "string" ? rawProvider.trim() : undefined;
  if (
    body.destinationUrl === undefined &&
    mode === undefined &&
    normalizedProvider === undefined
  ) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "provide a destinationUrl, deliveryPayloadMode, or provider",
    );
  }
  if (
    body.destinationUrl !== undefined &&
    body.destinationUrl !== null &&
    typeof body.destinationUrl !== "string"
  ) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "destinationUrl must be a string or null",
    );
  }
  const normalizedUrl =
    body.destinationUrl == null || body.destinationUrl.trim() === ""
      ? null
      : body.destinationUrl.trim();

  const result = await updateConnection(
    resolved.accessToken,
    resolved.workspaceId,
    {
      connectionId,
      ...(body.destinationUrl !== undefined
        ? { destinationUrl: normalizedUrl }
        : {}),
      ...(mode !== undefined ? { deliveryPayloadMode: mode } : {}),
      ...(normalizedProvider !== undefined
        ? { provider: normalizedProvider }
        : {}),
    },
    { signal: request.signal },
  );
  return relayApiResult(result);
}

export async function DELETE(
  request: NextRequest,
  context: ConnectionItemRouteParams,
): Promise<NextResponse> {
  const originDenied = requireSameOrigin(request);
  if (originDenied !== null) return originDenied;

  const { workspaceSlug, connectionId } = await context.params;
  if (!UUID_PATTERN.test(connectionId)) {
    return jsonError(400, "INVALID_INPUT", "invalid connectionId");
  }

  const resolved = await resolveWorkspaceRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!resolved.ok) return resolved.response;

  const reason = request.nextUrl.searchParams.get("reason")?.trim();
  const result = await revokeConnection(
    resolved.accessToken,
    resolved.workspaceId,
    {
      connectionId,
      ...(reason !== undefined && reason !== "" ? { reason } : {}),
    },
    { signal: request.signal },
  );
  return relayApiResult(result);
}
