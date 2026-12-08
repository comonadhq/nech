import type { ListDeliveriesInputDto } from "@nech/contracts";
import type { NextRequest, NextResponse } from "next/server";
import { listDeliveries } from "../../../../../lib/api-client";
import { UUID_PATTERN } from "../../../../../lib/return-url";
import {
  jsonError,
  relayApiResult,
  requireUniqueQueryParams,
  resolveWorkspaceAdminRouteContext,
} from "../../../../../lib/route-helpers";

interface DeliveriesRouteParams {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

function isDeliveryStatusFilter(
  value: string,
): value is NonNullable<ListDeliveriesInputDto["status"]> {
  return (
    value === "pending" ||
    value === "leased" ||
    value === "sent" ||
    value === "dead_letter"
  );
}

export async function GET(
  request: NextRequest,
  context: DeliveriesRouteParams,
): Promise<NextResponse> {
  const dupError = requireUniqueQueryParams(request);
  if (dupError !== null) return dupError;

  const { workspaceSlug } = await context.params;
  const resolved = await resolveWorkspaceAdminRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!resolved.ok) return resolved.response;

  const rawStatus = request.nextUrl.searchParams.get("status")?.trim();
  let status: ListDeliveriesInputDto["status"];
  if (rawStatus !== undefined && rawStatus !== "") {
    if (!isDeliveryStatusFilter(rawStatus)) {
      return jsonError(400, "INVALID_INPUT", "invalid delivery status filter");
    }
    status = rawStatus;
  }

  const rawConnectionId = request.nextUrl.searchParams
    .get("connectionId")
    ?.trim();
  let connectionId: string | undefined;
  if (rawConnectionId !== undefined && rawConnectionId !== "") {
    if (!UUID_PATTERN.test(rawConnectionId)) {
      return jsonError(400, "INVALID_INPUT", "invalid connectionId filter");
    }
    connectionId = rawConnectionId;
  }

  const rawBeforeId = request.nextUrl.searchParams
    .get("beforeDeliveryId")
    ?.trim();
  let beforeDeliveryId: string | undefined;
  if (rawBeforeId !== undefined && rawBeforeId !== "") {
    if (!UUID_PATTERN.test(rawBeforeId)) {
      return jsonError(400, "INVALID_INPUT", "invalid beforeDeliveryId cursor");
    }
    beforeDeliveryId = rawBeforeId;
  }

  const rawLimit = request.nextUrl.searchParams.get("limit")?.trim();
  let limit: number | undefined;
  if (rawLimit !== undefined && rawLimit !== "") {
    if (!/^\d+$/.test(rawLimit)) {
      return jsonError(
        400,
        "INVALID_INPUT",
        "limit must be a positive integer",
      );
    }
    const parsedLimit = Number.parseInt(rawLimit, 10);
    if (
      !Number.isSafeInteger(parsedLimit) ||
      parsedLimit < 1 ||
      parsedLimit > 100
    ) {
      return jsonError(400, "INVALID_INPUT", "limit must be between 1 and 100");
    }
    limit = parsedLimit;
  }

  const result = await listDeliveries(
    resolved.accessToken,
    resolved.workspaceId,
    {
      ...(status !== undefined ? { status } : {}),
      ...(connectionId !== undefined ? { connectionId } : {}),
      ...(beforeDeliveryId !== undefined ? { beforeDeliveryId } : {}),
      ...(limit !== undefined ? { limit } : {}),
    },
    { signal: request.signal },
  );
  return relayApiResult(result);
}
