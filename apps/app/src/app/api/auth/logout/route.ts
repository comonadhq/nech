import { NextResponse, type NextRequest } from "next/server";
import {
  buildClearPendingInviteCookieOptions,
  PENDING_INVITE_COOKIE_NAME,
} from "../../../../lib/invite-cookie";
import {
  buildClearPendingOAuthCookieOptions,
  getPendingOAuthCookieName,
} from "../../../../lib/oauth-cookie";
import {
  assertSameOriginMutation,
  getCanonicalWebOrigin,
  NO_STORE_HEADERS,
} from "../../../../lib/origin";
import {
  hardenSessionCookieOptions,
  isRetryableAuthError,
  mergeCookies,
  type CookieToSet,
} from "../../../../lib/shared";
import {
  applyCookiesToResponse,
  createSupabaseRouteClient,
} from "../../../../lib/supabase-server";
import {
  textCookieOptions,
  textKeyCookieName,
  textSignOutCookieName,
} from "../../../../lib/text-key";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const originCheck = assertSameOriginMutation(request);
  if (!originCheck.ok) {
    return NextResponse.json(
      { error: { code: "FORBIDDEN", message: originCheck.message } },
      { status: originCheck.status, headers: NO_STORE_HEADERS },
    );
  }

  const pendingCookies: CookieToSet[] = [];
  const supabase = createSupabaseRouteClient(request, (cookiesToSet) => {
    mergeCookies(pendingCookies, cookiesToSet);
  });

  let revocationFailed = false;
  try {
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error !== null && isRetryableAuthError(error)) {
      revocationFailed = true;
    }
  } catch {
    revocationFailed = true;
  }

  const clearedNames = new Set(pendingCookies.map((cookie) => cookie.name));
  const response = revocationFailed
    ? NextResponse.json(
        {
          error: {
            code: "STORAGE_UNAVAILABLE",
            message: "Authentication service is temporarily unavailable.",
          },
        },
        { status: 503, headers: NO_STORE_HEADERS },
      )
    : NextResponse.json(
        { ok: true },
        { status: 200, headers: NO_STORE_HEADERS },
      );

  const canonicalOrigin = getCanonicalWebOrigin();
  applyCookiesToResponse(response, pendingCookies);
  for (const cookie of request.cookies.getAll()) {
    if (cookie.name.startsWith("sb-") && !clearedNames.has(cookie.name)) {
      response.cookies.set(
        cookie.name,
        "",
        hardenSessionCookieOptions({ path: "/", maxAge: 0 }, canonicalOrigin),
      );
    }
  }
  response.cookies.set(
    PENDING_INVITE_COOKIE_NAME,
    "",
    buildClearPendingInviteCookieOptions(canonicalOrigin),
  );
  response.cookies.set(
    getPendingOAuthCookieName(canonicalOrigin),
    "",
    buildClearPendingOAuthCookieOptions(canonicalOrigin),
  );
  response.cookies.set(
    textKeyCookieName(canonicalOrigin),
    "",
    textCookieOptions(0, canonicalOrigin),
  );
  response.cookies.set(
    textSignOutCookieName(canonicalOrigin),
    String(Date.now()),
    textCookieOptions(undefined, canonicalOrigin),
  );
  return response;
}
