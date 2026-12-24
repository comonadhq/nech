import { NextResponse, type NextRequest } from "next/server";
import { redeemWorkspaceInvite } from "../../../../lib/api-client";
import {
  buildClearPendingInviteCookieOptions,
  computePendingInviteFingerprint,
  INVITE_RESPONSE_HEADERS,
  PENDING_INVITE_COOKIE_NAME,
} from "../../../../lib/invite-cookie";
import {
  jsonError,
  readJsonBody,
  requireSameOrigin,
} from "../../../../lib/route-helpers";
import { isRecord } from "../../../../lib/shared";
import { getAccessToken } from "../../../../lib/supabase-server";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const originDenied = requireSameOrigin(request, INVITE_RESPONSE_HEADERS);
  if (originDenied !== null) return originDenied;

  const session = await getAccessToken();
  if (!session.authenticated) {
    if (session.reason === "auth_unavailable") {
      return jsonError(
        503,
        "STORAGE_UNAVAILABLE",
        "authentication service temporarily unavailable",
        INVITE_RESPONSE_HEADERS,
      );
    }
    return jsonError(
      401,
      "UNAUTHENTICATED",
      "authentication required",
      INVITE_RESPONSE_HEADERS,
    );
  }

  const parsed = await readJsonBody(request, INVITE_RESPONSE_HEADERS);
  if (!parsed.ok) return parsed.response;

  const body = isRecord(parsed.body) ? parsed.body : {};
  const bodyToken =
    typeof body.token === "string" && body.token.trim() !== ""
      ? body.token.trim()
      : undefined;
  const cookieToken = request.cookies
    .get(PENDING_INVITE_COOKIE_NAME)
    ?.value.trim();
  const rawToken =
    bodyToken ??
    (cookieToken !== undefined && cookieToken !== "" ? cookieToken : undefined);

  if (rawToken === undefined) {
    return jsonError(
      404,
      "INVITE_UNAVAILABLE",
      "This browser no longer has the invite of this page, so Nech joined nothing. Open the invite link again.",
      INVITE_RESPONSE_HEADERS,
    );
  }

  if (bodyToken === undefined && body.pendingFingerprint === undefined) {
    return jsonError(
      428,
      "INVALID_INPUT",
      "Nech changed after you opened this page, so it joined nothing. Load the page again, and then select Join workspace.",
      INVITE_RESPONSE_HEADERS,
    );
  }

  if (
    bodyToken === undefined &&
    body.pendingFingerprint !== computePendingInviteFingerprint(rawToken)
  ) {
    return NextResponse.json(
      {
        error: {
          code: "INVITE_REPLACED",
          message:
            "A different tab opened a second invite, so Nech joined nothing. Load the page again to see that invite.",
        },
      },
      { status: 409, headers: INVITE_RESPONSE_HEADERS },
    );
  }

  const displayName =
    typeof body.displayName === "string" && body.displayName.trim() !== ""
      ? body.displayName.trim()
      : undefined;

  const redeemed = await redeemWorkspaceInvite(
    session.accessToken,
    {
      token: rawToken,
      ...(displayName !== undefined ? { displayName } : {}),
    },
    { signal: request.signal },
  );

  const response = redeemed.ok
    ? NextResponse.json(redeemed.data, {
        status: redeemed.status,
        headers: INVITE_RESPONSE_HEADERS,
      })
    : NextResponse.json(
        { error: { code: redeemed.code, message: redeemed.message } },
        { status: redeemed.status, headers: INVITE_RESPONSE_HEADERS },
      );

  const isInviteFinished =
    redeemed.ok ||
    redeemed.status === 404 ||
    redeemed.status === 409 ||
    redeemed.status === 403;
  if (isInviteFinished && cookieToken === rawToken) {
    response.cookies.set(
      PENDING_INVITE_COOKIE_NAME,
      "",
      buildClearPendingInviteCookieOptions(),
    );
  }
  return response;
}
