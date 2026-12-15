import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authenticateBearerToken,
  authenticateMcpOAuthToken,
  computePkceS256Challenge,
  generateOAuthToken,
  hashBearerToken,
  isMcpAccessToken,
  MCP_ACCESS_TOKEN_PREFIX,
  OAUTH_CODE_PREFIX,
  OAUTH_REFRESH_TOKEN_PREFIX,
  parseWorkspaceId,
  verifyPkceS256Challenge,
  type CredentialLookupStore,
  type OAuthAccessCredentialLookupRow,
} from "../src";

const RESOURCE = "https://api.nech.ai/mcp";

function must<T>(
  res:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: string },
): T {
  if (!res.ok) throw new Error(res.error);
  return res.value;
}

describe("B10 OAuth token generation, S256 PKCE, and MCP bearer authentication", () => {
  test("[control:b10-oauth-pkce] computes and verifies RFC 7636 S256 PKCE test vector and rejects bad lengths or mismatches", () => {
    const rfcVerifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    const rfcChallenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

    expect(computePkceS256Challenge(rfcVerifier)).toBe(rfcChallenge);
    expect(verifyPkceS256Challenge(rfcVerifier, rfcChallenge)).toBe(true);
    expect(verifyPkceS256Challenge("short", rfcChallenge)).toBe(false);
    expect(verifyPkceS256Challenge(`${rfcVerifier}x`, rfcChallenge)).toBe(
      false,
    );
    expect(verifyPkceS256Challenge(rfcVerifier, "A".repeat(42))).toBe(false);

    const code = generateOAuthToken(OAUTH_CODE_PREFIX);
    const access = generateOAuthToken(MCP_ACCESS_TOKEN_PREFIX);
    const refresh = generateOAuthToken(OAUTH_REFRESH_TOKEN_PREFIX);
    expect(code.rawToken.startsWith("nech_oc_")).toBe(true);
    expect(access.rawToken.startsWith("nech_mcp_")).toBe(true);
    expect(refresh.rawToken.startsWith("nech_mrf_")).toBe(true);
    expect(isMcpAccessToken(access.rawToken)).toBe(true);
    expect(isMcpAccessToken(code.rawToken)).toBe(false);
    expect(access.tokenHash).toBe(hashBearerToken(access.rawToken));
    expect(access.tokenHint).toBe(access.rawToken.slice(-4));
  });

  test("[control:b10-mcp-auth-derive] derives workspaceId from nech_mcp_ token, rejects mismatched workspace header, wrong audience, and blocks non-MCP bearer path", async () => {
    const wsA = must(parseWorkspaceId(randomUUID()));
    const wsB = must(parseWorkspaceId(randomUUID()));
    const credId = randomUUID();
    const partId = randomUUID();
    const connId = randomUUID();
    const access = generateOAuthToken(MCP_ACCESS_TOKEN_PREFIX);

    const row: OAuthAccessCredentialLookupRow = {
      credentialId: credId,
      workspaceId: wsA,
      participantId: partId,
      connectionId: connId,
      scopes: ["messages:read", "messages:send"],
      expiresAt: new Date(Date.now() + 3600_000),
      oauthResource: RESOURCE,
    };

    const store: CredentialLookupStore = {
      async consumeContactBudget() {
        return { ok: true, value: { _tag: "Allowed" } };
      },
      async lookupCredentialByHash() {
        return { ok: true, value: undefined };
      },
      async lookupOAuthAccessCredentialByHash(tokenHash, expectedResource) {
        if (tokenHash === access.tokenHash && expectedResource === RESOURCE) {
          return { ok: true, value: row };
        }
        return { ok: true, value: undefined };
      },
      async lookupHumanParticipant() {
        return { ok: true, value: undefined };
      },
      async listHumanWorkspaces() {
        return { ok: true, value: [] };
      },
      async lookupOutboxForWorker() {
        return { ok: true, value: undefined };
      },
      async consumeStreamTicket() {
        return { ok: true, value: undefined };
      },
    };

    const derived = await authenticateMcpOAuthToken(
      store,
      access.rawToken,
      RESOURCE,
    );
    expect(derived.ok).toBe(true);
    if (derived.ok) {
      expect(derived.value.workspaceId).toBe(wsA);
      expect(String(derived.value.connectionId)).toBe(connId);
      expect(derived.value.scopes).toEqual(["messages:read", "messages:send"]);
    }

    const matchingHeader = await authenticateMcpOAuthToken(
      store,
      access.rawToken,
      RESOURCE,
      wsA,
    );
    expect(matchingHeader.ok).toBe(true);

    const mismatchedHeader = await authenticateMcpOAuthToken(
      store,
      access.rawToken,
      RESOURCE,
      wsB,
    );
    expect(mismatchedHeader).toEqual({
      ok: false,
      error: { _tag: "Forbidden", reason: "credential workspace mismatch" },
    });

    const wrongAudience = await authenticateMcpOAuthToken(
      store,
      access.rawToken,
      "https://api.nech.ai/other",
    );
    expect(wrongAudience.ok).toBe(false);

    const expired = await authenticateMcpOAuthToken(
      store,
      access.rawToken,
      RESOURCE,
      undefined,
      () => new Date(Date.now() + 7200_000),
    );
    expect(expired.ok).toBe(false);

    const nonMcpBearer = await authenticateBearerToken(
      store,
      access.rawToken,
      wsA,
    );
    expect(nonMcpBearer).toEqual({
      ok: false,
      error: {
        _tag: "Unauthenticated",
        reason: "MCP OAuth access token cannot authenticate non-MCP endpoints",
      },
    });
  });
});
