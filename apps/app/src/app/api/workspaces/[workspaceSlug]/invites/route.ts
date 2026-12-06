import type { NextRequest, NextResponse } from "next/server";
import {
  issueWorkspaceInvite,
  listWorkspaceInvites,
  revokeWorkspaceInvite,
} from "../../../../../lib/api-client";
import { INVITE_RESPONSE_HEADERS } from "../../../../../lib/invite-cookie";
import {
  jsonError,
  readJsonBody,
  relayApiResult,
  requireSameOrigin,
  resolveWorkspaceRouteContext,
} from "../../../../../lib/route-helpers";
import { isRecord } from "../../../../../lib/shared";

interface RouteParams {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

export async function GET(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const { workspaceSlug } = await context.params;
  const resolved = await resolveWorkspaceRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!resolved.ok) return resolved.response;

  const result = await listWorkspaceInvites(
    resolved.accessToken,
    resolved.workspaceId,
    { signal: request.signal },
  );
  return relayApiResult(result, INVITE_RESPONSE_HEADERS);
}

export async function POST(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const originDenied = requireSameOrigin(request, INVITE_RESPONSE_HEADERS);
  if (originDenied !== null) return originDenied;

  const { workspaceSlug } = await context.params;
  const resolved = await resolveWorkspaceRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!resolved.ok) return resolved.response;

  const parsed = await readJsonBody(request, INVITE_RESPONSE_HEADERS);
  if (!parsed.ok) return parsed.response;

  if (!isRecord(parsed.body)) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "JSON object body is required",
      INVITE_RESPONSE_HEADERS,
    );
  }
  const body = parsed.body;
  let role: "admin" | "member" | undefined;
  if (body.role !== undefined) {
    if (body.role !== "admin" && body.role !== "member") {
      return jsonError(
        400,
        "INVALID_INPUT",
        "role must be admin or member",
        INVITE_RESPONSE_HEADERS,
      );
    }
    role = body.role;
  }
  if (
    body.expiresInHours !== undefined &&
    typeof body.expiresInHours !== "number"
  ) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "expiresInHours must be a number",
      INVITE_RESPONSE_HEADERS,
    );
  }
  const expiresInHours = body.expiresInHours;

  const result = await issueWorkspaceInvite(
    resolved.accessToken,
    resolved.workspaceId,
    {
      ...(role !== undefined ? { role } : {}),
      ...(expiresInHours !== undefined ? { expiresInHours } : {}),
    },
    { signal: request.signal },
  );
  return relayApiResult(result, INVITE_RESPONSE_HEADERS);
}

export async function DELETE(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const originDenied = requireSameOrigin(request, INVITE_RESPONSE_HEADERS);
  if (originDenied !== null) return originDenied;

  const inviteId = request.nextUrl.searchParams.get("inviteId")?.trim() ?? "";
  if (inviteId === "") {
    return jsonError(
      400,
      "INVALID_INPUT",
      "inviteId is required",
      INVITE_RESPONSE_HEADERS,
    );
  }

  const { workspaceSlug } = await context.params;
  const resolved = await resolveWorkspaceRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!resolved.ok) return resolved.response;

  const result = await revokeWorkspaceInvite(
    resolved.accessToken,
    resolved.workspaceId,
    inviteId,
    { signal: request.signal },
  );
  return relayApiResult(result, INVITE_RESPONSE_HEADERS);
}
