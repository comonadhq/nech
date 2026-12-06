import type { NextRequest, NextResponse } from "next/server";
import {
  archiveChannel,
  createChannel,
  updateChannel,
} from "../../../../../lib/api-client";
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
    typeof body.slug !== "string" ||
    typeof body.name !== "string"
  ) {
    return jsonError(400, "INVALID_INPUT", "slug and name are required");
  }

  const kind =
    body.kind === "private_channel" || body.kind === "public_channel"
      ? body.kind
      : undefined;
  const purpose = typeof body.purpose === "string" ? body.purpose : undefined;
  const initialInstructions =
    typeof body.initialInstructions === "string" &&
    body.initialInstructions.trim() !== ""
      ? body.initialInstructions
      : undefined;

  const result = await createChannel(
    resolved.accessToken,
    resolved.workspaceId,
    {
      slug: body.slug,
      name: body.name,
      ...(purpose !== undefined ? { purpose } : {}),
      ...(kind !== undefined ? { kind } : {}),
      ...(initialInstructions !== undefined ? { initialInstructions } : {}),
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
  if (!isRecord(body) || typeof body.conversationId !== "string") {
    return jsonError(400, "INVALID_INPUT", "conversationId is required");
  }

  const result = await updateChannel(
    resolved.accessToken,
    resolved.workspaceId,
    {
      conversationId: body.conversationId,
      ...(typeof body.slug === "string" ? { slug: body.slug } : {}),
      ...(typeof body.name === "string" ? { name: body.name } : {}),
      ...(typeof body.purpose === "string" ? { purpose: body.purpose } : {}),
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
  if (conversationId === "") {
    return jsonError(400, "INVALID_INPUT", "conversationId is required");
  }

  const { workspaceSlug } = await context.params;
  const resolved = await resolveWorkspaceRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!resolved.ok) return resolved.response;

  const result = await archiveChannel(
    resolved.accessToken,
    resolved.workspaceId,
    conversationId,
    { signal: request.signal },
  );
  return relayApiResult(result);
}
