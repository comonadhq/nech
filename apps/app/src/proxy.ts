import {
  classifyConnectRequest,
  CONNECT_PLACEHOLDER,
  CONNECT_RESPONSE_HEADERS,
  CONNECT_TOKEN_HEADER,
  connectHeadersFor,
  GUIDE_CONTENT_TYPE,
  INVITATION_UNAVAILABLE,
} from "./lib/connect-route";
import { CONNECT_UNAVAILABLE_TEXT } from "@nech/contracts";
import { NextResponse, type NextRequest } from "next/server";
import {
  buildClearPendingOAuthCookieOptions,
  decodePendingOAuthCookie,
  getPendingOAuthCookieName,
} from "./lib/oauth-cookie";
import { getCanonicalWebOrigin, NO_STORE_HEADERS } from "./lib/origin";
import { findPageToReopen } from "./lib/page-form";
import { isPicturePath } from "./lib/picture-route";
import { sanitizeReturnUrl } from "./lib/return-url";
import { PROXY_TIME_HEADER, proxyTimeSince } from "./lib/server-timing";
import {
  applyCookiesToResponse,
  createSupabaseRouteClient,
  isRetryableAuthError,
  mergeCookies,
  type CookieToSet,
} from "./lib/supabase-server";
import {
  readSessionId,
  renewTextKey,
  textCookieOptions,
  textKeyCookieName,
  textSignOutCookieName,
} from "./lib/text-key";
import {
  checkTabPerson,
  EXPECTED_PERSON_ID_HEADER,
  SESSION_REPLACED_CODE,
} from "./lib/tab-person";

const CONNECT_PAGE_PATH = "/connect/" + CONNECT_PLACEHOLDER;

const HEADERS_OF_PICTURE_ROUTE: ReadonlySet<string> = new Set([
  "Cache-Control",
  "Content-Security-Policy",
  "Pragma",
]);
const GUEST_PICTURE_HEADERS = Object.fromEntries(
  Object.entries(CONNECT_RESPONSE_HEADERS).filter(
    ([name]) => !HEADERS_OF_PICTURE_ROUTE.has(name),
  ),
);

function decodeAsciiAsTheRouterDoes(pathname: string): string {
  return pathname.replace(/%[0-7][0-9a-f]/giu, (code) =>
    String.fromCharCode(Number.parseInt(code.slice(1), 16)),
  );
}

function isGuestPath(pathname: string): boolean {
  return (
    pathname === "/guest" ||
    pathname.startsWith("/guest/") ||
    pathname === "/api/guest" ||
    pathname.startsWith("/api/guest/")
  );
}

function isProtectedPagePath(pathname: string): boolean {
  return (
    pathname === "/onboarding" ||
    pathname.startsWith("/onboarding/") ||
    pathname === "/w" ||
    pathname.startsWith("/w/") ||
    pathname === "/invite/continue" ||
    pathname === "/oauth/continue"
  );
}

function isProtectedApiPath(pathname: string): boolean {
  return (
    pathname === "/api/workspaces" ||
    pathname.startsWith("/api/workspaces/") ||
    pathname === "/api/invites/redeem" ||
    pathname === "/api/invites/preview" ||
    pathname === "/api/oauth/decision" ||
    pathname === "/api/typed-text"
  );
}

function isInvitePath(pathname: string): boolean {
  return (
    pathname === "/invite" ||
    pathname.startsWith("/invite/") ||
    pathname === "/api/invites" ||
    pathname.startsWith("/api/invites/")
  );
}

function isOAuthPath(pathname: string): boolean {
  return (
    pathname === "/oauth" ||
    pathname.startsWith("/oauth/") ||
    pathname === "/api/oauth" ||
    pathname.startsWith("/api/oauth/")
  );
}

const SHELL_PATH = /^\/api\/workspaces\/[^/]+\/shell$/;
const LIVE_TICKET_PATH = /^\/api\/workspaces\/[^/]+\/realtime\/ticket$/;

function mayOmitPerson({ method, nextUrl }: NextRequest): boolean {
  return (
    method === "GET" ||
    method === "HEAD" ||
    LIVE_TICKET_PATH.test(nextUrl.pathname)
  );
}

function refuseOtherPerson(
  request: NextRequest,
  signedInPersonId: string,
): NextResponse | null {
  const check = checkTabPerson({
    expectedPersonId: request.headers.get(EXPECTED_PERSON_ID_HEADER),
    signedInPersonId,
  });
  switch (check) {
    case "same":
      return null;
    case "missing":
      return mayOmitPerson(request)
        ? null
        : NextResponse.json(
            {
              error: {
                code: "INVALID_INPUT",
                message:
                  "Nech changed after you opened this page, so it saved nothing. Copy each text that you did not send, load the page again, and then repeat the step.",
              },
            },
            { status: 428 },
          );
    case "different":
      return NextResponse.json(
        {
          error: {
            code: SESSION_REPLACED_CODE,
            message:
              "A different person is signed in to this browser now. Nech saved nothing. Load the page again.",
          },
        },
        { status: 409 },
      );
    default: {
      const unhandled: never = check;
      return unhandled;
    }
  }
}

function isPageLoad({ method, headers }: NextRequest): boolean {
  if (method !== "GET") return false;
  const wanted = headers.get("sec-fetch-dest");
  return wanted === null
    ? (headers.get("accept") ?? "").includes("text/html")
    : wanted === "document";
}

function applySecurityHeaders(response: NextResponse, pathname: string): void {
  const routedPathname = decodeAsciiAsTheRouterDoes(pathname);
  for (const [key, value] of Object.entries(NO_STORE_HEADERS)) {
    response.headers.set(key, value);
  }
  if (isInvitePath(routedPathname)) {
    response.headers.set("Referrer-Policy", "no-referrer");
  }
  if (isOAuthPath(routedPathname)) {
    response.headers.set("X-Frame-Options", "DENY");
    response.headers.set("Content-Security-Policy", "frame-ancestors 'none'");
    response.headers.set("Referrer-Policy", "no-referrer");
  }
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
  applySecurityHeaders(response, pathname);
  return response;
}

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const startedAt = performance.now();
  const { pathname, search } = request.nextUrl;
  const pageToReopen = findPageToReopen(request);
  if (pageToReopen !== null) {
    const response = NextResponse.redirect(pageToReopen, {
      status: 303,
      headers: CONNECT_RESPONSE_HEADERS,
    });
    applySecurityHeaders(response, pathname);
    return response;
  }
  const routedPathname = decodeAsciiAsTheRouterDoes(pathname);
  if (routedPathname === "/connect" || routedPathname.startsWith("/connect/")) {
    const route = classifyConnectRequest({
      method: request.method,
      pathname: routedPathname,
      accept: request.headers.get("accept"),
    });
    const headers = connectHeadersFor(route);
    switch (route.kind) {
      case "page":
      case "guide":
      case "manifest": {
        const forwarded = new Headers(request.headers);
        forwarded.set(CONNECT_TOKEN_HEADER, route.token);
        const destination =
          route.kind === "page"
            ? CONNECT_PAGE_PATH
            : "/api" + CONNECT_PAGE_PATH + "/manifest";
        return NextResponse.rewrite(new URL(destination, request.url), {
          headers,
          request: { headers: forwarded },
        });
      }
      case "passthrough":
        return NextResponse.next({ headers });
      case "not_found":
        switch (route.format) {
          case "page": {
            const forwarded = new Headers(request.headers);
            forwarded.delete(CONNECT_TOKEN_HEADER);
            return NextResponse.rewrite(
              new URL(CONNECT_PAGE_PATH, request.url),
              { headers, request: { headers: forwarded } },
            );
          }
          case "guide":
            return new NextResponse(CONNECT_UNAVAILABLE_TEXT, {
              status: 404,
              headers: { ...headers, "Content-Type": GUIDE_CONTENT_TYPE },
            });
          case "manifest":
            return NextResponse.json(INVITATION_UNAVAILABLE, {
              status: 404,
              headers,
            });
        }
      case "method_not_allowed":
        return NextResponse.json(
          {
            error: {
              code: "METHOD_NOT_ALLOWED",
              message: "method not allowed",
            },
          },
          { status: 405, headers },
        );
    }
    const unreachable: never = route;
    return unreachable;
  }
  if (routedPathname === "/upload")
    return NextResponse.next({ headers: CONNECT_RESPONSE_HEADERS });
  if (isGuestPath(routedPathname)) {
    return NextResponse.next({
      headers: isPicturePath(routedPathname)
        ? GUEST_PICTURE_HEADERS
        : CONNECT_RESPONSE_HEADERS,
    });
  }
  const protectedPage = isProtectedPagePath(routedPathname);
  const protectedApi = isProtectedApiPath(routedPathname);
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
      const response = NextResponse.json(
        {
          error: {
            code: "STORAGE_UNAVAILABLE",
            message: "authentication service temporarily unavailable",
          },
        },
        { status: 503 },
      );
      applySecurityHeaders(response, pathname);
      return response;
    }
    if (authenticatedUserId === null) {
      const response = NextResponse.json(
        {
          error: {
            code: "UNAUTHENTICATED",
            message: "authentication required",
          },
        },
        { status: 401 },
      );
      applySecurityHeaders(response, pathname);
      applyCookiesToResponse(response, pendingCookies);
      return response;
    }
    if (SHELL_PATH.test(pathname))
      request.headers.set(PROXY_TIME_HEADER, proxyTimeSince(startedAt));
    const refusal = refuseOtherPerson(request, authenticatedUserId);
    const response = refusal ?? NextResponse.next({ request });
    if (refusal !== null || !isPicturePath(pathname)) {
      applySecurityHeaders(response, pathname);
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
    if (isPageLoad(request)) {
      const { data } = await supabase.auth.getSession();
      const made =
        data.session === null
          ? null
          : renewTextKey({
              cookie: request.cookies.get(textKeyCookieName())?.value,
              signedOut: request.cookies.get(textSignOutCookieName())?.value,
              personId: authenticatedUserId,
              sessionId: readSessionId(data.session.access_token),
              nowMs: Date.now(),
            });
      if (made !== null) {
        request.cookies.set(textKeyCookieName(), made.cookie);
        pendingCookies.push({
          name: textKeyCookieName(),
          value: made.cookie,
          options: textCookieOptions(),
        });
      }
    }
    const response = NextResponse.next({ request });
    applySecurityHeaders(response, pathname);
    applyCookiesToResponse(response, pendingCookies);
    if (pathname === "/oauth/continue") {
      const cookieName = getPendingOAuthCookieName();
      const rawPending = request.cookies.get(cookieName)?.value;
      if (
        rawPending !== undefined &&
        !decodePendingOAuthCookie(rawPending).ok
      ) {
        response.cookies.set(
          cookieName,
          "",
          buildClearPendingOAuthCookieOptions(),
        );
      }
    }
    return response;
  }

  if (pathname === "/") {
    if (!authUnavailable && authenticatedUserId === null) {
      const response = NextResponse.redirect(
        new URL("/login", getCanonicalWebOrigin()),
        307,
      );
      applySecurityHeaders(response, pathname);
      applyCookiesToResponse(response, pendingCookies);
      return response;
    }
    const response = NextResponse.next({ request });
    applySecurityHeaders(response, pathname);
    applyCookiesToResponse(response, pendingCookies);
    return response;
  }

  const response = NextResponse.next({ request });
  applySecurityHeaders(response, pathname);
  applyCookiesToResponse(response, pendingCookies);
  return response;
}

export const config = {
  matcher: [
    "/",
    "/login",
    "/onboarding",
    "/onboarding/:path*",
    "/invite/:path*",
    "/connect/:path*",
    "/guest",
    "/guest/:path*",
    "/upload",
    "/oauth/:path*",
    "/w",
    "/w/:path*",
    "/api/workspaces",
    "/api/workspaces/:path*",
    "/api/invites/:path*",
    "/api/guest/:path*",
    "/api/oauth/:path*",
    "/api/typed-text",
  ],
};
