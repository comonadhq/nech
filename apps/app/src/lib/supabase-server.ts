import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import type { NextRequest, NextResponse } from "next/server";
import { getSupabaseAnonKey, getSupabaseUrl } from "./env";
import { isRetryableAuthError, mergeCookies, type CookieToSet } from "./shared";

export { isRetryableAuthError, mergeCookies, type CookieToSet };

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
  return createServerClient(getSupabaseUrl(), getSupabaseAnonKey(), {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet: readonly CookieToSet[]) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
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
  return createServerClient(getSupabaseUrl(), getSupabaseAnonKey(), {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet: readonly CookieToSet[]) {
        onSetCookies(cookiesToSet);
      },
    },
  });
}

export function applyCookiesToResponse(
  response: NextResponse,
  cookiesToSet: readonly CookieToSet[],
): void {
  for (const { name, value, options } of cookiesToSet) {
    response.cookies.set(name, value, options);
  }
}

export async function getAccessToken(): Promise<AuthSessionResult> {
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
