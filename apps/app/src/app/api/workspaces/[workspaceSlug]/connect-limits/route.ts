import type { NextRequest } from "next/server";
import {
  getConnectLimits,
  setConnectLimits,
} from "../../../../../lib/api-client";
import { parseLimitsInput } from "../../../../../lib/contacts-model";
import {
  requireSameOrigin,
  resolveWorkspaceAdminRouteContext,
  readJsonBody,
  jsonError,
  relayApiResult,
} from "../../../../../lib/route-helpers";

interface RouteContext {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}
export async function GET(request: NextRequest, context: RouteContext) {
  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceAdminRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!ctx.ok) return ctx.response;
  return relayApiResult(await getConnectLimits(ctx, request.signal));
}
export async function PATCH(request: NextRequest, context: RouteContext) {
  const denied = requireSameOrigin(request);
  if (denied) return denied;
  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceAdminRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!ctx.ok) return ctx.response;
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const input = parseLimitsInput(parsed.body);
  if (!input) return jsonError(400, "INVALID_INPUT", "Invalid Connect limits.");
  return relayApiResult(await setConnectLimits(ctx, input, request.signal));
}
