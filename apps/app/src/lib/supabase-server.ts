import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import type { NextRequest, NextResponse } from "next/server";
import { cache } from "react";
import { getSupabaseAnonKey, getSupabaseUrl } from "./env";
import { getCanonicalWebOrigin } from "./origin";
import {
  hardenSessionCookieOptions,
  isRetryableAuthError,
  mergeCookies,
  type CookieToSet,
} from "./shared";

export {
  hardenSessionCookieOptions,
  isRetryableAuthError,
  mergeCookies,
  type CookieToSet,
};

export type AuthSessionResult =
  | {
      readonly authenticated: true;
      readonly accessToken: string;
      readonly userId: string;
      readonly email: string | null;
    }
  | {
      readonly authenticated: false;
      readonly reason: "unauthenticated" | "auth_unavailable";
    };

export async function createSupabaseServerClient() {
  const cookieStore = await cookies();
  const canonicalOrigin = getCanonicalWebOrigin();
  const baseCookieOptions = hardenSessionCookieOptions({}, canonicalOrigin);
  return createServerClient(getSupabaseUrl(), getSupabaseAnonKey(), {
    cookieOptions: baseCookieOptions,
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet: readonly CookieToSet[]) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(
              name,
              value,
              hardenSessionCookieOptions(options, canonicalOrigin),
            );
          }
        } catch {
          return;
        }
      },
    },
  });
}

export function createSupabaseRouteClient(
  request: NextRequest,
  onSetCookies: (cookiesToSet: readonly CookieToSet[]) => void,
) {
  const canonicalOrigin = getCanonicalWebOrigin();
  const baseCookieOptions = hardenSessionCookieOptions({}, canonicalOrigin);
  return createServerClient(getSupabaseUrl(), getSupabaseAnonKey(), {
    cookieOptions: baseCookieOptions,
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet: readonly CookieToSet[]) {
        onSetCookies(
          cookiesToSet.map((cookie) => ({
            ...cookie,
            options: hardenSessionCookieOptions(
              cookie.options,
              canonicalOrigin,
            ),
          })),
        );
      },
    },
  });
}

export function applyCookiesToResponse(
  response: NextResponse,
  cookiesToSet: readonly CookieToSet[],
): void {
  const canonicalOrigin = getCanonicalWebOrigin();
  for (const { name, value, options } of cookiesToSet) {
    response.cookies.set(
      name,
      value,
      hardenSessionCookieOptions(options, canonicalOrigin),
    );
  }
}

async function readSession(): Promise<AuthSessionResult> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError !== null) {
      if (isRetryableAuthError(userError)) {
        return { authenticated: false, reason: "auth_unavailable" };
      }
      return { authenticated: false, reason: "unauthenticated" };
    }
    if (userData.user === null) {
      return { authenticated: false, reason: "unauthenticated" };
    }
    const { data: sessionData, error: sessionError } =
      await supabase.auth.getSession();
    if (sessionError !== null || sessionData.session === null) {
      return { authenticated: false, reason: "unauthenticated" };
    }
    const token = sessionData.session.access_token;
    if (token.trim() === "") {
      return { authenticated: false, reason: "unauthenticated" };
    }
    return {
      authenticated: true,
      accessToken: token,
      userId: userData.user.id,
      email: userData.user.email ?? null,
    };
  } catch {
    return { authenticated: false, reason: "auth_unavailable" };
  }
}

export const getAccessToken = cache(readSession);
