import type { OversightListConversationsInputDto } from "@nech/contracts";
import type { NextRequest, NextResponse } from "next/server";
import { listOversightConversations } from "../../../../../../lib/api-client";
import { UUID_PATTERN } from "../../../../../../lib/return-url";
import {
  jsonError,
  relayApiResult,
  requireUniqueQueryParams,
  resolveWorkspaceRouteContext,
} from "../../../../../../lib/route-helpers";

interface RouteParams {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

const ALLOWED_KEYS = new Set([
  "kind",
  "agentParticipantId",
  "includeMemberConversations",
  "limit",
  "cursor",
]);

function isConversationKind(
  value: string,
): value is NonNullable<OversightListConversationsInputDto["kind"]> {
  return (
    value === "public_channel" ||
    value === "private_channel" ||
    value === "dm" ||
    value === "group_dm"
  );
}

export async function GET(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const dup = requireUniqueQueryParams(request);
  if (dup !== null) return dup;

  for (const key of request.nextUrl.searchParams.keys()) {
    if (!ALLOWED_KEYS.has(key)) {
      return jsonError(400, "INVALID_INPUT", "unknown query parameter");
    }
  }

  let kind: OversightListConversationsInputDto["kind"];
  const rawKind = request.nextUrl.searchParams.get("kind");
  if (rawKind !== null) {
    if (!isConversationKind(rawKind)) {
      return jsonError(400, "INVALID_INPUT", "invalid conversation kind");
    }
    kind = rawKind;
  }

  let agentParticipantId: string | undefined;
  const rawAgent = request.nextUrl.searchParams.get("agentParticipantId");
  if (rawAgent !== null) {
    if (!UUID_PATTERN.test(rawAgent)) {
      return jsonError(400, "INVALID_INPUT", "invalid agentParticipantId");
    }
    agentParticipantId = rawAgent.toLowerCase();
  }

  let includeMemberConversations: boolean | undefined;
  const rawIncludeMember = request.nextUrl.searchParams.get(
    "includeMemberConversations",
  );
  if (rawIncludeMember !== null) {
    if (rawIncludeMember !== "true" && rawIncludeMember !== "false") {
      return jsonError(
        400,
        "INVALID_INPUT",
        "includeMemberConversations must be true or false",
      );
    }
    includeMemberConversations = rawIncludeMember === "true";
  }

  let limit: number | undefined;
  const rawLimit = request.nextUrl.searchParams.get("limit");
  if (rawLimit !== null) {
    if (!/^[1-9]\d{0,2}$/.test(rawLimit)) {
      return jsonError(400, "INVALID_INPUT", "limit must be between 1 and 100");
    }
    const parsed = Number.parseInt(rawLimit, 10);
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 100) {
      return jsonError(400, "INVALID_INPUT", "limit must be between 1 and 100");
    }
    limit = parsed;
  }

  const rawCursor = request.nextUrl.searchParams.get("cursor");
  if (rawCursor !== null && rawCursor.trim() === "") {
    return jsonError(400, "INVALID_INPUT", "cursor must not be empty");
  }

  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;

  const result = await listOversightConversations(
    ctx.accessToken,
    ctx.workspaceId,
    {
      ...(kind !== undefined ? { kind } : {}),
      ...(agentParticipantId !== undefined ? { agentParticipantId } : {}),
      ...(includeMemberConversations !== undefined
        ? { includeMemberConversations }
        : {}),
      ...(limit !== undefined ? { limit } : {}),
      ...(rawCursor !== null ? { cursor: rawCursor } : {}),
    },
    { signal: request.signal },
  );
  return relayApiResult(result);
}
