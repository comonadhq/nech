import { NextResponse, type NextRequest } from "next/server";
import { CONNECT_RESPONSE_HEADERS } from "../../../../lib/connect-route";
import { getApiBaseUrl } from "../../../../lib/env";
import {
  clearGuestSessionCookieOnResponse,
  guestJsonError,
  resolveGuestSessionFromRequest,
} from "../../../../lib/guest-bff-helpers";
import { shouldPurgeGuestCookieForApiError } from "../../../../lib/guest-session-model";
import { requireUniqueQueryParams } from "../../../../lib/route-helpers";
import { isRecord } from "../../../../lib/shared";

export const dynamic = "force-dynamic";

function extractApiError(raw: unknown): {
  readonly code: string;
  readonly message: string;
} {
  if (
    isRecord(raw) &&
    isRecord(raw.error) &&
    typeof raw.error.code === "string" &&
    typeof raw.error.message === "string"
  ) {
    return { code: raw.error.code, message: raw.error.message };
  }
  return {
    code: "STREAM_UNAVAILABLE",
    message: "Unable to open guest event stream.",
  };
}

export async function GET(request: NextRequest): Promise<Response> {
  const dup = requireUniqueQueryParams(request, CONNECT_RESPONSE_HEADERS);
  if (dup !== null) return dup;

  const ctx = resolveGuestSessionFromRequest(request, {
    enforceTabContactHeader: true,
  });
  if (!ctx.ok) return ctx.response;

  const upstreamUrl = new URL("/v1/realtime/events", getApiBaseUrl());
  upstreamUrl.searchParams.set("conversationId", ctx.session.conversationId);
  const afterId =
    request.nextUrl.searchParams.get("afterId") ??
    request.headers.get("last-event-id");
  if (afterId !== null && /^\d{1,20}$/.test(afterId.trim())) {
    upstreamUrl.searchParams.set("afterId", afterId.trim());
  }

  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl.href, {
      method: "GET",
      cache: "no-store",
      redirect: "manual",
      headers: {
        accept: "text/event-stream",
        authorization: `Bearer ${ctx.call.accessToken}`,
        "x-nech-workspace-id": ctx.call.workspaceId,
      },
      signal: request.signal,
    });
  } catch {
    return guestJsonError(
      503,
      "STREAM_UNAVAILABLE",
      "Realtime event stream is temporarily unavailable.",
    );
  }

  if (upstream.status !== 200 || upstream.body === null) {
    let raw: unknown = null;
    try {
      raw = await upstream.json();
    } catch {
      raw = null;
    }
    const err = extractApiError(raw);
    const retryAfter = upstream.headers.get("Retry-After");
    const response = guestJsonError(
      upstream.status || 502,
      err.code,
      err.message,
      retryAfter !== null ? { "Retry-After": retryAfter } : undefined,
    );
    if (shouldPurgeGuestCookieForApiError(upstream.status, err.code)) {
      clearGuestSessionCookieOnResponse(response);
    }
    return response;
  }

  const upstreamReader = upstream.body.getReader();
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const chunk = await upstreamReader.read();
        if (chunk.done) {
          controller.close();
          return;
        }
        controller.enqueue(chunk.value);
      } catch {
        controller.close();
      }
    },
    cancel() {
      void upstreamReader.cancel().catch(() => undefined);
    },
  });

  return new NextResponse(stream, {
    status: 200,
    headers: {
      ...CONNECT_RESPONSE_HEADERS,
      "Content-Type": "text/event-stream; charset=utf-8",
      "X-Accel-Buffering": "no",
    },
  });
}
