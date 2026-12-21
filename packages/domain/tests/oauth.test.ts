import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { Effect, Exit, Schema } from "effect";
import {
  ApproveOAuthInputSchema,
  CURSOR_OAUTH_REDIRECT_URI,
  canonicalizeOAuthResource,
  matchesRegisteredRedirectUri,
  parseApproveOAuthCommand,
  parseCanonicalPublicOrigin,
  parseListSigningSecretsCommand,
  parseOAuthScopeString,
  validateOAuthRedirectUri,
} from "../src";

describe("B10 pure OAuth 2.1 domain rules", () => {
  test("[control:b10-oauth-redirect] validates RFC 8252 loopback and public HTTPS redirect URIs and rejects obfuscated IPs, wildcards, fragments, and custom schemes", () => {
    const validCases: readonly {
      readonly uri: string;
      readonly kind: "loopback_ip" | "loopback_localhost" | "https";
    }[] = [
      { uri: "http://127.0.0.1:8787/callback", kind: "loopback_ip" },
      { uri: "http://[::1]:54321/oauth/cb", kind: "loopback_ip" },
      { uri: "http://localhost:3000/callback", kind: "loopback_localhost" },
      { uri: "https://client.example.com/oauth/callback", kind: "https" },
      { uri: "https://chat.openai.com/aip/callback?source=mcp", kind: "https" },
    ];
    for (const item of validCases) {
      const res = validateOAuthRedirectUri(item.uri);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.value.kind).toBe(item.kind);
      }
    }

    const rejected = [
      "",
      "http://example.com/cb",
      "http://0.0.0.0:8080/cb",
      "http://127.0.0.2:8080/cb",
      "http://0x7f000001/cb",
      "http://2130706433/cb",
      "http://0177.0.0.1/cb",
      "http://127.1/cb",
      "http://[::ffff:127.0.0.1]/cb",
      "https://169.254.169.254/cb",
      "https://10.0.0.1/cb",
      "https://[2001:db8::1]/cb",
      "https://*.example.com/cb",
      "https://client.example.com/cb#frag",
      "https://user:pass@client.example.com/cb",
      "https://intranet/cb",
      "https://app.local/cb",
      "https://app.localhost/cb",
      "javascript:alert(1)",
      "cursor://oauth/callback",
      "HTTP://127.0.0.1:49000/callback",
      "HTTPS://client.example.com/cb",
    ];
    for (const bad of rejected) {
      const res = validateOAuthRedirectUri(bad);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe("invalid_redirect_uri");
      }
    }

    const registered = [
      "http://127.0.0.1:8787/callback",
      "http://[::1]:8787/cb",
      "http://localhost:8787/local",
      "https://client.example.com/cb",
    ];
    expect(
      matchesRegisteredRedirectUri({
        registeredUris: registered,
        candidateUri: "http://127.0.0.1:59999/callback",
        mode: "authorize",
      }),
    ).toBe(true);
    expect(
      matchesRegisteredRedirectUri({
        registeredUris: registered,
        candidateUri: "http://[::1]:59999/cb",
        mode: "authorize",
      }),
    ).toBe(true);
    expect(
      matchesRegisteredRedirectUri({
        registeredUris: registered,
        candidateUri: "http://127.0.0.1:59999/callback",
        mode: "token",
      }),
    ).toBe(false);
    expect(
      matchesRegisteredRedirectUri({
        registeredUris: registered,
        candidateUri: "http://127.0.0.1:59999/other",
        mode: "authorize",
      }),
    ).toBe(false);
    expect(
      matchesRegisteredRedirectUri({
        registeredUris: registered,
        candidateUri: "http://localhost:59999/local",
        mode: "authorize",
      }),
    ).toBe(true);
    expect(
      matchesRegisteredRedirectUri({
        registeredUris: registered,
        candidateUri: "http://localhost:59999/local",
        mode: "token",
      }),
    ).toBe(false);
    expect(
      matchesRegisteredRedirectUri({
        registeredUris: registered,
        candidateUri: "https://client.example.com:8443/cb",
        mode: "authorize",
      }),
    ).toBe(false);
  });

  test("[control:b02-oauth-smuggling] allows only exact raw Cursor callback and rejects smuggled Cursor variants and cross-host loopback ports", () => {
    const exactCursor = validateOAuthRedirectUri(CURSOR_OAUTH_REDIRECT_URI);
    expect(exactCursor.ok).toBe(true);
    if (exactCursor.ok) {
      expect(exactCursor.value.kind).toBe("native_allowlisted");
      expect(exactCursor.value.protocol).toBe("cursor:");
      expect(exactCursor.value.redirectUri).toBe(CURSOR_OAUTH_REDIRECT_URI);
    }

    const smuggledCursorVariants = [
      "CURSOR://anysphere.cursor-mcp/oauth/callback",
      "cursor://anysphere.cursor-mcp/oauth/callback/",
      "cursor://anysphere.cursor-mcp/oauth/callback?next=https://evil.test",
      "cursor://anysphere.cursor-mcp/oauth/callback#frag",
      "cursor://anysphere.cursor-mcp/oauth/../oauth/callback",
      "cursor://anysphere.cursor-mcp:443/oauth/callback",
      "cursor://user@anysphere.cursor-mcp/oauth/callback",
      "cursor://anysphere.cursor-mcp/oauth/callback\\extra",
      "cursor://evil.cursor-mcp/oauth/callback",
      "vscode://anysphere.cursor-mcp/oauth/callback",
    ];
    for (const smuggled of smuggledCursorVariants) {
      const checked = validateOAuthRedirectUri(smuggled);
      expect(checked.ok, `expected rejection for ${smuggled}`).toBe(false);
      if (!checked.ok) {
        expect(checked.error.code).toBe("invalid_redirect_uri");
      }
    }

    expect(
      matchesRegisteredRedirectUri({
        registeredUris: [CURSOR_OAUTH_REDIRECT_URI],
        candidateUri: CURSOR_OAUTH_REDIRECT_URI,
        mode: "authorize",
      }),
    ).toBe(true);
    expect(
      matchesRegisteredRedirectUri({
        registeredUris: [CURSOR_OAUTH_REDIRECT_URI],
        candidateUri: `${CURSOR_OAUTH_REDIRECT_URI}?extra=1`,
        mode: "authorize",
      }),
    ).toBe(false);
    expect(
      matchesRegisteredRedirectUri({
        registeredUris: ["http://127.0.0.1:8787/cb"],
        candidateUri: "http://localhost:8787/cb",
        mode: "authorize",
      }),
    ).toBe(false);
    expect(
      matchesRegisteredRedirectUri({
        registeredUris: ["http://localhost:8787/cb"],
        candidateUri: "http://[::1]:8787/cb",
        mode: "authorize",
      }),
    ).toBe(false);
  });

  test("[control:b10-oauth-resource] canonicalizes RFC 8707 resource with omitted default, case and trailing-slash normalization, and rejects fragments, queries, and wrong targets", () => {
    const expected = "https://api.nech.ai/mcp";
    expect(canonicalizeOAuthResource(undefined, expected)).toEqual({
      ok: true,
      value: expected,
    });
    expect(
      canonicalizeOAuthResource("https://API.NECH.AI/mcp/", expected),
    ).toEqual({
      ok: true,
      value: expected,
    });
    expect(
      canonicalizeOAuthResource("https://api.nech.ai:443/mcp", expected),
    ).toEqual({
      ok: true,
      value: expected,
    });

    for (const bad of [
      "",
      "https://api.nech.ai/mcp#frag",
      "https://api.nech.ai/mcp?x=1",
      "https://api.nech.ai/v1/messages",
      "https://evil.example.com/mcp",
      "http://api.nech.ai/mcp",
    ]) {
      const res = canonicalizeOAuthResource(bad, expected);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe("invalid_target");
      }
    }
  });

  test("[control:b10-oauth-scopes-and-origins] validates participant scopes, public origins, and command parsers", async () => {
    expect(
      parseOAuthScopeString("messages:read messages:send messages:read"),
    ).toEqual({
      ok: true,
      value: ["messages:read", "messages:send"],
    });
    expect(parseOAuthScopeString("messages:read connections:admin").ok).toBe(
      false,
    );
    expect(parseOAuthScopeString("   ").ok).toBe(false);

    expect(
      parseCanonicalPublicOrigin(
        "https://api.nech.ai",
        "NECH_PUBLIC_API_URL",
        true,
      ),
    ).toEqual({ ok: true, value: "https://api.nech.ai" });
    expect(
      parseCanonicalPublicOrigin(
        "https://api.nech.ai/",
        "NECH_PUBLIC_API_URL",
        true,
      ).ok,
    ).toBe(false);
    expect(
      parseCanonicalPublicOrigin(
        "http://127.0.0.1:3701",
        "NECH_PUBLIC_API_URL",
        true,
      ).ok,
    ).toBe(false);
    expect(
      parseCanonicalPublicOrigin(
        "http://127.0.0.1:3701",
        "NECH_PUBLIC_API_URL",
        false,
      ),
    ).toEqual({ ok: true, value: "http://127.0.0.1:3701" });

    const parsedApprove = await Effect.runPromise(
      parseApproveOAuthCommand({
        clientId: randomUUID(),
        redirectUri: "http://127.0.0.1:8787/callback",
        codeChallenge: "A".repeat(43),
        codeChallengeMethod: "S256",
        scopes: ["messages:read"],
        target: {
          mode: "create",
          displayName: "Claude Desktop",
          participantKind: "agent",
        },
      }),
    );
    expect(parsedApprove.target.mode).toBe("create");
    expect(parsedApprove.clientIdentifier.kind).toBe("dcr");

    const parsedCimdApprove = await Effect.runPromise(
      parseApproveOAuthCommand({
        clientId: "https://agent.acme.dev/oauth/client.json",
        redirectUri: "https://agent.acme.dev/callback",
        codeChallenge: "A".repeat(43),
        codeChallengeMethod: "S256",
        scopes: ["messages:read"],
        target: {
          mode: "create",
          displayName: "Acme CIMD",
          participantKind: "agent",
        },
      }),
    );
    expect(parsedCimdApprove.clientIdentifier).toEqual({
      kind: "cimd",
      clientIdUri: "https://agent.acme.dev/oauth/client.json",
      hostname: "agent.acme.dev",
    });

    for (const badClientId of [
      "https://agent.acme.dev/",
      "https://agent.acme.dev/client.json?x=1",
      "https://service.local/client.json",
      "not-a-uuid-or-url",
    ]) {
      const badExit = await Effect.runPromiseExit(
        parseApproveOAuthCommand({
          clientId: badClientId,
          redirectUri: "http://127.0.0.1:8787/callback",
          codeChallenge: "A".repeat(43),
          codeChallengeMethod: "S256",
          scopes: ["messages:read"],
          target: {
            mode: "create",
            displayName: "Bad CIMD",
            participantKind: "agent",
          },
        }),
      );
      expect(Exit.isFailure(badExit)).toBe(true);
    }

    const nulProviderCreate = Schema.decodeUnknownExit(ApproveOAuthInputSchema)(
      {
        clientId: randomUUID(),
        redirectUri: "http://127.0.0.1:8787/callback",
        codeChallenge: "A".repeat(43),
        codeChallengeMethod: "S256",
        scopes: ["messages:read"],
        target: {
          mode: "create",
          displayName: "Claude Desktop",
          participantKind: "agent",
          provider: "p\u0000",
        },
      },
    );
    expect(Exit.isFailure(nulProviderCreate)).toBe(true);

    const nulProviderExisting = Schema.decodeUnknownExit(
      ApproveOAuthInputSchema,
    )({
      clientId: randomUUID(),
      redirectUri: "http://127.0.0.1:8787/callback",
      codeChallenge: "A".repeat(43),
      codeChallengeMethod: "S256",
      scopes: ["messages:read"],
      target: {
        mode: "existing-participant",
        participantId: randomUUID(),
        provider: "p\u0000",
      },
    });
    expect(Exit.isFailure(nulProviderExisting)).toBe(true);

    const connId = randomUUID();
    const parsedListSecrets = await Effect.runPromise(
      parseListSigningSecretsCommand({ connectionId: connId }),
    );
    expect(String(parsedListSecrets.connectionId)).toBe(connId);

    const allSeventeenScopeString = [
      "messages:send",
      "messages:read",
      "channels:write",
      "conversations:write",
      "requests:read",
      "requests:write",
      "artefacts:read",
      "artefacts:write",
      "handoffs:read",
      "handoffs:write",
      "knowledge:read",
      "knowledge:write",
      "memory:read",
      "memory:write",
      "approvals:read",
      "approvals:write",
      "invitations:write",
    ].join(" ");
    expect(allSeventeenScopeString.length).toBe(256);
    expect(allSeventeenScopeString.length).toBeLessThanOrEqual(512);
    const parsedAllSeventeen = parseOAuthScopeString(allSeventeenScopeString);
    expect(parsedAllSeventeen.ok).toBe(true);
    if (parsedAllSeventeen.ok) {
      expect(parsedAllSeventeen.value.length).toBe(17);
    }
    expect(parseOAuthScopeString("a".repeat(513)).ok).toBe(false);
    const parsedSeventeenApprove = await Effect.runPromise(
      parseApproveOAuthCommand({
        clientId: randomUUID(),
        redirectUri: "http://127.0.0.1:8787/callback",
        codeChallenge: "A".repeat(43),
        codeChallengeMethod: "S256",
        scopes: [
          "messages:send",
          "messages:read",
          "channels:write",
          "conversations:write",
          "requests:read",
          "requests:write",
          "artefacts:read",
          "artefacts:write",
          "handoffs:read",
          "handoffs:write",
          "knowledge:read",
          "knowledge:write",
          "memory:read",
          "memory:write",
          "approvals:read",
          "approvals:write",
          "invitations:write",
        ],
        target: {
          mode: "existing",
          connectionId: connId,
        },
      }),
    );
    expect(parsedSeventeenApprove.scopes.length).toBe(17);
  });
});
