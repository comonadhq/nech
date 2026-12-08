import type { NextRequest, NextResponse } from "next/server";
import {
  acceptHandoff,
  adminCancelHandoff,
  askHandoffClarification,
  cancelHandoff,
  completeHandoff,
  declineHandoff,
  getHandoff,
  provideHandoffClarification,
  returnHandoffResult,
} from "../../../../../../lib/api-client";
import { UUID_PATTERN } from "../../../../../../lib/return-url";
import {
  jsonError,
  readJsonBody,
  relayApiResult,
  requireSameOrigin,
  resolveWorkspaceRouteContext,
} from "../../../../../../lib/route-helpers";
import { isRecord } from "../../../../../../lib/shared";

interface RouteParams {
  readonly params: Promise<{
    readonly workspaceSlug: string;
    readonly handoffId: string;
  }>;
}

export async function GET(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const { workspaceSlug, handoffId } = await context.params;
  if (!UUID_PATTERN.test(handoffId)) {
    return jsonError(400, "INVALID_INPUT", "invalid handoffId");
  }

  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;

  return relayApiResult(
    await getHandoff(ctx.accessToken, ctx.workspaceId, handoffId, {
      signal: request.signal,
    }),
  );
}

export async function POST(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const denied = requireSameOrigin(request);
  if (denied !== null) return denied;

  const { workspaceSlug, handoffId } = await context.params;
  if (!UUID_PATTERN.test(handoffId)) {
    return jsonError(400, "INVALID_INPUT", "invalid handoffId");
  }

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;
  if (
    !isRecord(body) ||
    typeof body.action !== "string" ||
    typeof body.idempotencyKey !== "string" ||
    body.idempotencyKey.trim() === ""
  ) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "action and idempotencyKey are required",
    );
  }
  const idempotencyKey = body.idempotencyKey;

  if (
    (body.note !== undefined && typeof body.note !== "string") ||
    (body.reason !== undefined && typeof body.reason !== "string")
  ) {
    return jsonError(400, "INVALID_INPUT", "invalid optional handoff field");
  }

  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;

  const note =
    typeof body.note === "string" && body.note.trim() !== ""
      ? body.note.trim()
      : undefined;
  const opts = { signal: request.signal };

  switch (body.action) {
    case "accept":
      return relayApiResult(
        await acceptHandoff(
          ctx.accessToken,
          ctx.workspaceId,
          {
            handoffId,
            idempotencyKey,
            ...(note !== undefined ? { note } : {}),
          },
          opts,
        ),
      );
    case "ask_clarification":
      if (note === undefined) {
        return jsonError(400, "INVALID_INPUT", "note is required");
      }
      return relayApiResult(
        await askHandoffClarification(
          ctx.accessToken,
          ctx.workspaceId,
          { handoffId, idempotencyKey, note },
          opts,
        ),
      );
    case "provide_clarification":
      if (note === undefined) {
        return jsonError(400, "INVALID_INPUT", "note is required");
      }
      return relayApiResult(
        await provideHandoffClarification(
          ctx.accessToken,
          ctx.workspaceId,
          { handoffId, idempotencyKey, note },
          opts,
        ),
      );
    case "return_result": {
      if (
        typeof body.resultSummary !== "string" ||
        body.resultSummary.trim() === ""
      ) {
        return jsonError(400, "INVALID_INPUT", "resultSummary is required");
      }
      return relayApiResult(
        await returnHandoffResult(
          ctx.accessToken,
          ctx.workspaceId,
          {
            handoffId,
            idempotencyKey,
            resultSummary: body.resultSummary.trim(),
            ...(note !== undefined ? { note } : {}),
          },
          opts,
        ),
      );
    }
    case "complete":
      return relayApiResult(
        await completeHandoff(
          ctx.accessToken,
          ctx.workspaceId,
          {
            handoffId,
            idempotencyKey,
            ...(note !== undefined ? { note } : {}),
          },
          opts,
        ),
      );
    case "decline":
      return relayApiResult(
        await declineHandoff(
          ctx.accessToken,
          ctx.workspaceId,
          {
            handoffId,
            idempotencyKey,
            ...(note !== undefined ? { note } : {}),
          },
          opts,
        ),
      );
    case "cancel":
      return relayApiResult(
        await cancelHandoff(
          ctx.accessToken,
          ctx.workspaceId,
          {
            handoffId,
            idempotencyKey,
            ...(note !== undefined ? { note } : {}),
          },
          opts,
        ),
      );
    case "admin_cancel": {
      if (!ctx.canManageWorkspace) {
        return jsonError(
          403,
          "FORBIDDEN",
          "Workspace owner or admin access is required.",
        );
      }
      const reason =
        typeof body.reason === "string" && body.reason.trim() !== ""
          ? body.reason.trim()
          : undefined;
      return relayApiResult(
        await adminCancelHandoff(
          ctx.accessToken,
          ctx.workspaceId,
          {
            handoffId,
            idempotencyKey,
            ...(reason !== undefined ? { reason } : {}),
          },
          opts,
        ),
      );
    }
    default:
      return jsonError(400, "INVALID_INPUT", "unsupported handoff action");
  }
}
