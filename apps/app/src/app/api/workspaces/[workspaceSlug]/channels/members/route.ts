import type { NextRequest, NextResponse } from "next/server";
import {
  addChannelMember,
  removeChannelMember,
  updateChannelMemberRole,
} from "../../../../../../lib/api-client";
import {
  jsonError,
  readJsonBody,
  relayApiResult,
  requireSameOrigin,
  resolveWorkspaceRouteContext,
} from "../../../../../../lib/route-helpers";
import { isRecord } from "../../../../../../lib/shared";

interface RouteParams {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

export async function POST(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const originDenied = requireSameOrigin(request);
  if (originDenied !== null) return originDenied;

  const { workspaceSlug } = await context.params;
  const resolved = await resolveWorkspaceRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!resolved.ok) return resolved.response;

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const body = parsed.body;
  if (
    !isRecord(body) ||
    typeof body.conversationId !== "string" ||
    typeof body.participantId !== "string"
  ) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "conversationId and participantId are required",
    );
  }
  let role: "owner" | "member" | undefined;
  if (body.role !== undefined) {
    if (body.role !== "owner" && body.role !== "member") {
      return jsonError(400, "INVALID_INPUT", "role must be owner or member");
    }
    role = body.role;
  }

  const result = await addChannelMember(
    resolved.accessToken,
    resolved.workspaceId,
    {
      conversationId: body.conversationId,
      participantId: body.participantId,
      ...(role !== undefined ? { role } : {}),
    },
    { signal: request.signal },
  );
  return relayApiResult(result);
}

export async function PATCH(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const originDenied = requireSameOrigin(request);
  if (originDenied !== null) return originDenied;

  const { workspaceSlug } = await context.params;
  const resolved = await resolveWorkspaceRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!resolved.ok) return resolved.response;

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const body = parsed.body;
  if (
    !isRecord(body) ||
    typeof body.conversationId !== "string" ||
    typeof body.participantId !== "string" ||
    (body.role !== "owner" && body.role !== "member")
  ) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "conversationId, participantId, and role are required",
    );
  }

  const result = await updateChannelMemberRole(
    resolved.accessToken,
    resolved.workspaceId,
    {
      conversationId: body.conversationId,
      participantId: body.participantId,
      role: body.role,
    },
    { signal: request.signal },
  );
  return relayApiResult(result);
}

export async function DELETE(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const originDenied = requireSameOrigin(request);
  if (originDenied !== null) return originDenied;

  const conversationId =
    request.nextUrl.searchParams.get("conversationId")?.trim() ?? "";
  const participantId =
    request.nextUrl.searchParams.get("participantId")?.trim() ?? "";
  if (conversationId === "" || participantId === "") {
    return jsonError(
      400,
      "INVALID_INPUT",
      "conversationId and participantId are required",
    );
  }

  const { workspaceSlug } = await context.params;
  const resolved = await resolveWorkspaceRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!resolved.ok) return resolved.response;

  const result = await removeChannelMember(
    resolved.accessToken,
    resolved.workspaceId,
    conversationId,
    participantId,
    { signal: request.signal },
  );
  return relayApiResult(result);
}
