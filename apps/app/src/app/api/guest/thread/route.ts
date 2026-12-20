import type { NextRequest, NextResponse } from "next/server";
import { listThreadMessages } from "../../../../lib/api-client";
import { CONNECT_RESPONSE_HEADERS } from "../../../../lib/connect-route";
import {
  relayGuestApiResult,
  resolveGuestSessionFromRequest,
} from "../../../../lib/guest-bff-helpers";
import { UUID_PATTERN } from "../../../../lib/return-url";
import {
  jsonError,
  requireUniqueQueryParams,
} from "../../../../lib/route-helpers";

const POSITIVE_SEQUENCE_PATTERN = /^\d{1,20}$/;

export async function GET(request: NextRequest): Promise<NextResponse> {
  const dup = requireUniqueQueryParams(request, CONNECT_RESPONSE_HEADERS);
  if (dup !== null) return dup;

  const ctx = resolveGuestSessionFromRequest(request, {
    enforceTabContactHeader: true,
  });
  if (!ctx.ok) return ctx.response;

  const sp = request.nextUrl.searchParams;
  const requestedRootId = sp.get("threadRootMessageId");
  let threadRootMessageId: string;
  if (ctx.session.historyMode === "thread_only") {
    if (ctx.session.pinnedThreadRootId === null) {
      return jsonError(
        403,
        "FORBIDDEN",
        "Pinned thread is unavailable.",
        CONNECT_RESPONSE_HEADERS,
      );
    }
    if (
      requestedRootId !== null &&
      requestedRootId !== ctx.session.pinnedThreadRootId
    ) {
      return jsonError(
        403,
        "FORBIDDEN",
        "Guest session is restricted strictly to the pinned thread.",
        CONNECT_RESPONSE_HEADERS,
      );
    }
    threadRootMessageId = ctx.session.pinnedThreadRootId;
  } else {
    if (requestedRootId === null || !UUID_PATTERN.test(requestedRootId)) {
      return jsonError(
        400,
        "INVALID_INPUT",
        "Valid threadRootMessageId is required.",
        CONNECT_RESPONSE_HEADERS,
      );
    }
    threadRootMessageId = requestedRootId;
  }

  const afterSequence = sp.get("afterSequence") ?? undefined;
  if (
    afterSequence !== undefined &&
    !POSITIVE_SEQUENCE_PATTERN.test(afterSequence)
  ) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "Invalid afterSequence.",
      CONNECT_RESPONSE_HEADERS,
    );
  }
  const rawLimit = sp.get("limit") ?? undefined;
  if (rawLimit !== undefined && !/^[1-9]\d{0,2}$/.test(rawLimit)) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "Invalid limit.",
      CONNECT_RESPONSE_HEADERS,
    );
  }
  const limit = rawLimit !== undefined ? Number.parseInt(rawLimit, 10) : 100;
  if (limit < 1 || limit > 100) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "Limit must be between 1 and 100.",
      CONNECT_RESPONSE_HEADERS,
    );
  }

  return relayGuestApiResult(
    await listThreadMessages(
      ctx.call.accessToken,
      ctx.call.workspaceId,
      {
        conversationId: ctx.session.conversationId,
        threadRootMessageId,
        limit,
        ...(afterSequence !== undefined ? { afterSequence } : {}),
      },
      { signal: request.signal },
    ),
  );
}
