import { NextResponse, type NextRequest } from "next/server";
import {
  assertSameOriginMutation,
  NO_STORE_HEADERS,
} from "../../../../lib/origin";
import {
  isRetryableAuthError,
  mergeCookies,
  type CookieToSet,
} from "../../../../lib/shared";
import {
  applyCookiesToResponse,
  createSupabaseRouteClient,
} from "../../../../lib/supabase-server";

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
    const { error } = await supabase.auth.signOut();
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

  applyCookiesToResponse(response, pendingCookies);
  for (const cookie of request.cookies.getAll()) {
    if (cookie.name.startsWith("sb-") && !clearedNames.has(cookie.name)) {
      response.cookies.set(cookie.name, "", {
        path: "/",
        maxAge: 0,
        httpOnly: true,
        sameSite: "lax",
        secure: request.nextUrl.protocol === "https:",
      });
    }
  }
  return response;
}
