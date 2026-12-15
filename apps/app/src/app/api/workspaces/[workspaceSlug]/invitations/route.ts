import type { NextRequest } from "next/server";
import {
  listInvitations,
  createInvitation,
  revokeInvitation,
} from "../../../../../lib/api-client";
import { parseInvitationInput } from "../../../../../lib/contacts-model";
import { INVITE_RESPONSE_HEADERS } from "../../../../../lib/invite-cookie";
import { UUID_PATTERN } from "../../../../../lib/return-url";
import {
  requireSameOrigin,
  requireUniqueQueryParams,
  resolveWorkspaceRouteContext,
  readJsonBody,
  jsonError,
  relayApiResult,
} from "../../../../../lib/route-helpers";

interface RouteContext {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}
export async function GET(request: NextRequest, context: RouteContext) {
  const duplicate = requireUniqueQueryParams(request);
  if (duplicate) return duplicate;
  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;
  const conversationId =
    request.nextUrl.searchParams.get("conversationId") ?? undefined;
  if (conversationId !== undefined && !UUID_PATTERN.test(conversationId))
    return jsonError(400, "INVALID_INPUT", "Invalid conversation ID.");
  return relayApiResult(
    await listInvitations(ctx, conversationId, request.signal),
  );
}
export async function POST(request: NextRequest, context: RouteContext) {
  const denied = requireSameOrigin(request, INVITE_RESPONSE_HEADERS);
  if (denied) return denied;
  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceRouteContext(
    workspaceSlug,
    request.signal,
    INVITE_RESPONSE_HEADERS,
  );
  if (!ctx.ok) return ctx.response;
  const parsed = await readJsonBody(request, INVITE_RESPONSE_HEADERS);
  if (!parsed.ok) return parsed.response;
  const input = parseInvitationInput(parsed.body);
  if (!input)
    return jsonError(
      400,
      "INVALID_INPUT",
      "Invalid invitation.",
      INVITE_RESPONSE_HEADERS,
    );
  return relayApiResult(
    await createInvitation(ctx, input, request.signal),
    INVITE_RESPONSE_HEADERS,
  );
}
export async function DELETE(request: NextRequest, context: RouteContext) {
  const denied =
    requireSameOrigin(request) ?? requireUniqueQueryParams(request);
  if (denied) return denied;
  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;
  const invitationId = request.nextUrl.searchParams.get("invitationId");
  if (!invitationId || !UUID_PATTERN.test(invitationId))
    return jsonError(400, "INVALID_INPUT", "Invalid invitation ID.");
  return relayApiResult(
    await revokeInvitation(ctx, { invitationId }, request.signal),
  );
}
