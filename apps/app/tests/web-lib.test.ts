import { describe, expect, test } from "bun:test";
import type { TextBlockDto } from "@nech/contracts";
import { NextRequest } from "next/server";
import { DELETE as deleteMessageRoute } from "../src/app/api/workspaces/[workspaceSlug]/messages/route";
import { GET as getRevisionsRoute } from "../src/app/api/workspaces/[workspaceSlug]/messages/revisions/route";
import { GET as getSearchRoute } from "../src/app/api/workspaces/[workspaceSlug]/messages/search/route";
import { GET as getThreadRoute } from "../src/app/api/workspaces/[workspaceSlug]/messages/thread/route";
import { listWorkspaces, loadShell } from "../src/lib/api-client";
import { DEFAULT_WEB_ORIGIN } from "../src/lib/env";
import {
  buildClearPendingInviteCookieOptions,
  buildPendingInviteCookieOptions,
} from "../src/lib/invite-cookie";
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
  hardenSessionCookieOptions,
  isRetryableAuthError,
  mergeCookies,
  type CookieToSet,
} from "../src/lib/shared";
import {
  buildEditedMessageBlocks,
  canViewerDeleteMessage,
  composeShellMessage,
  parseConversationMessage,
  parseWorkspaceShellView,
  resolveLoadedReadSequence,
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
    canManageWorkspace: true,
    canCreateChannel: true,
    canCreateDm: true,
  },
  channels: [
    {
      conversationId: "33333333-3333-4333-8333-333333333333",
      slug: "general",
      name: "General",
      purpose: "Main channel",
      kind: "public_channel",
      lastSequence: "1",
      lastReadSequence: "0",
      unreadCount: 1,
      unreadMentionCount: 0,
      instructionVersion: 0,
      archivedAt: null,
      viewerRole: "owner",
    },
    {
      conversationId: "44444444-4444-4444-8444-444444444444",
      slug: "engineering",
      name: "Engineering",
      purpose: "Engineering updates",
      kind: "public_channel",
      lastSequence: "0",
      lastReadSequence: "0",
      unreadCount: 0,
      unreadMentionCount: 0,
      instructionVersion: 0,
      archivedAt: null,
      viewerRole: "owner",
    },
  ],
  discoverableChannels: [],
  directMessages: [],
  participants: [],
  activeChannel: {
    conversationId: "33333333-3333-4333-8333-333333333333",
    slug: "general",
    name: "General",
    purpose: "Main channel",
    kind: "public_channel",
    lastSequence: "1",
    lastReadSequence: "0",
    unreadCount: 1,
    unreadMentionCount: 0,
    instructionVersion: 0,
    archivedAt: null,
    viewerRole: "owner",
  },
  activeConversation: null,
  messages: [],
  memberships: [],
};

describe("apps/app security, return URL, origin, and retry-safe composer invariants", () => {
  test("[control:web-return-url] sanitizeReturnUrl allows canonical workspace paths and blocks external, protocol-relative, backslash, and non-allowlisted paths", () => {
    expect(sanitizeReturnUrl("/onboarding")).toBe("/onboarding");
    expect(sanitizeReturnUrl("/invite/continue")).toBe("/invite/continue");
    expect(sanitizeReturnUrl("/w/acme-hq")).toBe("/w/acme-hq");
    expect(sanitizeReturnUrl("/w/acme-hq/channels/engineering")).toBe(
      "/w/acme-hq/channels/engineering",
    );
    expect(
      sanitizeReturnUrl("/w/acme-hq/dm/33333333-3333-4333-8333-333333333333"),
    ).toBe("/w/acme-hq/dm/33333333-3333-4333-8333-333333333333");
    expect(sanitizeReturnUrl("/w/acme-hq?channel=engineering")).toBe(
      "/w/acme-hq?channel=engineering",
    );
    expect(
      sanitizeReturnUrl(
        "/w/acme-hq?channel=general&evil=https://attacker.test",
      ),
    ).toBe("/w/acme-hq?channel=general");
    expect(sanitizeReturnUrl("/invite/secret-raw-token-123")).toBe(
      DEFAULT_AUTH_RETURN_PATH,
    );
    expect(sanitizeReturnUrl("/w/acme-hq/channels/NOT_A_SLUG")).toBe(
      DEFAULT_AUTH_RETURN_PATH,
    );
    expect(sanitizeReturnUrl("/w/acme-hq/dm/not-a-uuid")).toBe(
      DEFAULT_AUTH_RETURN_PATH,
    );
    expect(sanitizeReturnUrl("/w/acme-hq/channels/%2e%2e/secret")).toBe(
      DEFAULT_AUTH_RETURN_PATH,
    );
    expect(sanitizeReturnUrl("/w/acme-hq/channels/foo%2fbar")).toBe(
      DEFAULT_AUTH_RETURN_PATH,
    );
    expect(sanitizeReturnUrl("/w/acme-hq/../onboarding")).toBe(
      DEFAULT_AUTH_RETURN_PATH,
    );
    expect(buildPendingInviteCookieOptions("https://app.nech.ai")).toEqual({
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 900,
      secure: true,
    });
    expect(
      buildClearPendingInviteCookieOptions("http://localhost:3700"),
    ).toEqual({
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 0,
      secure: false,
    });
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
    const dmView: WorkspaceShellView = {
      ...SAMPLE_VIEW,
      activeChannel: null,
      activeConversation: {
        kind: "direct_message",
        directMessage: {
          conversationId: "55555555-5555-4555-8555-555555555555",
          kind: "dm",
          lastSequence: "0",
          lastReadSequence: "0",
          unreadCount: 0,
          unreadMentionCount: 0,
          participants: [
            {
              participantId: "22222222-2222-4222-8222-222222222222",
              displayName: "Alice",
              kind: "human",
            },
            {
              participantId: "66666666-6666-4666-8666-666666666666",
              displayName: "Bob",
              kind: "human",
            },
          ],
        },
        members: [],
      },
    };
    const composedDm = composeShellMessage(dmView, "Hello DM", "idem-dm-1");
    expect(composedDm).toEqual({
      ok: true,
      input: {
        conversationId: "55555555-5555-4555-8555-555555555555",
        idempotencyKey: "idem-dm-1",
        blocks: [{ type: "text", text: "Hello DM" }],
      },
    });
    expect(parseWorkspaceShellView(dmView)).toEqual(dmView);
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

    const threaded = composeShellMessage(
      SAMPLE_VIEW,
      "Reply with broadcast",
      "idem-thread-1",
      {
        threadRootMessageId: "77777777-7777-4777-8777-777777777777",
        broadcastToChannel: true,
        mentionParticipantIds: [
          "66666666-6666-4666-8666-666666666666",
          "66666666-6666-4666-8666-666666666666",
        ],
      },
    );
    expect(threaded).toEqual({
      ok: true,
      input: {
        conversationId: "33333333-3333-4333-8333-333333333333",
        idempotencyKey: "idem-thread-1",
        blocks: [{ type: "text", text: "Reply with broadcast" }],
        threadRootMessageId: "77777777-7777-4777-8777-777777777777",
        broadcastToChannel: true,
        mentionParticipantIds: ["66666666-6666-4666-8666-666666666666"],
      },
    });
    if (threaded.ok) {
      const pendingThread = createPendingSubmission({
        idempotencyKey: threaded.input.idempotencyKey,
        conversationId: threaded.input.conversationId,
        channelSlug: "general",
        channelName: "General",
        text: "Reply with broadcast",
        threadRootMessageId: threaded.input.threadRootMessageId,
        broadcastToChannel: threaded.input.broadcastToChannel,
        mentionParticipantIds: threaded.input.mentionParticipantIds,
      });
      expect(toRetrySendInput(pendingThread)).toEqual(threaded.input);
    }

    expect(
      composeShellMessage(SAMPLE_VIEW, "Invalid broadcast", "idem-bad-bc", {
        broadcastToChannel: true,
      }).ok,
    ).toBe(false);

    const liveMsg = parseConversationMessage({
      status: "live",
      id: "88888888-8888-4888-8888-888888888888",
      conversationId: "33333333-3333-4333-8333-333333333333",
      senderParticipantId: "66666666-6666-4666-8666-666666666666",
      senderDisplayName: "Bob",
      sequence: "2",
      postedAt: "2026-12-07T07:00:00.000Z",
      threadRootMessageId: null,
      broadcastToChannel: false,
      replyCount: 0,
      latestReplyAt: null,
      revisionCount: 0,
      editedAt: null,
      deletedAt: null,
      blocks: [{ type: "text", text: "Hi" }],
      mentions: [],
    });
    expect(liveMsg?.status).toBe("live");
    if (liveMsg !== undefined) {
      expect(canViewerDeleteMessage(SAMPLE_VIEW, liveMsg)).toBe(true);
    }
    expect(
      parseConversationMessage({
        status: "live",
        id: "88888888-8888-4888-8888-888888888888",
        conversationId: "33333333-3333-4333-8333-333333333333",
        senderParticipantId: "66666666-6666-4666-8666-666666666666",
        senderDisplayName: "Bob",
        sequence: "2",
        postedAt: "2026-12-07T07:00:00.000Z",
        threadRootMessageId: null,
        broadcastToChannel: false,
        replyCount: 0,
        latestReplyAt: null,
        revisionCount: 0,
        editedAt: null,
        deletedAt: null,
        blocks: [],
        mentions: [],
      }),
    ).toBeUndefined();
    const deletedMsg = parseConversationMessage({
      status: "deleted",
      id: "99999999-9999-4999-8999-999999999999",
      conversationId: "33333333-3333-4333-8333-333333333333",
      senderParticipantId: "66666666-6666-4666-8666-666666666666",
      senderDisplayName: "Bob",
      sequence: "3",
      postedAt: "2026-12-07T07:00:00.000Z",
      threadRootMessageId: null,
      broadcastToChannel: false,
      replyCount: 1,
      latestReplyAt: "2026-12-07T07:01:00.000Z",
      revisionCount: 1,
      editedAt: null,
      deletedAt: "2026-12-07T07:02:00.000Z",
      blocks: [],
      mentions: [],
    });
    expect(deletedMsg?.status).toBe("deleted");
    if (deletedMsg !== undefined) {
      expect(canViewerDeleteMessage(SAMPLE_VIEW, deletedMsg)).toBe(false);
    }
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
      hardenSessionCookieOptions(
        { httpOnly: false, secure: false },
        "https://app.nech.ai",
      ),
    ).toEqual({
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: true,
    });
    expect(
      hardenSessionCookieOptions(
        { httpOnly: false, sameSite: "strict" },
        "http://localhost:3700",
      ),
    ).toEqual({
      path: "/",
      httpOnly: true,
      sameSite: "strict",
      secure: false,
    });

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

  test("[control:web-slug-outage-503] api-client distinguishes 503 backend discovery outages from 404 not-found responses", async () => {
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        if (url.pathname === "/v1/me/workspaces") {
          return Response.json(
            {
              error: {
                code: "STORAGE_UNAVAILABLE",
                message: "database unavailable",
              },
            },
            { status: 503 },
          );
        }
        return Response.json(
          {
            error: {
              code: "CONVERSATION_UNAVAILABLE",
              message: "channel not found",
            },
          },
          { status: 404 },
        );
      },
    });
    const prevApiUrl = process.env.NECH_API_URL;
    process.env.NECH_API_URL = `http://127.0.0.1:${String(server.port)}`;
    try {
      const outage = await listWorkspaces("test-token");
      expect(outage).toEqual({
        ok: false,
        status: 503,
        code: "STORAGE_UNAVAILABLE",
        message: "database unavailable",
      });
      const notFound = await loadShell(
        "test-token",
        "11111111-1111-4111-8111-111111111111",
        { channelSlug: "missing" },
      );
      expect(notFound).toEqual({
        ok: false,
        status: 404,
        code: "CONVERSATION_UNAVAILABLE",
        message: "channel not found",
      });
    } finally {
      if (prevApiUrl === undefined) {
        delete process.env.NECH_API_URL;
      } else {
        process.env.NECH_API_URL = prevApiUrl;
      }
      await server.stop(true);
    }
  });

  test("B06 BFF GET and DELETE handlers reject duplicate query parameters with 400", async () => {
    const convId = "33333333-3333-4333-8333-333333333333";
    const msgId = "55555555-5555-4555-8555-555555555555";
    const ctx = { params: Promise.resolve({ workspaceSlug: "acme-hq" }) };

    const dupThreadRes = await getThreadRoute(
      new NextRequest(
        `${DEFAULT_WEB_ORIGIN}/api/workspaces/acme-hq/messages/thread?conversationId=${convId}&threadRootMessageId=${msgId}&limit=10&limit=20`,
      ),
      ctx,
    );
    expect(dupThreadRes.status).toBe(400);

    const dupRevisionsRes = await getRevisionsRoute(
      new NextRequest(
        `${DEFAULT_WEB_ORIGIN}/api/workspaces/acme-hq/messages/revisions?conversationId=${convId}&messageId=${msgId}&messageId=${msgId}`,
      ),
      ctx,
    );
    expect(dupRevisionsRes.status).toBe(400);

    const dupSearchRes = await getSearchRoute(
      new NextRequest(
        `${DEFAULT_WEB_ORIGIN}/api/workspaces/acme-hq/messages/search?query=alpha&query=beta`,
      ),
      ctx,
    );
    expect(dupSearchRes.status).toBe(400);

    const dupDeleteRes = await deleteMessageRoute(
      new NextRequest(
        `${DEFAULT_WEB_ORIGIN}/api/workspaces/acme-hq/messages?conversationId=${convId}&messageId=${msgId}&messageId=${msgId}`,
        {
          method: "DELETE",
          headers: { origin: DEFAULT_WEB_ORIGIN },
        },
      ),
      ctx,
    );
    expect(dupDeleteRes.status).toBe(400);

    const emptyAfterSeqRes = await getThreadRoute(
      new NextRequest(
        `${DEFAULT_WEB_ORIGIN}/api/workspaces/acme-hq/messages/thread?conversationId=${convId}&threadRootMessageId=${msgId}&afterSequence=`,
      ),
      ctx,
    );
    expect(emptyAfterSeqRes.status).toBe(400);

    const overflowAfterSeqRes = await getThreadRoute(
      new NextRequest(
        `${DEFAULT_WEB_ORIGIN}/api/workspaces/acme-hq/messages/thread?conversationId=${convId}&threadRootMessageId=${msgId}&afterSequence=9223372036854775808`,
      ),
      ctx,
    );
    expect(overflowAfterSeqRes.status).toBe(400);

    const emptyThreadLimitRes = await getThreadRoute(
      new NextRequest(
        `${DEFAULT_WEB_ORIGIN}/api/workspaces/acme-hq/messages/thread?conversationId=${convId}&threadRootMessageId=${msgId}&limit=`,
      ),
      ctx,
    );
    expect(emptyThreadLimitRes.status).toBe(400);

    const emptySearchLimitRes = await getSearchRoute(
      new NextRequest(
        `${DEFAULT_WEB_ORIGIN}/api/workspaces/acme-hq/messages/search?query=alpha&limit=`,
      ),
      ctx,
    );
    expect(emptySearchLimitRes.status).toBe(400);

    const emptySearchConvRes = await getSearchRoute(
      new NextRequest(
        `${DEFAULT_WEB_ORIGIN}/api/workspaces/acme-hq/messages/search?query=alpha&conversationId=`,
      ),
      ctx,
    );
    expect(emptySearchConvRes.status).toBe(400);

    const emptySearchSenderRes = await getSearchRoute(
      new NextRequest(
        `${DEFAULT_WEB_ORIGIN}/api/workspaces/acme-hq/messages/search?query=alpha&senderParticipantId=`,
      ),
      ctx,
    );
    expect(emptySearchSenderRes.status).toBe(400);
  });

  test("buildEditedMessageBlocks keeps every accepted long edit lossless and rejects splits that would inject newlines", () => {
    const assertLossless = (
      input: string,
      original?: readonly [TextBlockDto, ...TextBlockDto[]],
    ): readonly [TextBlockDto, ...TextBlockDto[]] => {
      const result = buildEditedMessageBlocks(input, original);
      expect(result.ok).toBe(true);
      if (!result.ok) {
        throw new Error(`Expected lossless blocks, got: ${result.reason}`);
      }
      expect(result.blocks.length).toBeGreaterThanOrEqual(1);
      expect(result.blocks.length).toBeLessThanOrEqual(64);
      for (const blk of result.blocks) {
        const len = Array.from(blk.text).length;
        expect(len).toBeGreaterThan(0);
        expect(len).toBeLessThanOrEqual(16000);
      }
      const expected =
        original !== undefined &&
        input === original.map((block) => block.text).join("\n")
          ? input
          : input.trim();
      expect(result.blocks.map((block) => block.text).join("\n")).toBe(
        expected,
      );
      return result.blocks;
    };

    const b1 = "a".repeat(10000);
    const b2 = "b".repeat(10000);
    const original = [
      { type: "text" as const, text: b1 },
      { type: "text" as const, text: b2 },
    ] as const;

    const unchanged = assertLossless(`${b1}\n${b2}`, original);
    expect(unchanged).toEqual(original);

    const editedTwoBlocks = assertLossless(`fix ${b1}\n${b2}`, original);
    expect(editedTwoBlocks).toHaveLength(2);
    expect(editedTwoBlocks[0]?.text).toBe(`fix ${b1}`);
    expect(editedTwoBlocks[1]?.text).toBe(b2);

    const sixtyFourJoined = Array.from(
      { length: 64 },
      (_, idx) => `${String(idx).padStart(2, "0")}${"x".repeat(15998)}`,
    ).join("\n");
    const editedMax = assertLossless(sixtyFourJoined);
    expect(editedMax).toHaveLength(64);

    const emojiMultiline = `${"🙂".repeat(16000)}\n${"🙂".repeat(4000)}`;
    const splitEmoji = assertLossless(emojiMultiline);
    expect(splitEmoji).toHaveLength(2);
    expect(Array.from(splitEmoji[0].text)).toHaveLength(16000);
    expect(Array.from(splitEmoji[1]?.text ?? "")).toHaveLength(4000);

    const singleOversizedLine = buildEditedMessageBlocks("🙂".repeat(20000));
    expect(singleOversizedLine.ok).toBe(false);

    const overCap = buildEditedMessageBlocks(
      Array.from({ length: 65 }, () => "z".repeat(16000)).join("\n"),
    );
    expect(overCap.ok).toBe(false);

    assertLossless(`b${"a".repeat(15999)}\n\ny`);
    assertLossless(`b${"a".repeat(15999)}\n\n\ny`);
    assertLossless(`b${"a".repeat(15999)}\n\n${"c".repeat(15999)}`);
    assertLossless(`${"a".repeat(15999)}\n\n${"c".repeat(16000)}`);
    assertLossless(`${"a".repeat(15998)}\nx\n\n${"c".repeat(16000)}`);

    const twoBlanksBetweenFull = assertLossless(
      `${"a".repeat(16000)}\n\n\n${"c".repeat(16000)}`,
    );
    expect(twoBlanksBetweenFull).toHaveLength(3);
    expect(twoBlanksBetweenFull[1]?.text).toBe("\n");

    const singleBlankBetweenFull = buildEditedMessageBlocks(
      `b${"a".repeat(15999)}\n\n${"c".repeat(16000)}`,
    );
    expect(singleBlankBetweenFull.ok).toBe(false);
  });

  test("resolveLoadedReadSequence caps loaded thread sequences at the loaded feed snapshot", () => {
    const feedMsg = (sequence: string) => ({
      status: "live" as const,
      id: `88888888-8888-4888-8888-${sequence.padStart(12, "0")}`,
      conversationId: "33333333-3333-4333-8333-333333333333",
      senderParticipantId: "22222222-2222-4222-8222-222222222222",
      senderDisplayName: "Alice",
      sequence,
      postedAt: "2026-12-07T07:00:00.000Z",
      threadRootMessageId: null,
      broadcastToChannel: false,
      replyCount: 0,
      latestReplyAt: null,
      revisionCount: 0,
      editedAt: null,
      deletedAt: null,
      blocks: [{ type: "text" as const, text: `msg ${sequence}` }] as const,
      mentions: [],
    });

    expect(resolveLoadedReadSequence([feedMsg("1")], [], "2")).toBe("1");
    expect(resolveLoadedReadSequence([feedMsg("1")], ["1", "2"], "2")).toBe(
      "2",
    );
    expect(
      resolveLoadedReadSequence([feedMsg("1")], ["1", "2", "4"], "2"),
    ).toBe("2");
    expect(resolveLoadedReadSequence([feedMsg("1")], ["1", "4"], "2")).toBe(
      "1",
    );
    expect(
      resolveLoadedReadSequence(
        [feedMsg("1"), feedMsg("3")],
        ["1", "2", "4"],
        "4",
      ),
    ).toBe("4");
    expect(resolveLoadedReadSequence([], ["1", "2"], "2")).toBeNull();
    expect(resolveLoadedReadSequence([feedMsg("1")], ["1", "2"], null)).toBe(
      "1",
    );
  });
});
