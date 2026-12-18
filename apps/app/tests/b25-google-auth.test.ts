import { expect, test } from "bun:test";
import { NextRequest } from "next/server";
import {
  handleGoogleAuthCallback,
  handleGoogleAuthStart,
  resolveLoginNotice,
  type GoogleAuthCallbackDeps,
  type GoogleAuthStartDeps,
} from "../src/lib/google-auth";

const CANONICAL_ORIGIN = "https://app.nech.ai";
const SUPABASE_URL = "https://kjleltggxkhhwhpzwqxh.supabase.co";

function makeStartDeps(
  overrides: Partial<GoogleAuthStartDeps> = {},
): GoogleAuthStartDeps {
  return {
    canonicalOrigin: CANONICAL_ORIGIN,
    supabaseUrl: SUPABASE_URL,
    createClient: (_request, onSetCookies) => ({
      signInWithOAuth: async ({ options }) => {
        onSetCookies([
          {
            name: "sb-pkce-code-verifier",
            value: "verifier-token",
            options: { path: "/" },
          },
        ]);
        const url = new URL("/auth/v1/authorize", SUPABASE_URL);
        url.searchParams.set("provider", "google");
        url.searchParams.set("redirect_to", options.redirectTo);
        return { data: { url: url.toString() }, error: null };
      },
    }),
    ...overrides,
  };
}

function makeCallbackDeps(
  overrides: Partial<GoogleAuthCallbackDeps> = {},
): GoogleAuthCallbackDeps {
  return {
    canonicalOrigin: CANONICAL_ORIGIN,
    createClient: (_request, onSetCookies) => ({
      exchangeCodeForSession: async () => {
        onSetCookies([
          {
            name: "sb-access-token",
            value: "jwt-session-cookie",
            options: { path: "/" },
          },
        ]);
        return {
          data: { session: { access_token: "human-jwt-token" } },
          error: null,
        };
      },
    }),
    discoverWorkspaces: async () => ({
      ok: true,
      status: 200,
      data: {
        workspaces: [
          {
            participantId: "00000000-0000-4000-8000-000000000002",
            workspaceId: "00000000-0000-4000-8000-000000000001",
            workspaceSlug: "comonad",
            workspaceName: "Comonad",
            role: "owner",
          },
        ],
      },
    }),
    ...overrides,
  };
}

test("POST /api/auth/google rejects cross-origin requests and malformed JSON", async () => {
  const crossOrigin = await handleGoogleAuthStart(
    new NextRequest(`${CANONICAL_ORIGIN}/api/auth/google`, {
      method: "POST",
      headers: { origin: "https://evil.example" },
      body: JSON.stringify({ next: "/onboarding" }),
    }),
    makeStartDeps(),
  );
  expect(crossOrigin.status).toBe(403);
  expect(crossOrigin.headers.get("cache-control")).toBe(
    "no-store, private, max-age=0",
  );

  const badJson = await handleGoogleAuthStart(
    new NextRequest(`${CANONICAL_ORIGIN}/api/auth/google`, {
      method: "POST",
      headers: { origin: CANONICAL_ORIGIN },
      body: "{not-json",
    }),
    makeStartDeps(),
  );
  expect(badJson.status).toBe(400);

  const arrayBody = await handleGoogleAuthStart(
    new NextRequest(`${CANONICAL_ORIGIN}/api/auth/google`, {
      method: "POST",
      headers: { origin: CANONICAL_ORIGIN },
      body: "[]",
    }),
    makeStartDeps(),
  );
  expect(arrayBody.status).toBe(400);
});

test("POST /api/auth/google builds a canonical callback URL, hardens PKCE cookies, and validates authorize origin", async () => {
  let capturedRedirectTo = "";
  const okRes = await handleGoogleAuthStart(
    new NextRequest(`${CANONICAL_ORIGIN}/api/auth/google`, {
      method: "POST",
      headers: { origin: CANONICAL_ORIGIN },
      body: JSON.stringify({ next: "/oauth/continue" }),
    }),
    makeStartDeps({
      createClient: (_request, onSetCookies) => ({
        signInWithOAuth: async ({ options }) => {
          capturedRedirectTo = options.redirectTo;
          onSetCookies([
            {
              name: "sb-pkce-code-verifier",
              value: "verifier-secret",
              options: { path: "/" },
            },
          ]);
          return {
            data: {
              url: `${SUPABASE_URL}/auth/v1/authorize?provider=google&code_challenge=abc`,
            },
            error: null,
          };
        },
      }),
    }),
  );
  expect(okRes.status).toBe(200);
  expect(okRes.headers.get("cache-control")).toBe(
    "no-store, private, max-age=0",
  );
  expect(okRes.headers.get("referrer-policy")).toBe("no-referrer");
  expect(capturedRedirectTo).toBe(
    `${CANONICAL_ORIGIN}/api/auth/callback?next=%2Foauth%2Fcontinue`,
  );
  expect(await okRes.json()).toEqual({
    ok: true,
    authorizeUrl: `${SUPABASE_URL}/auth/v1/authorize?provider=google&code_challenge=abc`,
  });
  const setCookie = okRes.headers.get("set-cookie") ?? "";
  expect(setCookie).toContain("sb-pkce-code-verifier=verifier-secret");
  expect(setCookie.toLowerCase()).toContain("httponly");
  expect(setCookie.toLowerCase()).toContain("samesite=lax");
  expect(setCookie.toLowerCase()).toContain("secure");

  let unsafeCaptured = "";
  await handleGoogleAuthStart(
    new NextRequest(`${CANONICAL_ORIGIN}/api/auth/google`, {
      method: "POST",
      headers: { origin: CANONICAL_ORIGIN },
      body: JSON.stringify({ next: "https://evil.example/phish" }),
    }),
    makeStartDeps({
      createClient: () => ({
        signInWithOAuth: async ({ options }) => {
          unsafeCaptured = options.redirectTo;
          return {
            data: { url: `${SUPABASE_URL}/auth/v1/authorize?provider=google` },
            error: null,
          };
        },
      }),
    }),
  );
  expect(unsafeCaptured).toBe(
    `${CANONICAL_ORIGIN}/api/auth/callback?next=%2Fonboarding`,
  );

  const untrustedOrigin = await handleGoogleAuthStart(
    new NextRequest(`${CANONICAL_ORIGIN}/api/auth/google`, {
      method: "POST",
      headers: { origin: CANONICAL_ORIGIN },
      body: JSON.stringify({}),
    }),
    makeStartDeps({
      createClient: () => ({
        signInWithOAuth: async () => ({
          data: { url: "https://evil.example/steal" },
          error: null,
        }),
      }),
    }),
  );
  expect(untrustedOrigin.status).toBe(503);

  const retryable = await handleGoogleAuthStart(
    new NextRequest(`${CANONICAL_ORIGIN}/api/auth/google`, {
      method: "POST",
      headers: { origin: CANONICAL_ORIGIN },
      body: JSON.stringify({}),
    }),
    makeStartDeps({
      createClient: () => ({
        signInWithOAuth: async () => ({
          data: { url: null },
          error: { name: "AuthRetryableFetchError", status: 503 },
        }),
      }),
    }),
  );
  expect(retryable.status).toBe(503);
});

test("GET /api/auth/callback exchanges the code, resolves first workspace, and rejects invalid or errored callbacks", async () => {
  const returningUser = await handleGoogleAuthCallback(
    new NextRequest(
      `${CANONICAL_ORIGIN}/api/auth/callback?code=valid-code&next=%2Fonboarding`,
    ),
    makeCallbackDeps(),
  );
  expect(returningUser.status).toBe(307);
  expect(returningUser.headers.get("location")).toBe(
    `${CANONICAL_ORIGIN}/w/comonad`,
  );
  expect(returningUser.headers.get("cache-control")).toBe(
    "no-store, private, max-age=0",
  );
  expect(returningUser.headers.get("referrer-policy")).toBe("no-referrer");
  expect(returningUser.headers.get("set-cookie")).toContain(
    "sb-access-token=jwt-session-cookie",
  );

  const newUser = await handleGoogleAuthCallback(
    new NextRequest(
      `${CANONICAL_ORIGIN}/api/auth/callback?code=valid-code&next=%2Fonboarding`,
    ),
    makeCallbackDeps({
      discoverWorkspaces: async () => ({
        ok: true,
        status: 200,
        data: { workspaces: [] },
      }),
    }),
  );
  expect(newUser.status).toBe(307);
  expect(newUser.headers.get("location")).toBe(
    `${CANONICAL_ORIGIN}/onboarding`,
  );

  const preserveInvite = await handleGoogleAuthCallback(
    new NextRequest(
      `${CANONICAL_ORIGIN}/api/auth/callback?code=valid-code&next=%2Finvite%2Fcontinue`,
    ),
    makeCallbackDeps(),
  );
  expect(preserveInvite.status).toBe(307);
  expect(preserveInvite.headers.get("location")).toBe(
    `${CANONICAL_ORIGIN}/invite/continue`,
  );

  const missingCode = await handleGoogleAuthCallback(
    new NextRequest(
      `${CANONICAL_ORIGIN}/api/auth/callback?next=%2Foauth%2Fcontinue`,
    ),
    makeCallbackDeps(),
  );
  expect(missingCode.status).toBe(307);
  expect(missingCode.headers.get("location")).toBe(
    `${CANONICAL_ORIGIN}/login?error=oauth_failed&next=%2Foauth%2Fcontinue`,
  );

  const providerDenied = await handleGoogleAuthCallback(
    new NextRequest(
      `${CANONICAL_ORIGIN}/api/auth/callback?error=access_denied&code=ignored&next=https%3A%2F%2Fevil.example`,
    ),
    makeCallbackDeps(),
  );
  expect(providerDenied.status).toBe(307);
  expect(providerDenied.headers.get("location")).toBe(
    `${CANONICAL_ORIGIN}/login?error=oauth_failed`,
  );

  const retryable = await handleGoogleAuthCallback(
    new NextRequest(`${CANONICAL_ORIGIN}/api/auth/callback?code=temp-fail`),
    makeCallbackDeps({
      createClient: () => ({
        exchangeCodeForSession: async () => ({
          data: { session: null },
          error: { name: "AuthRetryableFetchError", status: 503 },
        }),
      }),
    }),
  );
  expect(retryable.status).toBe(307);
  expect(retryable.headers.get("location")).toBe(
    `${CANONICAL_ORIGIN}/login?error=auth_unavailable`,
  );

  expect(resolveLoginNotice("auth_unavailable")).toBe(
    "Authentication service is temporarily unavailable. Try again shortly.",
  );
  expect(resolveLoginNotice("oauth_failed")).toBe(
    "Unable to sign in with Google. Try again.",
  );
  expect(resolveLoginNotice("unknown")).toBeNull();
});
