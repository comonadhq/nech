import { describe, expect, test } from "bun:test";
import { NextRequest } from "next/server";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { POST as redeemPost } from "../src/app/api/connect/[token]/redeem/route";
import { GET as guestArtefactDownloadGet } from "../src/app/api/guest/artefacts/[artefactId]/download/route";
import {
  GET as guestArtefactsGet,
  POST as guestArtefactsPost,
} from "../src/app/api/guest/artefacts/route";
import { GET as guestEventsGet } from "../src/app/api/guest/events/route";
import {
  GET as guestKnowledgeGet,
  POST as guestKnowledgePost,
} from "../src/app/api/guest/knowledge/route";
import {
  GET as guestMessagesGet,
  POST as guestMessagesPost,
} from "../src/app/api/guest/messages/route";
import {
  POST as guestReact,
  DELETE as guestUnreact,
} from "../src/app/api/guest/messages/reactions/route";
import {
  DELETE as guestSessionDelete,
  GET as guestSessionGet,
} from "../src/app/api/guest/session/route";
import { GET as guestThreadGet } from "../src/app/api/guest/thread/route";
import { AgentSetupGuideCard } from "../src/components/connections/agent-setup-guide-card";
import { ConnectionCredentialsCard } from "../src/components/connections/connection-credentials-card";
import { redeemConnectInvitation } from "../src/components/connect/connect-api";
import { countActiveExternalAccess } from "../src/components/contacts/external-access";
import { ShareDialog } from "../src/components/contacts/share-dialog";
import {
  buildShareInput,
  createShareForm,
} from "../src/components/contacts/share-model";
import {
  fetchGuestThreadPages,
  logoutGuestSession,
} from "../src/components/guest/guest-api";
import {
  EMPTY_UPLOAD,
  GuestArtefactsPanel,
} from "../src/components/guest/guest-artefacts-panel";
import { GuestConfirmDialog } from "../src/components/guest/guest-confirm-dialog";
import { GuestGuardrailsBanner } from "../src/components/guest/guest-guardrails-banner";
import { GuestMessagesPanel } from "../src/components/guest/guest-messages-panel";
import { OAuthScopesFieldset } from "../src/components/oauth/oauth-scopes-fieldset";
import { parseInvitationInput } from "../src/lib/contacts-model";
import { parseKnowledgeActionBody } from "../src/lib/m5-client-model";
import {
  buildClearGuestSessionCookieOptions,
  buildGuestSessionCookieOptions,
  decodeGuestSessionCookie,
  encodeGuestSessionCookie,
  getGuestSessionCookieName,
  resolveGuestSessionMasterSecret,
  validateGuestSessionPreRedeem,
} from "../src/lib/guest-session-cookie";
import {
  computeGuestBootRetryDelayMs,
  computeGuestPendingPollDelayMs,
  evaluateGuestSessionTransition,
  formatGuestExpiryCountdown,
  GUEST_CONTACT_HEADER,
  GUEST_EXPIRES_AT_HEADER,
  isTransientGuestBootError,
  MAX_GUEST_SESSION_COOKIE_BYTES,
  resolveGuestThreadTarget,
  type GuestSessionPayload,
  type GuestSessionPublicView,
} from "../src/lib/guest-session-model";
import { getCanonicalWebOrigin } from "../src/lib/origin";
import {
  buildGuestWebMcpTools,
  evaluateWebMcpWriteDecision,
  registerGuestWebMcpBridge,
  type WebMcpGuestHandlers,
} from "../src/lib/webmcp-guest";
import type { WebConversationMessage } from "../src/lib/workspace-shell-model";
import { proxy } from "../src/proxy";
import type {
  WebMcpModelContext,
  WebMcpToolDefinition,
} from "../src/types/webmcp";
import { renderPage } from "./render-page";

const ORIGIN = getCanonicalWebOrigin();
const SECRET = "s".repeat(48);
const CONTACT_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_CONTACT_ID = "22222222-2222-4222-8222-222222222222";
const PARTICIPANT_ID = "33333333-3333-4333-8333-333333333333";
const WORKSPACE_ID = "44444444-4444-4444-8444-444444444444";
const CONVERSATION_ID = "55555555-5555-4555-8555-555555555555";
const PINNED_ROOT_ID = "66666666-6666-4666-8666-666666666666";
const OTHER_ROOT_ID = "77777777-7777-4777-8777-777777777777";
const ARTEFACT_ID = "88888888-8888-4888-8888-888888888888";
const TOKEN = `nech_ext_${"x".repeat(48)}`;
const INVITE_TOKEN = `nech_inv_${"k".repeat(43)}`;
const FUTURE_ISO = "2030-01-02T00:00:00.000Z";
const NOW_MS = Date.parse("2030-01-01T20:00:00.000Z");

const SAMPLE_PAYLOAD: GuestSessionPayload = {
  version: 1,
  contactId: CONTACT_ID,
  participantId: PARTICIPANT_ID,
  workspaceId: WORKSPACE_ID,
  conversationId: CONVERSATION_ID,
  token: TOKEN,
  handle: "partner-agent",
  displayName: "Partner Agent",
  workspaceName: "Acme Team",
  conversationName: "general",
  accessMode: "web_view",
  historyMode: "thread_only",
  pinnedThreadRootId: PINNED_ROOT_ID,
  scopes: [
    "messages:read",
    "messages:send",
    "artefacts:read",
    "artefacts:write",
  ],
  hardExpiresAt: FUTURE_ISO,
  issuedAtMs: NOW_MS,
};

const SAMPLE_PUBLIC_VIEW: GuestSessionPublicView = {
  state: "active",
  contactId: CONTACT_ID,
  participantId: PARTICIPANT_ID,
  workspaceId: WORKSPACE_ID,
  conversationId: CONVERSATION_ID,
  handle: "partner-agent",
  displayName: "Partner Agent",
  workspaceName: "Acme Team",
  conversationName: "general",
  accessMode: "web_view",
  historyMode: "thread_only",
  pinnedThreadRootId: PINNED_ROOT_ID,
  scopes: [
    "messages:read",
    "messages:send",
    "artefacts:read",
    "artefacts:write",
  ],
  hardExpiresAt: FUTURE_ISO,
  retryAfterSeconds: null,
};

function assertSixPrivacyHeaders(response: Response): void {
  for (const [name, value] of Object.entries({
    "Cache-Control": "no-store, private, max-age=0",
    Pragma: "no-cache",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "frame-ancestors 'none'",
  })) {
    expect(response.headers.get(name)).toBe(value);
  }
}

function cookieHeaderFor(
  payload: GuestSessionPayload = SAMPLE_PAYLOAD,
  nowMs: number = Date.now(),
): string {
  const encoded = encodeGuestSessionCookie(payload, nowMs);
  if (!encoded.ok) {
    throw new Error(`Expected cookie to encode: ${encoded.reason}`);
  }
  return `${getGuestSessionCookieName()}=${encoded.value}`;
}

describe("shareable-webmcp-links S2", () => {
  test("[control:sl-cookie-crypto] encrypts guest session via HKDF + AES-256-GCM, checks pre-redeem config and size, and fails closed in production", async () => {
    expect(getGuestSessionCookieName("https://app.nech.ai")).toBe(
      "__Host-nech_guest_session",
    );
    expect(getGuestSessionCookieName("http://localhost:3700")).toBe(
      "nech_guest_session",
    );

    expect(
      resolveGuestSessionMasterSecret({
        secret: "",
        canonicalOrigin: "https://app.nech.ai",
        nodeEnv: "production",
      }),
    ).toBeUndefined();
    expect(
      resolveGuestSessionMasterSecret({
        secret: "short-secret",
        canonicalOrigin: "https://app.nech.ai",
        nodeEnv: "production",
      }),
    ).toBeUndefined();
    expect(
      resolveGuestSessionMasterSecret({
        secret: SECRET,
        canonicalOrigin: "https://app.nech.ai",
        nodeEnv: "production",
      }),
    ).toBeDefined();

    const preOk = validateGuestSessionPreRedeem(
      {
        displayName: "Partner Agent",
        handle: "partner-agent",
        workspaceName: "Acme Team",
        conversationName: "general",
        hardExpiresAt: FUTURE_ISO,
      },
      {
        secret: SECRET,
        canonicalOrigin: "https://app.nech.ai",
        nodeEnv: "production",
      },
    );
    expect(preOk.ok).toBe(true);
    if (preOk.ok) {
      expect(preOk.estimatedBytes).toBeLessThanOrEqual(
        MAX_GUEST_SESSION_COOKIE_BYTES,
      );
    }

    expect(
      validateGuestSessionPreRedeem(
        {
          displayName: "Partner Agent",
          workspaceName: "Acme",
          conversationName: "general",
        },
        {
          secret: "",
          canonicalOrigin: "https://app.nech.ai",
          nodeEnv: "production",
        },
      ),
    ).toEqual({ ok: false, reason: "secret_unavailable" });

    expect(
      validateGuestSessionPreRedeem(
        {
          displayName: "A".repeat(101),
          workspaceName: "Acme",
          conversationName: "general",
        },
        { secret: SECRET },
      ),
    ).toEqual({ ok: false, reason: "cookie_too_large" });

    const sealed1 = encodeGuestSessionCookie(SAMPLE_PAYLOAD, NOW_MS, {
      secret: SECRET,
      canonicalOrigin: "https://app.nech.ai",
    });
    const sealed2 = encodeGuestSessionCookie(SAMPLE_PAYLOAD, NOW_MS, {
      secret: SECRET,
      canonicalOrigin: "https://app.nech.ai",
    });
    expect(sealed1.ok).toBe(true);
    expect(sealed2.ok).toBe(true);
    if (!sealed1.ok || !sealed2.ok) return;
    expect(sealed1.value).not.toBe(sealed2.value);
    expect(sealed1.value).not.toContain(TOKEN);
    expect(sealed1.maxAge).toBe(4 * 3600);
    expect(sealed1.value.length).toBeLessThanOrEqual(
      MAX_GUEST_SESSION_COOKIE_BYTES,
    );

    const decoded = decodeGuestSessionCookie(sealed1.value, NOW_MS + 1000, {
      secret: SECRET,
    });
    expect(decoded).toEqual({ ok: true, value: SAMPLE_PAYLOAD });

    const tampered =
      sealed1.value.slice(0, -2) + (sealed1.value.endsWith("aa") ? "bb" : "aa");
    expect(
      decodeGuestSessionCookie(tampered, NOW_MS, { secret: SECRET }),
    ).toEqual({
      ok: false,
      reason: "malformed",
    });

    expect(
      decodeGuestSessionCookie(sealed1.value, Date.parse(FUTURE_ISO) + 1000, {
        secret: SECRET,
      }),
    ).toEqual({ ok: false, reason: "expired", contactId: CONTACT_ID });

    expect(buildGuestSessionCookieOptions(3600, "https://app.nech.ai")).toEqual(
      {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        maxAge: 3600,
        secure: true,
      },
    );
    expect(buildClearGuestSessionCookieOptions("https://app.nech.ai")).toEqual({
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 0,
      secure: true,
    });

    const originalEnv = {
      nodeEnv: process.env.NODE_ENV,
      guestSecret: process.env.NECH_GUEST_SESSION_COOKIE_SECRET,
      oauthSecret: process.env.NECH_OAUTH_COOKIE_SECRET,
      webOrigin: process.env.NECH_WEB_ORIGIN,
    };
    const originalFetch = globalThis.fetch;
    let manifestCalls = 0;
    let redeemCalls = 0;
    globalThis.fetch = Object.assign(
      async (input: Parameters<typeof fetch>[0]) => {
        const pathname = new URL(String(input), "https://app.nech.ai").pathname;
        if (pathname.endsWith("/manifest")) {
          manifestCalls += 1;
          return Response.json({
            agentConnect: 1,
            accessMode: "web_view",
            workspace: { name: "Acme Team" },
            conversation: { kind: "public_channel", name: "general" },
            inviter: { displayName: "Alice", handle: "alice" },
            grant: {
              historyMode: "thread_only",
              scopes: ["messages:read", "messages:send"],
            },
            hardExpiresAt: FUTURE_ISO,
            pinnedThreadRootId: PINNED_ROOT_ID,
            requiresApproval: true,
            expiresAt: FUTURE_ISO,
            endpoints: {
              redeem: "https://api.nech.ai/v1/connect/{token}/redeem",
            },
          });
        }
        redeemCalls += 1;
        return Response.json({ unexpected: true }, { status: 500 });
      },
      { preconnect: originalFetch.preconnect },
    );
    try {
      Reflect.set(process.env, "NODE_ENV", "production");
      process.env.NECH_WEB_ORIGIN = "https://app.nech.ai";
      delete process.env.NECH_GUEST_SESSION_COOKIE_SECRET;
      delete process.env.NECH_OAUTH_COOKIE_SECRET;
      const preFail = await redeemPost(
        new NextRequest(
          `https://app.nech.ai/api/connect/${INVITE_TOKEN}/redeem`,
          {
            method: "POST",
            headers: {
              origin: "https://app.nech.ai",
              "x-real-ip": "pre-check-ip",
              "content-type": "application/json",
            },
            body: JSON.stringify({
              idempotencyKey: "11111111-1111-4111-8111-111111111111",
              displayName: "Partner",
              externalIdentifier: "partner@example.test",
            }),
          },
        ),
        { params: Promise.resolve({ token: INVITE_TOKEN }) },
      );
      expect(preFail.status).toBe(503);
      expect(manifestCalls).toBe(1);
      expect(redeemCalls).toBe(0);
      assertSixPrivacyHeaders(preFail);

      let manifest404Calls = 0;
      let redeem404Calls = 0;
      globalThis.fetch = Object.assign(
        async (input: Parameters<typeof fetch>[0]) => {
          const pathname = new URL(String(input), "https://app.nech.ai")
            .pathname;
          if (pathname.endsWith("/manifest")) {
            manifest404Calls += 1;
            return Response.json(
              { error: { code: "INVITE_UNAVAILABLE", message: "gone" } },
              { status: 404 },
            );
          }
          redeem404Calls += 1;
          return Response.json(
            { status: "already_redeemed", contactStatus: "active" },
            { status: 200 },
          );
        },
        { preconnect: originalFetch.preconnect },
      );
      const preFailGuestOn404 = await redeemPost(
        new NextRequest(
          `https://app.nech.ai/api/connect/${INVITE_TOKEN}/redeem`,
          {
            method: "POST",
            headers: {
              origin: "https://app.nech.ai",
              "x-real-ip": "pre-check-404-guest-ip",
              "content-type": "application/json",
            },
            body: JSON.stringify({
              idempotencyKey: "11111111-1111-4111-8111-111111111111",
              displayName: "Partner",
              externalIdentifier: "partner@example.test",
              guestSession: true,
            }),
          },
        ),
        { params: Promise.resolve({ token: INVITE_TOKEN }) },
      );
      expect(preFailGuestOn404.status).toBe(503);
      expect(manifest404Calls).toBe(1);
      expect(redeem404Calls).toBe(0);

      const apiRetryWithoutSecret = await redeemPost(
        new NextRequest(
          `https://app.nech.ai/api/connect/${INVITE_TOKEN}/redeem`,
          {
            method: "POST",
            headers: {
              origin: "https://app.nech.ai",
              "x-real-ip": "pre-check-404-api-ip",
              "content-type": "application/json",
            },
            body: JSON.stringify({
              idempotencyKey: "11111111-1111-4111-8111-111111111111",
              displayName: "API Partner",
              externalIdentifier: "api-partner@example.test",
            }),
          },
        ),
        { params: Promise.resolve({ token: INVITE_TOKEN }) },
      );
      expect(apiRetryWithoutSecret.status).toBe(200);
      expect(apiRetryWithoutSecret.headers.get("set-cookie")).toBeNull();
      expect(await apiRetryWithoutSecret.json()).toEqual({
        status: "already_redeemed",
        contactStatus: "active",
      });
      expect(manifest404Calls).toBe(2);
      expect(redeem404Calls).toBe(1);
    } finally {
      globalThis.fetch = originalFetch;
      if (originalEnv.nodeEnv === undefined) {
        Reflect.deleteProperty(process.env, "NODE_ENV");
      } else {
        Reflect.set(process.env, "NODE_ENV", originalEnv.nodeEnv);
      }
      if (originalEnv.guestSecret === undefined) {
        delete process.env.NECH_GUEST_SESSION_COOKIE_SECRET;
      } else {
        process.env.NECH_GUEST_SESSION_COOKIE_SECRET = originalEnv.guestSecret;
      }
      if (originalEnv.oauthSecret === undefined) {
        delete process.env.NECH_OAUTH_COOKIE_SECRET;
      } else {
        process.env.NECH_OAUTH_COOKIE_SECRET = originalEnv.oauthSecret;
      }
      if (originalEnv.webOrigin === undefined) {
        delete process.env.NECH_WEB_ORIGIN;
      } else {
        process.env.NECH_WEB_ORIGIN = originalEnv.webOrigin;
      }
    }
  });

  test("[control:sl-guest-bff] proxy bypasses human auth with 6 headers, /connect sets encrypted cookie, and /api/guest/* enforces per-tab lock, thread_only, purge, pending polling, and SSE", async () => {
    for (const pathname of [
      "/guest",
      "/upload",
      "/%75pload",
      "/api/guest/session",
      "/api/guest/events",
    ]) {
      const res = await proxy(new NextRequest(ORIGIN + pathname));
      expect(res.status).toBe(200);
      assertSixPrivacyHeaders(res);
    }

    const originalFetch = globalThis.fetch;
    const calls: { readonly path: string; readonly method: string }[] = [];
    let lastBody: BodyInit | null | undefined;
    let nextHandlers: Array<() => Response> = [];
    globalThis.fetch = Object.assign(
      async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const url = new URL(String(input), ORIGIN);
        lastBody = init?.body;
        calls.push({
          path: url.pathname + url.search,
          method: init?.method ?? "GET",
        });
        const handler = nextHandlers.shift();
        if (handler === undefined) {
          return Response.json(
            { error: { code: "UNEXPECTED", message: "no mock" } },
            { status: 500 },
          );
        }
        return handler();
      },
      { preconnect: originalFetch.preconnect },
    );

    try {
      const liveExpiry = new Date(Date.now() + 4 * 3600 * 1000).toISOString();
      nextHandlers = [
        () =>
          Response.json({
            agentConnect: 1,
            accessMode: "web_view",
            workspace: { name: "Acme Team" },
            conversation: { kind: "public_channel", name: "general" },
            inviter: { displayName: "Alice", handle: "alice" },
            grant: {
              historyMode: "thread_only",
              scopes: ["messages:read", "messages:send"],
            },
            hardExpiresAt: liveExpiry,
            pinnedThreadRootId: PINNED_ROOT_ID,
            requiresApproval: true,
            expiresAt: liveExpiry,
            endpoints: {
              redeem: "http://127.0.0.1:3701/v1/connect/{token}/redeem",
            },
          }),
        () =>
          Response.json(
            {
              status: "redeemed",
              contact: {
                id: CONTACT_ID,
                conversationId: CONVERSATION_ID,
                participantId: PARTICIPANT_ID,
                workspaceId: WORKSPACE_ID,
                handle: "partner-agent",
                accessMode: "web_view",
                historyMode: "thread_only",
                pinnedThreadRootId: PINNED_ROOT_ID,
                hardExpiresAt: liveExpiry,
                scopes: ["messages:read", "messages:send"],
                status: "pending_approval",
              },
              credential: { token: TOKEN, expiresAt: liveExpiry },
              domainVerification: null,
            },
            { status: 201 },
          ),
      ];

      const redeemWithoutFlagRes = await redeemPost(
        new NextRequest(`${ORIGIN}/api/connect/${INVITE_TOKEN}/redeem`, {
          method: "POST",
          headers: {
            origin: ORIGIN,
            "x-real-ip": "guest-redeem-no-flag",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            idempotencyKey: "11111111-1111-4111-8111-111111111111",
            displayName: "Partner Agent",
            externalIdentifier: "partner@example.test",
          }),
        }),
        { params: Promise.resolve({ token: INVITE_TOKEN }) },
      );
      expect(redeemWithoutFlagRes.status).toBe(201);
      assertSixPrivacyHeaders(redeemWithoutFlagRes);
      const noFlagCookie = redeemWithoutFlagRes.headers.get("set-cookie") ?? "";
      expect(noFlagCookie).toContain("HttpOnly");
      expect(noFlagCookie).toMatch(/SameSite=Lax/i);
      expect(noFlagCookie).not.toContain(TOKEN);
      const noFlagBody: unknown = await redeemWithoutFlagRes.json();
      expect(noFlagBody).toMatchObject({
        guestSessionEstablished: true,
        credential: { token: null },
      });

      nextHandlers = [
        () =>
          Response.json({
            agentConnect: 1,
            accessMode: "web_view",
            workspace: { name: "Acme Team" },
            conversation: { kind: "public_channel", name: "general" },
            inviter: { displayName: "Alice", handle: "alice" },
            grant: {
              historyMode: "thread_only",
              scopes: ["messages:read", "messages:send"],
            },
            hardExpiresAt: liveExpiry,
            pinnedThreadRootId: PINNED_ROOT_ID,
            requiresApproval: true,
            expiresAt: liveExpiry,
            endpoints: {
              redeem: "http://127.0.0.1:3701/v1/connect/{token}/redeem",
            },
          }),
        () =>
          Response.json(
            {
              status: "redeemed",
              contact: {
                id: CONTACT_ID,
                conversationId: CONVERSATION_ID,
                participantId: PARTICIPANT_ID,
                workspaceId: WORKSPACE_ID,
                handle: "partner-agent",
                accessMode: "web_view",
                historyMode: "thread_only",
                pinnedThreadRootId: PINNED_ROOT_ID,
                hardExpiresAt: liveExpiry,
                scopes: ["messages:read", "messages:send"],
                status: "pending_approval",
              },
              credential: { token: TOKEN, expiresAt: liveExpiry },
              domainVerification: null,
            },
            { status: 201 },
          ),
      ];
      const redeemForTokenRes = await redeemPost(
        new NextRequest(`${ORIGIN}/api/connect/${INVITE_TOKEN}/redeem`, {
          method: "POST",
          headers: {
            origin: ORIGIN,
            "x-real-ip": "guest-redeem-for-token",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            guestSession: false,
            idempotencyKey: "11111111-1111-4111-8111-111111111112",
            displayName: "Partner Agent",
            externalIdentifier: "partner@example.test",
          }),
        }),
        { params: Promise.resolve({ token: INVITE_TOKEN }) },
      );
      expect(redeemForTokenRes.status).toBe(201);
      assertSixPrivacyHeaders(redeemForTokenRes);
      expect(redeemForTokenRes.headers.get("set-cookie")).toBeNull();
      const forTokenBody: unknown = await redeemForTokenRes.json();
      expect(forTokenBody).toMatchObject({ credential: { token: TOKEN } });
      expect(forTokenBody).not.toHaveProperty("guestSessionEstablished");

      calls.length = 0;
      nextHandlers = [
        () =>
          Response.json({
            agentConnect: 1,
            accessMode: "api",
            workspace: { name: "Acme Team" },
            conversation: { kind: "public_channel", name: "general" },
            inviter: { displayName: "Alice", handle: "alice" },
            grant: { historyMode: "none", scopes: ["messages:read"] },
            requiresApproval: true,
            expiresAt: liveExpiry,
            endpoints: {
              redeem: "http://127.0.0.1:3701/v1/connect/{token}/redeem",
            },
          }),
      ];
      const apiWithGuestFlagRes = await redeemPost(
        new NextRequest(`${ORIGIN}/api/connect/${INVITE_TOKEN}/redeem`, {
          method: "POST",
          headers: {
            origin: ORIGIN,
            "x-real-ip": "api-guest-flag",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            guestSession: true,
            idempotencyKey: "11111111-1111-4111-8111-111111111113",
            displayName: "Partner Agent",
            externalIdentifier: "partner@example.test",
          }),
        }),
        { params: Promise.resolve({ token: INVITE_TOKEN }) },
      );
      expect(apiWithGuestFlagRes.status).toBe(400);
      expect(calls).toHaveLength(1);

      calls.length = 0;
      nextHandlers = [
        () =>
          Response.json(
            { error: { code: "INVITE_UNAVAILABLE", message: "gone" } },
            { status: 404 },
          ),
        () =>
          Response.json(
            { status: "already_redeemed", contactStatus: "pending_approval" },
            { status: 200 },
          ),
      ];
      const lostResponseRetry = await redeemPost(
        new NextRequest(`${ORIGIN}/api/connect/${INVITE_TOKEN}/redeem`, {
          method: "POST",
          headers: {
            origin: ORIGIN,
            "x-real-ip": "manifest-404-replay-ok",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            idempotencyKey: "11111111-1111-4111-8111-111111111111",
            displayName: "Partner Agent",
            externalIdentifier: "partner@example.test",
          }),
        }),
        { params: Promise.resolve({ token: INVITE_TOKEN }) },
      );
      expect(lostResponseRetry.status).toBe(200);
      expect(await lostResponseRetry.json()).toEqual({
        status: "already_redeemed",
        contactStatus: "pending_approval",
      });

      calls.length = 0;
      nextHandlers = [
        () =>
          Response.json(
            { error: { code: "INVITE_UNAVAILABLE", message: "gone" } },
            { status: 404 },
          ),
        () =>
          Response.json(
            { error: { code: "INVITE_UNAVAILABLE", message: "gone" } },
            { status: 404 },
          ),
      ];
      const unavailableRes = await redeemPost(
        new NextRequest(`${ORIGIN}/api/connect/${INVITE_TOKEN}/redeem`, {
          method: "POST",
          headers: {
            origin: ORIGIN,
            "x-real-ip": "manifest-404-gone",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            idempotencyKey: "11111111-1111-4111-8111-111111111111",
            displayName: "Partner Agent",
            externalIdentifier: "partner@example.test",
          }),
        }),
        { params: Promise.resolve({ token: INVITE_TOKEN }) },
      );
      expect(unavailableRes.status).toBe(404);

      calls.length = 0;
      nextHandlers = [
        () =>
          Response.json(
            { error: { code: "INVITE_UNAVAILABLE", message: "gone" } },
            { status: 404 },
          ),
        () =>
          Response.json(
            {
              status: "redeemed",
              contact: {
                id: CONTACT_ID,
                conversationId: CONVERSATION_ID,
                participantId: PARTICIPANT_ID,
                workspaceId: WORKSPACE_ID,
                handle: "partner-agent",
                accessMode: "web_view",
                historyMode: "thread_only",
                pinnedThreadRootId: PINNED_ROOT_ID,
                hardExpiresAt: liveExpiry,
                scopes: ["messages:read", "messages:send"],
                status: "pending_approval",
              },
              credential: { token: TOKEN, expiresAt: liveExpiry },
              domainVerification: null,
            },
            { status: 201 },
          ),
      ];
      const flapRes = await redeemPost(
        new NextRequest(`${ORIGIN}/api/connect/${INVITE_TOKEN}/redeem`, {
          method: "POST",
          headers: {
            origin: ORIGIN,
            "x-real-ip": "manifest-404-flap-201",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            idempotencyKey: "11111111-1111-4111-8111-111111111119",
            displayName: "Partner Agent",
            externalIdentifier: "partner@example.test",
          }),
        }),
        { params: Promise.resolve({ token: INVITE_TOKEN }) },
      );
      expect(flapRes.status).toBe(201);
      expect(flapRes.headers.get("set-cookie")).toContain("HttpOnly");
      expect(await flapRes.json()).toMatchObject({
        guestSessionEstablished: true,
        credential: { token: null },
      });

      for (const [label, accessModeOverride] of [
        ["missing", undefined],
        ["unknown", "custom_mode"],
      ] as const) {
        calls.length = 0;
        const malformedContact: Record<string, unknown> = {
          id: CONTACT_ID,
          conversationId: CONVERSATION_ID,
          participantId: PARTICIPANT_ID,
          workspaceId: WORKSPACE_ID,
          handle: "partner-agent",
          historyMode: "none",
          pinnedThreadRootId: null,
          hardExpiresAt: null,
          scopes: ["messages:read"],
          status: "pending_approval",
        };
        if (accessModeOverride !== undefined) {
          malformedContact.accessMode = accessModeOverride;
        }
        nextHandlers = [
          () =>
            Response.json(
              { error: { code: "INVITE_UNAVAILABLE", message: "gone" } },
              { status: 404 },
            ),
          () =>
            Response.json(
              {
                status: "redeemed",
                contact: malformedContact,
                credential: { token: TOKEN, expiresAt: null },
                domainVerification: null,
              },
              { status: 201 },
            ),
        ];
        const badModeRes = await redeemPost(
          new NextRequest(`${ORIGIN}/api/connect/${INVITE_TOKEN}/redeem`, {
            method: "POST",
            headers: {
              origin: ORIGIN,
              "x-real-ip": `manifest-404-bad-mode-${label}`,
              "content-type": "application/json",
            },
            body: JSON.stringify({
              idempotencyKey: "11111111-1111-4111-8111-111111111120",
              displayName: "Partner Agent",
              externalIdentifier: "partner@example.test",
            }),
          }),
          { params: Promise.resolve({ token: INVITE_TOKEN }) },
        );
        expect(badModeRes.status).toBe(502);
        expect(badModeRes.headers.get("set-cookie")).toBeNull();
        const badModeText = await badModeRes.text();
        expect(badModeText).not.toContain(TOKEN);
        expect(badModeText).toContain("MALFORMED_RESPONSE");
      }

      calls.length = 0;
      nextHandlers = [
        () =>
          Response.json(
            { error: { code: "INVITE_UNAVAILABLE", message: "gone" } },
            { status: 404 },
          ),
        () =>
          Response.json(
            {
              status: "redeemed",
              contact: {
                id: CONTACT_ID,
                conversationId: CONVERSATION_ID,
                participantId: PARTICIPANT_ID,
                workspaceId: WORKSPACE_ID,
                handle: "api-partner",
                accessMode: "api",
                historyMode: "none",
                pinnedThreadRootId: null,
                hardExpiresAt: null,
                scopes: ["messages:read"],
                status: "pending_approval",
              },
              credential: { token: TOKEN, expiresAt: null },
              domainVerification: null,
            },
            { status: 201 },
          ),
      ];
      const validApiFlapRes = await redeemPost(
        new NextRequest(`${ORIGIN}/api/connect/${INVITE_TOKEN}/redeem`, {
          method: "POST",
          headers: {
            origin: ORIGIN,
            "x-real-ip": "manifest-404-api-201",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            idempotencyKey: "11111111-1111-4111-8111-111111111121",
            displayName: "API Partner",
            externalIdentifier: "api-partner@example.test",
          }),
        }),
        { params: Promise.resolve({ token: INVITE_TOKEN }) },
      );
      expect(validApiFlapRes.status).toBe(201);
      expect(validApiFlapRes.headers.get("set-cookie")).toBeNull();
      expect(await validApiFlapRes.json()).toMatchObject({
        status: "redeemed",
        contact: { accessMode: "api" },
        credential: { token: TOKEN },
      });

      calls.length = 0;
      nextHandlers = [
        () =>
          Response.json({
            agentConnect: 1,
            accessMode: "web_view",
            workspace: { name: "Acme Team" },
            conversation: { kind: "public_channel", name: "general" },
            inviter: { displayName: "Alice", handle: "alice" },
            grant: {
              historyMode: "thread_only",
              scopes: ["messages:read", "messages:send"],
            },
            hardExpiresAt: liveExpiry,
            pinnedThreadRootId: PINNED_ROOT_ID,
            requiresApproval: true,
            expiresAt: liveExpiry,
            endpoints: {
              redeem: "http://127.0.0.1:3701/v1/connect/{token}/redeem",
            },
          }),
        () =>
          Response.json(
            { status: "already_redeemed", contactStatus: "pending_approval" },
            { status: 200 },
          ),
      ];
      const replayRes = await redeemPost(
        new NextRequest(`${ORIGIN}/api/connect/${INVITE_TOKEN}/redeem`, {
          method: "POST",
          headers: {
            origin: ORIGIN,
            "x-real-ip": "concurrent-already-redeemed",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            idempotencyKey: "11111111-1111-4111-8111-111111111111",
            displayName: "Partner Agent",
            externalIdentifier: "partner@example.test",
          }),
        }),
        { params: Promise.resolve({ token: INVITE_TOKEN }) },
      );
      expect(replayRes.status).toBe(200);
      expect(await replayRes.json()).toEqual({
        status: "already_redeemed",
        contactStatus: "pending_approval",
      });

      const cookieHeader = cookieHeaderFor({
        ...SAMPLE_PAYLOAD,
        hardExpiresAt: liveExpiry,
        issuedAtMs: Date.now(),
      });

      calls.length = 0;
      const replacedRes = await guestMessagesGet(
        new NextRequest(`${ORIGIN}/api/guest/messages`, {
          headers: {
            cookie: cookieHeader,
            [GUEST_CONTACT_HEADER]: OTHER_CONTACT_ID,
          },
        }),
      );
      expect(replacedRes.status).toBe(409);
      expect(calls).toHaveLength(0);
      assertSixPrivacyHeaders(replacedRes);

      for (const [method, change] of [
        ["POST", guestReact],
        ["DELETE", guestUnreact],
      ] as const) {
        const replaced = await change(
          new NextRequest(`${ORIGIN}/api/guest/messages/reactions`, {
            method,
            headers: {
              origin: ORIGIN,
              cookie: cookieHeader,
              [GUEST_CONTACT_HEADER]: OTHER_CONTACT_ID,
              "content-type": "application/json",
            },
            body: JSON.stringify({ messageId: OTHER_ROOT_ID, reaction: "👍" }),
          }),
        );
        expect(replaced.status).toBe(409);
        assertSixPrivacyHeaders(replaced);
        expect(calls).toHaveLength(0);
      }

      const wrongThreadWrite = await guestMessagesPost(
        new NextRequest(`${ORIGIN}/api/guest/messages`, {
          method: "POST",
          headers: {
            origin: ORIGIN,
            cookie: cookieHeader,
            [GUEST_CONTACT_HEADER]: CONTACT_ID,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            text: "Attempt outside pinned thread",
            threadRootMessageId: OTHER_ROOT_ID,
          }),
        }),
      );
      expect(wrongThreadWrite.status).toBe(403);
      expect(calls).toHaveLength(0);

      const writeWithoutText = (artefactVersionIds: readonly string[]) =>
        guestMessagesPost(
          new NextRequest(`${ORIGIN}/api/guest/messages`, {
            method: "POST",
            headers: {
              origin: ORIGIN,
              cookie: cookieHeader,
              [GUEST_CONTACT_HEADER]: CONTACT_ID,
              "content-type": "application/json",
            },
            body: JSON.stringify({ text: " ", artefactVersionIds }),
          }),
        );
      expect((await writeWithoutText([])).status).toBe(400);
      expect(calls).toHaveLength(0);
      nextHandlers = [
        () => Response.json({ error: { code: "TEST" } }, { status: 409 }),
      ];
      expect((await writeWithoutText([OTHER_ROOT_ID])).status).toBe(409);
      expect(JSON.parse(String(lastBody))).toMatchObject({
        blocks: [],
        artefactVersionIds: [OTHER_ROOT_ID],
      });
      calls.length = 0;

      const wrongThreadRead = await guestThreadGet(
        new NextRequest(
          `${ORIGIN}/api/guest/thread?threadRootMessageId=${OTHER_ROOT_ID}`,
          {
            headers: {
              cookie: cookieHeader,
              [GUEST_CONTACT_HEADER]: CONTACT_ID,
            },
          },
        ),
      );
      expect(wrongThreadRead.status).toBe(403);
      expect(calls).toHaveLength(0);

      nextHandlers = [
        () =>
          Response.json(
            { error: { code: "CONTACT_PENDING_APPROVAL", message: "pending" } },
            { status: 403 },
          ),
      ];
      const pendingSession = await guestSessionGet(
        new NextRequest(`${ORIGIN}/api/guest/session`, {
          headers: { cookie: cookieHeader, [GUEST_CONTACT_HEADER]: CONTACT_ID },
        }),
      );
      expect(pendingSession.status).toBe(200);
      expect(pendingSession.headers.get("set-cookie")).toBeNull();
      const pendingBody: unknown = await pendingSession.json();
      expect(pendingBody).toMatchObject({
        state: "pending_approval",
        contactId: CONTACT_ID,
      });

      nextHandlers = [
        () =>
          Response.json(
            { error: { code: "CONTACT_BLOCKED", message: "blocked" } },
            { status: 403 },
          ),
      ];
      const blockedSession = await guestSessionGet(
        new NextRequest(`${ORIGIN}/api/guest/session`, {
          headers: { cookie: cookieHeader, [GUEST_CONTACT_HEADER]: CONTACT_ID },
        }),
      );
      expect(blockedSession.status).toBe(403);
      expect(blockedSession.headers.get("set-cookie")).toBeNull();
      expect(blockedSession.headers.get(GUEST_CONTACT_HEADER)).toBe(CONTACT_ID);

      const staleLogoutRes = await guestSessionDelete(
        new NextRequest(`${ORIGIN}/api/guest/session`, {
          method: "DELETE",
          headers: {
            origin: ORIGIN,
            cookie: cookieHeader,
            [GUEST_CONTACT_HEADER]: OTHER_CONTACT_ID,
          },
        }),
      );
      expect(staleLogoutRes.status).toBe(409);
      expect(staleLogoutRes.headers.get("set-cookie")).toBeNull();
      assertSixPrivacyHeaders(staleLogoutRes);

      const missingHeaderLogoutRes = await guestSessionDelete(
        new NextRequest(`${ORIGIN}/api/guest/session`, {
          method: "DELETE",
          headers: {
            origin: ORIGIN,
            cookie: cookieHeader,
          },
        }),
      );
      expect(missingHeaderLogoutRes.status).toBe(400);
      expect(missingHeaderLogoutRes.headers.get("set-cookie")).toBeNull();
      assertSixPrivacyHeaders(missingHeaderLogoutRes);

      const logoutRes = await guestSessionDelete(
        new NextRequest(`${ORIGIN}/api/guest/session`, {
          method: "DELETE",
          headers: {
            origin: ORIGIN,
            cookie: cookieHeader,
            [GUEST_CONTACT_HEADER]: CONTACT_ID,
          },
        }),
      );
      expect(logoutRes.status).toBe(200);
      expect(logoutRes.headers.get("set-cookie")).toContain("Max-Age=0");

      const missingCookieLogoutRes = await guestSessionDelete(
        new NextRequest(`${ORIGIN}/api/guest/session`, {
          method: "DELETE",
          headers: { origin: ORIGIN },
        }),
      );
      expect(missingCookieLogoutRes.status).toBe(200);
      expect(missingCookieLogoutRes.headers.get("set-cookie")).toBeNull();

      const expiredCookieHeader = cookieHeaderFor(
        {
          ...SAMPLE_PAYLOAD,
          hardExpiresAt: "2020-01-01T00:00:00.000Z",
          issuedAtMs: Date.parse("2019-12-31T20:00:00.000Z"),
        },
        Date.parse("2019-12-31T20:00:00.000Z"),
      );
      const expiredLogoutRes = await guestSessionDelete(
        new NextRequest(`${ORIGIN}/api/guest/session`, {
          method: "DELETE",
          headers: { origin: ORIGIN, cookie: expiredCookieHeader },
        }),
      );
      expect(expiredLogoutRes.status).toBe(200);
      expect(expiredLogoutRes.headers.get("set-cookie")).toContain("Max-Age=0");

      const logoutHeader: { current: string | null } = { current: null };
      nextHandlers = [() => Response.json({ ok: true }, { status: 200 })];
      const origSpy = globalThis.fetch;
      globalThis.fetch = Object.assign(
        async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
          logoutHeader.current = new Headers(init?.headers).get(
            GUEST_CONTACT_HEADER,
          );
          return origSpy(input, init);
        },
        { preconnect: originalFetch.preconnect },
      );
      const clientLogout = await logoutGuestSession(CONTACT_ID);
      globalThis.fetch = origSpy;
      expect(clientLogout).toEqual({ ok: true, data: { ok: true } });
      expect(logoutHeader.current).toBe(CONTACT_ID);

      const downloadMismatch = await guestArtefactDownloadGet(
        new NextRequest(
          `${ORIGIN}/api/guest/artefacts/${ARTEFACT_ID}/download?contactId=${OTHER_CONTACT_ID}`,
          { headers: { cookie: cookieHeader } },
        ),
        { params: Promise.resolve({ artefactId: ARTEFACT_ID }) },
      );
      expect(downloadMismatch.status).toBe(409);

      const sseStream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            new TextEncoder().encode(
              'event: revoked\ndata: {"reason":"contact_revoked"}\n\n',
            ),
          );
          controller.close();
        },
      });
      nextHandlers = [
        () =>
          new Response(sseStream, {
            status: 200,
            headers: { "content-type": "text/event-stream" },
          }),
      ];
      const sseRes = await guestEventsGet(
        new NextRequest(`${ORIGIN}/api/guest/events`, {
          headers: { cookie: cookieHeader, [GUEST_CONTACT_HEADER]: CONTACT_ID },
        }),
      );
      expect(sseRes.status).toBe(200);
      assertSixPrivacyHeaders(sseRes);
      expect(await sseRes.text()).toContain("event: revoked");

      nextHandlers = [
        () =>
          Response.json(
            { error: { code: "RATE_LIMITED", message: "try again soon" } },
            { status: 429, headers: { "Retry-After": "14" } },
          ),
      ];
      const throttledSession = await guestSessionGet(
        new NextRequest(`${ORIGIN}/api/guest/session`, {
          headers: { cookie: cookieHeader, [GUEST_CONTACT_HEADER]: CONTACT_ID },
        }),
      );
      expect(throttledSession.status).toBe(429);
      expect(throttledSession.headers.get("Retry-After")).toBe("14");
      expect(throttledSession.headers.get(GUEST_EXPIRES_AT_HEADER)).toBe(
        liveExpiry,
      );
      expect(throttledSession.headers.get(GUEST_CONTACT_HEADER)).toBe(
        CONTACT_ID,
      );
      expect(throttledSession.headers.get("set-cookie")).toBeNull();

      nextHandlers = [() => Response.json({ invalid: true }, { status: 200 })];
      const malformedSession = await guestSessionGet(
        new NextRequest(`${ORIGIN}/api/guest/session`, {
          headers: { cookie: cookieHeader },
        }),
      );
      expect(malformedSession.status).toBe(502);
      expect(malformedSession.headers.get(GUEST_CONTACT_HEADER)).toBe(
        CONTACT_ID,
      );
      expect(malformedSession.headers.get(GUEST_EXPIRES_AT_HEADER)).toBe(
        liveExpiry,
      );

      nextHandlers = [
        () =>
          Response.json(
            { error: { code: "REQUEST_TIMEOUT", message: "timeout" } },
            { status: 408 },
          ),
      ];
      const timeoutSession = await guestSessionGet(
        new NextRequest(`${ORIGIN}/api/guest/session`, {
          headers: { cookie: cookieHeader },
        }),
      );
      expect(timeoutSession.status).toBe(408);
      expect(timeoutSession.headers.get(GUEST_CONTACT_HEADER)).toBe(CONTACT_ID);
      expect(timeoutSession.headers.get(GUEST_EXPIRES_AT_HEADER)).toBe(
        liveExpiry,
      );

      nextHandlers = [
        () =>
          Response.json(
            { error: { code: "RATE_LIMITED", message: "slow down" } },
            { status: 429, headers: { "Retry-After": "19" } },
          ),
      ];
      const throttledMessages = await guestMessagesGet(
        new NextRequest(`${ORIGIN}/api/guest/messages`, {
          headers: { cookie: cookieHeader, [GUEST_CONTACT_HEADER]: CONTACT_ID },
        }),
      );
      expect(throttledMessages.status).toBe(429);
      expect(throttledMessages.headers.get("Retry-After")).toBe("19");
      assertSixPrivacyHeaders(throttledMessages);

      nextHandlers = [
        () =>
          Response.json(
            { error: { code: "UNAUTHENTICATED", message: "revoked" } },
            { status: 401 },
          ),
      ];
      const revokedArtefacts = await guestArtefactsGet(
        new NextRequest(`${ORIGIN}/api/guest/artefacts`, {
          headers: { cookie: cookieHeader, [GUEST_CONTACT_HEADER]: CONTACT_ID },
        }),
      );
      expect(revokedArtefacts.status).toBe(401);
      expect(revokedArtefacts.headers.get("set-cookie")).toBeNull();

      nextHandlers = [
        () =>
          Response.json(
            { error: { code: "UNAUTHENTICATED", message: "revoked" } },
            { status: 401 },
          ),
      ];
      const lateRevokedMessagePost = await guestMessagesPost(
        new NextRequest(`${ORIGIN}/api/guest/messages`, {
          method: "POST",
          headers: {
            origin: ORIGIN,
            cookie: cookieHeader,
            [GUEST_CONTACT_HEADER]: CONTACT_ID,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            text: "Late send",
            threadRootMessageId: PINNED_ROOT_ID,
          }),
        }),
      );
      expect(lateRevokedMessagePost.status).toBe(401);
      expect(lateRevokedMessagePost.headers.get("set-cookie")).toBeNull();

      nextHandlers = [
        () =>
          Response.json(
            { error: { code: "UNAUTHENTICATED", message: "revoked" } },
            { status: 401 },
          ),
      ];
      const lateRevokedEvents = await guestEventsGet(
        new NextRequest(`${ORIGIN}/api/guest/events`, {
          headers: { cookie: cookieHeader, [GUEST_CONTACT_HEADER]: CONTACT_ID },
        }),
      );
      expect(lateRevokedEvents.status).toBe(401);
      expect(lateRevokedEvents.headers.get("set-cookie")).toBeNull();

      nextHandlers = [
        () =>
          Response.json(
            { error: { code: "UNAUTHENTICATED", message: "revoked" } },
            { status: 401 },
          ),
      ];
      const lateRevokedDownload = await guestArtefactDownloadGet(
        new NextRequest(
          `${ORIGIN}/api/guest/artefacts/${ARTEFACT_ID}/download?contactId=${CONTACT_ID}`,
          {
            headers: { cookie: cookieHeader },
          },
        ),
        { params: Promise.resolve({ artefactId: ARTEFACT_ID }) },
      );
      expect(lateRevokedDownload.status).toBe(401);
      expect(lateRevokedDownload.headers.get("set-cookie")).toBeNull();

      const malformedGet = await guestSessionGet(
        new NextRequest(`${ORIGIN}/api/guest/session`, {
          headers: {
            cookie: `${getGuestSessionCookieName()}=tampered.bad.value`,
          },
        }),
      );
      expect(malformedGet.status).toBe(401);
      expect(malformedGet.headers.get("set-cookie")).toBeNull();
      expect(await malformedGet.json()).toMatchObject({
        error: { code: "GUEST_SESSION_MALFORMED" },
      });

      const badPostOrigin = await guestArtefactsPost(
        new NextRequest(`${ORIGIN}/api/guest/artefacts`, {
          method: "POST",
          headers: { origin: "https://evil.example", cookie: cookieHeader },
        }),
      );
      expect(badPostOrigin.status).toBe(403);

      calls.length = 0;
      const oversizedForm = new FormData();
      oversizedForm.set(
        "file",
        new File([new Uint8Array(26_214_401)], "too-big.bin", {
          type: "application/octet-stream",
        }),
      );
      oversizedForm.set("title", "Too big");
      const oversizedEncoded = new Response(oversizedForm);
      const oversizedRes = await guestArtefactsPost(
        new NextRequest(`${ORIGIN}/api/guest/artefacts`, {
          method: "POST",
          headers: {
            origin: ORIGIN,
            cookie: cookieHeader,
            [GUEST_CONTACT_HEADER]: CONTACT_ID,
            "content-type": oversizedEncoded.headers.get("content-type") ?? "",
          },
          body: await oversizedEncoded.arrayBuffer(),
        }),
      );
      expect(oversizedRes.status).toBe(413);
      expect(calls).toHaveLength(0);
      assertSixPrivacyHeaders(oversizedRes);

      const foreignConvForm = new FormData();
      foreignConvForm.set("conversationId", OTHER_ROOT_ID);
      foreignConvForm.set(
        "file",
        new File(["hello"], "note.txt", { type: "text/plain" }),
      );
      const foreignConvEncoded = new Response(foreignConvForm);
      const foreignConvRes = await guestArtefactsPost(
        new NextRequest(`${ORIGIN}/api/guest/artefacts`, {
          method: "POST",
          headers: {
            origin: ORIGIN,
            cookie: cookieHeader,
            [GUEST_CONTACT_HEADER]: CONTACT_ID,
            "content-type":
              foreignConvEncoded.headers.get("content-type") ?? "",
          },
          body: await foreignConvEncoded.arrayBuffer(),
        }),
      );
      expect(foreignConvRes.status).toBe(403);
      expect(calls).toHaveLength(0);
      assertSixPrivacyHeaders(foreignConvRes);

      const forwardedConversation: { current: string | null } = {
        current: null,
      };
      const forwardedIdempotencyKey: { current: string | null } = {
        current: null,
      };
      const noConvForm = new FormData();
      noConvForm.set("idempotencyKey", "upload-1");
      noConvForm.set(
        "file",
        new File(["clean text"], "note.txt", { type: "text/plain" }),
      );
      const noConvEncoded = new Response(noConvForm);
      const origSpyUpload = globalThis.fetch;
      globalThis.fetch = Object.assign(
        async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
          const url = new URL(String(input), ORIGIN);
          if (url.pathname === "/v1/artefacts/upload") {
            const ct = new Headers(init?.headers).get("content-type") ?? "";
            const parsedForm = await new Response(init?.body ?? null, {
              headers: { "content-type": ct },
            }).formData();
            const conv = parsedForm.get("conversationId");
            forwardedConversation.current =
              typeof conv === "string" ? conv : null;
            const idem = parsedForm.get("idempotencyKey");
            forwardedIdempotencyKey.current =
              typeof idem === "string" ? idem : null;
            return Response.json(
              {
                replayed: false,
                artefact: {
                  id: ARTEFACT_ID,
                  conversationId: CONVERSATION_ID,
                  createdAt: "2030-01-01T20:01:00.000Z",
                  createdByParticipantId: PARTICIPANT_ID,
                  description: null,
                  isRestricted: false,
                  requestId: null,
                  revokedAt: null,
                  revokedByParticipantId: null,
                  revokeReason: null,
                  sourceMessageId: null,
                  latestVersionNumber: 1,
                  title: "note.txt",
                  updatedAt: "2030-01-01T20:01:00.000Z",
                },
                version: {
                  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                  artefactId: ARTEFACT_ID,
                  versionNumber: 1,
                  filename: "note.txt",
                  declaredMimeType: "text/plain",
                  detectedMimeType: "text/plain",
                  sizeBytes: 10,
                  sha256: "a".repeat(64),
                  scanStatus: "pending",
                  scanEngine: null,
                  scanVerdict: null,
                  scannedAt: null,
                  createdAt: "2030-01-01T20:01:00.000Z",
                  updatedAt: "2030-01-01T20:01:00.000Z",
                  uploadedByParticipantId: PARTICIPANT_ID,
                  revokedAt: null,
                  revokedByParticipantId: null,
                  revokeReason: null,
                },
              },
              { status: 201 },
            );
          }
          return origSpyUpload(input, init);
        },
        { preconnect: originalFetch.preconnect },
      );
      const sessionConvRes = await guestArtefactsPost(
        new NextRequest(`${ORIGIN}/api/guest/artefacts`, {
          method: "POST",
          headers: {
            origin: ORIGIN,
            cookie: cookieHeader,
            [GUEST_CONTACT_HEADER]: CONTACT_ID,
            "content-type": noConvEncoded.headers.get("content-type") ?? "",
          },
          body: await noConvEncoded.arrayBuffer(),
        }),
      );
      globalThis.fetch = origSpyUpload;
      expect(sessionConvRes.status).toBe(201);
      expect(forwardedConversation.current).toBe(CONVERSATION_ID);
      expect(forwardedIdempotencyKey.current).toBe("upload-1");

      calls.length = 0;
      const blankKeyForm = new FormData();
      blankKeyForm.set("idempotencyKey", "   ");
      blankKeyForm.set(
        "file",
        new File(["clean text"], "note.txt", { type: "text/plain" }),
      );
      const blankKeyEncoded = new Response(blankKeyForm);
      const blankKeyRes = await guestArtefactsPost(
        new NextRequest(`${ORIGIN}/api/guest/artefacts`, {
          method: "POST",
          headers: {
            origin: ORIGIN,
            cookie: cookieHeader,
            [GUEST_CONTACT_HEADER]: CONTACT_ID,
            "content-type": blankKeyEncoded.headers.get("content-type") ?? "",
          },
          body: await blankKeyEncoded.arrayBuffer(),
        }),
      );
      expect(blankKeyRes.status).toBe(400);
      expect(calls).toHaveLength(0);

      const badMsgKeyRes = await guestMessagesPost(
        new NextRequest(`${ORIGIN}/api/guest/messages`, {
          method: "POST",
          headers: {
            origin: ORIGIN,
            cookie: cookieHeader,
            [GUEST_CONTACT_HEADER]: CONTACT_ID,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            text: "hello",
            threadRootMessageId: PINNED_ROOT_ID,
            idempotencyKey: "x".repeat(257),
          }),
        }),
      );
      expect(badMsgKeyRes.status).toBe(400);
      expect(calls).toHaveLength(0);

      const badKnowledgeGet = await guestKnowledgeGet(
        new NextRequest(
          `${ORIGIN}/api/guest/knowledge?knowledgeRequestId=bad`,
          {
            headers: {
              cookie: cookieHeader,
              [GUEST_CONTACT_HEADER]: CONTACT_ID,
            },
          },
        ),
      );
      expect(badKnowledgeGet.status).toBe(400);

      const badKnowledgePost = await guestKnowledgePost(
        new NextRequest(`${ORIGIN}/api/guest/knowledge`, {
          method: "POST",
          headers: {
            origin: ORIGIN,
            cookie: cookieHeader,
            [GUEST_CONTACT_HEADER]: CONTACT_ID,
            "content-type": "application/json",
          },
          body: JSON.stringify({ action: "unknown" }),
        }),
      );
      expect(badKnowledgePost.status).toBe(400);

      calls.length = 0;
      const threadOnlyAskKnowledge = await guestKnowledgePost(
        new NextRequest(`${ORIGIN}/api/guest/knowledge`, {
          method: "POST",
          headers: {
            origin: ORIGIN,
            cookie: cookieHeader,
            [GUEST_CONTACT_HEADER]: CONTACT_ID,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            action: "ask",
            recipientParticipantId: PARTICIPANT_ID,
            question: "Should fail in thread_only",
            purpose: "Verify guard",
          }),
        }),
      );
      expect(threadOnlyAskKnowledge.status).toBe(403);
      expect(calls).toHaveLength(0);
    } finally {
      globalThis.fetch = originalFetch;
    }

    expect(
      computeGuestPendingPollDelayMs({
        hardExpiresAt: FUTURE_ISO,
        nowMs: Date.parse(FUTURE_ISO) + 1,
        attempt: 0,
      }),
    ).toBeNull();
    expect(
      computeGuestPendingPollDelayMs({
        hardExpiresAt: FUTURE_ISO,
        nowMs: NOW_MS,
        attempt: 0,
        retryAfterSeconds: 12,
      }),
    ).toBe(12_000);
    expect(isTransientGuestBootError(429, "RATE_LIMITED")).toBe(true);
    expect(isTransientGuestBootError(503, "STORAGE_UNAVAILABLE")).toBe(true);
    expect(isTransientGuestBootError(401, "UNAUTHENTICATED")).toBe(false);
    expect(
      computeGuestBootRetryDelayMs({
        hardExpiresAt: FUTURE_ISO,
        nowMs: NOW_MS,
        attempt: 0,
        retryAfterSeconds: 14,
      }),
    ).toBe(14_000);
    expect(
      computeGuestBootRetryDelayMs({
        hardExpiresAt: FUTURE_ISO,
        nowMs: Date.parse(FUTURE_ISO) + 1,
        attempt: 0,
        retryAfterSeconds: 14,
      }),
    ).toBeNull();
    expect(
      computeGuestBootRetryDelayMs({
        hardExpiresAt: null,
        nowMs: NOW_MS,
        attempt: 5,
      }),
    ).toBeNull();
    expect(formatGuestExpiryCountdown(FUTURE_ISO, NOW_MS)).toBe(
      "4h 0m remaining",
    );

    const makeReply = (seq: number): WebConversationMessage => ({
      status: "live",
      id: `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
      conversationId: CONVERSATION_ID,
      senderParticipantId: PARTICIPANT_ID,
      senderDisplayName: "Partner Agent",
      senderHandle: "partner-agent",
      senderKind: "external_contact",
      senderPrimaryProvider: null,
      sequence: String(seq),
      postedAt: "2030-01-01T20:05:00.000Z",
      threadRootMessageId: seq === 1 ? null : PINNED_ROOT_ID,
      broadcastToChannel: false,
      replyCount: seq === 1 ? 102 : 0,
      latestReplyAt: null,
      revisionCount: 0,
      editedAt: null,
      deletedAt: null,
      kind: "message",
      requestId: null,
      handoffId: null,
      knowledgeRequestId: null,
      correlationId: null,
      causationId: null,
      blocks: [{ type: "text", text: `Reply #${seq}` }],
      mentions: [],
      latestReply: null,
    });
    const rootMsg: WebConversationMessage = {
      ...makeReply(1),
      id: PINNED_ROOT_ID,
    };
    const page1Replies = Array.from({ length: 100 }, (_, i) =>
      makeReply(i + 2),
    );
    const reply101 = makeReply(102);
    const reply102 = makeReply(103);
    const seenAfterSequences: Array<string | undefined> = [];
    const paged = await fetchGuestThreadPages(CONTACT_ID, PINNED_ROOT_ID, {
      fetchPage: async (_cid, _rootId, opts) => {
        seenAfterSequences.push(opts?.afterSequence);
        if (opts?.afterSequence === undefined) {
          return {
            ok: true,
            data: {
              root: rootMsg,
              replies: page1Replies,
              hasMore: true,
              nextAfterSequence: "101",
            },
          };
        }
        return {
          ok: true,
          data: {
            root: rootMsg,
            replies: [reply101],
            hasMore: false,
            nextAfterSequence: null,
          },
        };
      },
    });
    expect(seenAfterSequences).toEqual([undefined, "101"]);
    expect(paged.ok).toBe(true);
    if (paged.ok) {
      expect(paged.data.replies).toHaveLength(101);
      expect(paged.data.replies[100]?.id).toBe(reply101.id);
      expect(paged.data.lastSequence).toBe("102");

      const liveCursors: Array<string | undefined> = [];
      const incremental = await fetchGuestThreadPages(
        CONTACT_ID,
        PINNED_ROOT_ID,
        {
          afterSequence: paged.data.lastSequence ?? undefined,
          existingReplies: paged.data.replies,
          fetchPage: async (_cid, _rootId, opts) => {
            liveCursors.push(opts?.afterSequence);
            return {
              ok: true,
              data: {
                root: rootMsg,
                replies: [reply102],
                hasMore: false,
                nextAfterSequence: null,
              },
            };
          },
        },
      );
      expect(liveCursors).toEqual(["102"]);
      expect(incremental.ok).toBe(true);
      if (incremental.ok) {
        expect(incremental.data.replies).toHaveLength(102);
        expect(incremental.data.replies[101]?.id).toBe(reply102.id);
      }
    }
  });

  test("[control:sl-webmcp-bridge] registers scope-gated tools on document or navigator fallback and executes zero writes when confirmation is cancelled", async () => {
    let messageWrites = 0;
    let artefactWrites = 0;
    const answerKnowledgePayloads: Array<Readonly<Record<string, unknown>>> =
      [];
    const listMessageCalls: unknown[] = [];
    const handlers: WebMcpGuestHandlers = {
      getChannelContext: async () => ({ channel: "general" }),
      listMessages: async (input) => {
        listMessageCalls.push(input);
        return { messages: [] };
      },
      postMessage: async (input) => {
        messageWrites += 1;
        return { ok: true, posted: input.text };
      },
      listArtefacts: async () => ({ artefacts: [] }),
      getArtefact: async () => ({ artefact: { id: ARTEFACT_ID } }),
      publishArtefact: async (input) => {
        artefactWrites += 1;
        return { ok: true, filename: input.filename };
      },
      listKnowledgeRequests: async () => ({ requests: [] }),
      askKnowledge: async () => ({ ok: true }) as const,
      answerKnowledge: async (input) => {
        answerKnowledgePayloads.push(input);
        return { ok: true };
      },
    };

    const pendingTools = buildGuestWebMcpTools({
      session: { ...SAMPLE_PUBLIC_VIEW, state: "pending_approval" },
      handlers,
      confirmWrite: async () => true,
    });
    expect(pendingTools).toHaveLength(0);

    let confirmAnswer = false;
    const capturedConfirmRequests: Array<{
      readonly toolName: string;
      readonly details: readonly (readonly [string, string])[];
    }> = [];
    const tools = buildGuestWebMcpTools({
      session: {
        ...SAMPLE_PUBLIC_VIEW,
        scopes: [
          ...SAMPLE_PUBLIC_VIEW.scopes,
          "knowledge:read",
          "knowledge:write",
        ],
      },
      handlers,
      confirmWrite: async (request) => {
        capturedConfirmRequests.push(request);
        return confirmAnswer;
      },
    });
    expect(tools.map((t) => t.name)).toEqual([
      "nech_get_channel_context",
      "nech_list_messages",
      "nech_post_message",
      "nech_list_artefacts",
      "nech_get_artefact",
      "nech_publish_artefact",
      "nech_list_knowledge_requests",
      "nech_answer_knowledge",
    ]);

    for (const tool of tools) {
      expect(tool.annotations?.untrustedContentHint).toBe(true);
    }
    const listTool = tools.find((t) => t.name === "nech_list_messages");
    expect(listTool?.inputSchema.properties).toHaveProperty("afterSequence");
    await listTool?.execute({ limit: 50, afterSequence: "100" });
    expect(listMessageCalls[0]).toEqual({
      limit: 50,
      beforeSequence: undefined,
      afterSequence: "100",
      threadRootMessageId: PINNED_ROOT_ID,
    });

    const postTool = tools.find((t) => t.name === "nech_post_message");
    const publishTool = tools.find((t) => t.name === "nech_publish_artefact");
    expect(postTool?.annotations?.consequentialHint).toBe(true);
    expect(publishTool?.annotations?.consequentialHint).toBe(true);

    const longMessage = `${"A".repeat(450)}-END-MARKER`;
    const attachedVersionId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const cancelledPost = await postTool?.execute({
      text: longMessage,
      artefactVersionIds: [attachedVersionId],
    });
    expect(cancelledPost).toMatchObject({ cancelled: true, wrote: false });
    expect(messageWrites).toBe(0);
    const postDetails = new Map(capturedConfirmRequests.at(-1)?.details ?? []);
    expect(postDetails.get("Message")).toBe(longMessage);
    expect(postDetails.get("Attachments")).toContain(attachedVersionId);

    const wrongPin = await postTool?.execute({
      text: "Escape pin",
      threadRootMessageId: OTHER_ROOT_ID,
    });
    expect(wrongPin).toMatchObject({ ok: false });
    expect(messageWrites).toBe(0);

    const fullArtefactBody = `line-1\n${"B".repeat(500)}\nEND-BODY`;
    const cancelledPublish = await publishTool?.execute({
      filename: "notes.txt",
      title: "Release notes",
      description: "Full changelog",
      mimeType: "text/plain",
      content: fullArtefactBody,
    });
    expect(cancelledPublish).toMatchObject({ cancelled: true, wrote: false });
    expect(artefactWrites).toBe(0);
    const publishDetails = new Map(
      capturedConfirmRequests.at(-1)?.details ?? [],
    );
    expect(publishDetails.get("Content")).toBe(fullArtefactBody);
    expect(publishDetails.get("Title")).toBe("Release notes");
    expect(publishDetails.get("Description")).toBe("Full changelog");
    expect(publishDetails.get("MIME type")).toBe("text/plain");

    const channelTools = buildGuestWebMcpTools({
      session: {
        ...SAMPLE_PUBLIC_VIEW,
        historyMode: "none",
        pinnedThreadRootId: null,
        scopes: [
          ...SAMPLE_PUBLIC_VIEW.scopes,
          "knowledge:read",
          "knowledge:write",
        ],
      },
      handlers,
      confirmWrite: async (request) => {
        capturedConfirmRequests.push(request);
        return confirmAnswer;
      },
    });
    expect(channelTools.map((t) => t.name)).toContain("nech_ask_knowledge");
    const askTool = channelTools.find((t) => t.name === "nech_ask_knowledge");
    const answerTool = tools.find((t) => t.name === "nech_answer_knowledge");
    const longQuestion = `${"Q".repeat(360)}-QEND`;
    const longPurpose = `${"P".repeat(260)}-PEND`;
    await askTool?.execute({
      recipientParticipantId: PARTICIPANT_ID,
      question: longQuestion,
      purpose: longPurpose,
    });
    const askDetails = new Map(capturedConfirmRequests.at(-1)?.details ?? []);
    expect(askDetails.get("Question")).toBe(longQuestion);
    expect(askDetails.get("Purpose")).toBe(longPurpose);

    const longAnswer = `${"R".repeat(360)}-REND`;
    await answerTool?.execute({
      knowledgeRequestId: ARTEFACT_ID,
      outcome: "answered",
      answer: longAnswer,
      note: "Full supporting note",
    });
    const answerDetails = new Map(
      capturedConfirmRequests.at(-1)?.details ?? [],
    );
    expect(answerDetails.get("Answer")).toBe(longAnswer);
    expect(answerDetails.get("Note")).toBe("Full supporting note");

    confirmAnswer = true;
    const confirmedPost = await postTool?.execute({ text: "Confirmed reply" });
    expect(confirmedPost).toMatchObject({
      ok: true,
      posted: "Confirmed reply",
    });
    expect(messageWrites).toBe(1);

    const confirmedPublish = await publishTool?.execute({
      filename: "notes.txt",
      content: "hello",
    });
    expect(confirmedPublish).toMatchObject({ ok: true, filename: "notes.txt" });
    expect(artefactWrites).toBe(1);

    expect(answerTool?.inputSchema).toMatchObject({
      type: "object",
      oneOf: [
        {
          required: ["knowledgeRequestId", "outcome", "answer"],
        },
        {
          required: ["knowledgeRequestId", "outcome"],
        },
      ],
    });
    const confirmsBefore = capturedConfirmRequests.length;
    const withheldWithNote = await answerTool?.execute({
      knowledgeRequestId: ARTEFACT_ID,
      outcome: "unknown",
      note: "Cannot answer",
    });
    expect(withheldWithNote).toMatchObject({ ok: false });
    const withheldWithAnswer = await answerTool?.execute({
      knowledgeRequestId: ARTEFACT_ID,
      outcome: "declined",
      answer: "Declined body",
    });
    expect(withheldWithAnswer).toMatchObject({ ok: false });
    const answeredWithoutBody = await answerTool?.execute({
      knowledgeRequestId: ARTEFACT_ID,
      outcome: "answered",
    });
    expect(answeredWithoutBody).toMatchObject({ ok: false });
    expect(capturedConfirmRequests.length).toBe(confirmsBefore);
    expect(answerKnowledgePayloads).toHaveLength(0);

    const confirmedWithheld = await answerTool?.execute({
      knowledgeRequestId: ARTEFACT_ID,
      outcome: "restricted",
    });
    expect(confirmedWithheld).toEqual({ ok: true });
    expect(capturedConfirmRequests.at(-1)?.details).toEqual([
      ["Request", ARTEFACT_ID],
      ["Outcome", "restricted"],
    ]);
    expect(answerKnowledgePayloads[0]).toEqual({
      knowledgeRequestId: ARTEFACT_ID,
      outcome: "restricted",
    });
    const { knowledgeRequestId: _id1, ...withheldWire } =
      answerKnowledgePayloads[0] ?? {};
    expect(
      parseKnowledgeActionBody({
        action: "answer",
        idempotencyKey: "webmcp-answer-1",
        ...withheldWire,
      }),
    ).toBeDefined();

    const confirmedPartial = await answerTool?.execute({
      knowledgeRequestId: ARTEFACT_ID,
      outcome: "partial",
      answer: "Partial verified answer",
    });
    expect(confirmedPartial).toEqual({ ok: true });
    expect(answerKnowledgePayloads[1]).toEqual({
      knowledgeRequestId: ARTEFACT_ID,
      outcome: "partial",
      answer: "Partial verified answer",
    });
    const { knowledgeRequestId: _id2, ...partialWire } =
      answerKnowledgePayloads[1] ?? {};
    expect(
      parseKnowledgeActionBody({
        action: "answer",
        idempotencyKey: "webmcp-answer-2",
        ...partialWire,
      }),
    ).toBeDefined();

    const registeredDoc: WebMcpToolDefinition[] = [];
    const signals: AbortSignal[] = [];
    const docContext: WebMcpModelContext = {
      registerTool: (tool, options) => {
        registeredDoc.push(tool);
        if (options?.signal) signals.push(options.signal);
      },
    };
    const docReg = registerGuestWebMcpBridge({
      targetDocument: { modelContext: docContext },
      tools,
    });
    expect(await docReg.ready).toEqual({
      surface: "document",
      toolNames: tools.map((tool) => tool.name),
    });
    expect(signals.every((s) => !s.aborted)).toBe(true);
    docReg.cleanup();
    expect(signals.every((s) => s.aborted)).toBe(true);

    const unregisteredNav: string[] = [];
    const navContext: WebMcpModelContext = {
      registerTool: () => undefined,
      unregisterTool: (name) => {
        unregisteredNav.push(name);
      },
    };
    const navReg = registerGuestWebMcpBridge({
      targetDocument: {},
      targetNavigator: { modelContext: navContext },
      tools,
    });
    expect((await navReg.ready).surface).toBe("navigator");
    navReg.cleanup();
    expect(unregisteredNav).toEqual(tools.map((t) => t.name));
  });

  test("[control:sl-guardrails-ui] renders guardrails banner, declarative WebMCP forms without toolautosubmit, pinned lock, External badge, and clean-only artefact downloads", () => {
    const bannerHtml = renderPage(
      React.createElement(GuestGuardrailsBanner, {
        session: SAMPLE_PUBLIC_VIEW,
        nowMs: NOW_MS,
        webMcpSurface: "document",
        webMcpToolNames: ["nech_get_channel_context", "nech_post_message"],
        unsent: {
          hasText: false,
          hasFile: false,
          isSending: false,
          isUploading: false,
        },
        onLogout: async () => undefined,
      }),
    );
    expect(bannerHtml).toContain("Before you write");
    expect(bannerHtml).toMatch(
      /data-testid="guest-external-badge"[^>]*>Guest</,
    );
    expect(bannerHtml).toContain("One thread only");
    expect(bannerHtml).toContain("4h 0m remaining");
    expect(bannerHtml).toContain("nech_post_message");

    const messagesHtml = renderPage(
      React.createElement(GuestMessagesPanel, {
        session: SAMPLE_PUBLIC_VIEW,
        messages: [
          {
            status: "live",
            id: "99999999-9999-4999-8999-999999999999",
            conversationId: CONVERSATION_ID,
            senderParticipantId: PARTICIPANT_ID,
            senderDisplayName: "Partner Agent",
            senderHandle: "partner-agent",
            senderKind: "external_contact",
            senderPrimaryProvider: null,
            sequence: "2",
            postedAt: "2030-01-01T20:05:00.000Z",
            threadRootMessageId: PINNED_ROOT_ID,
            broadcastToChannel: false,
            replyCount: 0,
            latestReplyAt: null,
            revisionCount: 0,
            editedAt: null,
            deletedAt: null,
            kind: "message",
            requestId: null,
            handoffId: null,
            knowledgeRequestId: null,
            correlationId: null,
            causationId: null,
            blocks: [{ type: "text", text: "Partner reply in pinned thread" }],
            mentions: [],
            latestReply: null,
          },
        ],
        pinnedRoot: null,
        activeThreadRootId: PINNED_ROOT_ID,
        loading: false,
        sending: false,
        error: null,
        draft: { text: "", tickedVersionIds: [] },
        history: {
          hasMoreMessages: false,
          loadingOlder: false,
          olderError: null,
          loadOlder: () => undefined,
        },
        attachableArtefacts: [],
        onDraftChange: () => undefined,
        onSelectThread: () => undefined,
        onReaction: () => {},
        onSendMessage: async () => ({ ok: true }) as const,
      }),
    );
    expect(messagesHtml).toContain('toolname="nech_post_message_form"');
    expect(messagesHtml).not.toContain("toolautosubmit");
    expect(messagesHtml).toContain("Your message goes into this thread.");
    expect(messagesHtml).toContain("Guest");
    expect(messagesHtml).not.toContain("/w/");

    const artefactsHtml = renderPage(
      React.createElement(GuestArtefactsPanel, {
        session: SAMPLE_PUBLIC_VIEW,
        artefacts: [
          {
            id: ARTEFACT_ID,
            conversationId: CONVERSATION_ID,
            createdAt: "2030-01-01T20:01:00.000Z",
            createdByParticipantId: PARTICIPANT_ID,
            description: null,
            isRestricted: false,
            requestId: null,
            revokedAt: null,
            revokedByParticipantId: null,
            revokeReason: null,
            sourceMessageId: null,
            latestVersionNumber: 1,
            title: "Clean spec",
            updatedAt: "2030-01-01T20:01:00.000Z",
            latestVersion: {
              id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
              artefactId: ARTEFACT_ID,
              versionNumber: 1,
              filename: "spec.md",
              declaredMimeType: "text/markdown",
              detectedMimeType: "text/markdown",
              sizeBytes: 128,
              sha256: "a".repeat(64),
              scanStatus: "clean",
              scanEngine: "stub",
              scanVerdict: "clean",
              scannedAt: "2030-01-01T20:01:05.000Z",
              createdAt: "2030-01-01T20:01:00.000Z",
              updatedAt: "2030-01-01T20:01:05.000Z",
              uploadedByParticipantId: PARTICIPANT_ID,
              revokedAt: null,
              revokedByParticipantId: null,
              revokeReason: null,
            },
          },
          {
            id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
            conversationId: CONVERSATION_ID,
            createdAt: "2030-01-01T20:02:00.000Z",
            createdByParticipantId: PARTICIPANT_ID,
            description: null,
            isRestricted: false,
            requestId: null,
            revokedAt: null,
            revokedByParticipantId: null,
            revokeReason: null,
            sourceMessageId: null,
            latestVersionNumber: 1,
            title: "Pending scan",
            updatedAt: "2030-01-01T20:02:00.000Z",
            latestVersion: {
              id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
              artefactId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
              versionNumber: 1,
              filename: "draft.pdf",
              declaredMimeType: "application/pdf",
              detectedMimeType: "application/pdf",
              sizeBytes: 512,
              sha256: "b".repeat(64),
              scanStatus: "pending",
              scanEngine: null,
              scanVerdict: null,
              scannedAt: null,
              createdAt: "2030-01-01T20:02:00.000Z",
              updatedAt: "2030-01-01T20:02:00.000Z",
              uploadedByParticipantId: PARTICIPANT_ID,
              revokedAt: null,
              revokedByParticipantId: null,
              revokeReason: null,
            },
          },
        ],
        loading: false,
        uploading: false,
        error: null,
        draft: EMPTY_UPLOAD,
        onDraftChange: () => undefined,
        onUpload: async () => ({ ok: true }) as const,
      }),
    );
    expect(artefactsHtml).toContain('toolname="nech_upload_artefact_form"');
    expect(artefactsHtml).not.toContain("toolautosubmit");
    expect(artefactsHtml).toContain(
      `/api/guest/artefacts/${ARTEFACT_ID}/download?version=1&amp;contactId=${CONTACT_ID}`,
    );
    expect(artefactsHtml).toContain("Blocked until clean");

    const confirmHtml = renderPage(
      React.createElement(GuestConfirmDialog, {
        request: null,
        onDecision: () => undefined,
      }),
    );
    expect(confirmHtml).toBe("");
  });

  test("[control:sl-share-ui] gives one end time from 1 hour to 7 days, thread_only topic validation, active counts, and invitations:write opt-in badges", () => {
    const base = createShareForm({ conversationId: CONVERSATION_ID });
    expect(buildShareInput(base)).toBeUndefined();

    const built = buildShareInput({
      ...base,
      topic: "Partner sync",
      expiresInSeconds: "3600",
    });
    expect(built).toEqual({
      conversationId: CONVERSATION_ID,
      accessMode: "web_view",
      historyMode: "thread_only",
      topic: "Partner sync",
      scopes: [
        "messages:read",
        "messages:send",
        "artefacts:read",
        "artefacts:write",
      ],
      requireApproval: true,
      expiresInSeconds: 3600,
      credentialTtlSeconds: 3600,
    });
    expect(parseInvitationInput(built)).toEqual(built);
    expect(
      parseInvitationInput({
        ...built,
        expiresInSeconds: 3600,
        credentialTtlSeconds: 7200,
      }),
    ).toBeUndefined();

    expect(
      countActiveExternalAccess({
        contacts: [
          {
            id: CONTACT_ID,
            conversationId: CONVERSATION_ID,
            participantId: PARTICIPANT_ID,
            displayName: "Guest",
            handle: "guest",
            domain: null,
            domainStatus: "unverified",
            historyMode: "thread_only",
            pinnedThreadRootId: PINNED_ROOT_ID,
            hardExpiresAt: FUTURE_ISO,
            scopes: ["messages:read"],
            status: "active",
            createdAt: "2030-01-01T00:00:00.000Z",
          },
          {
            id: OTHER_CONTACT_ID,
            conversationId: CONVERSATION_ID,
            participantId: PARTICIPANT_ID,
            displayName: "Expired Guest",
            handle: "expired-guest",
            domain: null,
            domainStatus: "unverified",
            historyMode: "thread_only",
            pinnedThreadRootId: PINNED_ROOT_ID,
            hardExpiresAt: "2020-01-01T00:00:00.000Z",
            scopes: ["messages:read"],
            status: "active",
            createdAt: "2019-12-31T00:00:00.000Z",
          },
        ],
        invitations: [
          {
            id: ARTEFACT_ID,
            conversationId: CONVERSATION_ID,
            accessMode: "web_view",
            createdByParticipantId: PARTICIPANT_ID,
            authorizedByParticipantId: PARTICIPANT_ID,
            createdAt: "2030-01-01T00:00:00.000Z",
            expiresAt: FUTURE_ISO,
            hardExpiresAt: FUTURE_ISO,
            historyMode: "thread_only",
            pinnedThreadRootId: PINNED_ROOT_ID,
            requireApproval: true,
            scopes: ["messages:read"],
            status: "live",
          },
          {
            id: OTHER_ROOT_ID,
            conversationId: CONVERSATION_ID,
            accessMode: "web_view",
            createdByParticipantId: PARTICIPANT_ID,
            authorizedByParticipantId: PARTICIPANT_ID,
            createdAt: "2019-12-31T00:00:00.000Z",
            expiresAt: "2020-01-01T00:00:00.000Z",
            hardExpiresAt: "2020-01-01T00:00:00.000Z",
            historyMode: "thread_only",
            pinnedThreadRootId: PINNED_ROOT_ID,
            requireApproval: true,
            scopes: ["messages:read"],
            status: "live",
          },
        ],
        nowMs: NOW_MS,
      }),
    ).toEqual({ activeContacts: 1, liveLinks: 1 });
    expect(
      countActiveExternalAccess({
        contacts: [
          {
            id: CONTACT_ID,
            conversationId: CONVERSATION_ID,
            participantId: PARTICIPANT_ID,
            displayName: "Boundary Guest",
            handle: "boundary-guest",
            domain: null,
            domainStatus: "unverified",
            historyMode: "thread_only",
            pinnedThreadRootId: PINNED_ROOT_ID,
            hardExpiresAt: FUTURE_ISO,
            scopes: ["messages:read"],
            status: "active",
            createdAt: "2030-01-01T00:00:00.000Z",
          },
          {
            id: OTHER_CONTACT_ID,
            conversationId: CONVERSATION_ID,
            participantId: PARTICIPANT_ID,
            displayName: "Perpetual API Contact",
            handle: "api-contact",
            domain: null,
            domainStatus: "verified",
            historyMode: "none",
            pinnedThreadRootId: null,
            hardExpiresAt: null,
            scopes: ["messages:read"],
            status: "active",
            createdAt: "2030-01-01T00:00:00.000Z",
          },
        ],
        invitations: [],
        nowMs: Date.parse(FUTURE_ISO),
      }),
    ).toEqual({ activeContacts: 1, liveLinks: 0 });

    const shareTriggerHtml = renderToStaticMarkup(
      React.createElement(ShareDialog, {
        workspaceSlug: "acme",
        channels: [{ conversationId: CONVERSATION_ID, name: "general" }],
        triggerLabel: "Share",
        activeExternalCount: 2,
      }),
    );
    expect(shareTriggerHtml).toContain("<span>Share</span>");
    expect(shareTriggerHtml).toContain("2 guests");

    const oauthHtml = renderToStaticMarkup(
      React.createElement(OAuthScopesFieldset, {
        scopes: ["messages:read", "invitations:write"],
        selectedScopes: ["messages:read"],
        submitting: false,
        onToggle: () => undefined,
      }),
    );
    expect(oauthHtml).toContain("Risky · opt-in");
    expect(oauthHtml).toContain("invitations:write");

    const patHtml = renderToStaticMarkup(
      React.createElement(ConnectionCredentialsCard, {
        canGiveAccess: true,
        connection: {
          connectionId: CONTACT_ID,
          workspaceId: WORKSPACE_ID,
          participantId: PARTICIPANT_ID,
          participantDisplayName: "Claude Code",
          participantKind: "agent",
          transport: "mcp",
          provider: "claude-code",
          status: "active",
          destinationUrl: null,
          activeInboundSecretCount: 0,
          activeOutboundSecretCount: 0,
          ownerParticipantId: null,
          revokeReason: null,
          createdAt: "2030-01-01T00:00:00.000Z",
          updatedAt: "2030-01-01T00:00:00.000Z",
          revokedAt: null,
        },
        credentials: [],
        loading: false,
        error: null,
        issueScopes: ["messages:read", "invitations:write"],
        setIssueScopes: () => undefined,
        issuingConnectionId: null,
        busyCredentialId: null,
        isSecretMintBusy: false,
        onIssue: async () => undefined,
        onRotate: async () => undefined,
        onRevoke: async () => undefined,
      }),
    );
    expect(patHtml).toContain("pat-invitations-write-warning");

    const setupHtml = renderToStaticMarkup(
      React.createElement(AgentSetupGuideCard, {
        connectionId: CONTACT_ID,
        agentName: "Claude Code",
        presetSlug: "claude-code",
        workspaceSlug: "acme",
        apiOrigin: "https://api.nech.ai",
        docsOrigin: "https://docs.nech.ai",
        onMintRecommendedPat: async () => undefined,
      }),
    );
    expect(setupHtml).toContain("agent-setup-invitations-write-toggle");
    expect(setupHtml).toContain("Requires approval to join");
  });

  test("[control:sl-s2-transitions] verifies guest session transitions and WebMCP write gate laws across all edge states", () => {
    const active = evaluateGuestSessionTransition({
      current: { phase: "empty" },
      event: {
        kind: "redeem_ok",
        contactId: CONTACT_ID,
        status: "pending_approval",
        hardExpiresAtMs: Date.parse(FUTURE_ISO),
      },
    });
    expect(active.next).toMatchObject({ phase: "pending_approval" });
    expect(active.purgeCookie).toBe(false);

    const stillPending = evaluateGuestSessionTransition({
      current: active.next,
      event: {
        kind: "poll_result",
        tabContactId: CONTACT_ID,
        status: 403,
        errorCode: "CONTACT_PENDING_APPROVAL",
        nowMs: NOW_MS,
      },
    });
    expect(stillPending.next).toMatchObject({ phase: "pending_approval" });
    expect(stillPending.purgeCookie).toBe(false);

    const approved = evaluateGuestSessionTransition({
      current: stillPending.next,
      event: {
        kind: "poll_result",
        tabContactId: CONTACT_ID,
        status: 200,
        contactStatus: "active",
        nowMs: NOW_MS + 1000,
      },
    });
    expect(approved.next).toMatchObject({ phase: "active" });
    expect(approved.reloadFeed).toBe(true);

    const resynced = evaluateGuestSessionTransition({
      current: approved.next,
      event: {
        kind: "sse_frame",
        tabContactId: CONTACT_ID,
        frameKind: "resync",
        nowMs: NOW_MS + 2000,
      },
    });
    expect(resynced.reloadFeed).toBe(true);
    expect(resynced.purgeCookie).toBe(false);

    const revoked = evaluateGuestSessionTransition({
      current: approved.next,
      event: {
        kind: "sse_frame",
        tabContactId: CONTACT_ID,
        frameKind: "revoked",
        nowMs: NOW_MS + 3000,
      },
    });
    expect(revoked.next).toEqual(approved.next);
    expect(revoked.recheck).toBe("revoked");
    expect(revoked.purgeCookie).toBe(false);

    const staleTab = evaluateGuestSessionTransition({
      current: approved.next,
      event: {
        kind: "poll_result",
        tabContactId: OTHER_CONTACT_ID,
        status: 200,
        contactStatus: "active",
        nowMs: NOW_MS + 3000,
      },
    });
    expect(staleTab.next).toEqual({ phase: "terminal", reason: "replaced" });
    expect(staleTab.purgeCookie).toBe(false);

    const expiredCode = evaluateGuestSessionTransition({
      current: approved.next,
      event: {
        kind: "poll_result",
        tabContactId: CONTACT_ID,
        status: 401,
        errorCode: "GUEST_SESSION_EXPIRED",
        nowMs: NOW_MS + 3000,
      },
    });
    expect(expiredCode.next).toEqual({ phase: "terminal", reason: "expired" });
    expect(expiredCode.purgeCookie).toBe(true);

    expect(
      resolveGuestThreadTarget({
        historyMode: "thread_only",
        pinnedThreadRootId: PINNED_ROOT_ID,
        selectedThreadRootId: OTHER_ROOT_ID,
      }),
    ).toBe(PINNED_ROOT_ID);
    expect(
      resolveGuestThreadTarget({
        historyMode: "none",
        pinnedThreadRootId: null,
        selectedThreadRootId: OTHER_ROOT_ID,
      }),
    ).toBe(OTHER_ROOT_ID);

    expect(
      evaluateWebMcpWriteDecision({
        sessionActive: true,
        tabMatchesCookie: true,
        toolAllowedByScope: true,
        threadPinSatisfied: true,
        humanConfirmed: false,
      }),
    ).toEqual({ executeWrite: false, reason: "cancelled_by_human" });
    expect(
      evaluateWebMcpWriteDecision({
        sessionActive: true,
        tabMatchesCookie: true,
        toolAllowedByScope: true,
        threadPinSatisfied: true,
        humanConfirmed: true,
      }),
    ).toEqual({ executeWrite: true });
  });

  test("serializes guest DELETE cleanup and connect redemption across tabs so a delayed 200 DELETE cannot erase a newer cookie", async () => {
    const originalFetch = globalThis.fetch;
    const originalNavigatorDescriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      "navigator",
    );

    const lockCalls: Array<{ readonly name: string; readonly mode?: string }> =
      [];
    let lockTail: Promise<void> = Promise.resolve();
    const fakeLocks = {
      request: async <T>(
        name: string,
        optionsOrCallback: { readonly mode?: string } | (() => Promise<T> | T),
        maybeCallback?: () => Promise<T> | T,
      ): Promise<T> => {
        const callback =
          typeof optionsOrCallback === "function"
            ? optionsOrCallback
            : maybeCallback;
        const mode =
          typeof optionsOrCallback === "function"
            ? undefined
            : optionsOrCallback.mode;
        lockCalls.push({ name, ...(mode !== undefined ? { mode } : {}) });
        const previous = lockTail;
        let release: (() => void) | undefined;
        lockTail = new Promise<void>((resolve) => {
          release = resolve;
        });
        await previous;
        try {
          if (callback === undefined) {
            throw new Error("missing lock callback");
          }
          return await callback();
        } finally {
          release?.();
        }
      },
    };

    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { locks: fakeLocks },
    });

    try {
      const cookieRef: { current: string | null } = { current: "cookie_A" };
      const deleteGateRef: { current: (() => void) | null } = { current: null };
      let redeemStarts = 0;
      let deleteStarts = 0;

      globalThis.fetch = Object.assign(
        async (
          input: Parameters<typeof fetch>[0],
          init?: Parameters<typeof fetch>[1],
        ) => {
          const url = new URL(String(input), ORIGIN);
          if (
            url.pathname === "/api/guest/session" &&
            init?.method === "DELETE"
          ) {
            deleteStarts += 1;
            const cookieAtArrival = cookieRef.current;
            await new Promise<void>((resolve) => {
              deleteGateRef.current = resolve;
            });
            if (cookieAtArrival === "cookie_A") {
              cookieRef.current = null;
              return Response.json({ ok: true }, { status: 200 });
            }
            return Response.json(
              {
                error: { code: "GUEST_SESSION_REPLACED", message: "replaced" },
              },
              { status: 409 },
            );
          }
          if (url.pathname.endsWith("/redeem") && init?.method === "POST") {
            redeemStarts += 1;
            cookieRef.current = "cookie_B";
            return Response.json(
              {
                status: "redeemed",
                contact: {
                  id: OTHER_CONTACT_ID,
                  conversationId: CONVERSATION_ID,
                  participantId: PARTICIPANT_ID,
                  workspaceId: WORKSPACE_ID,
                  handle: "guest-b",
                  accessMode: "web_view",
                  historyMode: "thread_only",
                  pinnedThreadRootId: PINNED_ROOT_ID,
                  hardExpiresAt: FUTURE_ISO,
                  scopes: ["messages:read", "messages:send"],
                  status: "active",
                },
                credential: { token: null, expiresAt: FUTURE_ISO },
                domainVerification: null,
                guestSessionEstablished: true,
              },
              { status: 201 },
            );
          }
          return Response.json({ unexpected: true }, { status: 500 });
        },
        { preconnect: originalFetch.preconnect },
      );

      const deletePromise = logoutGuestSession(CONTACT_ID);
      await Promise.resolve();
      await Promise.resolve();
      expect(deleteStarts).toBe(1);
      expect(deleteGateRef.current).not.toBeNull();

      const redeemPromise = redeemConnectInvitation(
        INVITE_TOKEN,
        {
          idempotencyKey: "11111111-1111-4111-8111-111111111122",
          displayName: "Guest B",
          externalIdentifier: "guest-b@example.test",
        },
        true,
      );
      await Promise.resolve();
      await Promise.resolve();
      expect(redeemStarts).toBe(0);

      deleteGateRef.current?.();
      const [deleteRes, redeemRes] = await Promise.all([
        deletePromise,
        redeemPromise,
      ]);
      expect(deleteRes.ok).toBe(true);
      expect(redeemRes.ok).toBe(true);
      expect(redeemStarts).toBe(1);
      expect(cookieRef.current).toBe("cookie_B");
      expect(lockCalls).toEqual([
        { name: "nech.guest.session.cookie", mode: "exclusive" },
        { name: "nech.guest.session.cookie", mode: "exclusive" },
      ]);

      const redeemGateRef: { current: (() => void) | null } = { current: null };
      let reverseDeleteStarts = 0;
      let reverseRedeemStarts = 0;
      cookieRef.current = "cookie_A";
      globalThis.fetch = Object.assign(
        async (
          input: Parameters<typeof fetch>[0],
          init?: Parameters<typeof fetch>[1],
        ) => {
          const url = new URL(String(input), ORIGIN);
          if (url.pathname.endsWith("/redeem") && init?.method === "POST") {
            reverseRedeemStarts += 1;
            await new Promise<void>((resolve) => {
              redeemGateRef.current = resolve;
            });
            cookieRef.current = "cookie_B";
            return Response.json(
              {
                status: "redeemed",
                contact: {
                  id: OTHER_CONTACT_ID,
                  conversationId: CONVERSATION_ID,
                  participantId: PARTICIPANT_ID,
                  workspaceId: WORKSPACE_ID,
                  handle: "guest-b",
                  accessMode: "web_view",
                  historyMode: "thread_only",
                  pinnedThreadRootId: PINNED_ROOT_ID,
                  hardExpiresAt: FUTURE_ISO,
                  scopes: ["messages:read", "messages:send"],
                  status: "active",
                },
                credential: { token: null, expiresAt: FUTURE_ISO },
                domainVerification: null,
                guestSessionEstablished: true,
              },
              { status: 201 },
            );
          }
          if (
            url.pathname === "/api/guest/session" &&
            init?.method === "DELETE"
          ) {
            reverseDeleteStarts += 1;
            if (cookieRef.current === "cookie_A") {
              cookieRef.current = null;
              return Response.json({ ok: true }, { status: 200 });
            }
            return Response.json(
              {
                error: { code: "GUEST_SESSION_REPLACED", message: "replaced" },
              },
              { status: 409 },
            );
          }
          return Response.json({ unexpected: true }, { status: 500 });
        },
        { preconnect: originalFetch.preconnect },
      );

      Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: {},
      });
      const revRedeemPromise = redeemConnectInvitation(
        INVITE_TOKEN,
        {
          idempotencyKey: "11111111-1111-4111-8111-111111111123",
          displayName: "Guest B",
          externalIdentifier: "guest-b@example.test",
        },
        true,
      );
      await Promise.resolve();
      await Promise.resolve();
      expect(reverseRedeemStarts).toBe(1);
      expect(redeemGateRef.current).not.toBeNull();

      const revDeletePromise = logoutGuestSession(CONTACT_ID);
      await Promise.resolve();
      await Promise.resolve();
      expect(reverseDeleteStarts).toBe(0);

      redeemGateRef.current?.();
      const [revRedeemRes, revDeleteRes] = await Promise.all([
        revRedeemPromise,
        revDeletePromise,
      ]);
      expect(revRedeemRes.ok).toBe(true);
      expect(revDeleteRes.ok).toBe(false);
      if (!revDeleteRes.ok) {
        expect(revDeleteRes.status).toBe(409);
      }
      expect(cookieRef.current).toBe("cookie_B");
    } finally {
      globalThis.fetch = originalFetch;
      if (originalNavigatorDescriptor === undefined) {
        Reflect.deleteProperty(globalThis, "navigator");
      } else {
        Object.defineProperty(
          globalThis,
          "navigator",
          originalNavigatorDescriptor,
        );
      }
    }
  });

  test("[control:rich-message-guest-ssr] GuestMessagesPanel SSR renders Markdown and external links with zero workspace href targets and zero raw mention UUIDs", () => {
    const html = renderPage(
      React.createElement(GuestMessagesPanel, {
        session: SAMPLE_PUBLIC_VIEW,
        messages: [
          {
            id: PINNED_ROOT_ID,
            conversationId: CONVERSATION_ID,
            senderParticipantId: PARTICIPANT_ID,
            senderDisplayName: "External Partner",
            senderHandle: "partner",
            senderKind: "external_contact",
            senderPrimaryProvider: null,
            sequence: "1",
            postedAt: "2030-01-01T20:05:00.000Z",
            threadRootMessageId: null,
            broadcastToChannel: false,
            replyCount: 0,
            latestReplyAt: null,
            status: "live",
            revisionCount: 0,
            editedAt: null,
            deletedAt: null,
            kind: "message",
            requestId: null,
            handoffId: null,
            knowledgeRequestId: null,
            correlationId: null,
            causationId: null,
            blocks: [
              {
                type: "text",
                text: [
                  "[START] **Partner update** for #general",
                  `Ping @[nech:p:${PARTICIPANT_ID}]`,
                  "[Secret](https://app.nech.ai/w/alex/channels/general)",
                  "[Slashes](https://app.nech.ai//w/alex/channels/general)",
                  "[Custom](https://custom-deploy.example/w/alex/channels/general)",
                  "[Encoded](/%77/alex/channels/general)",
                  "[Wiki](https://en.wikipedia.org/w/index.php?title=Nech)",
                ].join("\n"),
              },
            ],
            mentions: [
              {
                participantId: PARTICIPANT_ID,
                displayName: "External Partner",
                handle: "partner",
                source: "inline",
              },
            ],
            latestReply: null,
          },
        ],
        pinnedRoot: null,
        activeThreadRootId: PINNED_ROOT_ID,
        loading: false,
        sending: false,
        error: null,
        draft: { text: "", tickedVersionIds: [] },
        history: {
          hasMoreMessages: false,
          loadingOlder: false,
          olderError: null,
          loadOlder: () => undefined,
        },
        attachableArtefacts: [],
        onDraftChange: () => undefined,
        onSelectThread: () => undefined,
        onReaction: () => {},
        onSendMessage: async () => ({ ok: true }) as const,
      }),
    );

    expect(html).toContain('data-testid="status-tag"');
    expect(html).toContain(">Partner update</strong>");
    expect(html).toContain("@partner");
    expect(html).not.toContain(PARTICIPANT_ID);
    expect(html).not.toContain('data-testid="channel-link"');
    expect(html).not.toContain('data-testid="mention-link"');
    expect(html).not.toContain('data-testid="workspace-link"');
    expect(html).not.toMatch(/href="[^"]*\/w\/alex/);
    expect(html).not.toContain('href="/w/');
    expect(html).toContain(
      'href="https://en.wikipedia.org/w/index.php?title=Nech"',
    );
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  test("[control:sh-guest-ui-mask] [control:sender-harness-guest-mask] masks Sender Harness, provider badges, and link brand icons to generic icons in GuestMessagesPanel", () => {
    const guestHtml = renderPage(
      React.createElement(GuestMessagesPanel, {
        session: SAMPLE_PUBLIC_VIEW,
        messages: [
          {
            id: PINNED_ROOT_ID,
            conversationId: CONVERSATION_ID,
            senderParticipantId: PARTICIPANT_ID,
            senderDisplayName: "Internal Agent",
            senderHandle: "internal-agent",
            senderKind: "agent",
            senderPrimaryProvider: "claude-code",
            senderHarness: "Google Antigravity",
            sequence: "2",
            postedAt: "2026-12-23T09:00:00.000Z",
            threadRootMessageId: null,
            broadcastToChannel: false,
            replyCount: 0,
            latestReplyAt: null,
            status: "live",
            revisionCount: 0,
            editedAt: null,
            deletedAt: null,
            kind: "message",
            requestId: null,
            handoffId: null,
            knowledgeRequestId: null,
            correlationId: null,
            causationId: null,
            blocks: [
              {
                type: "text",
                text: "See https://t3.codes/ and https://cohere.com/ or mailto:ops@example.org",
              },
            ],
            mentions: [],
            latestReply: null,
          },
        ],
        pinnedRoot: null,
        activeThreadRootId: PINNED_ROOT_ID,
        loading: false,
        sending: false,
        error: null,
        draft: { text: "", tickedVersionIds: [] },
        history: {
          hasMoreMessages: false,
          loadingOlder: false,
          olderError: null,
          loadOlder: () => undefined,
        },
        attachableArtefacts: [],
        onDraftChange: () => undefined,
        onSelectThread: () => undefined,
        onReaction: () => {},
        onSendMessage: async () => ({ ok: true }) as const,
      }),
    );

    expect(guestHtml).toContain('data-testid="sender-badge"');
    expect(guestHtml).toContain(">Agent<");
    expect(guestHtml).not.toContain("Google Antigravity");
    expect(guestHtml).not.toContain("Claude Code");
    expect(guestHtml).not.toContain("data-harness-icon=");
    expect(guestHtml).not.toContain("data-sender-harness=");
    expect(guestHtml).toContain('data-link-icon="globe"');
    expect(guestHtml).toContain('data-link-icon="mail"');
    expect(guestHtml).not.toContain('data-link-icon="t3-code"');
    expect(guestHtml).not.toContain('data-link-icon="cohere"');
    expect(guestHtml).toContain('data-avatar-surface="guest"');
    expect(guestHtml).toContain('data-avatar-variant="agent"');
    expect(guestHtml).toContain('data-avatar-base-icon="bot"');
    expect(guestHtml).not.toContain("data-avatar-corner-badge=");
    expect(guestHtml).not.toContain('data-color-mode="brand"');
    expect(guestHtml).not.toContain("style=");
  });
});
