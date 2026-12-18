import { NextResponse, type NextRequest } from "next/server";
import { listWorkspaces } from "./api-client";
import { getSupabaseUrl } from "./env";
import {
  assertSameOriginMutation,
  getCanonicalWebOrigin,
  NO_STORE_HEADERS,
} from "./origin";
import { DEFAULT_AUTH_RETURN_PATH, sanitizeReturnUrl } from "./return-url";
import {
  hardenSessionCookieOptions,
  isRecord,
  isRetryableAuthError,
  mergeCookies,
  type CookieToSet,
} from "./shared";
import { createSupabaseRouteClient } from "./supabase-server";

const AUTH_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  ...NO_STORE_HEADERS,
  "Referrer-Policy": "no-referrer",
};

export interface GoogleAuthStartClient {
  readonly signInWithOAuth: (params: {
    readonly provider: "google";
    readonly options: {
      readonly redirectTo: string;
      readonly skipBrowserRedirect: true;
    };
  }) => Promise<{
    readonly data: { readonly url: string | null };
    readonly error: unknown;
  }>;
}

export interface GoogleAuthStartDeps {
  readonly canonicalOrigin?: string | undefined;
  readonly supabaseUrl?: string | undefined;
  readonly createClient?: (
    request: NextRequest,
    onSetCookies: (cookiesToSet: readonly CookieToSet[]) => void,
  ) => GoogleAuthStartClient;
}

export interface GoogleAuthCallbackClient {
  readonly exchangeCodeForSession: (code: string) => Promise<{
    readonly data: {
      readonly session: { readonly access_token: string } | null;
    };
    readonly error: unknown;
  }>;
}

export interface GoogleAuthCallbackDeps {
  readonly canonicalOrigin?: string | undefined;
  readonly createClient?: (
    request: NextRequest,
    onSetCookies: (cookiesToSet: readonly CookieToSet[]) => void,
  ) => GoogleAuthCallbackClient;
  readonly discoverWorkspaces?: typeof listWorkspaces;
}

export function resolveLoginNotice(
  errorParam: string | undefined,
): string | null {
  switch (errorParam) {
    case "auth_unavailable":
      return "Authentication service is temporarily unavailable. Try again shortly.";
    case "oauth_failed":
      return "Unable to sign in with Google. Try again.";
    default:
      return null;
  }
}

function applyHardenedCookies(
  response: NextResponse,
  cookiesToSet: readonly CookieToSet[],
  canonicalOrigin: string,
): void {
  for (const { name, value, options } of cookiesToSet) {
    response.cookies.set(
      name,
      value,
      hardenSessionCookieOptions(options, canonicalOrigin),
    );
  }
}

function isTrustedAuthorizeUrl(
  rawUrl: string,
  supabaseUrl: string,
): URL | null {
  let parsed: URL;
  let expected: URL;
  try {
    parsed = new URL(rawUrl);
    expected = new URL(supabaseUrl);
  } catch {
    return null;
  }
  const allowedProtocol =
    parsed.protocol === "https:" ||
    (parsed.protocol === "http:" &&
      (expected.hostname === "127.0.0.1" || expected.hostname === "localhost"));
  if (!allowedProtocol || parsed.origin !== expected.origin) {
    return null;
  }
  return parsed;
}

export async function handleGoogleAuthStart(
  request: NextRequest,
  deps: GoogleAuthStartDeps = {},
): Promise<NextResponse> {
  const canonicalOrigin = deps.canonicalOrigin ?? getCanonicalWebOrigin();
  const originCheck = assertSameOriginMutation(request, canonicalOrigin);
  if (!originCheck.ok) {
    return NextResponse.json(
      { error: { code: "FORBIDDEN", message: originCheck.message } },
      { status: originCheck.status, headers: AUTH_SECURITY_HEADERS },
    );
  }

  let body: unknown = {};
  const rawBody = await request.text();
  if (rawBody.trim() !== "") {
    try {
      body = JSON.parse(rawBody);
    } catch {
      return NextResponse.json(
        { error: { code: "INVALID_INPUT", message: "invalid JSON body" } },
        { status: 400, headers: AUTH_SECURITY_HEADERS },
      );
    }
    if (!isRecord(body)) {
      return NextResponse.json(
        { error: { code: "INVALID_INPUT", message: "invalid JSON body" } },
        { status: 400, headers: AUTH_SECURITY_HEADERS },
      );
    }
  }

  const rawNext =
    isRecord(body) && typeof body.next === "string" ? body.next : undefined;
  const sanitizedNext = sanitizeReturnUrl(rawNext);
  const callbackUrl = new URL("/api/auth/callback", canonicalOrigin);
  callbackUrl.searchParams.set("next", sanitizedNext);

  const pendingCookies: CookieToSet[] = [];
  const supabaseUrl = deps.supabaseUrl ?? getSupabaseUrl();
  const client: GoogleAuthStartClient = deps.createClient
    ? deps.createClient(request, (cookiesToSet) => {
        mergeCookies(pendingCookies, cookiesToSet);
      })
    : createSupabaseRouteClient(request, (cookiesToSet) => {
        mergeCookies(pendingCookies, cookiesToSet);
      }).auth;

  try {
    const { data, error } = await client.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: callbackUrl.toString(),
        skipBrowserRedirect: true,
      },
    });
    if (error !== null && isRetryableAuthError(error)) {
      return NextResponse.json(
        {
          error: {
            code: "STORAGE_UNAVAILABLE",
            message: "Authentication service is temporarily unavailable.",
          },
        },
        { status: 503, headers: AUTH_SECURITY_HEADERS },
      );
    }
    if (error !== null || typeof data.url !== "string" || data.url === "") {
      return NextResponse.json(
        {
          error: {
            code: "INVALID_INPUT",
            message: "Google sign-in is not available.",
          },
        },
        { status: 400, headers: AUTH_SECURITY_HEADERS },
      );
    }
    const authorizeUrl = isTrustedAuthorizeUrl(data.url, supabaseUrl);
    if (authorizeUrl === null) {
      return NextResponse.json(
        {
          error: {
            code: "STORAGE_UNAVAILABLE",
            message: "Authentication service returned an invalid redirect.",
          },
        },
        { status: 503, headers: AUTH_SECURITY_HEADERS },
      );
    }

    const response = NextResponse.json(
      { ok: true, authorizeUrl: authorizeUrl.toString() },
      { status: 200, headers: AUTH_SECURITY_HEADERS },
    );
    applyHardenedCookies(response, pendingCookies, canonicalOrigin);
    return response;
  } catch {
    return NextResponse.json(
      {
        error: {
          code: "STORAGE_UNAVAILABLE",
          message: "Authentication service is temporarily unavailable.",
        },
      },
      { status: 503, headers: AUTH_SECURITY_HEADERS },
    );
  }
}

export async function handleGoogleAuthCallback(
  request: NextRequest,
  deps: GoogleAuthCallbackDeps = {},
): Promise<NextResponse> {
  const canonicalOrigin = deps.canonicalOrigin ?? getCanonicalWebOrigin();
  const sanitizedNext = sanitizeReturnUrl(
    request.nextUrl.searchParams.get("next"),
  );
  const pendingCookies: CookieToSet[] = [];

  const redirectToLogin = (
    errorCode: "oauth_failed" | "auth_unavailable",
  ): NextResponse => {
    const loginUrl = new URL("/login", canonicalOrigin);
    loginUrl.searchParams.set("error", errorCode);
    if (sanitizedNext !== DEFAULT_AUTH_RETURN_PATH) {
      loginUrl.searchParams.set("next", sanitizedNext);
    }
    const response = NextResponse.redirect(loginUrl, 307);
    for (const [key, value] of Object.entries(AUTH_SECURITY_HEADERS)) {
      response.headers.set(key, value);
    }
    applyHardenedCookies(response, pendingCookies, canonicalOrigin);
    return response;
  };

  const providerError = request.nextUrl.searchParams.get("error");
  if (providerError !== null && providerError.trim() !== "") {
    return redirectToLogin("oauth_failed");
  }

  const code = request.nextUrl.searchParams.get("code")?.trim() ?? "";
  if (code === "" || code.length > 2048) {
    return redirectToLogin("oauth_failed");
  }

  const client: GoogleAuthCallbackClient = deps.createClient
    ? deps.createClient(request, (cookiesToSet) => {
        mergeCookies(pendingCookies, cookiesToSet);
      })
    : createSupabaseRouteClient(request, (cookiesToSet) => {
        mergeCookies(pendingCookies, cookiesToSet);
      }).auth;

  try {
    const { data, error } = await client.exchangeCodeForSession(code);
    if (error !== null && isRetryableAuthError(error)) {
      return redirectToLogin("auth_unavailable");
    }
    if (error !== null || data.session === null) {
      return redirectToLogin("oauth_failed");
    }

    let redirectTo = sanitizedNext;
    if (redirectTo === DEFAULT_AUTH_RETURN_PATH) {
      const discover = deps.discoverWorkspaces ?? listWorkspaces;
      const discovered = await discover(data.session.access_token);
      if (discovered.ok && discovered.data.workspaces.length > 0) {
        const firstWorkspace = discovered.data.workspaces[0];
        if (firstWorkspace !== undefined) {
          redirectTo = sanitizeReturnUrl(`/w/${firstWorkspace.workspaceSlug}`);
        }
      }
    }

    const response = NextResponse.redirect(
      new URL(redirectTo, canonicalOrigin),
      307,
    );
    for (const [key, value] of Object.entries(AUTH_SECURITY_HEADERS)) {
      response.headers.set(key, value);
    }
    applyHardenedCookies(response, pendingCookies, canonicalOrigin);
    return response;
  } catch {
    return redirectToLogin("auth_unavailable");
  }
}
