import { describe, expect, test } from "bun:test";
import { NextRequest } from "next/server";
import {
  handleRevokeCredentialPost,
  handleRevokeSigningSecretPost,
  handleRotateCredentialPost,
  type ConnectionsBffDeps,
} from "../src/lib/connections-bff-routes";
import { DEFAULT_WEB_ORIGIN } from "../src/lib/env";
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

  test("credential rotate and revoke BFF routes parse JSON bodies even when Content-Length is absent", async () => {
    const connId = "11111111-1111-4111-8111-111111111111";
    const credId = "22222222-2222-4222-8222-222222222222";
    const capturedRotate: Array<{
      readonly credentialId: string;
      readonly overlapSeconds?: number | undefined;
    }> = [];
    const capturedRevoke: Array<{
      readonly credentialId: string;
      readonly reason?: string | undefined;
    }> = [];
    const deps: ConnectionsBffDeps = {
      resolveAdmin: async () => ({
        ok: true,
        accessToken: "token",
        workspaceId: "33333333-3333-4333-8333-333333333333",
        participantId: "44444444-4444-4444-8444-444444444444",
        role: "owner",
      }),
      listCredentials: async () => ({
        ok: true,
        status: 200,
        data: { credentials: [{ credentialId: credId }] },
      }),
      listSigningSecrets: async () => ({
        ok: true,
        status: 200,
        data: { secrets: [] },
      }),
      rotateCredential: async (_token, _ws, input) => {
        capturedRotate.push(input);
        return { ok: true, status: 200, data: { ok: true } };
      },
      revokeCredential: async (_token, _ws, input) => {
        capturedRevoke.push(input);
        return { ok: true, status: 200, data: { ok: true } };
      },
      revokeSigningSecret: async () => ({
        ok: true,
        status: 200,
        data: { ok: true },
      }),
    };

    const rotateReq = new NextRequest(
      `${DEFAULT_WEB_ORIGIN}/api/workspaces/acme/connections/${connId}/credentials/${credId}/rotate`,
      {
        method: "POST",
        headers: {
          origin: DEFAULT_WEB_ORIGIN,
          "content-type": "application/json",
        },
        body: JSON.stringify({ overlapSeconds: 0 }),
      },
    );
    expect(rotateReq.headers.get("content-length")).toBeNull();
    const rotateRes = await handleRotateCredentialPost(
      rotateReq,
      { workspaceSlug: "acme", connectionId: connId, credentialId: credId },
      deps,
    );
    expect(rotateRes.status).toBe(200);
    expect(capturedRotate).toEqual([
      { credentialId: credId, overlapSeconds: 0 },
    ]);

    const revokeReq = new NextRequest(
      `${DEFAULT_WEB_ORIGIN}/api/workspaces/acme/connections/${connId}/credentials/${credId}/revoke`,
      {
        method: "POST",
        headers: {
          origin: DEFAULT_WEB_ORIGIN,
          "content-type": "application/json",
        },
        body: JSON.stringify({ reason: "compromised pat" }),
      },
    );
    expect(revokeReq.headers.get("content-length")).toBeNull();
    const revokeRes = await handleRevokeCredentialPost(
      revokeReq,
      { workspaceSlug: "acme", connectionId: connId, credentialId: credId },
      deps,
    );
    expect(revokeRes.status).toBe(200);
    expect(capturedRevoke).toEqual([
      { credentialId: credId, reason: "compromised pat" },
    ]);

    const malformedRes = await handleRotateCredentialPost(
      new NextRequest(
        `${DEFAULT_WEB_ORIGIN}/api/workspaces/acme/connections/${connId}/credentials/${credId}/rotate`,
        {
          method: "POST",
          headers: {
            origin: DEFAULT_WEB_ORIGIN,
            "content-type": "application/json",
          },
          body: "{not-json",
        },
      ),
      { workspaceSlug: "acme", connectionId: connId, credentialId: credId },
      deps,
    );
    expect(malformedRes.status).toBe(400);
  });

  test("credential and signing-secret BFF mutation routes verify connectionId ownership", async () => {
    const connA = "11111111-1111-4111-8111-111111111111";
    const connB = "55555555-5555-4555-8555-555555555555";
    const credA = "22222222-2222-4222-8222-222222222222";
    const secretA = "66666666-6666-4666-8666-666666666666";
    let mutated = 0;
    const deps: ConnectionsBffDeps = {
      resolveAdmin: async () => ({
        ok: true,
        accessToken: "token",
        workspaceId: "33333333-3333-4333-8333-333333333333",
        participantId: "44444444-4444-4444-8444-444444444444",
        role: "owner",
      }),
      listCredentials: async (_token, _ws, connectionId) => ({
        ok: true,
        status: 200,
        data: {
          credentials: connectionId === connA ? [{ credentialId: credA }] : [],
        },
      }),
      listSigningSecrets: async (_token, _ws, connectionId) => ({
        ok: true,
        status: 200,
        data: {
          secrets: connectionId === connA ? [{ secretId: secretA }] : [],
        },
      }),
      rotateCredential: async () => {
        mutated += 1;
        return { ok: true, status: 200, data: { ok: true } };
      },
      revokeCredential: async () => {
        mutated += 1;
        return { ok: true, status: 200, data: { ok: true } };
      },
      revokeSigningSecret: async () => {
        mutated += 1;
        return { ok: true, status: 200, data: { ok: true } };
      },
    };

    const crossRotate = await handleRotateCredentialPost(
      new NextRequest(
        `${DEFAULT_WEB_ORIGIN}/api/workspaces/acme/connections/${connB}/credentials/${credA}/rotate`,
        { method: "POST", headers: { origin: DEFAULT_WEB_ORIGIN } },
      ),
      { workspaceSlug: "acme", connectionId: connB, credentialId: credA },
      deps,
    );
    expect(crossRotate.status).toBe(404);

    const crossRevokeCred = await handleRevokeCredentialPost(
      new NextRequest(
        `${DEFAULT_WEB_ORIGIN}/api/workspaces/acme/connections/${connB}/credentials/${credA}/revoke`,
        { method: "POST", headers: { origin: DEFAULT_WEB_ORIGIN } },
      ),
      { workspaceSlug: "acme", connectionId: connB, credentialId: credA },
      deps,
    );
    expect(crossRevokeCred.status).toBe(404);

    const crossRevokeSecret = await handleRevokeSigningSecretPost(
      new NextRequest(
        `${DEFAULT_WEB_ORIGIN}/api/workspaces/acme/connections/${connB}/secrets/${secretA}/revoke`,
        { method: "POST", headers: { origin: DEFAULT_WEB_ORIGIN } },
      ),
      { workspaceSlug: "acme", connectionId: connB, secretId: secretA },
      deps,
    );
    expect(crossRevokeSecret.status).toBe(404);
    expect(mutated).toBe(0);
  });
});
