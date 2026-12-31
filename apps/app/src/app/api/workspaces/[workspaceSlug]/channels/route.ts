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

  let kind: "public_channel" | "private_channel" | undefined;
  if (body.kind !== undefined) {
    if (body.kind !== "public_channel" && body.kind !== "private_channel") {
      return jsonError(
        400,
        "INVALID_INPUT",
        "kind must be public_channel or private_channel",
      );
    }
    kind = body.kind;
  }
  if (body.purpose !== undefined && typeof body.purpose !== "string") {
    return jsonError(400, "INVALID_INPUT", "purpose must be a string");
  }
  const purpose = body.purpose;
  if (
    body.initialInstructions !== undefined &&
    typeof body.initialInstructions !== "string"
  ) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "initialInstructions must be a string",
    );
  }
  const initialInstructions =
    body.initialInstructions !== undefined &&
    body.initialInstructions.trim() !== ""
      ? body.initialInstructions
      : undefined;

  if (body.groupPath !== undefined && typeof body.groupPath !== "string")
    return jsonError(400, "INVALID_INPUT", "Check the channel group.");
  const result = await createChannel(
    resolved.accessToken,
    resolved.workspaceId,
    {
      ...(body.groupPath !== undefined ? { groupPath: body.groupPath } : {}),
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

  if (body.slug !== undefined && typeof body.slug !== "string") {
    return jsonError(400, "INVALID_INPUT", "slug must be a string");
  }
  if (body.name !== undefined && typeof body.name !== "string") {
    return jsonError(400, "INVALID_INPUT", "name must be a string");
  }
  if (body.purpose !== undefined && typeof body.purpose !== "string") {
    return jsonError(400, "INVALID_INPUT", "purpose must be a string");
  }

  if (
    body.groupPath !== undefined &&
    body.groupPath !== null &&
    typeof body.groupPath !== "string"
  )
    return jsonError(400, "INVALID_INPUT", "Check the channel group.");
  const result = await updateChannel(
    resolved.accessToken,
    resolved.workspaceId,
    {
      ...(body.groupPath !== undefined ? { groupPath: body.groupPath } : {}),
      conversationId: body.conversationId,
      ...(body.slug !== undefined ? { slug: body.slug } : {}),
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.purpose !== undefined ? { purpose: body.purpose } : {}),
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
