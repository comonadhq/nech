import { NextResponse, type NextRequest } from "next/server";
import { getCanonicalWebOrigin, NO_STORE_HEADERS } from "./lib/origin";
import { sanitizeReturnUrl } from "./lib/return-url";
import {
  applyCookiesToResponse,
  createSupabaseRouteClient,
  isRetryableAuthError,
  mergeCookies,
  type CookieToSet,
} from "./lib/supabase-server";

function isProtectedPagePath(pathname: string): boolean {
  return (
    pathname === "/onboarding" ||
    pathname.startsWith("/onboarding/") ||
    pathname === "/w" ||
    pathname.startsWith("/w/")
  );
}

function isProtectedApiPath(pathname: string): boolean {
  return pathname.startsWith("/api/workspaces/");
}

function buildLoginRedirect(
  pathname: string,
  search: string,
  errorCode?: string,
): NextResponse {
  const loginUrl = new URL("/login", getCanonicalWebOrigin());
  if (isProtectedPagePath(pathname)) {
    const safeNext = sanitizeReturnUrl(`${pathname}${search}`);
    loginUrl.searchParams.set("next", safeNext);
  }
  if (errorCode !== undefined) {
    loginUrl.searchParams.set("error", errorCode);
  }
  const response = NextResponse.redirect(loginUrl, 307);
  for (const [key, value] of Object.entries(NO_STORE_HEADERS)) {
    response.headers.set(key, value);
  }
  return response;
}

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { pathname, search } = request.nextUrl;
  const protectedPage = isProtectedPagePath(pathname);
  const protectedApi = isProtectedApiPath(pathname);
  const pendingCookies: CookieToSet[] = [];

  const supabase = createSupabaseRouteClient(request, (cookiesToSet) => {
    for (const cookie of cookiesToSet) {
      request.cookies.set(cookie.name, cookie.value);
    }
    mergeCookies(pendingCookies, cookiesToSet);
  });

  let authenticatedUserId: string | null = null;
  let authUnavailable = false;

  try {
    const { data, error } = await supabase.auth.getUser();
    if (error !== null) {
      if (isRetryableAuthError(error)) {
        authUnavailable = true;
      }
    } else if (data.user !== null) {
      authenticatedUserId = data.user.id;
    }
  } catch {
    authUnavailable = true;
  }

  if (protectedApi) {
    if (authUnavailable) {
      return NextResponse.json(
        {
          error: {
            code: "STORAGE_UNAVAILABLE",
            message: "authentication service temporarily unavailable",
          },
        },
        { status: 503, headers: NO_STORE_HEADERS },
      );
    }
    if (authenticatedUserId === null) {
      const response = NextResponse.json(
        {
          error: {
            code: "UNAUTHENTICATED",
            message: "authentication required",
          },
        },
        { status: 401, headers: NO_STORE_HEADERS },
      );
      applyCookiesToResponse(response, pendingCookies);
      return response;
    }
    const response = NextResponse.next({ request });
    for (const [key, value] of Object.entries(NO_STORE_HEADERS)) {
      response.headers.set(key, value);
    }
    applyCookiesToResponse(response, pendingCookies);
    return response;
  }

  if (protectedPage) {
    if (authUnavailable) {
      return buildLoginRedirect(pathname, search, "auth_unavailable");
    }
    if (authenticatedUserId === null) {
      const response = buildLoginRedirect(pathname, search);
      applyCookiesToResponse(response, pendingCookies);
      return response;
    }
    const response = NextResponse.next({ request });
    for (const [key, value] of Object.entries(NO_STORE_HEADERS)) {
      response.headers.set(key, value);
    }
    applyCookiesToResponse(response, pendingCookies);
    return response;
  }

  if (pathname === "/") {
    if (authUnavailable) {
      return buildLoginRedirect(pathname, search, "auth_unavailable");
    }
    const destination =
      authenticatedUserId !== null
        ? new URL("/onboarding", getCanonicalWebOrigin())
        : new URL("/login", getCanonicalWebOrigin());
    const response = NextResponse.redirect(destination, 307);
    for (const [key, value] of Object.entries(NO_STORE_HEADERS)) {
      response.headers.set(key, value);
    }
    applyCookiesToResponse(response, pendingCookies);
    return response;
  }

  const response = NextResponse.next({ request });
  for (const [key, value] of Object.entries(NO_STORE_HEADERS)) {
    response.headers.set(key, value);
  }
  applyCookiesToResponse(response, pendingCookies);
  return response;
}

export const config = {
  matcher: [
    "/",
    "/login",
    "/onboarding",
    "/onboarding/:path*",
    "/w",
    "/w/:path*",
    "/api/workspaces/:path*",
  ],
};
