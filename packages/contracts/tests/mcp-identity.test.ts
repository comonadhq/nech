import { describe, expect, test } from "bun:test";
import {
  buildDirectorySubmissionMetadata,
  buildMcpServerInfo,
  buildOAuthAuthorizationServerMetadata,
  buildOAuthProtectedResourceMetadata,
  classifyClientMetadataHostRelation,
  MAX_INLINE_ICON_BYTES,
  MAX_SERVER_INFO_JSON_CHARS,
  NECH_BRAND_NAME,
  NECH_COMPANY_NUMBER,
  NECH_ICON_PNG_URL,
  NECH_INLINE_ICON_DATA_URI,
  NECH_MCP_DOCS_URL,
  NECH_OPERATOR_NAME,
  NECH_RESOURCE_NAME,
  NECH_SERVER_NAME,
  NECH_SERVER_TITLE,
  NECH_WEBSITE_URL,
  validateCimdClientIdUri,
  validateClientMetadataUri,
} from "../src";

function decodePngDataUri(dataUri: string): Uint8Array {
  const prefix = "data:image/png;base64,";
  expect(dataUri.startsWith(prefix)).toBe(true);
  const raw = atob(dataUri.slice(prefix.length));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) {
    bytes[i] = raw.charCodeAt(i);
  }
  return bytes;
}

describe("MCP server identity, OAuth discovery metadata, and RFC 7591 URI validation", () => {
  test("[control:mcp-server-info] builds a full Implementation with inline 128x128 PNG under 10 KB first, HTTPS PNG second, zero inline SVG, and JSON under 16000 chars", () => {
    const info = buildMcpServerInfo();
    expect(info.name).toBe(NECH_SERVER_NAME);
    expect(info.title).toBe(NECH_SERVER_TITLE);
    expect(info.version).toBe("0.1.0");
    expect(info.websiteUrl).toBe(NECH_WEBSITE_URL);
    expect(info.description).toContain(NECH_OPERATOR_NAME);

    expect(info.icons).toHaveLength(2);
    const [inlineIcon, httpsIcon] = info.icons;
    expect(inlineIcon).toBeDefined();
    expect(httpsIcon).toBeDefined();
    if (inlineIcon === undefined || httpsIcon === undefined) return;

    expect(inlineIcon.src).toBe(NECH_INLINE_ICON_DATA_URI);
    expect(inlineIcon.src.startsWith("data:image/png;base64,")).toBe(true);
    expect(inlineIcon.src).not.toContain("image/svg");
    expect(inlineIcon.mimeType).toBe("image/png");
    expect(inlineIcon.sizes).toEqual(["128x128"]);

    expect(httpsIcon.src).toBe(NECH_ICON_PNG_URL);
    expect(httpsIcon.mimeType).toBe("image/png");
    expect(httpsIcon.sizes).toEqual(["128x128"]);

    const decoded = decodePngDataUri(inlineIcon.src);
    expect(decoded.byteLength).toBeGreaterThan(100);
    expect(decoded.byteLength).toBeLessThan(MAX_INLINE_ICON_BYTES);
    expect(inlineIcon.src.length).toBeLessThan(MAX_INLINE_ICON_BYTES);
    expect(Array.from(decoded.subarray(0, 8))).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    const view = new DataView(
      decoded.buffer,
      decoded.byteOffset,
      decoded.byteLength,
    );
    expect(view.getUint32(16, false)).toBe(128);
    expect(view.getUint32(20, false)).toBe(128);

    const wire = JSON.stringify(info);
    expect(wire.length).toBeLessThan(MAX_SERVER_INFO_JSON_CHARS);
    expect(wire).not.toContain("data:image/svg");
  });

  test("[control:mcp-oauth-discovery] builds RFC 9728, RFC 8414, and directory metadata from one source of truth without advertising unpublished or invalid URLs", () => {
    const prm = buildOAuthProtectedResourceMetadata({
      resource: "https://api.nech.ai/mcp",
      authorizationServers: ["https://api.nech.ai"],
      scopesSupported: ["messages:read", "messages:send"],
    });
    expect(prm).toEqual({
      resource: "https://api.nech.ai/mcp",
      resource_name: NECH_RESOURCE_NAME,
      authorization_servers: ["https://api.nech.ai"],
      bearer_methods_supported: ["header"],
      scopes_supported: ["messages:read", "messages:send"],
      resource_documentation: NECH_MCP_DOCS_URL,
    });
    expect("resource_policy_uri" in prm).toBe(false);
    expect("resource_tos_uri" in prm).toBe(false);

    const asDoc = buildOAuthAuthorizationServerMetadata({
      issuer: "https://api.nech.ai",
      authorizationEndpoint: "https://app.nech.ai/oauth/authorize",
      tokenEndpoint: "https://api.nech.ai/oauth/token",
      registrationEndpoint: "https://api.nech.ai/oauth/register",
      revocationEndpoint: "https://api.nech.ai/oauth/revoke",
      scopesSupported: ["messages:read", "messages:send"],
    });
    expect(asDoc).toEqual({
      issuer: "https://api.nech.ai",
      authorization_endpoint: "https://app.nech.ai/oauth/authorize",
      token_endpoint: "https://api.nech.ai/oauth/token",
      registration_endpoint: "https://api.nech.ai/oauth/register",
      revocation_endpoint: "https://api.nech.ai/oauth/revoke",
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      revocation_endpoint_auth_methods_supported: ["none"],
      client_id_metadata_document_supported: true,
      scopes_supported: ["messages:read", "messages:send"],
      service_documentation: NECH_MCP_DOCS_URL,
    });
    expect("op_policy_uri" in asDoc).toBe(false);
    expect("op_tos_uri" in asDoc).toBe(false);
    expect("jwks_uri" in asDoc).toBe(false);
    expect("subject_types_supported" in asDoc).toBe(false);

    const enabledUrls = {
      documentationUrl: NECH_MCP_DOCS_URL,
      privacyPolicyUrl: "https://nech.ai/privacy",
      termsOfServiceUrl: "https://nech.ai/terms",
      supportUrl: "https://nech.ai/support",
    };
    const prmWithPolicy = buildOAuthProtectedResourceMetadata({
      resource: "https://api.nech.ai/mcp",
      authorizationServers: ["https://api.nech.ai"],
      scopesSupported: ["messages:read"],
      urls: enabledUrls,
    });
    expect(prmWithPolicy.resource_policy_uri).toBe("https://nech.ai/privacy");
    expect(prmWithPolicy.resource_tos_uri).toBe("https://nech.ai/terms");

    const asWithPolicy = buildOAuthAuthorizationServerMetadata({
      issuer: "https://api.nech.ai",
      authorizationEndpoint: "https://app.nech.ai/oauth/authorize",
      tokenEndpoint: "https://api.nech.ai/oauth/token",
      registrationEndpoint: "https://api.nech.ai/oauth/register",
      revocationEndpoint: "https://api.nech.ai/oauth/revoke",
      scopesSupported: ["messages:read"],
      urls: enabledUrls,
    });
    expect(asWithPolicy.op_policy_uri).toBe("https://nech.ai/privacy");
    expect(asWithPolicy.op_tos_uri).toBe("https://nech.ai/terms");

    const poisoned = buildOAuthProtectedResourceMetadata({
      resource: "https://api.nech.ai/mcp",
      authorizationServers: ["https://api.nech.ai"],
      scopesSupported: ["messages:read"],
      urls: {
        documentationUrl: "http://nech.ai/docs/mcp",
        privacyPolicyUrl: "javascript:alert(1)",
        termsOfServiceUrl: "https://127.0.0.1/terms",
      },
    });
    expect(poisoned.resource_documentation).toBeUndefined();
    expect(poisoned.resource_policy_uri).toBeUndefined();
    expect(poisoned.resource_tos_uri).toBeUndefined();

    const dir = buildDirectorySubmissionMetadata(enabledUrls);
    expect(dir.title).toBe(NECH_BRAND_NAME);
    expect(dir.operatorName).toBe(NECH_OPERATOR_NAME);
    expect(dir.companyNumber).toBe(NECH_COMPANY_NUMBER);
    expect(dir.websiteUrl).toBe(NECH_WEBSITE_URL);
    expect(dir.privacyPolicyUrl).toBe("https://nech.ai/privacy");
    expect(dir.termsOfServiceUrl).toBe("https://nech.ai/terms");
    expect(dir.supportUrl).toBe("https://nech.ai/support");
  });

  test("[control:mcp-client-uri-grammar] accepts valid public HTTPS metadata URIs and rejects hostile schemes, private hosts, Unicode, userinfo, bad ports, and logo fragments", () => {
    const validLogoCases = [
      ["https://example.com/logo.png", "example.com"],
      ["https://EXAMPLE.COM:443/assets/icon.png?v=2", "example.com"],
      ["https://cdn.claude.ai:8443/icons/app.webp", "cdn.claude.ai"],
      ["https://xn--bcher-kva.com/logo.png", "xn--bcher-kva.com"],
      ["https://a.co/i.png", "a.co"],
    ] as const;
    for (const [uri, expectedHost] of validLogoCases) {
      const res = validateClientMetadataUri(uri, "logo_uri");
      expect(res).toEqual({ ok: true, uri, hostname: expectedHost });
    }

    const fragmentOk = validateClientMetadataUri(
      "https://example.com/legal#privacy",
      "policy_uri",
    );
    expect(fragmentOk).toEqual({
      ok: true,
      uri: "https://example.com/legal#privacy",
      hostname: "example.com",
    });

    const logoFragment = validateClientMetadataUri(
      "https://example.com/logo.svg#icon",
      "logo_uri",
    );
    expect(logoFragment.ok).toBe(false);

    const rejectedCases: readonly string[] = [
      "",
      `https://example.com/${"a".repeat(2040)}`,
      "http://example.com/logo.png",
      "http://127.0.0.1:8787/logo.png",
      "http://localhost:3000/logo.png",
      "cursor://anysphere.cursor-mcp/oauth/callback",
      "HTTPS://example.com/logo.png",
      "javascript:alert(1)",
      "data:image/png;base64,AAAA",
      "file:///etc/passwd",
      "https://user:pass@example.com/logo.png",
      "https://example.com:0/logo.png",
      "https://example.com:0443/logo.png",
      "https://example.com:65536/logo.png",
      "https://example.com:/logo.png",
      "https://127.0.0.1/logo.png",
      "https://169.254.169.254/latest/meta-data",
      "https://0x7f.0x0.0x0.0x1/logo.png",
      "https://0177.0.0.1/logo.png",
      "https://2130706433/logo.png",
      "https://[::1]/logo.png",
      "https://[2001:db8::1]/logo.png",
      "https://intranet/logo.png",
      "https://api.localhost/logo.png",
      "https://service.local/logo.png",
      "https://db.internal/logo.png",
      "https://app.test/logo.png",
      "https://app.example/logo.png",
      "https://app.invalid/logo.png",
      "https://app.onion/logo.png",
      "https://example.123/logo.png",
      "https://example.com./logo.png",
      "https://-bad.example.com/logo.png",
      "https://bad-.example.com/logo.png",
      "https://bücher.com/logo.png",
      "https://example.com/logo.png ",
      " https://example.com/logo.png",
      "https://example.com/a\nb",
      "https://example.com/a\u0085b",
      "https://example.com/a\\b",
      "https://example.com/*",
      'https://example.com/"onclick=1',
      "https://example.com/<script>",
    ];
    for (const bad of rejectedCases) {
      expect(validateClientMetadataUri(bad, "client_uri").ok).toBe(false);
      expect(validateClientMetadataUri(bad, "logo_uri").ok).toBe(false);
    }
  });

  test("classifies RFC 7591 metadata host relationship against HTTPS and native redirect URIs", () => {
    expect(
      classifyClientMetadataHostRelation(
        "claude.ai",
        "https://claude.ai/api/mcp/auth_callback",
      ),
    ).toEqual({ kind: "same_host", metadataHost: "claude.ai" });
    expect(
      classifyClientMetadataHostRelation(
        "cdn.partner.com",
        "https://claude.ai/api/mcp/auth_callback",
      ),
    ).toEqual({
      kind: "different_host",
      metadataHost: "cdn.partner.com",
      redirectHost: "claude.ai",
    });
    expect(
      classifyClientMetadataHostRelation(
        "cursor.com",
        "cursor://anysphere.cursor-mcp/oauth/callback",
      ),
    ).toEqual({ kind: "native_redirect", metadataHost: "cursor.com" });
    expect(
      classifyClientMetadataHostRelation(
        "example.com",
        "http://127.0.0.1:8787/callback",
      ),
    ).toEqual({ kind: "native_redirect", metadataHost: "example.com" });
  });

  test("[control:cimd-discovery-metadata] validateCimdClientIdUri enforces strict non-normalized public HTTPS non-root URLs", () => {
    const validCases = [
      ["https://client.example.com/oauth/client.json", "client.example.com"],
      ["https://client.example.com/app/", "client.example.com"],
      ["https://xn--bcher-kva.com/mcp/meta.json", "xn--bcher-kva.com"],
      ["https://a.co/v1/client%20meta.json", "a.co"],
    ] as const;
    for (const [uri, expectedHost] of validCases) {
      expect(validateCimdClientIdUri(uri)).toEqual({
        ok: true,
        uri,
        hostname: expectedHost,
      });
    }

    const rejectedCases: readonly string[] = [
      "",
      "https://client.example.com",
      "https://client.example.com/",
      "https://client.example.com//client.json",
      "https://CLIENT.example.com/oauth/client.json",
      "HTTPS://client.example.com/oauth/client.json",
      "http://client.example.com/oauth/client.json",
      "https://client.example.com:443/oauth/client.json",
      "https://client.example.com:8443/oauth/client.json",
      "https://user:pass@client.example.com/oauth/client.json",
      "https://client.example.com/oauth/./client.json",
      "https://client.example.com/oauth/../client.json",
      "https://client.example.com/oauth/%2e/client.json",
      "https://client.example.com/oauth/%2E%2e/client.json",
      "https://client.example.com/oauth/a%2fb",
      "https://client.example.com/oauth/a%5cb",
      "https://client.example.com/oauth/a%00b",
      "https://client.example.com/oauth/a%2",
      "https://client.example.com/oauth/client.json?v=1",
      "https://client.example.com/oauth/client.json#frag",
      "https://127.0.0.1/oauth/client.json",
      "https://169.254.169.254/latest/meta-data",
      "https://[::1]/oauth/client.json",
      "https://0x7f.0x0.0x0.0x1/oauth/client.json",
      "https://localhost/oauth/client.json",
      "https://app.local/oauth/client.json",
      "https://app.internal/oauth/client.json",
      "https://app.example/oauth/client.json",
      "https://bücher.com/oauth/client.json",
      `https://client.example.com/${"a".repeat(2040)}`,
    ];
    for (const uri of rejectedCases) {
      expect(validateCimdClientIdUri(uri).ok).toBe(false);
    }
  });
});
