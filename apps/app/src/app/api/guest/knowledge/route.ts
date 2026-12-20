import type { NextRequest, NextResponse } from "next/server";
import {
  readWorkspaceData,
  writeWorkspaceData,
} from "../../../../lib/api-client";
import { CONNECT_RESPONSE_HEADERS } from "../../../../lib/connect-route";
import {
  relayGuestApiResult,
  resolveGuestIdempotencyKey,
  resolveGuestSessionFromRequest,
} from "../../../../lib/guest-bff-helpers";
import {
  parseAnswerKnowledgeResponse,
  parseAskKnowledgeInput,
  parseAskKnowledgeResponse,
  parseGetKnowledgeRequestResponse,
  parseKnowledgeActionBody,
  parseListKnowledgeRequestsResponse,
} from "../../../../lib/m5-client-model";
import { UUID_PATTERN } from "../../../../lib/return-url";
import {
  jsonError,
  readJsonBody,
  requireUniqueQueryParams,
} from "../../../../lib/route-helpers";
import { isRecord } from "../../../../lib/shared";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const dup = requireUniqueQueryParams(request, CONNECT_RESPONSE_HEADERS);
  if (dup !== null) return dup;

  const ctx = resolveGuestSessionFromRequest(request, {
    enforceTabContactHeader: true,
  });
  if (!ctx.ok) return ctx.response;

  const sp = request.nextUrl.searchParams;
  const knowledgeRequestId = sp.get("knowledgeRequestId") ?? undefined;
  if (knowledgeRequestId !== undefined) {
    if (!UUID_PATTERN.test(knowledgeRequestId)) {
      return jsonError(
        400,
        "INVALID_INPUT",
        "Invalid knowledgeRequestId.",
        CONNECT_RESPONSE_HEADERS,
      );
    }
    return relayGuestApiResult(
      await readWorkspaceData(
        ctx.call,
        request.signal,
        "/v1/knowledge/requests/detail",
        new URLSearchParams({ knowledgeRequestId }),
        parseGetKnowledgeRequestResponse,
      ),
    );
  }

  const query = new URLSearchParams({
    conversationId: ctx.session.conversationId,
  });
  const status = sp.get("status");
  if (status !== null) {
    if (
      status !== "open" &&
      status !== "responded" &&
      status !== "expired" &&
      status !== "cancelled" &&
      status !== "terminal"
    ) {
      return jsonError(
        400,
        "INVALID_INPUT",
        "Invalid knowledge request status.",
        CONNECT_RESPONSE_HEADERS,
      );
    }
    query.set("status", status);
  }
  const rawLimit = sp.get("limit");
  if (rawLimit !== null) {
    if (!/^[1-9]\d{0,2}$/.test(rawLimit)) {
      return jsonError(
        400,
        "INVALID_INPUT",
        "Invalid limit.",
        CONNECT_RESPONSE_HEADERS,
      );
    }
    query.set("limit", rawLimit);
  }

  return relayGuestApiResult(
    await readWorkspaceData(
      ctx.call,
      request.signal,
      "/v1/knowledge/requests",
      query,
      parseListKnowledgeRequestsResponse,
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

  const action = parsedBody.body.action;
  if (action === "ask") {
    if (ctx.session.historyMode === "thread_only") {
      return jsonError(
        403,
        "FORBIDDEN",
        "Cannot create new knowledge requests in a pinned-thread guest session.",
        CONNECT_RESPONSE_HEADERS,
      );
    }
    const keyResult = resolveGuestIdempotencyKey(
      parsedBody.body.idempotencyKey,
    );
    if (!keyResult.ok) return keyResult.response;
    const askCandidate: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(parsedBody.body)) {
      if (key === "action") continue;
      askCandidate[key] = value;
    }
    const askInput = parseAskKnowledgeInput({
      ...askCandidate,
      conversationId: ctx.session.conversationId,
      idempotencyKey: keyResult.value,
    });
    if (askInput === undefined) {
      return jsonError(
        400,
        "INVALID_INPUT",
        "Invalid knowledge request payload.",
        CONNECT_RESPONSE_HEADERS,
      );
    }
    return relayGuestApiResult(
      await writeWorkspaceData(
        ctx.call,
        request.signal,
        "/v1/knowledge/requests",
        askInput,
        parseAskKnowledgeResponse,
      ),
    );
  }

  if (action === "answer") {
    const knowledgeRequestId = parsedBody.body.knowledgeRequestId;
    if (
      typeof knowledgeRequestId !== "string" ||
      !UUID_PATTERN.test(knowledgeRequestId)
    ) {
      return jsonError(
        400,
        "INVALID_INPUT",
        "Invalid knowledgeRequestId.",
        CONNECT_RESPONSE_HEADERS,
      );
    }
    const keyResult = resolveGuestIdempotencyKey(
      parsedBody.body.idempotencyKey,
    );
    if (!keyResult.ok) return keyResult.response;
    const candidate: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(parsedBody.body)) {
      if (key === "knowledgeRequestId") continue;
      candidate[key] = value;
    }
    candidate.idempotencyKey = keyResult.value;
    const answerAction = parseKnowledgeActionBody(candidate);
    if (answerAction === undefined || answerAction.action !== "answer") {
      return jsonError(
        400,
        "INVALID_INPUT",
        "Invalid knowledge answer payload.",
        CONNECT_RESPONSE_HEADERS,
      );
    }
    const { action: _ignored, ...rest } = answerAction;
    return relayGuestApiResult(
      await writeWorkspaceData(
        ctx.call,
        request.signal,
        "/v1/knowledge/requests/answer",
        {
          knowledgeRequestId,
          ...rest,
        },
        parseAnswerKnowledgeResponse,
      ),
    );
  }

  return jsonError(
    400,
    "INVALID_INPUT",
    "Unsupported knowledge action.",
    CONNECT_RESPONSE_HEADERS,
  );
}
