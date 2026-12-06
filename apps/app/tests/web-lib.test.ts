import { describe, expect, test } from "bun:test";
import { DEFAULT_WEB_ORIGIN } from "../src/lib/env";
import { assertSameOriginMutation } from "../src/lib/origin";
import {
  createPendingSubmission,
  toRetrySendInput,
} from "../src/lib/pending-send";
import {
  DEFAULT_AUTH_RETURN_PATH,
  sanitizeReturnUrl,
} from "../src/lib/return-url";
import {
  isRetryableAuthError,
  mergeCookies,
  type CookieToSet,
} from "../src/lib/shared";
import {
  composeShellMessage,
  parseWorkspaceShellView,
  type WorkspaceShellView,
} from "../src/lib/workspace-shell-model";

const SAMPLE_VIEW: WorkspaceShellView = {
  workspace: {
    id: "11111111-1111-4111-8111-111111111111",
    slug: "acme-hq",
    name: "Acme HQ",
  },
  viewer: {
    participantId: "22222222-2222-4222-8222-222222222222",
    displayName: "Alice",
    kind: "human",
    role: "owner",
    canSend: true,
  },
  channels: [
    {
      conversationId: "33333333-3333-4333-8333-333333333333",
      slug: "general",
      name: "General",
      purpose: "Main channel",
      kind: "public_channel",
      lastSequence: "1",
    },
    {
      conversationId: "44444444-4444-4444-8444-444444444444",
      slug: "engineering",
      name: "Engineering",
      purpose: "Engineering updates",
      kind: "public_channel",
      lastSequence: "0",
    },
  ],
  activeChannel: {
    conversationId: "33333333-3333-4333-8333-333333333333",
    slug: "general",
    name: "General",
    purpose: "Main channel",
    kind: "public_channel",
    lastSequence: "1",
  },
  messages: [],
  memberships: [],
};

describe("apps/app security, return URL, origin, and retry-safe composer invariants", () => {
  test("[control:web-return-url] sanitizeReturnUrl allows canonical workspace paths and blocks external, protocol-relative, backslash, and non-allowlisted paths", () => {
    expect(sanitizeReturnUrl("/onboarding")).toBe("/onboarding");
    expect(sanitizeReturnUrl("/w/acme-hq")).toBe("/w/acme-hq");
    expect(sanitizeReturnUrl("/w/acme-hq?channel=engineering")).toBe(
      "/w/acme-hq?channel=engineering",
    );
    expect(
      sanitizeReturnUrl(
        "/w/acme-hq?channel=general&evil=https://attacker.test",
      ),
    ).toBe("/w/acme-hq?channel=general");
    expect(sanitizeReturnUrl("https://evil.example/w/acme-hq")).toBe(
      DEFAULT_AUTH_RETURN_PATH,
    );
    expect(sanitizeReturnUrl("//evil.example/w/acme-hq")).toBe(
      DEFAULT_AUTH_RETURN_PATH,
    );
    expect(sanitizeReturnUrl("/\\evil.example/w/acme-hq")).toBe(
      DEFAULT_AUTH_RETURN_PATH,
    );
    expect(sanitizeReturnUrl("javascript:alert(1)")).toBe(
      DEFAULT_AUTH_RETURN_PATH,
    );
    expect(sanitizeReturnUrl("/login?next=/w/acme-hq")).toBe(
      DEFAULT_AUTH_RETURN_PATH,
    );
    expect(sanitizeReturnUrl("/api/workspaces/acme-hq/messages")).toBe(
      DEFAULT_AUTH_RETURN_PATH,
    );
    expect(sanitizeReturnUrl("/w/acme-hq\r\nLocation: https://evil.test")).toBe(
      DEFAULT_AUTH_RETURN_PATH,
    );
  });

  test("[control:web-write-origin] assertSameOriginMutation accepts exact canonical Origin and rejects missing, malformed, and foreign origins", () => {
    expect(DEFAULT_WEB_ORIGIN).toBe("http://localhost:3700");
    const canonical = "http://localhost:3700";
    expect(
      assertSameOriginMutation(
        new Request("http://localhost:3700/api/auth/login", {
          method: "POST",
          headers: { origin: "http://localhost:3700" },
        }),
        canonical,
      ),
    ).toEqual({ ok: true });

    for (const badOrigin of [
      undefined,
      "null",
      "http://evil.example",
      "http://localhost:3701",
      "http://localhost:3700/extra",
      "http://127.0.0.1:3700",
      "not-a-url",
    ]) {
      const result = assertSameOriginMutation(
        new Request("http://localhost:3700/api/auth/login", {
          method: "POST",
          ...(badOrigin !== undefined
            ? { headers: { origin: badOrigin } }
            : {}),
        }),
        canonical,
      );
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.status).toBe(403);
      }
    }
  });

  test("[control:web-send-retry-unit] composeShellMessage and pending retry keep original conversationId and idempotencyKey across channel switches", () => {
    const composed = composeShellMessage(
      SAMPLE_VIEW,
      "  Hello from Nech web shell  ",
      "idem-web-retry-001",
    );
    expect(composed.ok).toBe(true);
    if (!composed.ok) return;
    expect(composed.input).toEqual({
      conversationId: "33333333-3333-4333-8333-333333333333",
      idempotencyKey: "idem-web-retry-001",
      blocks: [{ type: "text", text: "Hello from Nech web shell" }],
    });

    const pending = createPendingSubmission({
      idempotencyKey: composed.input.idempotencyKey,
      conversationId: composed.input.conversationId,
      channelSlug: "general",
      channelName: "General",
      text: "Hello from Nech web shell",
    });
    expect(toRetrySendInput(pending)).toEqual(composed.input);

    const readOnlyView: WorkspaceShellView = {
      ...SAMPLE_VIEW,
      viewer: { ...SAMPLE_VIEW.viewer, canSend: false },
    };
    expect(composeShellMessage(readOnlyView, "Blocked", "k2").ok).toBe(false);
    expect(composeShellMessage(SAMPLE_VIEW, "   ", "k3").ok).toBe(false);
    expect(parseWorkspaceShellView(SAMPLE_VIEW)).toEqual(SAMPLE_VIEW);
    expect(
      parseWorkspaceShellView({
        ...SAMPLE_VIEW,
        activeChannel: undefined,
      }),
    ).toBeUndefined();
    expect(
      parseWorkspaceShellView({
        ...SAMPLE_VIEW,
        viewer: { ...SAMPLE_VIEW.viewer, canSend: "yes" },
      }),
    ).toBeUndefined();
  });

  test("mergeCookies merges by name without clobbering earlier cookies and isRetryableAuthError classifies outages", () => {
    const merged: CookieToSet[] = [];
    mergeCookies(merged, [
      { name: "sb-access", value: "v1", options: { path: "/" } },
      { name: "sb-refresh", value: "r1", options: { path: "/" } },
    ]);
    mergeCookies(merged, [
      {
        name: "sb-access",
        value: "v2",
        options: { path: "/", httpOnly: true },
      },
    ]);
    expect(merged).toEqual([
      {
        name: "sb-access",
        value: "v2",
        options: { path: "/", httpOnly: true },
      },
      { name: "sb-refresh", value: "r1", options: { path: "/" } },
    ]);

    expect(
      isRetryableAuthError({ name: "AuthRetryableFetchError", status: 0 }),
    ).toBe(true);
    expect(isRetryableAuthError({ name: "AuthApiError", status: 503 })).toBe(
      true,
    );
    expect(
      isRetryableAuthError({ name: "AuthSessionMissingError", status: 0 }),
    ).toBe(false);
    expect(isRetryableAuthError({ name: "AuthApiError", status: 400 })).toBe(
      false,
    );
  });
});
