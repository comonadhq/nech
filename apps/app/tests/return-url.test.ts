import { describe, expect, test } from "bun:test";
import {
  buildClearPendingOAuthCookieOptions,
  buildPendingOAuthCookieOptions,
  decodePendingOAuthCookie,
  encodePendingOAuthCookie,
  getPendingOAuthCookieName,
  OAUTH_SECURITY_HEADERS,
  PENDING_OAUTH_MAX_AGE_SECONDS,
} from "../src/lib/oauth-cookie";
import {
  DEFAULT_AUTH_RETURN_PATH,
  sanitizeReturnUrl,
} from "../src/lib/return-url";

describe("apps/app B10 return-url allowlist and OAuth pending cookie", () => {
  test("allows /oauth/continue and /w/<slug>/connections while rejecting /oauth/authorize query URLs", () => {
    expect(sanitizeReturnUrl("/oauth/continue")).toBe("/oauth/continue");
    expect(sanitizeReturnUrl("/oauth/continue?client_id=ignored")).toBe(
      "/oauth/continue",
    );
    expect(sanitizeReturnUrl("/w/acme-team/connections")).toBe(
      "/w/acme-team/connections",
    );
    expect(
      sanitizeReturnUrl(
        "/oauth/authorize?client_id=abc&code_challenge=xyz&state=123",
      ),
    ).toBe(DEFAULT_AUTH_RETURN_PATH);
    expect(sanitizeReturnUrl("/w/acme-team/connections/../../evil")).toBe(
      DEFAULT_AUTH_RETURN_PATH,
    );
    expect(sanitizeReturnUrl("https://evil.example/oauth/continue")).toBe(
      DEFAULT_AUTH_RETURN_PATH,
    );
  });

  test("encodes and decodes pending OAuth cookie with server-checked 10-minute TTL and strict security headers", () => {
    const issuedAtMs = 1_700_000_000_000;
    const encoded = encodePendingOAuthCookie({
      client_id: "11111111-1111-4111-8111-111111111111",
      redirect_uri: "http://127.0.0.1:49152/callback",
      response_type: "code",
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      code_challenge_method: "S256",
      scope: "messages:read messages:send",
      resource: "http://127.0.0.1:3701/mcp",
      state: "opaque-state-1",
      issuedAtMs,
    });
    expect(encoded).toBeDefined();
    if (encoded === undefined) return;

    const valid = decodePendingOAuthCookie(
      encoded,
      issuedAtMs + PENDING_OAUTH_MAX_AGE_SECONDS * 1000,
    );
    expect(valid).toEqual({
      ok: true,
      value: {
        client_id: "11111111-1111-4111-8111-111111111111",
        redirect_uri: "http://127.0.0.1:49152/callback",
        response_type: "code",
        code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
        code_challenge_method: "S256",
        scope: "messages:read messages:send",
        resource: "http://127.0.0.1:3701/mcp",
        state: "opaque-state-1",
        issuedAtMs,
      },
    });

    const expired = decodePendingOAuthCookie(
      encoded,
      issuedAtMs + PENDING_OAUTH_MAX_AGE_SECONDS * 1000 + 1,
    );
    expect(expired).toEqual({ ok: false, reason: "expired" });

    expect(decodePendingOAuthCookie(undefined, issuedAtMs)).toEqual({
      ok: false,
      reason: "missing",
    });
    expect(decodePendingOAuthCookie("not valid base64!!", issuedAtMs)).toEqual({
      ok: false,
      reason: "malformed",
    });

    const forgedUnsigned = Buffer.from(
      JSON.stringify({
        client_id: "11111111-1111-4111-8111-111111111111",
        redirect_uri: "http://127.0.0.1:49152/callback",
        response_type: "code",
        code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
        code_challenge_method: "S256",
        issuedAtMs,
      }),
      "utf8",
    ).toString("base64url");
    expect(decodePendingOAuthCookie(forgedUnsigned, issuedAtMs)).toEqual({
      ok: false,
      reason: "malformed",
    });

    const tampered = `${encoded.slice(0, -1)}${encoded.endsWith("A") ? "B" : "A"}`;
    expect(decodePendingOAuthCookie(tampered, issuedAtMs)).toEqual({
      ok: false,
      reason: "malformed",
    });

    const opts = buildPendingOAuthCookieOptions("https://app.nech.example");
    expect(getPendingOAuthCookieName("https://app.nech.example")).toBe(
      "__Host-nech_pending_oauth",
    );
    expect(getPendingOAuthCookieName("http://localhost:3700")).toBe(
      "nech_pending_oauth",
    );
    expect(opts).toEqual({
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 600,
      secure: true,
    });
    expect(
      buildClearPendingOAuthCookieOptions("http://localhost:3700"),
    ).toEqual({
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 0,
      secure: false,
    });

    expect(OAUTH_SECURITY_HEADERS["X-Frame-Options"]).toBe("DENY");
    expect(OAUTH_SECURITY_HEADERS["Content-Security-Policy"]).toBe(
      "frame-ancestors 'none'",
    );
    expect(OAUTH_SECURITY_HEADERS["Referrer-Policy"]).toBe("no-referrer");
    expect(OAUTH_SECURITY_HEADERS["Cache-Control"]).toContain("no-store");
  });
});
