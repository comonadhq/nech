import type { NextRequest } from "next/server";
import {
  listHeldWakes,
  governanceInputs,
} from "../../../../../../lib/api-client";
import {
  resolveWorkspaceAdminRouteContext,
  requireUniqueQueryParams,
  jsonError,
  relayApiResult,
} from "../../../../../../lib/route-helpers";
import { isRecord } from "../../../../../../lib/shared";

type Params = { params: Promise<{ workspaceSlug: string }> };

export async function GET(request: NextRequest, { params }: Params) {
  const denied = requireUniqueQueryParams(request);
  if (denied) return denied;
  const { workspaceSlug } = await params;
  const invalid = () =>
    jsonError(400, "INVALID_INPUT", "Invalid ListHeldWakes input");

  const ctx = await resolveWorkspaceAdminRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!ctx.ok) {
    return ctx.response;
  }
  const data = Object.fromEntries(request.nextUrl.searchParams);
  if (!isRecord(data)) return invalid();
  const input = {
    ...data,
    ...(data.limit !== undefined
      ? { limit: /^\d+$/.test(data.limit) ? Number(data.limit) : 0 }
      : {}),
  };
  if (!governanceInputs.listHeldWakes(input)) return invalid();
  const result = await listHeldWakes({ ctx, input, signal: request.signal });

  return relayApiResult(result);
}
