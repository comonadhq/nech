import type {
  CreateRequestInputDto,
  ListRequestsInputDto,
} from "@nech/contracts";
import type { NextRequest, NextResponse } from "next/server";
import { createRequest, listRequests } from "../../../../../lib/api-client";
import { UUID_PATTERN } from "../../../../../lib/return-url";
import {
  jsonError,
  readJsonBody,
  relayApiResult,
  requireSameOrigin,
  requireUniqueQueryParams,
  resolveWorkspaceRouteContext,
} from "../../../../../lib/route-helpers";
import { isRecord } from "../../../../../lib/shared";

interface RouteParams {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

const VALID_ROLES = new Set(["requester", "assignee", "any", "claimable"]);
const VALID_STATUSES = new Set([
  "requested",
  "accepted",
  "needs_input",
  "submitted",
  "completed",
  "declined",
  "failed",
  "cancelled",
  "expired",
  "open",
  "terminal",
]);

function isListRole(
  value: string,
): value is NonNullable<ListRequestsInputDto["role"]> {
  return VALID_ROLES.has(value);
}

function isListStatus(
  value: string,
): value is NonNullable<ListRequestsInputDto["status"]> {
  return VALID_STATUSES.has(value);
}

function parseCreateBody(raw: unknown): CreateRequestInputDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.conversationId !== "string" ||
    Object.keys(raw).some(
      (key) =>
        ![
          "conversationId",
          "assigneeParticipantId",
          "claimable",
          "requiredCapabilities",
          "title",
          "body",
          "idempotencyKey",
          "input",
          "requiresReview",
          "expiresInSeconds",
          "threadRootMessageId",
          "causationMessageId",
        ].includes(key),
    ) ||
    (raw.claimable !== undefined && typeof raw.claimable !== "boolean") ||
    (raw.claimable === true
      ? raw.assigneeParticipantId !== undefined
      : typeof raw.assigneeParticipantId !== "string") ||
    (raw.requiredCapabilities !== undefined &&
      (!Array.isArray(raw.requiredCapabilities) ||
        raw.requiredCapabilities.length > 16 ||
        !raw.requiredCapabilities.every(
          (cap: unknown) =>
            typeof cap === "string" &&
            /^[a-z0-9](?:[a-z0-9._:-]{0,62}[a-z0-9])?$/.test(cap),
        ))) ||
    typeof raw.title !== "string" ||
    typeof raw.body !== "string" ||
    typeof raw.idempotencyKey !== "string"
  ) {
    return undefined;
  }
  if (
    raw.requiresReview !== undefined &&
    typeof raw.requiresReview !== "boolean"
  ) {
    return undefined;
  }
  if (
    raw.expiresInSeconds !== undefined &&
    (typeof raw.expiresInSeconds !== "number" ||
      !Number.isSafeInteger(raw.expiresInSeconds))
  ) {
    return undefined;
  }
  if (raw.input !== undefined && !isRecord(raw.input)) {
    return undefined;
  }
  if (
    raw.threadRootMessageId !== undefined &&
    typeof raw.threadRootMessageId !== "string"
  ) {
    return undefined;
  }
  if (
    raw.causationMessageId !== undefined &&
    typeof raw.causationMessageId !== "string"
  ) {
    return undefined;
  }
  return {
    conversationId: raw.conversationId,
    ...(typeof raw.assigneeParticipantId === "string"
      ? { assigneeParticipantId: raw.assigneeParticipantId }
      : {}),
    ...(raw.claimable === undefined ? {} : { claimable: raw.claimable }),
    ...(raw.requiredCapabilities === undefined
      ? {}
      : { requiredCapabilities: raw.requiredCapabilities }),
    title: raw.title,
    body: raw.body,
    idempotencyKey: raw.idempotencyKey,
    ...(raw.requiresReview !== undefined
      ? { requiresReview: raw.requiresReview }
      : {}),
    ...(raw.expiresInSeconds !== undefined
      ? { expiresInSeconds: raw.expiresInSeconds }
      : {}),
    ...(raw.input !== undefined ? { input: raw.input } : {}),
    ...(raw.threadRootMessageId !== undefined
      ? { threadRootMessageId: raw.threadRootMessageId }
      : {}),
    ...(raw.causationMessageId !== undefined
      ? { causationMessageId: raw.causationMessageId }
      : {}),
  };
}

export async function GET(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const dup = requireUniqueQueryParams(request);
  if (dup !== null) return dup;

  const sp = request.nextUrl.searchParams;
  const conversationId = sp.get("conversationId") ?? undefined;
  if (conversationId !== undefined && !UUID_PATTERN.test(conversationId)) {
    return jsonError(400, "INVALID_INPUT", "invalid conversationId");
  }
  const match = sp.get("matchCapabilities");
  if (match !== null && match !== "true" && match !== "false")
    return jsonError(400, "INVALID_INPUT", "Invalid capability filter");
  const rawRole = sp.get("role") ?? undefined;
  if (rawRole !== undefined && !isListRole(rawRole)) {
    return jsonError(400, "INVALID_INPUT", "invalid role filter");
  }
  const rawStatus = sp.get("status") ?? undefined;
  if (rawStatus !== undefined && !isListStatus(rawStatus)) {
    return jsonError(400, "INVALID_INPUT", "invalid status filter");
  }
  const rawLimit = sp.get("limit") ?? undefined;
  let limit: number | undefined;
  if (rawLimit !== undefined) {
    if (!/^[1-9]\d{0,3}$/.test(rawLimit)) {
      return jsonError(400, "INVALID_INPUT", "invalid limit");
    }
    limit = Number.parseInt(rawLimit, 10);
  }
  const cursor = sp.get("cursor") ?? undefined;

  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;

  return relayApiResult(
    await listRequests(
      ctx.accessToken,
      ctx.workspaceId,
      {
        ...(conversationId !== undefined ? { conversationId } : {}),
        ...(match === null ? {} : { matchCapabilities: match === "true" }),
        ...(rawRole !== undefined ? { role: rawRole } : {}),
        ...(rawStatus !== undefined ? { status: rawStatus } : {}),
        ...(limit !== undefined ? { limit } : {}),
        ...(cursor !== undefined ? { cursor } : {}),
      },
      { signal: request.signal },
    ),
  );
}

export async function POST(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const denied = requireSameOrigin(request);
  if (denied !== null) return denied;

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const parsed = parseCreateBody(body.body);
  if (parsed === undefined) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "Invalid request. Choose an assignee or an open pool.",
    );
  }

  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;

  return relayApiResult(
    await createRequest(ctx.accessToken, ctx.workspaceId, parsed, {
      signal: request.signal,
    }),
  );
}
