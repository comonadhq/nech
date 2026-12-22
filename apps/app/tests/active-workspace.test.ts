import { describe, expect, test } from "bun:test";
import type {
  HumanWorkspaceMembershipDto,
  WorkspaceShellChannelDto,
  WorkspaceShellDirectMessageDto,
} from "@nech/contracts";
import { NextRequest } from "next/server";
import { proxy } from "../src/proxy";
import {
  ACTIVE_WORKSPACE_COOKIE_HTTP,
  ACTIVE_WORKSPACE_COOKIE_HTTPS,
  activeWorkspaceCookieNameForOrigin,
  activeWorkspaceCookieNameForProtocol,
  formatBrowserActiveWorkspaceCookie,
  MAX_ACTIVE_WORKSPACE_COOKIE_BYTES,
  MAX_ACTIVE_WORKSPACE_ENTRIES,
  parseActiveWorkspaceCookie,
  readCookieValueFromHeader,
  recordActiveWorkspaceEntry,
  resolveLastConversationPath,
  resolveWorkspaceEntry,
  serializeActiveWorkspaceCookie,
} from "../src/lib/active-workspace";
import {
  DEFAULT_AUTH_RETURN_PATH,
  sanitizeReturnUrl,
} from "../src/lib/return-url";
import { checkExpectedWorkspaceId } from "../src/lib/route-helpers";

const WS_A = "11111111-1111-4111-8111-111111111111";
const WS_B = "22222222-2222-4222-8222-222222222222";
const WS_C = "33333333-3333-4333-8333-333333333333";
const CONV_GEN = "44444444-4444-4444-8444-444444444444";
const CONV_ENG = "55555555-5555-4555-8555-555555555555";
const CONV_ARCHIVED = "66666666-6666-4666-8666-666666666666";
const CONV_DM = "77777777-7777-4777-8777-777777777777";
const CONV_OVERSIGHT = "88888888-8888-4888-8888-888888888888";

function membership(
  workspaceId: string,
  workspaceSlug: string,
  workspaceName: string,
): HumanWorkspaceMembershipDto {
  return {
    workspaceId,
    workspaceSlug,
    workspaceName,
    participantId: "99999999-9999-4999-8999-999999999999",
    role: "owner",
  };
}

function channel(
  conversationId: string,
  slug: string,
  archivedAt: string | null = null,
): WorkspaceShellChannelDto {
  return {
    conversationId,
    slug,
    name: slug,
    purpose: "",
    kind: "public_channel",
    archivedAt,
    lastSequence: "1",
    lastReadSequence: "1",
    unreadCount: 0,
    unreadMentionCount: 0,
    viewerRole: "owner",
    instructionVersion: 0,
  };
}

function dm(conversationId: string): WorkspaceShellDirectMessageDto {
  return {
    conversationId,
    kind: "dm",
    unreadCount: 0,
    unreadMentionCount: 0,
    lastSequence: "1",
    lastReadSequence: "1",
    participants: [],
  };
}

describe("active-workspace cookie, entry resolver, and expectedWorkspaceId guard", () => {
  test("[control:active-workspace-entry] enforces cookie naming, bounds, 401/503/0-membership entry, non-archived restore, and slug-reuse isolation", () => {
    expect(DEFAULT_AUTH_RETURN_PATH).toBe("/");
    expect(sanitizeReturnUrl("/")).toBe("/");
    expect(sanitizeReturnUrl("/w/legacy--ws-")).toBe("/w/legacy--ws-");
    expect(sanitizeReturnUrl("/w/legacy--ws-/channels/general")).toBe(
      "/w/legacy--ws-/channels/general",
    );

    expect(activeWorkspaceCookieNameForProtocol("https:")).toBe(
      ACTIVE_WORKSPACE_COOKIE_HTTPS,
    );
    expect(activeWorkspaceCookieNameForProtocol("http:")).toBe(
      ACTIVE_WORKSPACE_COOKIE_HTTP,
    );
    expect(activeWorkspaceCookieNameForOrigin("https://app.nech.ai")).toBe(
      ACTIVE_WORKSPACE_COOKIE_HTTPS,
    );
    expect(activeWorkspaceCookieNameForOrigin("http://localhost:3700")).toBe(
      ACTIVE_WORKSPACE_COOKIE_HTTP,
    );

    const httpsCookie = formatBrowserActiveWorkspaceCookie(
      [{ workspaceId: WS_A, conversationId: CONV_ENG }],
      "https:",
    );
    expect(httpsCookie).toContain(`${ACTIVE_WORKSPACE_COOKIE_HTTPS}=v1~`);
    expect(httpsCookie).toContain("; Path=/; SameSite=Lax;");
    expect(httpsCookie).toContain("; Secure");
    expect(httpsCookie.toLowerCase()).not.toContain("domain=");

    const httpCookie = formatBrowserActiveWorkspaceCookie(
      [{ workspaceId: WS_A, conversationId: null }],
      "http:",
    );
    expect(httpCookie).toContain(
      `${ACTIVE_WORKSPACE_COOKIE_HTTP}=v1~${WS_A}.-`,
    );
    expect(httpCookie).not.toContain("Secure");

    const parsedValue = readCookieValueFromHeader(
      `other=1; ${ACTIVE_WORKSPACE_COOKIE_HTTP}=v1~${WS_A}.${CONV_ENG}~${WS_B}.-`,
      ACTIVE_WORKSPACE_COOKIE_HTTP,
    );
    expect(parseActiveWorkspaceCookie(parsedValue)).toEqual([
      { workspaceId: WS_A, conversationId: CONV_ENG },
      { workspaceId: WS_B, conversationId: null },
    ]);

    expect(parseActiveWorkspaceCookie(undefined)).toEqual([]);
    expect(parseActiveWorkspaceCookie("")).toEqual([]);
    expect(parseActiveWorkspaceCookie("v2~bad")).toEqual([]);
    expect(parseActiveWorkspaceCookie(`v1~not-a-uuid.${CONV_ENG}`)).toEqual([]);
    expect(parseActiveWorkspaceCookie(`v1~${WS_A}.bad-conv`)).toEqual([]);
    expect(
      parseActiveWorkspaceCookie(
        "v1~" + "a".repeat(MAX_ACTIVE_WORKSPACE_COOKIE_BYTES + 1),
      ),
    ).toEqual([]);

    let entries = recordActiveWorkspaceEntry([], {
      workspaceId: WS_A,
      conversationId: CONV_ENG,
    });
    entries = recordActiveWorkspaceEntry(entries, {
      workspaceId: WS_B,
      conversationId: CONV_DM,
    });
    entries = recordActiveWorkspaceEntry(entries, {
      workspaceId: WS_A,
      conversationId: null,
      preserveConversationWhenNull: true,
    });
    expect(entries).toEqual([
      { workspaceId: WS_A, conversationId: CONV_ENG },
      { workspaceId: WS_B, conversationId: CONV_DM },
    ]);

    let capped = entries;
    for (let index = 0; index < 15; index += 1) {
      const hex = index.toString(16).padStart(12, "0");
      capped = recordActiveWorkspaceEntry(capped, {
        workspaceId: `aaaaaaaa-aaaa-4aaa-8aaa-${hex}`,
        conversationId: `bbbbbbbb-bbbb-4bbb-8bbb-${hex}`,
      });
    }
    expect(capped).toHaveLength(MAX_ACTIVE_WORKSPACE_ENTRIES);
    const serialized = serializeActiveWorkspaceCookie(capped);
    expect(new TextEncoder().encode(serialized).byteLength).toBeLessThanOrEqual(
      MAX_ACTIVE_WORKSPACE_COOKIE_BYTES,
    );
    expect(parseActiveWorkspaceCookie(serialized)).toEqual(capped);

    expect(
      resolveWorkspaceEntry({ status: "unauthenticated" }, entries),
    ).toEqual({ kind: "redirect", location: "/login" });
    expect(
      resolveWorkspaceEntry(
        { status: "unavailable", message: "API 503 outage" },
        entries,
      ),
    ).toEqual({ kind: "unavailable", message: "API 503 outage" });
    expect(
      resolveWorkspaceEntry(
        { status: "authenticated", memberships: [] },
        entries,
      ),
    ).toEqual({ kind: "redirect", location: "/onboarding" });

    const memberships = [
      membership(WS_A, "alex", "Alex"),
      membership(WS_B, "legacy--ws-", "Legacy Workspace"),
    ];
    expect(
      resolveWorkspaceEntry({ status: "authenticated", memberships }, [
        { workspaceId: WS_B, conversationId: null },
      ]),
    ).toEqual({ kind: "redirect", location: "/w/legacy--ws-" });

    expect(
      resolveWorkspaceEntry({ status: "authenticated", memberships }, [
        { workspaceId: WS_C, conversationId: CONV_GEN },
        { workspaceId: WS_A, conversationId: CONV_ENG },
      ]),
    ).toEqual({ kind: "redirect", location: "/w/alex" });

    expect(
      resolveWorkspaceEntry({ status: "authenticated", memberships }, [
        { workspaceId: WS_C, conversationId: CONV_GEN },
      ]),
    ).toEqual({ kind: "redirect", location: "/w/alex" });

    const channels = [
      channel(CONV_GEN, "general"),
      channel(CONV_ENG, "engineering"),
      channel(CONV_ARCHIVED, "old-ops", "2026-12-01T00:00:00.000Z"),
    ];
    const directMessages = [dm(CONV_DM)];

    expect(
      resolveLastConversationPath({
        workspaceSlug: "alex",
        workspaceId: WS_A,
        channels,
        directMessages,
        cookieEntries: [{ workspaceId: WS_A, conversationId: CONV_ENG }],
      }),
    ).toBe("/w/alex/channels/engineering");

    expect(
      resolveLastConversationPath({
        workspaceSlug: "alex",
        workspaceId: WS_A,
        channels,
        directMessages,
        cookieEntries: [{ workspaceId: WS_A, conversationId: CONV_DM }],
      }),
    ).toBe(`/w/alex/dm/${CONV_DM}`);

    expect(
      resolveLastConversationPath({
        workspaceSlug: "alex",
        workspaceId: WS_A,
        channels,
        directMessages,
        cookieEntries: [{ workspaceId: WS_A, conversationId: CONV_ARCHIVED }],
      }),
    ).toBeNull();

    expect(
      resolveLastConversationPath({
        workspaceSlug: "alex",
        workspaceId: WS_A,
        channels,
        directMessages,
        cookieEntries: [{ workspaceId: WS_A, conversationId: CONV_OVERSIGHT }],
      }),
    ).toBeNull();

    expect(checkExpectedWorkspaceId(WS_A, null)).toEqual({ ok: true });
    expect(checkExpectedWorkspaceId(WS_A, undefined)).toEqual({ ok: true });
    expect(checkExpectedWorkspaceId(WS_A, WS_A.toUpperCase())).toEqual({
      ok: true,
    });
    expect(checkExpectedWorkspaceId(WS_A, "not-a-uuid")).toMatchObject({
      ok: false,
      status: 400,
      code: "INVALID_INPUT",
    });
    expect(checkExpectedWorkspaceId(WS_A, WS_B)).toMatchObject({
      ok: false,
      status: 409,
      code: "CONFLICT",
    });

    for (let trial = 0; trial < 100; trial += 1) {
      const candidateHex = trial.toString(16).padStart(12, "0");
      const candidateWs = `cccccccc-cccc-4ccc-8ccc-${candidateHex}`;
      const decision = resolveWorkspaceEntry(
        {
          status: "authenticated",
          memberships: trial % 5 === 0 ? [] : memberships,
        },
        [{ workspaceId: candidateWs, conversationId: CONV_GEN }],
      );
      expect(decision.kind).toBe("redirect");
      if (decision.kind === "redirect") {
        expect(decision.location).not.toBe("/");
        if (trial % 5 === 0) {
          expect(decision.location).toBe("/onboarding");
        } else {
          expect(
            memberships.some(
              (item) => decision.location === `/w/${item.workspaceSlug}`,
            ),
          ).toBe(true);
        }
      }
    }
  });

  test("F5 regression: proxy passes / through on retryable auth outage so HomePage renders WorkspaceUnavailable instead of redirecting to /login", async () => {
    const prevUrl = process.env.SUPABASE_URL;
    const prevKey = process.env.SUPABASE_ANON_KEY;
    const prevOrigin = process.env.NECH_WEB_ORIGIN;
    const originalFetch = globalThis.fetch;
    process.env.SUPABASE_URL = "http://127.0.0.1:59999";
    process.env.SUPABASE_ANON_KEY = "test-anon-key";
    process.env.NECH_WEB_ORIGIN = "http://localhost:3700";

    const failingFetch: typeof fetch = Object.assign(
      async () => {
        throw new TypeError("simulated auth outage");
      },
      { preconnect: originalFetch.preconnect },
    );
    globalThis.fetch = failingFetch;
    try {
      const encodedSession = Buffer.from(
        JSON.stringify({
          access_token: "test-access-token",
          refresh_token: "test-refresh-token",
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          token_type: "bearer",
          user: { id: WS_A },
        }),
      ).toString("base64url");
      const req = new NextRequest("http://localhost:3700/", {
        headers: {
          cookie: `sb-127-auth-token=base64-${encodedSession}`,
        },
      });
      const res = await proxy(req);
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    } finally {
      globalThis.fetch = originalFetch;
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevKey === undefined) delete process.env.SUPABASE_ANON_KEY;
      else process.env.SUPABASE_ANON_KEY = prevKey;
      if (prevOrigin === undefined) delete process.env.NECH_WEB_ORIGIN;
      else process.env.NECH_WEB_ORIGIN = prevOrigin;
    }
  });
});
