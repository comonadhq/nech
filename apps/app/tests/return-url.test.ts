import { describe, expect, test } from "bun:test";
import { NextRequest } from "next/server";
import {
  buildClientIpAttestationHeaders,
  extractOriginalClientIp,
  INTERNAL_CLIENT_IP_HEADER,
  INTERNAL_CLIENT_IP_SIG_HEADER,
} from "../src/lib/client-ip-attestation";
import {
  ALL_PARTICIPANT_SCOPES,
  areDeliveryFiltersEqual,
  dismissCurrentEphemeralSecret,
  enqueueEphemeralSecret,
  isParticipantScopeDto,
  isSelectedConnectionCurrent,
  parseScopeArray,
  runGuardedConnectionEffect,
  runRedriveWithLiveFilterReload,
  type DeliveryFilterState,
} from "../src/lib/connections-model";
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
  computePendingOAuthRequestFingerprint,
  decodePendingOAuthCookie,
  encodePendingOAuthCookie,
  getPendingOAuthCookieName,
  OAUTH_SECURITY_HEADERS,
  PENDING_OAUTH_MAX_AGE_SECONDS,
} from "../src/lib/oauth-cookie";
import {
  handleOAuthDecisionPost,
  type OAuthDecisionRouteDeps,
} from "../src/lib/oauth-decision-route";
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
    const encodedResult = encodePendingOAuthCookie({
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
    expect(encodedResult.ok).toBe(true);
    if (!encodedResult.ok) return;
    const encoded = encodedResult.value;

    expect(
      encodePendingOAuthCookie(
        {
          client_id: "11111111-1111-4111-8111-111111111111",
          redirect_uri: "http://127.0.0.1:49152/callback",
          response_type: "code",
          code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
          code_challenge_method: "S256",
          issuedAtMs,
        },
        { secret: "too-short" },
      ),
    ).toEqual({ ok: false, reason: "signing_unavailable" });

    expect(
      encodePendingOAuthCookie({
        client_id: "11111111-1111-4111-8111-111111111111",
        redirect_uri: `https://client.example.com/${"a".repeat(3000)}`,
        response_type: "code",
        code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
        code_challenge_method: "S256",
        issuedAtMs,
      }),
    ).toEqual({ ok: false, reason: "too_large" });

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

  test("cookie-source OAuth decision rejects when another tab replaced the pending cookie", async () => {
    const clientA = "11111111-1111-4111-8111-111111111111";
    const clientB = "22222222-2222-4222-8222-222222222222";
    const wsId = "33333333-3333-4333-8333-333333333333";
    const connId = "44444444-4444-4444-8444-444444444444";

    const paramsA = {
      client_id: clientA,
      redirect_uri: "http://127.0.0.1:49152/cb-a",
      response_type: "code",
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      code_challenge_method: "S256",
      scope: "messages:read",
      resource: "http://127.0.0.1:3701/mcp",
      state: "state-a",
    };
    const paramsB = {
      client_id: clientB,
      redirect_uri: "http://127.0.0.1:49153/cb-b",
      response_type: "code",
      code_challenge: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      code_challenge_method: "S256",
      scope: "messages:read",
      resource: "http://127.0.0.1:3701/mcp",
      state: "state-b",
    };

    const fpA = computePendingOAuthRequestFingerprint(paramsA);
    const cookieBResult = encodePendingOAuthCookie({
      ...paramsB,
      issuedAtMs: Date.now(),
    });
    expect(cookieBResult.ok).toBe(true);
    if (!cookieBResult.ok) return;
    const cookieB = cookieBResult.value;

    const approvedClientIds: string[] = [];
    const deps: OAuthDecisionRouteDeps = {
      getAccessToken: async () => ({
        authenticated: true,
        accessToken: "jwt-token",
        userId: "55555555-5555-4555-8555-555555555555",
        email: "owner@example.com",
      }),
      validateOAuthAuthorize: async (params) => ({
        ok: true,
        status: 200,
        data: {
          valid: true,
          clientId: params.client_id ?? "",
          clientName: params.client_id === clientA ? "Client A" : "Client B",
          redirectUri: params.redirect_uri ?? "",
          resource: params.resource ?? "http://127.0.0.1:3701/mcp",
          codeChallenge: params.code_challenge ?? "",
          scopes: ["messages:read"],
          ...(params.state !== undefined ? { state: params.state } : {}),
        },
      }),
      approveOAuthAuthorization: async (_token, _ws, input) => {
        approvedClientIds.push(input.clientId);
        return {
          ok: true,
          status: 201,
          data: {
            code: "nech_oc_test",
            redirectTo: `${input.redirectUri}?code=nech_oc_test`,
            workspaceId: wsId,
            connectionId: connId,
            scopes: ["messages:read"],
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          },
        };
      },
    };

    const staleTabRes = await handleOAuthDecisionPost(
      new NextRequest(`${DEFAULT_WEB_ORIGIN}/api/oauth/decision`, {
        method: "POST",
        headers: {
          origin: DEFAULT_WEB_ORIGIN,
          "content-type": "application/json",
          cookie: `${getPendingOAuthCookieName()}=${cookieB}`,
        },
        body: JSON.stringify({
          decision: "approve",
          source: "cookie",
          requestFingerprint: fpA,
          workspaceId: wsId,
          scopes: ["messages:read"],
          target: { mode: "existing", connectionId: connId },
        }),
      }),
      deps,
    );
    expect(staleTabRes.status).toBe(409);
    expect(await staleTabRes.json()).toMatchObject({
      error: { code: "CONFLICT" },
    });
    expect(approvedClientIds).toEqual([]);
    expect(staleTabRes.headers.get("set-cookie")).toBeNull();

    const staleDenyRes = await handleOAuthDecisionPost(
      new NextRequest(`${DEFAULT_WEB_ORIGIN}/api/oauth/decision`, {
        method: "POST",
        headers: {
          origin: DEFAULT_WEB_ORIGIN,
          "content-type": "application/json",
          cookie: `${getPendingOAuthCookieName()}=${cookieB}`,
        },
        body: JSON.stringify({
          decision: "deny",
          source: "cookie",
          requestFingerprint: fpA,
        }),
      }),
      deps,
    );
    expect(staleDenyRes.status).toBe(409);
    expect(await staleDenyRes.json()).toMatchObject({
      error: { code: "CONFLICT" },
    });
    expect(staleDenyRes.headers.get("set-cookie")).toBeNull();

    const inlineDenyPreservesCookieRes = await handleOAuthDecisionPost(
      new NextRequest(`${DEFAULT_WEB_ORIGIN}/api/oauth/decision`, {
        method: "POST",
        headers: {
          origin: DEFAULT_WEB_ORIGIN,
          "content-type": "application/json",
          cookie: `${getPendingOAuthCookieName()}=${cookieB}`,
        },
        body: JSON.stringify({
          decision: "deny",
          source: "inline",
          request: paramsA,
        }),
      }),
      deps,
    );
    expect(inlineDenyPreservesCookieRes.status).toBe(200);
    expect(inlineDenyPreservesCookieRes.headers.get("set-cookie")).toBeNull();

    const missingFpRes = await handleOAuthDecisionPost(
      new NextRequest(`${DEFAULT_WEB_ORIGIN}/api/oauth/decision`, {
        method: "POST",
        headers: {
          origin: DEFAULT_WEB_ORIGIN,
          "content-type": "application/json",
          cookie: `${getPendingOAuthCookieName()}=${cookieB}`,
        },
        body: JSON.stringify({
          decision: "approve",
          source: "cookie",
          workspaceId: wsId,
          scopes: ["messages:read"],
          target: { mode: "existing", connectionId: connId },
        }),
      }),
      deps,
    );
    expect(missingFpRes.status).toBe(400);
    expect(approvedClientIds).toEqual([]);

    const matchingTabRes = await handleOAuthDecisionPost(
      new NextRequest(`${DEFAULT_WEB_ORIGIN}/api/oauth/decision`, {
        method: "POST",
        headers: {
          origin: DEFAULT_WEB_ORIGIN,
          "content-type": "application/json",
          cookie: `${getPendingOAuthCookieName()}=${cookieB}`,
        },
        body: JSON.stringify({
          decision: "approve",
          source: "cookie",
          requestFingerprint: computePendingOAuthRequestFingerprint(paramsB),
          workspaceId: wsId,
          scopes: ["messages:read"],
          target: { mode: "existing", connectionId: connId },
        }),
      }),
      deps,
    );
    expect(matchingTabRes.status).toBe(200);
    expect(approvedClientIds).toEqual([clientB]);
  });

  test("runGuardedConnectionEffect always reveals copy-once secrets while skipping stale detail reloads", async () => {
    let activeConnectionId: string | null = "conn-a";
    let refreshedList = 0;
    let revealedSecrets = 0;
    let appliedDetailUpdates = 0;
    let switchedNotices = 0;

    const switchedResult = await runGuardedConnectionEffect({
      targetConnectionId: "conn-a",
      getSelectedConnectionId: () => activeConnectionId,
      onAlways: () => {
        revealedSecrets += 1;
      },
      refreshList: async () => {
        refreshedList += 1;
        activeConnectionId = "conn-b";
      },
      onCurrentSelected: () => {
        appliedDetailUpdates += 1;
      },
      onSwitchedAway: () => {
        switchedNotices += 1;
      },
    });
    expect(switchedResult).toBe(false);
    expect(revealedSecrets).toBe(1);
    expect(refreshedList).toBe(1);
    expect(appliedDetailUpdates).toBe(0);
    expect(switchedNotices).toBe(1);

    const sameResult = await runGuardedConnectionEffect({
      targetConnectionId: "conn-b",
      getSelectedConnectionId: () => activeConnectionId,
      onAlways: () => {
        revealedSecrets += 1;
      },
      onCurrentSelected: () => {
        appliedDetailUpdates += 1;
      },
    });
    expect(sameResult).toBe(true);
    expect(revealedSecrets).toBe(2);
    expect(appliedDetailUpdates).toBe(1);
    expect(isSelectedConnectionCurrent(null, "conn-b")).toBe(false);
    expect(
      areDeliveryFiltersEqual(
        { status: "dead_letter", connectionId: "conn-a" },
        { status: "dead_letter", connectionId: "conn-a" },
      ),
    ).toBe(true);
    expect(
      areDeliveryFiltersEqual(
        { status: "dead_letter", connectionId: "conn-a" },
        { status: "sent", connectionId: "conn-a" },
      ),
    ).toBe(false);
    expect(
      areDeliveryFiltersEqual(
        { status: "dead_letter", connectionId: "conn-a" },
        { status: "dead_letter", connectionId: "conn-b" },
      ),
    ).toBe(false);

    const q1 = enqueueEphemeralSecret<string>([], "nech_pat_alpha");
    const q2 = enqueueEphemeralSecret(q1, "whsec_bravo");
    expect(q2).toEqual(["nech_pat_alpha", "whsec_bravo"]);
    const q3 = dismissCurrentEphemeralSecret(q2);
    expect(q3).toEqual(["whsec_bravo"]);
    expect(dismissCurrentEphemeralSecret(q3)).toEqual([]);
  });

  test("runRedriveWithLiveFilterReload reloads with mid-flight filter changes and skips reload after tab switch or failure", async () => {
    let activeTab: "connections" | "deliveries" = "deliveries";
    let currentFilters: DeliveryFilterState = {
      status: "dead_letter",
      connectionId: "conn-a",
    };
    const reloadedFilters: DeliveryFilterState[] = [];

    const reloaded = await runRedriveWithLiveFilterReload({
      executeRedrive: async () => {
        await Promise.resolve();
        currentFilters = { status: "sent", connectionId: "conn-b" };
        return true;
      },
      getActiveTab: () => activeTab,
      getCurrentFilters: () => currentFilters,
      reloadDeliveries: async (filters) => {
        reloadedFilters.push(filters);
      },
    });
    expect(reloaded).toEqual({ status: "sent", connectionId: "conn-b" });
    expect(reloadedFilters).toEqual([
      { status: "sent", connectionId: "conn-b" },
    ]);

    const afterTabSwitch = await runRedriveWithLiveFilterReload({
      executeRedrive: async () => {
        await Promise.resolve();
        activeTab = "connections";
        return true;
      },
      getActiveTab: () => activeTab,
      getCurrentFilters: () => currentFilters,
      reloadDeliveries: async (filters) => {
        reloadedFilters.push(filters);
      },
    });
    expect(afterTabSwitch).toBeNull();
    expect(reloadedFilters).toHaveLength(1);

    activeTab = "deliveries";
    const afterFailure = await runRedriveWithLiveFilterReload({
      executeRedrive: async () => {
        await Promise.resolve();
        return false;
      },
      getActiveTab: () => activeTab,
      getCurrentFilters: () => currentFilters,
      reloadDeliveries: async (filters) => {
        reloadedFilters.push(filters);
      },
    });
    expect(afterFailure).toBeNull();
    expect(reloadedFilters).toHaveLength(1);
  });

  test("[control:b11-web-scopes] validates all 17 participant scopes and approves OAuth decisions carrying requests, artefacts, handoffs, knowledge, and memory scopes", async () => {
    expect(ALL_PARTICIPANT_SCOPES).toHaveLength(17);
    for (const scope of ALL_PARTICIPANT_SCOPES) {
      expect(isParticipantScopeDto(scope)).toBe(true);
    }
    expect(isParticipantScopeDto("admin:all")).toBe(false);
    expect(parseScopeArray([...ALL_PARTICIPANT_SCOPES])).toEqual(
      ALL_PARTICIPANT_SCOPES,
    );
    expect(parseScopeArray(["requests:read", "invalid:scope"])).toBeUndefined();

    const wsId = "33333333-3333-4333-8333-333333333333";
    const connId = "44444444-4444-4444-8444-444444444444";
    const approvedInputs: unknown[] = [];
    const deps: OAuthDecisionRouteDeps = {
      getAccessToken: async () => ({
        authenticated: true,
        accessToken: "human-access-token",
        userId: "55555555-5555-4555-8555-555555555555",
        email: "owner@example.com",
      }),
      validateOAuthAuthorize: async () => ({
        ok: true,
        status: 200,
        data: {
          valid: true,
          clientId: "11111111-1111-4111-8111-111111111111",
          clientName: "B11 Agent",
          redirectUri: "http://127.0.0.1:49152/callback",
          resource: "http://127.0.0.1:3701/mcp",
          codeChallenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
          scopes: ["messages:read", "requests:read", "requests:write"],
        },
      }),
      approveOAuthAuthorization: async (_token, _ws, input) => {
        approvedInputs.push(input);
        return {
          ok: true,
          status: 201,
          data: {
            code: "nech_oc_1",
            redirectTo: "http://127.0.0.1:49152/callback?code=nech_oc_1",
            workspaceId: wsId,
            connectionId: connId,
            scopes: ["requests:read", "requests:write"],
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          },
        };
      },
    };

    const req = new NextRequest(`${DEFAULT_WEB_ORIGIN}/api/oauth/decision`, {
      method: "POST",
      headers: {
        origin: DEFAULT_WEB_ORIGIN,
        host: "localhost:3700",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        decision: "approve",
        source: "inline",
        workspaceId: wsId,
        scopes: ["requests:read", "requests:write"],
        target: {
          mode: "create",
          displayName: "B11 Agent",
          participantKind: "agent",
          provider: "chatgpt",
        },
        request: {
          client_id: "11111111-1111-4111-8111-111111111111",
          redirect_uri: "http://127.0.0.1:49152/callback",
          response_type: "code",
          code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
          code_challenge_method: "S256",
          scope: "messages:read requests:read requests:write",
          resource: "http://127.0.0.1:3701/mcp",
        },
      }),
    });
    const res = await handleOAuthDecisionPost(req, deps);
    expect(res.status).toBe(200);
    expect(approvedInputs).toHaveLength(1);
  });
});

test("login preserves only typed workspace navigation and thread targets", () => {
  const id = "abcdef12-3456-4789-abcd-123456789012";
  for (const path of ["/w/team/channels/general", "/w/team/dm/" + id]) {
    for (const view of [
      "threads",
      "tasks",
      "knowledge",
      "memory",
      "members",
      "instructions",
    ]) {
      expect(
        sanitizeReturnUrl(
          path +
            "?view=" +
            view +
            "&thread=" +
            id.toUpperCase() +
            "&message=" +
            id +
            "&extra=x",
        ),
      ).toBe(path + "?view=" + view + "&thread=" + id + "&message=" + id);
    }
    expect(
      sanitizeReturnUrl(path + "?view=other&thread=no&message=" + id),
    ).toBe(path);
    expect(sanitizeReturnUrl(path + "?message=" + id)).toBe(path);
    const picture = encodeURIComponent(id + ":1");
    for (const kept of [
      "?picture=" + picture,
      "?thread=" + id + "&threadPicture=" + picture,
    ])
      expect(sanitizeReturnUrl(path + kept)).toBe(path + kept);
    for (const refused of [
      "?threadPicture=" + picture,
      "?picture=" + id,
      "?picture=" + id + ":x",
      "?picture=" + picture + "&picture=" + picture,
    ])
      expect(sanitizeReturnUrl(path + refused)).toBe(path);
  }
  for (const [view, field] of [
    ["agents", "participantId"],
    ["knowledge", "knowledgeRequestId"],
    ["memory", "memoryId"],
  ] as const) {
    const path = "/w/team/" + view;
    expect(
      sanitizeReturnUrl(path + "?extra=x&" + field + "=" + id.toUpperCase()),
    ).toBe(path + "?" + field + "=" + id);
    expect(sanitizeReturnUrl(path + "?scope=team&" + field + "=invalid")).toBe(
      path,
    );
  }
  for (const scope of ["personal", "conversation", "workspace"]) {
    const path = "/w/team/memory?scope=" + scope + "&memoryId=" + id;
    expect(sanitizeReturnUrl(path + "&query=x")).toBe(path);
  }
});

test("billing retains only a unique checkout result", () => {
  const path = "/w/team/billing";
  for (const result of ["success", "cancel"])
    expect(
      sanitizeReturnUrl(path + "?checkout=" + result + "&session=private"),
    ).toBe(path + "?checkout=" + result);
  for (const query of ["bad", "success&checkout=cancel"])
    expect(sanitizeReturnUrl(path + "?checkout=" + query)).toBe(path);
});

test("keeps Activity tabs and channel audit return paths", () => {
  expect(sanitizeReturnUrl("/w/team/activity?tab=exports&token=test")).toBe(
    "/w/team/activity?tab=exports",
  );
  expect(sanitizeReturnUrl("/w/team/channels/general?view=audit")).toBe(
    "/w/team/channels/general?view=audit",
  );
});

test("[control:cimd-cookie-bounds] pending OAuth cookie supports 2048-char CIMD client_id inside 3500 bytes, rejects 2049-char and 3501-byte payloads, and approves CIMD decisions", async () => {
  const issuedAtMs = 1_700_000_000_000;
  const cimdPrefix = "https://agent.acme.dev/oauth/";
  const longCimd2048 = `${cimdPrefix}${"a".repeat(2048 - cimdPrefix.length)}`;
  expect(longCimd2048).toHaveLength(2048);

  const encoded2048 = encodePendingOAuthCookie({
    client_id: longCimd2048,
    redirect_uri: "https://agent.acme.dev/cb",
    response_type: "code",
    code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    code_challenge_method: "S256",
    issuedAtMs,
  });
  expect(encoded2048.ok).toBe(true);
  if (!encoded2048.ok) {
    throw new Error("expected 2048-char CIMD cookie to fit inside 3500 bytes");
  }
  expect(encoded2048.value.length).toBeLessThanOrEqual(3500);
  const decoded2048 = decodePendingOAuthCookie(encoded2048.value, issuedAtMs);
  expect(decoded2048.ok).toBe(true);
  if (decoded2048.ok) {
    expect(decoded2048.value.client_id).toBe(longCimd2048);
    expect(Object.keys(decoded2048.value)).not.toContain("logo_uri");
    expect(Object.keys(decoded2048.value)).not.toContain("client_uri");
    expect(Object.keys(decoded2048.value)).not.toContain("policy_uri");
    expect(Object.keys(decoded2048.value)).not.toContain("tos_uri");
  }

  const tooLongCimd2049 = `${longCimd2048}b`;
  const encoded2049 = encodePendingOAuthCookie({
    client_id: tooLongCimd2049,
    redirect_uri: "https://agent.acme.dev/cb",
    response_type: "code",
    code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    code_challenge_method: "S256",
    issuedAtMs,
  });
  expect(encoded2049.ok).toBe(true);
  if (encoded2049.ok) {
    expect(decodePendingOAuthCookie(encoded2049.value, issuedAtMs)).toEqual({
      ok: false,
      reason: "malformed",
    });
  }

  const overflowCimd = encodePendingOAuthCookie({
    client_id: longCimd2048,
    redirect_uri: `https://agent.acme.dev/${"r".repeat(600)}`,
    response_type: "code",
    code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    code_challenge_method: "S256",
    scope: "messages:read messages:send",
    state: "s".repeat(128),
    issuedAtMs,
  });
  expect(overflowCimd).toEqual({ ok: false, reason: "too_large" });

  const cimdClientId = "https://agent.acme.dev/oauth/client.json";
  const cimdParams = {
    client_id: cimdClientId,
    redirect_uri: "https://agent.acme.dev/callback",
    response_type: "code",
    code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    code_challenge_method: "S256",
    scope: "messages:read",
    resource: "http://127.0.0.1:3701/mcp",
    state: "cimd-cookie-state",
  };
  const cookieRes = encodePendingOAuthCookie({
    ...cimdParams,
    issuedAtMs: Date.now(),
  });
  expect(cookieRes.ok).toBe(true);
  if (!cookieRes.ok) {
    throw new Error("expected CIMD cookie encoding to succeed");
  }
  const approvedClients: string[] = [];
  const wsId = "33333333-3333-4333-8333-333333333333";
  const connId = "44444444-4444-4444-8444-444444444444";
  const decisionRes = await handleOAuthDecisionPost(
    new NextRequest(`${DEFAULT_WEB_ORIGIN}/api/oauth/decision`, {
      method: "POST",
      headers: {
        origin: DEFAULT_WEB_ORIGIN,
        "content-type": "application/json",
        cookie: `${getPendingOAuthCookieName()}=${cookieRes.value}`,
      },
      body: JSON.stringify({
        decision: "approve",
        source: "cookie",
        requestFingerprint: computePendingOAuthRequestFingerprint(cimdParams),
        workspaceId: wsId,
        scopes: ["messages:read"],
        target: { mode: "existing", connectionId: connId },
      }),
    }),
    {
      getAccessToken: async () => ({
        authenticated: true,
        accessToken: "jwt-token",
        userId: "55555555-5555-4555-8555-555555555555",
        email: "owner@example.com",
      }),
      validateOAuthAuthorize: async () => ({
        ok: true,
        status: 200,
        data: {
          valid: true,
          clientId: cimdClientId,
          clientIdKind: "cimd",
          clientIdHost: "agent.acme.dev",
          clientName: "Acme CIMD",
          redirectUri: cimdParams.redirect_uri,
          resource: cimdParams.resource,
          codeChallenge: cimdParams.code_challenge,
          scopes: ["messages:read"],
          state: cimdParams.state,
        },
      }),
      approveOAuthAuthorization: async (_token, _ws, input) => {
        approvedClients.push(input.clientId);
        return {
          ok: true,
          status: 201,
          data: {
            code: "nech_oc_cimd",
            redirectTo: `${input.redirectUri}?code=nech_oc_cimd&state=${cimdParams.state}`,
            workspaceId: wsId,
            connectionId: connId,
            scopes: ["messages:read"],
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          },
        };
      },
    },
  );
  expect(decisionRes.status).toBe(200);
  expect(approvedClients).toEqual([cimdClientId]);
});

test("regression (S7): extracts original client IP, builds signed attestation headers, and forwards clientIp through OAuth decision route", async () => {
  expect(
    extractOriginalClientIp(
      new Headers({
        "x-vercel-forwarded-for": "203.0.113.10",
        "x-real-ip": "198.51.100.1",
        "x-forwarded-for": "1.1.1.1, 198.51.100.2",
      }),
    ),
  ).toBe("203.0.113.10");
  expect(
    extractOriginalClientIp(
      new Headers({
        "x-forwarded-for": "1.1.1.1, [2001:db8:1:2::5%eth0]",
      }),
    ),
  ).toBe("2001:db8:1:2::5");
  expect(
    extractOriginalClientIp(new Headers({ "x-forwarded-for": "not-an-ip" })),
  ).toBeUndefined();

  const secret = "s7-app-client-ip-secret-value-at-least-32-bytes";
  const nowMs = Date.parse("2026-12-20T20:00:00.000Z");
  const signed = buildClientIpAttestationHeaders(
    "203.0.113.42",
    { NECH_INTERNAL_CLIENT_IP_SECRET: secret },
    nowMs,
  );
  expect(signed[INTERNAL_CLIENT_IP_HEADER]).toBe("203.0.113.42");
  expect(signed[INTERNAL_CLIENT_IP_SIG_HEADER]).toMatch(
    /^v1\.\d+\.[A-Za-z0-9_-]{43}$/,
  );
  expect(
    buildClientIpAttestationHeaders(
      "203.0.113.42",
      { NECH_INTERNAL_CLIENT_IP_SECRET: "too-short" },
      nowMs,
    ),
  ).toEqual({});
  expect(buildClientIpAttestationHeaders("203.0.113.42", {}, nowMs)).toEqual(
    {},
  );

  const seenValidateIps: (string | undefined)[] = [];
  const seenApproveIps: (string | undefined)[] = [];
  const wsId = "33333333-3333-4333-8333-333333333333";
  const connId = "44444444-4444-4444-8444-444444444444";
  const cimdClientId = "https://agent.acme.dev/oauth/client.json";
  const res = await handleOAuthDecisionPost(
    new NextRequest(`${DEFAULT_WEB_ORIGIN}/api/oauth/decision`, {
      method: "POST",
      headers: {
        origin: DEFAULT_WEB_ORIGIN,
        "content-type": "application/json",
        "x-vercel-forwarded-for": "203.0.113.55",
      },
      body: JSON.stringify({
        decision: "approve",
        source: "inline",
        request: {
          client_id: cimdClientId,
          redirect_uri: "https://agent.acme.dev/callback",
          response_type: "code",
          code_challenge: "a".repeat(43),
          code_challenge_method: "S256",
          scope: "messages:read",
          resource: "https://api.nech.ai/mcp",
          state: "s7-state",
        },
        workspaceId: wsId,
        scopes: ["messages:read"],
        target: { mode: "existing", connectionId: connId },
      }),
    }),
    {
      getAccessToken: async () => ({
        authenticated: true,
        accessToken: "jwt-token",
        userId: "55555555-5555-4555-8555-555555555555",
        email: "owner@example.com",
      }),
      validateOAuthAuthorize: async (_params, options) => {
        seenValidateIps.push(options?.clientIp);
        return {
          ok: true,
          status: 200,
          data: {
            valid: true,
            clientId: cimdClientId,
            clientIdKind: "cimd",
            clientIdHost: "agent.acme.dev",
            clientName: "Acme CIMD",
            redirectUri: "https://agent.acme.dev/callback",
            resource: "https://api.nech.ai/mcp",
            codeChallenge: "a".repeat(43),
            scopes: ["messages:read"],
            state: "s7-state",
          },
        };
      },
      approveOAuthAuthorization: async (_token, _ws, input, options) => {
        seenApproveIps.push(options?.clientIp);
        return {
          ok: true,
          status: 201,
          data: {
            code: "nech_oc_s7",
            redirectTo: `${input.redirectUri}?code=nech_oc_s7&state=s7-state`,
            workspaceId: wsId,
            connectionId: connId,
            scopes: ["messages:read"],
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          },
        };
      },
    },
  );
  expect(res.status).toBe(200);
  expect(seenValidateIps).toEqual(["203.0.113.55"]);
  expect(seenApproveIps).toEqual(["203.0.113.55"]);
});

test("[control:library-picture-return] signing in keeps a single picture version on the file page", () => {
  const id = "abcdef12-3456-4789-abcd-123456789012";
  const version = "abcd4567-3456-4789-abcd-123456789012";
  const file = `/w/team/artefacts?artefactId=${id}`;
  expect(sanitizeReturnUrl(`${file}&picture=${version}`)).toBe(
    `${file}&picture=${version}`,
  );
  for (const value of ["bad", `${version}&picture=${version}`]) {
    expect(sanitizeReturnUrl(`${file}&picture=${value}`)).toBe(file);
  }
});

test("[control:held-picture-sign-in] a sign-in keeps the large picture of a waiting text on Home and on Knowledge", () => {
  const id = "abcdef12-3456-4789-abcd-123456789012";
  const picture = `heldPicture=${encodeURIComponent(`${id}:1`)}`;
  for (const kept of [
    `/w/team?report=${id}&${picture}`,
    `/w/team/knowledge?${picture}`,
    `/w/team/knowledge?knowledgeRequestId=${id}&${picture}`,
  ])
    expect(sanitizeReturnUrl(kept)).toBe(kept);
  for (const [address, clean] of [
    [`/w/team?${picture}`, "/w/team"],
    [`/w/team/memory?${picture}`, "/w/team/memory"],
    [`/w/team/knowledge?heldPicture=${id}`, "/w/team/knowledge"],
    [`/w/team/knowledge?${picture}&${picture}`, "/w/team/knowledge"],
  ] as const)
    expect(sanitizeReturnUrl(address)).toBe(clean);
});
