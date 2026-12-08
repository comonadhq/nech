import type { NextRequest, NextResponse } from "next/server";
import { redriveDeliveries } from "../../../../../../lib/api-client";
import { UUID_PATTERN } from "../../../../../../lib/return-url";
import {
  jsonError,
  readJsonBody,
  relayApiResult,
  requireSameOrigin,
  resolveWorkspaceAdminRouteContext,
} from "../../../../../../lib/route-helpers";
import { isRecord } from "../../../../../../lib/shared";

interface RedriveRouteParams {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

export async function POST(
  request: NextRequest,
  context: RedriveRouteParams,
): Promise<NextResponse> {
  const originDenied = requireSameOrigin(request);
  if (originDenied !== null) return originDenied;

  const { workspaceSlug } = await context.params;
  const resolved = await resolveWorkspaceAdminRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!resolved.ok) return resolved.response;

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;
  if (!isRecord(body) || (body.mode !== "single" && body.mode !== "batch")) {
    return jsonError(400, "INVALID_INPUT", 'mode must be "single" or "batch"');
  }

  if (body.mode === "single") {
    if (
      typeof body.deliveryId !== "string" ||
      !UUID_PATTERN.test(body.deliveryId)
    ) {
      return jsonError(400, "INVALID_INPUT", "valid deliveryId is required");
    }
    const result = await redriveDeliveries(
      resolved.accessToken,
      resolved.workspaceId,
      { mode: "single", deliveryId: body.deliveryId },
      { signal: request.signal },
    );
    return relayApiResult(result);
  }

  if (
    typeof body.connectionId !== "string" ||
    !UUID_PATTERN.test(body.connectionId)
  ) {
    return jsonError(400, "INVALID_INPUT", "valid connectionId is required");
  }
  let limit: number | undefined;
  if (body.limit !== undefined) {
    if (
      typeof body.limit !== "number" ||
      !Number.isSafeInteger(body.limit) ||
      body.limit < 1 ||
      body.limit > 50
    ) {
      return jsonError(400, "INVALID_INPUT", "limit must be between 1 and 50");
    }
    limit = body.limit;
  }

  const result = await redriveDeliveries(
    resolved.accessToken,
    resolved.workspaceId,
    {
      mode: "batch",
      connectionId: body.connectionId,
      ...(limit !== undefined ? { limit } : {}),
    },
    { signal: request.signal },
  );
  return relayApiResult(result);
}
