import type { NextRequest, NextResponse } from "next/server";
import { readWorkspaceData, sendMessage } from "../../../../lib/api-client";
import { CONNECT_RESPONSE_HEADERS } from "../../../../lib/connect-route";
import {
  relayGuestApiResult,
  resolveGuestIdempotencyKey,
  resolveGuestSessionFromRequest,
} from "../../../../lib/guest-bff-helpers";
import { parseListMessagesResponse } from "../../../../lib/m5-client-model";
import { toTextBlocks } from "../../../../lib/pending-send";
import { UUID_PATTERN } from "../../../../lib/return-url";
import {
  jsonError,
  readJsonBody,
  requireUniqueQueryParams,
} from "../../../../lib/route-helpers";
import { isRecord } from "../../../../lib/shared";

const MAX_GUEST_MESSAGE_LENGTH = 16_000;
const POSITIVE_SEQUENCE_PATTERN = /^\d{1,20}$/;

export async function GET(request: NextRequest): Promise<NextResponse> {
  const dup = requireUniqueQueryParams(request, CONNECT_RESPONSE_HEADERS);
  if (dup !== null) return dup;

  const ctx = resolveGuestSessionFromRequest(request, {
    enforceTabContactHeader: true,
  });
  if (!ctx.ok) return ctx.response;

  const sp = request.nextUrl.searchParams;
  const beforeSequence = sp.get("beforeSequence") ?? undefined;
  if (
    beforeSequence !== undefined &&
    !POSITIVE_SEQUENCE_PATTERN.test(beforeSequence)
  ) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "Invalid beforeSequence.",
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
  const limit = rawLimit !== undefined ? Number.parseInt(rawLimit, 10) : 50;
  if (limit < 1 || limit > 100) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "Limit must be between 1 and 100.",
      CONNECT_RESPONSE_HEADERS,
    );
  }

  const query = new URLSearchParams({
    conversationId: ctx.session.conversationId,
    limit: String(limit),
  });
  if (beforeSequence !== undefined) {
    query.set("beforeSequence", beforeSequence);
  }

  return relayGuestApiResult(
    await readWorkspaceData(
      ctx.call,
      request.signal,
      "/v1/messages",
      query,
      parseListMessagesResponse,
    ),
  );
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const ctx = resolveGuestSessionFromRequest(request, {
    requireMutationOrigin: true,
    enforceTabContactHeader: true,
  });
  if (!ctx.ok) return ctx.response;

  const parsedBody = await readJsonBody(request, CONNECT_RESPONSE_HEADERS);
  if (!parsedBody.ok) return parsedBody.response;
  if (!isRecord(parsedBody.body)) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "Expected a JSON object.",
      CONNECT_RESPONSE_HEADERS,
    );
  }

  const rawText = parsedBody.body.text;
  if (
    typeof rawText !== "string" ||
    [...rawText].length > MAX_GUEST_MESSAGE_LENGTH
  ) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "Message text can have 16,000 characters at most.",
      CONNECT_RESPONSE_HEADERS,
    );
  }

  const rawThreadRoot = parsedBody.body.threadRootMessageId;
  if (
    rawThreadRoot !== undefined &&
    rawThreadRoot !== null &&
    (typeof rawThreadRoot !== "string" || !UUID_PATTERN.test(rawThreadRoot))
  ) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "Invalid threadRootMessageId.",
      CONNECT_RESPONSE_HEADERS,
    );
  }

  let effectiveThreadRootId =
    typeof rawThreadRoot === "string" ? rawThreadRoot : undefined;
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
      effectiveThreadRootId !== undefined &&
      effectiveThreadRootId !== ctx.session.pinnedThreadRootId
    ) {
      return jsonError(
        403,
        "FORBIDDEN",
        "Guest session is restricted strictly to the pinned thread.",
        CONNECT_RESPONSE_HEADERS,
      );
    }
    effectiveThreadRootId = ctx.session.pinnedThreadRootId;
  }

  const rawArtefactVersionIds = parsedBody.body.artefactVersionIds;
  let artefactVersionIds: readonly string[] | undefined;
  if (rawArtefactVersionIds !== undefined) {
    if (
      !Array.isArray(rawArtefactVersionIds) ||
      rawArtefactVersionIds.length > 10 ||
      !rawArtefactVersionIds.every(
        (item): item is string =>
          typeof item === "string" && UUID_PATTERN.test(item),
      )
    ) {
      return jsonError(
        400,
        "INVALID_INPUT",
        "Invalid artefactVersionIds.",
        CONNECT_RESPONSE_HEADERS,
      );
    }
    if (rawArtefactVersionIds.length > 0) {
      artefactVersionIds = rawArtefactVersionIds;
    }
  }
  const blocks = toTextBlocks(rawText.trim());
  if (blocks.length === 0 && artefactVersionIds === undefined) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "Write a text or add a file first.",
      CONNECT_RESPONSE_HEADERS,
    );
  }

  const keyResult = resolveGuestIdempotencyKey(parsedBody.body.idempotencyKey);
  if (!keyResult.ok) return keyResult.response;
  const idempotencyKey = keyResult.value;

  return relayGuestApiResult(
    await sendMessage(
      ctx.call.accessToken,
      ctx.call.workspaceId,
      {
        conversationId: ctx.session.conversationId,
        idempotencyKey,
        blocks,
        ...(effectiveThreadRootId !== undefined
          ? { threadRootMessageId: effectiveThreadRootId }
          : {}),
        ...(artefactVersionIds !== undefined ? { artefactVersionIds } : {}),
      },
      { signal: request.signal },
    ),
  );
}
