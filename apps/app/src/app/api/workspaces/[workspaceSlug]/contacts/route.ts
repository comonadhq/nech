import type { NextRequest } from "next/server";
import { listContacts, revokeContact } from "../../../../../lib/api-client";
import { parseContactInput } from "../../../../../lib/contacts-model";
import {
  requireSameOrigin,
  requireUniqueQueryParams,
  resolveWorkspaceRouteContext,
  resolveWorkspaceAdminRouteContext,
  jsonError,
  relayApiResult,
} from "../../../../../lib/route-helpers";

interface RouteContext {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}
export async function GET(request: NextRequest, context: RouteContext) {
  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;
  return relayApiResult(await listContacts(ctx, request.signal));
}
export async function DELETE(request: NextRequest, context: RouteContext) {
  const denied =
    requireSameOrigin(request) ?? requireUniqueQueryParams(request);
  if (denied) return denied;
  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceAdminRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!ctx.ok) return ctx.response;
  const input = parseContactInput(
    Object.fromEntries(request.nextUrl.searchParams),
    true,
  );
  if (!input) return jsonError(400, "INVALID_INPUT", "Invalid contact input.");
  return relayApiResult(await revokeContact(ctx, input, request.signal));
}
