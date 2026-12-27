import { NextResponse, type NextRequest } from "next/server";
import {
  leaveContact,
  relayConnectResult,
} from "../../../../../lib/api-client";
import { CONNECT_RESPONSE_HEADERS } from "../../../../../lib/connect-route";
import {
  clearGuestSessionCookieOnResponse,
  guestJsonError,
  resolveGuestSessionFromRequest,
} from "../../../../../lib/guest-bff-helpers";
import { isRecord } from "../../../../../lib/shared";

const isOver = (body: unknown): boolean =>
  isRecord(body) && (body.status === "left" || body.status === "ended");

export async function POST(request: NextRequest): Promise<Response> {
  const ctx = resolveGuestSessionFromRequest(request, {
    requireMutationOrigin: true,
    enforceTabContactHeader: true,
  });
  if (!ctx.ok) return ctx.response;
  const result = await leaveContact(ctx.session.token, {
    headers: request.headers,
  });
  if (result.status !== 401) {
    if (result.status !== 200) return relayConnectResult(result);
    if (!isOver(result.body))
      return guestJsonError(
        502,
        "MALFORMED_RESPONSE",
        "Nech could not end the access.",
      );
  }
  return clearGuestSessionCookieOnResponse(
    NextResponse.json(
      { ok: true },
      { status: 200, headers: CONNECT_RESPONSE_HEADERS },
    ),
  );
}
