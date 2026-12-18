import { describe, expect, test } from "bun:test";
import { NextRequest } from "next/server";
import {
  handleSetSigningSecretPost,
  type ConnectionsBffDeps,
} from "../src/lib/connections-bff-routes";
import {
  buildOutboundSecretPayload,
  extractOutboundEphemeralSecret,
} from "../src/lib/connections-model";

const VALID_CONNECTION_ID = "11111111-1111-4111-8111-111111111111";
const VALID_WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const SAMPLE_WHSEC = "whsec_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

function makeRequest(
  body: unknown,
  origin = "http://localhost:3700",
): NextRequest {
  return new NextRequest(
    `http://localhost:3700/api/workspaces/demo/connections/${VALID_CONNECTION_ID}/secrets`,
    {
      method: "POST",
      headers: {
        origin,
        host: "localhost:3700",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );
}

function makeDeps(
  onSetSecret: NonNullable<ConnectionsBffDeps["setSigningSecret"]>,
): ConnectionsBffDeps {
  return {
    resolveAdmin: async () => ({
      ok: true,
      accessToken: "jwt-token",
      workspaceId: VALID_WORKSPACE_ID,
      participantId: "55555555-5555-4555-8555-555555555555",
      role: "owner" as const,
    }),
    listCredentials: async () => ({
      ok: true,
      status: 200,
      data: { credentials: [] },
    }),
    listSigningSecrets: async () => ({
      ok: true,
      status: 200,
      data: { secrets: [] },
    }),
    rotateCredential: async () => ({ ok: true, status: 201, data: {} }),
    revokeCredential: async () => ({ ok: true, status: 200, data: {} }),
    revokeSigningSecret: async () => ({ ok: true, status: 200, data: {} }),
    setSigningSecret: onSetSecret,
  };
}

describe("Connections outbound secret import and generation UI/BFF", () => {
  test("[control:mcp-ui-outbound-secret] builds generate and import payloads, blocks echo on import, and enforces BFF validation", async () => {
    expect(buildOutboundSecretPayload("generate", "ignored")).toEqual({
      ok: true,
      body: { purpose: "outbound_sign" },
    });
    expect(buildOutboundSecretPayload("import", "")).toEqual({
      ok: false,
      error: "Paste a valid whsec_ receiver signing secret.",
    });
    expect(buildOutboundSecretPayload("import", "raw-not-whsec")).toEqual({
      ok: false,
      error: "Paste a valid whsec_ receiver signing secret.",
    });
    expect(buildOutboundSecretPayload("import", `  ${SAMPLE_WHSEC}  `)).toEqual(
      {
        ok: true,
        body: { purpose: "outbound_sign", secret: SAMPLE_WHSEC },
      },
    );

    expect(
      extractOutboundEphemeralSecret({
        secretId: "sec-1",
        signingSecret: SAMPLE_WHSEC,
      }),
    ).toBe(SAMPLE_WHSEC);
    expect(
      extractOutboundEphemeralSecret({
        secretId: "sec-2",
        purpose: "outbound_sign",
      }),
    ).toBeUndefined();

    const calls: unknown[] = [];
    const deps = makeDeps(async (_tok, _ws, input) => {
      calls.push(input);
      if (input.secret !== undefined) {
        return {
          ok: true,
          status: 201,
          data: {
            secretId: "33333333-3333-4333-8333-333333333333",
            connectionId: input.connectionId,
            purpose: input.purpose,
            version: 1,
            keyId: "k1",
            previousSecretId: null,
            previousNotAfter: null,
            createdAt: "2026-12-18T00:00:00.000Z",
          },
        };
      }
      return {
        ok: true,
        status: 201,
        data: {
          secretId: "44444444-4444-4444-8444-444444444444",
          connectionId: input.connectionId,
          purpose: input.purpose,
          version: 2,
          keyId: "k1",
          previousSecretId: "33333333-3333-4333-8333-333333333333",
          previousNotAfter: "2026-12-18T00:10:00.000Z",
          createdAt: "2026-12-18T00:01:00.000Z",
          signingSecret: SAMPLE_WHSEC,
        },
      };
    });

    const crossOrigin = await handleSetSigningSecretPost(
      makeRequest({ purpose: "outbound_sign" }, "https://evil.example.com"),
      { workspaceSlug: "demo", connectionId: VALID_CONNECTION_ID },
      deps,
    );
    expect(crossOrigin.status).toBe(403);
    expect(calls).toHaveLength(0);

    const badPrefix = await handleSetSigningSecretPost(
      makeRequest({ purpose: "outbound_sign", secret: "bad_secret" }),
      { workspaceSlug: "demo", connectionId: VALID_CONNECTION_ID },
      deps,
    );
    expect(badPrefix.status).toBe(400);
    expect(badPrefix.headers.get("referrer-policy")).toBe("no-referrer");
    expect(calls).toHaveLength(0);

    const importRes = await handleSetSigningSecretPost(
      makeRequest({ purpose: "outbound_sign", secret: ` ${SAMPLE_WHSEC} ` }),
      { workspaceSlug: "demo", connectionId: VALID_CONNECTION_ID },
      deps,
    );
    expect(importRes.status).toBe(201);
    expect(importRes.headers.get("referrer-policy")).toBe("no-referrer");
    const importJson: unknown = await importRes.json();
    expect(extractOutboundEphemeralSecret(importJson)).toBeUndefined();
    expect(JSON.stringify(importJson)).not.toContain(SAMPLE_WHSEC);
    expect(calls[0]).toEqual({
      connectionId: VALID_CONNECTION_ID,
      purpose: "outbound_sign",
      secret: SAMPLE_WHSEC,
    });

    const genRes = await handleSetSigningSecretPost(
      makeRequest({ purpose: "outbound_sign" }),
      { workspaceSlug: "demo", connectionId: VALID_CONNECTION_ID },
      deps,
    );
    expect(genRes.status).toBe(201);
    const genJson: unknown = await genRes.json();
    expect(extractOutboundEphemeralSecret(genJson)).toBe(SAMPLE_WHSEC);
    expect(calls[1]).toEqual({
      connectionId: VALID_CONNECTION_ID,
      purpose: "outbound_sign",
    });
  });
});
