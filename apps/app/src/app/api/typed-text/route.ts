import { NextResponse, type NextRequest } from "next/server";
import {
  assertSameOriginMutation,
  NO_STORE_HEADERS,
} from "../../../lib/origin";
import { getAccessToken } from "../../../lib/supabase-server";
import {
  readSessionId,
  renewTextKey,
  textCookieOptions,
  textKeyCookieName,
  textSignOutCookieName,
} from "../../../lib/text-key";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const originCheck = assertSameOriginMutation(request);
  if (!originCheck.ok)
    return NextResponse.json(
      { error: { code: "FORBIDDEN", message: originCheck.message } },
      { status: originCheck.status, headers: NO_STORE_HEADERS },
    );
  const session = await getAccessToken();
  if (!session.authenticated)
    return session.reason === "auth_unavailable"
      ? NextResponse.json(
          {
            error: {
              code: "STORAGE_UNAVAILABLE",
              message: "authentication service temporarily unavailable",
            },
          },
          { status: 503, headers: NO_STORE_HEADERS },
        )
      : NextResponse.json(
          {
            error: {
              code: "UNAUTHENTICATED",
              message: "authentication required",
            },
          },
          { status: 401, headers: NO_STORE_HEADERS },
        );
  const made = renewTextKey({
    cookie: request.cookies.get(textKeyCookieName())?.value,
    signedOut: request.cookies.get(textSignOutCookieName())?.value,
    personId: session.userId,
    sessionId: readSessionId(session.accessToken),
    nowMs: Date.now(),
  });
  const response = NextResponse.json(
    { key: made?.key ?? null },
    { headers: NO_STORE_HEADERS },
  );
  if (made !== null)
    response.cookies.set(textKeyCookieName(), made.cookie, textCookieOptions());
  return response;
}
