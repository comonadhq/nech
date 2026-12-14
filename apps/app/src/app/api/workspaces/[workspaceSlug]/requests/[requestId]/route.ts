import {
  parsePoolActionBody,
  parseClaimRequestResponse,
  parseReleaseRequestResponse,
  parseRenewRequestLeaseResponse,
} from "../../../../../../lib/m5-client-model";
import type { NextRequest, NextResponse } from "next/server";
import {
  writeWorkspaceData,
  acceptRequest,
  adminCancelRequest,
  askRequestInput,
  cancelRequest,
  completeRequest,
  declineRequest,
  failRequest,
  getRequestStatus,
  provideRequestInput,
  respondToRequest,
  returnRequest,
} from "../../../../../../lib/api-client";
import { UUID_PATTERN } from "../../../../../../lib/return-url";
import {
  jsonError,
  readJsonBody,
  relayApiResult,
  requireUniqueQueryParams,
  requireSameOrigin,
  resolveWorkspaceRouteContext,
} from "../../../../../../lib/route-helpers";
import { isRecord } from "../../../../../../lib/shared";

interface RouteParams {
  readonly params: Promise<{
    readonly workspaceSlug: string;
    readonly requestId: string;
  }>;
}

export async function GET(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const dup = requireUniqueQueryParams(request);
  if (dup) return dup;
  const { workspaceSlug, requestId } = await context.params;
  if (!UUID_PATTERN.test(requestId)) {
    return jsonError(400, "INVALID_INPUT", "invalid requestId");
  }

  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;

  return relayApiResult(
    await getRequestStatus(ctx.accessToken, ctx.workspaceId, requestId, {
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

  const { workspaceSlug, requestId } = await context.params;
  if (!UUID_PATTERN.test(requestId)) {
    return jsonError(400, "INVALID_INPUT", "invalid requestId");
  }

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;
  if (!isRecord(body) || typeof body.action !== "string")
    return jsonError(400, "INVALID_INPUT", "Missing action");
  if (["claim", "release", "renew_lease"].includes(body.action)) {
    const pool = parsePoolActionBody(body);
    if (!pool) return jsonError(400, "INVALID_INPUT", "Invalid claim action");
    const ctx = await resolveWorkspaceRouteContext(
      workspaceSlug,
      request.signal,
    );
    if (!ctx.ok) return ctx.response;
    const { action, ...input } = pool;
    const data = { ...input, requestId };
    if (action === "claim")
      return relayApiResult(
        await writeWorkspaceData(
          ctx,
          request.signal,
          "/v1/requests/claim",
          data,
          parseClaimRequestResponse,
        ),
      );
    if (action === "release")
      return relayApiResult(
        await writeWorkspaceData(
          ctx,
          request.signal,
          "/v1/requests/release",
          data,
          parseReleaseRequestResponse,
        ),
      );
    return relayApiResult(
      await writeWorkspaceData(
        ctx,
        request.signal,
        "/v1/requests/renew-lease",
        data,
        parseRenewRequestLeaseResponse,
      ),
    );
  }
  const fields: Readonly<Record<string, readonly string[]>> = {
    accept: [],
    decline: ["reason"],
    ask_input: ["question", "leaseToken"],
    provide_input: ["answer"],
    respond: ["text", "data", "leaseToken"],
    complete: ["note"],
    return: ["feedback", "expiresInSeconds"],
    fail: ["reason", "leaseToken"],
    cancel: ["reason"],
    admin_cancel: ["reason"],
  };
  const extra = fields[body.action];
  if (
    !Object.hasOwn(fields, body.action) ||
    !extra ||
    Object.keys(body).some(
      (key) => !["action", "idempotencyKey", ...extra].includes(key),
    ) ||
    typeof body.idempotencyKey !== "string" ||
    body.idempotencyKey.trim() === ""
  )
    return jsonError(400, "INVALID_INPUT", "Invalid request action");
  if (
    body.leaseToken !== undefined &&
    (typeof body.leaseToken !== "number" ||
      !Number.isSafeInteger(body.leaseToken) ||
      body.leaseToken < 1)
  )
    return jsonError(400, "INVALID_INPUT", "Invalid lease token");
  const lease =
    body.leaseToken === undefined ? {} : { leaseToken: body.leaseToken };
  const idempotencyKey = body.idempotencyKey;

  if (
    (body.reason !== undefined && typeof body.reason !== "string") ||
    (body.note !== undefined && typeof body.note !== "string") ||
    (body.data !== undefined && !isRecord(body.data)) ||
    (body.expiresInSeconds !== undefined &&
      (typeof body.expiresInSeconds !== "number" ||
        !Number.isSafeInteger(body.expiresInSeconds)))
  ) {
    return jsonError(400, "INVALID_INPUT", "invalid optional request field");
  }

  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;

  const opts = { signal: request.signal };
  switch (body.action) {
    case "accept":
      return relayApiResult(
        await acceptRequest(
          ctx.accessToken,
          ctx.workspaceId,
          { requestId, idempotencyKey },
          opts,
        ),
      );
    case "decline": {
      const reason = typeof body.reason === "string" ? body.reason : undefined;
      return relayApiResult(
        await declineRequest(
          ctx.accessToken,
          ctx.workspaceId,
          {
            requestId,
            idempotencyKey,
            ...(reason !== undefined ? { reason } : {}),
          },
          opts,
        ),
      );
    }
    case "ask_input": {
      if (typeof body.question !== "string" || body.question.trim() === "") {
        return jsonError(400, "INVALID_INPUT", "question is required");
      }
      return relayApiResult(
        await askRequestInput(
          ctx.accessToken,
          ctx.workspaceId,
          { requestId, ...lease, idempotencyKey, question: body.question },
          opts,
        ),
      );
    }
    case "provide_input": {
      if (typeof body.answer !== "string" || body.answer.trim() === "") {
        return jsonError(400, "INVALID_INPUT", "answer is required");
      }
      return relayApiResult(
        await provideRequestInput(
          ctx.accessToken,
          ctx.workspaceId,
          { requestId, idempotencyKey, answer: body.answer },
          opts,
        ),
      );
    }
    case "respond": {
      if (typeof body.text !== "string" || body.text.trim() === "") {
        return jsonError(400, "INVALID_INPUT", "text is required");
      }
      const data = isRecord(body.data) ? body.data : undefined;
      return relayApiResult(
        await respondToRequest(
          ctx.accessToken,
          ctx.workspaceId,
          {
            requestId,
            idempotencyKey,
            text: body.text,
            ...lease,
            ...(data !== undefined ? { data } : {}),
          },
          opts,
        ),
      );
    }
    case "complete": {
      const note = typeof body.note === "string" ? body.note : undefined;
      return relayApiResult(
        await completeRequest(
          ctx.accessToken,
          ctx.workspaceId,
          {
            requestId,
            idempotencyKey,
            ...(note !== undefined ? { note } : {}),
          },
          opts,
        ),
      );
    }
    case "return": {
      if (typeof body.feedback !== "string" || body.feedback.trim() === "") {
        return jsonError(400, "INVALID_INPUT", "feedback is required");
      }
      const expiresInSeconds =
        typeof body.expiresInSeconds === "number" &&
        Number.isSafeInteger(body.expiresInSeconds)
          ? body.expiresInSeconds
          : undefined;
      return relayApiResult(
        await returnRequest(
          ctx.accessToken,
          ctx.workspaceId,
          {
            requestId,
            idempotencyKey,
            feedback: body.feedback,
            ...(expiresInSeconds !== undefined ? { expiresInSeconds } : {}),
          },
          opts,
        ),
      );
    }
    case "fail": {
      const reason = typeof body.reason === "string" ? body.reason : undefined;
      return relayApiResult(
        await failRequest(
          ctx.accessToken,
          ctx.workspaceId,
          {
            ...lease,
            requestId,
            idempotencyKey,
            ...(reason !== undefined ? { reason } : {}),
          },
          opts,
        ),
      );
    }
    case "cancel": {
      const reason = typeof body.reason === "string" ? body.reason : undefined;
      return relayApiResult(
        await cancelRequest(
          ctx.accessToken,
          ctx.workspaceId,
          {
            requestId,
            idempotencyKey,
            ...(reason !== undefined ? { reason } : {}),
          },
          opts,
        ),
      );
    }
    case "admin_cancel": {
      if (!ctx.canManageWorkspace) {
        return jsonError(
          403,
          "FORBIDDEN",
          "Workspace owner or admin access is required.",
        );
      }
      const reason = typeof body.reason === "string" ? body.reason : undefined;
      return relayApiResult(
        await adminCancelRequest(
          ctx.accessToken,
          ctx.workspaceId,
          {
            requestId,
            idempotencyKey,
            ...(reason !== undefined ? { reason } : {}),
          },
          opts,
        ),
      );
    }
    default:
      return jsonError(400, "INVALID_INPUT", "unsupported request action");
  }
}
