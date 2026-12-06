import { NextResponse, type NextRequest } from "next/server";
import {
  assertSameOriginMutation,
  NO_STORE_HEADERS,
} from "../../../../lib/origin";
import { sanitizeReturnUrl } from "../../../../lib/return-url";
import {
  isRecord,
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

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: { code: "INVALID_INPUT", message: "invalid JSON body" } },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  if (
    !isRecord(body) ||
    typeof body.email !== "string" ||
    typeof body.password !== "string"
  ) {
    return NextResponse.json(
      {
        error: {
          code: "INVALID_INPUT",
          message: "email and password are required",
        },
      },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const email = body.email.trim();
  const password = body.password;
  if (email === "" || password.length < 8) {
    return NextResponse.json(
      {
        error: {
          code: "INVALID_INPUT",
          message:
            "Provide a valid email and a password with at least 8 characters.",
        },
      },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const rawNext = typeof body.next === "string" ? body.next : undefined;
  const redirectTo = sanitizeReturnUrl(rawNext);
  const pendingCookies: CookieToSet[] = [];
  const supabase = createSupabaseRouteClient(request, (cookiesToSet) => {
    mergeCookies(pendingCookies, cookiesToSet);
  });

  try {
    const { data, error } = await supabase.auth.signUp({ email, password });
    if (error !== null && isRetryableAuthError(error)) {
      return NextResponse.json(
        {
          error: {
            code: "STORAGE_UNAVAILABLE",
            message: "Authentication service is temporarily unavailable.",
          },
        },
        { status: 503, headers: NO_STORE_HEADERS },
      );
    }
    if (error !== null || data.user === null) {
      return NextResponse.json(
        {
          error: {
            code: "INVALID_INPUT",
            message: "Unable to create account with those credentials.",
          },
        },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    const response = NextResponse.json(
      { ok: true, redirectTo },
      { status: 201, headers: NO_STORE_HEADERS },
    );
    applyCookiesToResponse(response, pendingCookies);
    return response;
  } catch {
    return NextResponse.json(
      {
        error: {
          code: "STORAGE_UNAVAILABLE",
          message: "Authentication service is temporarily unavailable.",
        },
      },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }
}
