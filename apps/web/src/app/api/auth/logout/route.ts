import { NextResponse, type NextRequest } from "next/server";
import {
  assertSameOriginMutation,
  NO_STORE_HEADERS,
} from "../../../../lib/origin";
import {
  applyCookiesToResponse,
  createSupabaseRouteClient,
  type CookieToSet,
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
    pendingCookies.length = 0;
    pendingCookies.push(...cookiesToSet);
  });

  try {
    await supabase.auth.signOut();
  } catch {
    void 0;
  }

  const response = NextResponse.json(
    { ok: true },
    { status: 200, headers: NO_STORE_HEADERS },
  );
  applyCookiesToResponse(response, pendingCookies);
  for (const cookie of request.cookies.getAll()) {
    if (cookie.name.startsWith("sb-")) {
      response.cookies.set(cookie.name, "", {
        path: "/",
        maxAge: 0,
      });
    }
  }
  return response;
}
