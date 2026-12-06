import { NextResponse, type NextRequest } from "next/server";
import {
  buildPendingInviteCookieOptions,
  INVITE_RESPONSE_HEADERS,
  PENDING_INVITE_COOKIE_NAME,
} from "../../../../lib/invite-cookie";
import {
  jsonError,
  readJsonBody,
  requireSameOrigin,
} from "../../../../lib/route-helpers";
import { isRecord } from "../../../../lib/shared";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const originDenied = requireSameOrigin(request, INVITE_RESPONSE_HEADERS);
  if (originDenied !== null) return originDenied;

  const parsed = await readJsonBody(request, INVITE_RESPONSE_HEADERS);
  if (!parsed.ok) return parsed.response;

  const body = parsed.body;
  if (
    !isRecord(body) ||
    typeof body.token !== "string" ||
    body.token.trim().length === 0 ||
    body.token.trim().length > 256
  ) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "invite token is required",
      INVITE_RESPONSE_HEADERS,
    );
  }

  const mode = body.mode === "signup" ? "signup" : "signin";
  const nextUrl =
    mode === "signup"
      ? "/login?next=%2Finvite%2Fcontinue&mode=signup"
      : "/login?next=%2Finvite%2Fcontinue";

  const response = NextResponse.json(
    { ok: true, redirectTo: nextUrl },
    { status: 200, headers: INVITE_RESPONSE_HEADERS },
  );
  response.cookies.set(
    PENDING_INVITE_COOKIE_NAME,
    body.token.trim(),
    buildPendingInviteCookieOptions(),
  );
  return response;
}
