import { describe, expect, test } from "bun:test";
import type { TextBlockDto } from "@nech/contracts";
import { NextRequest, NextResponse } from "next/server";
import { DELETE as deleteMessageRoute } from "../src/app/api/workspaces/[workspaceSlug]/messages/route";
import { GET as getRevisionsRoute } from "../src/app/api/workspaces/[workspaceSlug]/messages/revisions/route";
import { GET as getSearchRoute } from "../src/app/api/workspaces/[workspaceSlug]/messages/search/route";
import { GET as getThreadRoute } from "../src/app/api/workspaces/[workspaceSlug]/messages/thread/route";
import { listWorkspaces, loadShell } from "../src/lib/api-client";
import {
  buildRealtimeStreamUrl,
  DEFAULT_WEB_ORIGIN,
  resolvePublicApiUrl,
} from "../src/lib/env";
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
  computeRealtimeReconnectDelayMs,
  createSseParser,
  parseBrowserRealtimeTicketPayload,
  parseRealtimeEventFrame,
  parseRetryAfterMs,
  shouldStopRealtimeReconnect,
  startRealtimeStreamLoop,
  type RealtimeConnectionStatus,
  type RealtimeEvent,
} from "../src/lib/realtime-client";
import {
  createTicketRateLimiter,
  handleRealtimeTicketPost,
} from "../src/lib/realtime-ticket-route";
import {
  DEFAULT_AUTH_RETURN_PATH,
  sanitizeReturnUrl,
} from "../src/lib/return-url";
import {
  hardenSessionCookieOptions,
  isRecord,
  isRetryableAuthError,
  mergeCookies,
  type CookieToSet,
} from "../src/lib/shared";
import {
  buildEditedMessageBlocks,
  canViewerDeleteMessage,
  composeShellMessage,
  parseConversationMessage,
  parseListThreadMessagesResponse,
  parseSearchMessagesResponse,
  parseWorkspaceShellResponse,
  parseWorkspaceShellView,
  resolveLoadedReadSequence,
  type WebConversationMessage,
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
    handle: "alice",
    displayName: "Alice",
    kind: "human",
    role: "owner",
    description: null,
    capabilities: [],
    knowledgeDomains: [],
    profileRevision: 0,
    canSend: true,
    canManageWorkspace: true,
    canCreateChannel: true,
    canCreateDm: true,
  },
  channels: [
    {
      groupPath: null,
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
      groupPath: null,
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
    groupPath: null,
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
  nextBeforeSequence: null,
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
              handle: "alice",
              displayName: "Alice",
              kind: "human",
            },
            {
              participantId: "66666666-6666-4666-8666-666666666666",
              handle: "bob",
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
      senderHandle: "bob",
      latestReply: null,
      revisionCount: 0,
      editedAt: null,
      deletedAt: null,
      kind: "message",
      requestId: null,
      correlationId: null,
      causationId: null,
      blocks: [{ type: "text", text: "Hi" }],
      mentions: [],
    });
    expect(liveMsg?.status).toBe("live");
    if (liveMsg?.status === "live") {
      expect(canViewerDeleteMessage(SAMPLE_VIEW, liveMsg)).toBe(true);
      const redacted = {
        ...liveMsg,
        status: "redacted",
        blocks: [{ type: "redacted", reason: "correlated_redaction" }],
      } satisfies WebConversationMessage;
      expect(canViewerDeleteMessage(SAMPLE_VIEW, redacted)).toBe(false);
      expect(
        canViewerDeleteMessage(SAMPLE_VIEW, {
          ...redacted,
          senderParticipantId: SAMPLE_VIEW.viewer.participantId,
        }),
      ).toBe(false);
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
        senderHandle: "bob",
        latestReply: null,
        revisionCount: 0,
        editedAt: null,
        deletedAt: null,
        kind: "message",
        requestId: null,
        correlationId: null,
        causationId: null,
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
      senderHandle: "bob",
      latestReply: {
        messageId: "88888888-8888-4888-8888-888888888899",
        senderParticipantId: "66666666-6666-4666-8666-666666666666",
        senderDisplayName: "Bob",
        senderHandle: "bob",
        snippet: "Latest reply",
        postedAt: "2026-12-07T07:01:00.000Z",
      },
      revisionCount: 1,
      editedAt: null,
      deletedAt: "2026-12-07T07:02:00.000Z",
      kind: "message",
      requestId: null,
      correlationId: null,
      causationId: null,
      blocks: [],
      mentions: [],
    });
    expect(deletedMsg?.status).toBe("deleted");
    if (deletedMsg !== undefined) {
      expect(canViewerDeleteMessage(SAMPLE_VIEW, deletedMsg)).toBe(false);
    }
  });

  test("parseWorkspaceShellView and parseConversationMessage require handles, viewer profile fields, sender handles, and well-formed reply previews", () => {
    const participant = {
      participantId: "66666666-6666-4666-8666-666666666666",
      handle: "bob",
      displayName: "Bob",
      kind: "human",
      role: "member",
    };
    expect(
      parseWorkspaceShellView({
        ...SAMPLE_VIEW,
        participants: [participant],
      })?.participants.map((item) => item.handle),
    ).toEqual(["bob"]);
    const { handle: _droppedHandle, ...participantWithoutHandle } = participant;
    expect(
      parseWorkspaceShellView({
        ...SAMPLE_VIEW,
        participants: [participantWithoutHandle],
      }),
    ).toBeUndefined();
    const { capabilities: _droppedCapabilities, ...viewerWithoutCapabilities } =
      SAMPLE_VIEW.viewer;
    expect(
      parseWorkspaceShellView({
        ...SAMPLE_VIEW,
        viewer: viewerWithoutCapabilities,
      }),
    ).toBeUndefined();
    expect(
      parseWorkspaceShellView({ ...SAMPLE_VIEW, nextBeforeSequence: 12 }),
    ).toBeUndefined();

    const rootRaw = {
      status: "live",
      id: "88888888-8888-4888-8888-888888888801",
      conversationId: "33333333-3333-4333-8333-333333333333",
      senderParticipantId: "66666666-6666-4666-8666-666666666666",
      senderDisplayName: "Bob",
      sequence: "4",
      postedAt: "2026-12-07T07:00:00.000Z",
      threadRootMessageId: null,
      broadcastToChannel: false,
      replyCount: 1,
      latestReplyAt: "2026-12-07T07:01:00.000Z",
      revisionCount: 0,
      editedAt: null,
      deletedAt: null,
      kind: "message",
      requestId: null,
      correlationId: null,
      causationId: null,
      blocks: [{ type: "text", text: "Root" }],
      mentions: [],
      senderHandle: "bob",
      latestReply: {
        messageId: "88888888-8888-4888-8888-888888888802",
        senderParticipantId: "22222222-2222-4222-8222-222222222222",
        senderDisplayName: "Alice",
        senderHandle: null,
        snippet: "On it",
        postedAt: "2026-12-07T07:01:00.000Z",
      },
    };
    expect(parseConversationMessage(rootRaw)?.latestReply).toEqual(
      rootRaw.latestReply,
    );
    const { senderHandle: _droppedSenderHandle, ...rootWithoutSenderHandle } =
      rootRaw;
    expect(parseConversationMessage(rootWithoutSenderHandle)).toBeUndefined();
    expect(
      parseConversationMessage({
        ...rootRaw,
        latestReply: { ...rootRaw.latestReply, snippet: 7 },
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
      kind: "message" as const,
      requestId: null,
      handoffId: null,
      knowledgeRequestId: null,
      correlationId: null,
      causationId: null,
      blocks: [{ type: "text" as const, text: `msg ${sequence}` }] as const,
      mentions: [],
      senderHandle: "alice",
      latestReply: null,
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

  test("[control:web-realtime-url] resolvePublicApiUrl enforces HTTPS in production, rejects credentials, and ignores NEXT_PUBLIC vars", () => {
    expect(
      resolvePublicApiUrl({
        NODE_ENV: "production",
        NEXT_PUBLIC_API_URL: "https://wrong.example",
      }).ok,
    ).toBe(false);
    expect(
      resolvePublicApiUrl({
        NODE_ENV: "production",
        NECH_PUBLIC_API_URL: "http://api.nech.example",
      }).ok,
    ).toBe(false);
    expect(
      resolvePublicApiUrl({
        NODE_ENV: "production",
        NECH_PUBLIC_API_URL: "http://127.0.0.1:3701",
      }).ok,
    ).toBe(false);
    expect(
      resolvePublicApiUrl({
        NODE_ENV: "production",
        NECH_WEB_ORIGIN: "https://app.nech.example",
        NECH_PUBLIC_API_URL: "http://127.0.0.1:3701",
      }).ok,
    ).toBe(false);
    expect(
      resolvePublicApiUrl({
        NODE_ENV: "production",
        NECH_WEB_ORIGIN: "http://localhost:3700",
        NECH_PUBLIC_API_URL: "http://127.0.0.1:3701",
      }),
    ).toEqual({ ok: true, origin: "http://127.0.0.1:3701" });
    expect(
      resolvePublicApiUrl({
        NODE_ENV: "production",
        NECH_PUBLIC_API_URL: "https://user:pass@api.nech.example",
      }).ok,
    ).toBe(false);
    expect(
      resolvePublicApiUrl({
        NODE_ENV: "production",
        NECH_PUBLIC_API_URL: "https://api.nech.example/ignored/path",
        NECH_API_URL: "http://internal:3701",
      }),
    ).toEqual({ ok: true, origin: "https://api.nech.example" });
    expect(
      resolvePublicApiUrl({
        NODE_ENV: "development",
      }),
    ).toEqual({ ok: true, origin: "http://127.0.0.1:3701" });
    expect(
      buildRealtimeStreamUrl(
        "https://api.nech.example",
        "33333333-3333-4333-8333-333333333333",
      ),
    ).toBe(
      "https://api.nech.example/v1/realtime/events?conversationId=33333333-3333-4333-8333-333333333333",
    );
  });

  test("[control:web-realtime-ticket] [control:web-realtime-ticket-errors] enforces CSRF, HttpOnly session, no-store, rate limit 429, error mapping, and zero JWT leaks", async () => {
    const jwtSentinel =
      "eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiIxMjMifQ.secret_sig_999";
    const sampleTicket =
      "nech_rt_0123456789abcdef0123456789abcdef0123456789abcdef";
    const wsId = "11111111-1111-4111-8111-111111111111";
    const partId = "22222222-2222-4222-8222-222222222222";
    const makeReq = (init?: {
      readonly origin?: string;
      readonly body?: string;
      readonly query?: string;
    }) =>
      new NextRequest(
        `http://localhost:3700/api/workspaces/acme-hq/realtime/ticket${init?.query ?? ""}`,
        {
          method: "POST",
          headers: {
            origin: init?.origin ?? DEFAULT_WEB_ORIGIN,
            host: "localhost:3700",
            "content-type": "application/json",
          },
          body: init?.body ?? "{}",
        },
      );

    const csrfDenied = await handleRealtimeTicketPost(
      makeReq({ origin: "https://evil.example" }),
      "acme-hq",
    );
    expect(csrfDenied.status).toBe(403);
    expect(csrfDenied.headers.get("cache-control")).toContain("no-store");
    expect(csrfDenied.headers.get("referrer-policy")).toBe("no-referrer");

    const missingOriginReq = new NextRequest(
      "http://localhost:3700/api/workspaces/acme-hq/realtime/ticket",
      {
        method: "POST",
        headers: {
          host: "localhost:3700",
          "content-type": "application/json",
        },
        body: "{}",
      },
    );
    const missingOriginDenied = await handleRealtimeTicketPost(
      missingOriginReq,
      "acme-hq",
    );
    expect(missingOriginDenied.status).toBe(403);
    expect(missingOriginDenied.headers.get("referrer-policy")).toBe(
      "no-referrer",
    );

    const malformedJson = await handleRealtimeTicketPost(
      makeReq({ body: "{not-json" }),
      "acme-hq",
    );
    expect(malformedJson.status).toBe(400);
    expect(malformedJson.headers.get("referrer-policy")).toBe("no-referrer");

    const badConvUuid = await handleRealtimeTicketPost(
      makeReq({ body: JSON.stringify({ conversationId: "not-a-uuid" }) }),
      "acme-hq",
    );
    expect(badConvUuid.status).toBe(400);
    expect(badConvUuid.headers.get("referrer-policy")).toBe("no-referrer");

    const queryDenied = await handleRealtimeTicketPost(
      makeReq({
        query: "?conversationId=33333333-3333-4333-8333-333333333333",
      }),
      "acme-hq",
    );
    expect(queryDenied.status).toBe(400);

    const unknownField = await handleRealtimeTicketPost(
      makeReq({ body: JSON.stringify({ extra: 1 }) }),
      "acme-hq",
    );
    expect(unknownField.status).toBe(400);

    const unconfiguredUrl = await handleRealtimeTicketPost(
      makeReq(),
      "acme-hq",
      {
        resolvePublicUrl: () => ({
          ok: false,
          reason: "public API URL must use https in production",
        }),
      },
    );
    expect(unconfiguredUrl.status).toBe(503);

    const unauth = await handleRealtimeTicketPost(makeReq(), "acme-hq", {
      resolvePublicUrl: () => ({ ok: true, origin: "http://127.0.0.1:3701" }),
      resolveContext: async () => ({
        ok: false,
        response: NextResponse.json(
          {
            error: {
              code: "UNAUTHENTICATED",
              message: "authentication required",
            },
          },
          {
            status: 401,
            headers: { "cache-control": "no-store" },
          },
        ),
      }),
    });
    expect(unauth.status).toBe(401);

    const limiter = createTicketRateLimiter(2, 60_000);
    const deps = {
      resolvePublicUrl: () =>
        ({ ok: true, origin: "http://127.0.0.1:3701" }) as const,
      resolveContext: async () =>
        ({
          ok: true,
          accessToken: jwtSentinel,
          workspaceId: wsId,
          participantId: partId,
          role: "owner",
          canManageWorkspace: true,
        }) as const,
      issueTicket: async () =>
        ({
          ok: true,
          status: 201,
          data: {
            ticket: sampleTicket,
            expiresAt: "2026-12-07T13:01:00.000Z",
            streamExpiresAt: "2026-12-07T13:15:00.000Z",
            conversationId: null,
            includeOversight: false,
          },
        }) as const,
      rateLimiter: limiter,
      now: () => 1_700_000_000_000,
    };

    const ok1 = await handleRealtimeTicketPost(makeReq(), "acme-hq", deps);
    expect(ok1.status).toBe(201);
    expect(ok1.headers.get("cache-control")).toContain("no-store");
    expect(ok1.headers.get("referrer-policy")).toBe("no-referrer");
    const ok1Text = await ok1.text();
    expect(ok1Text).not.toContain(jwtSentinel);
    const ok1Parsed = parseBrowserRealtimeTicketPayload(JSON.parse(ok1Text));
    expect(ok1Parsed).toEqual({
      ticket: sampleTicket,
      streamUrl: "http://127.0.0.1:3701/v1/realtime/events",
      workspaceId: wsId,
      expiresAt: "2026-12-07T13:01:00.000Z",
      streamExpiresAt: "2026-12-07T13:15:00.000Z",
      conversationId: null,
    });

    const ok2 = await handleRealtimeTicketPost(makeReq(), "acme-hq", deps);
    expect(ok2.status).toBe(201);

    const limited = await handleRealtimeTicketPost(makeReq(), "acme-hq", deps);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("60");
    expect(limited.headers.get("cache-control")).toContain("no-store");

    const apiDown = await handleRealtimeTicketPost(makeReq(), "acme-hq", {
      ...deps,
      rateLimiter: createTicketRateLimiter(10, 60_000),
      issueTicket: async () => ({
        ok: false,
        status: 503,
        code: "STORAGE_UNAVAILABLE",
        message: "service unavailable",
      }),
    });
    expect(apiDown.status).toBe(503);
    expect(apiDown.headers.get("referrer-policy")).toBe("no-referrer");
    const downBody: unknown = await apiDown.json();
    expect(isRecord(downBody) && isRecord(downBody.error)).toBe(true);

    for (const [upstreamStatus, code] of [
      [403, "FORBIDDEN"],
      [404, "CONVERSATION_UNAVAILABLE"],
    ] as const) {
      const upstreamErr = await handleRealtimeTicketPost(makeReq(), "acme-hq", {
        ...deps,
        rateLimiter: createTicketRateLimiter(10, 60_000),
        issueTicket: async () => ({
          ok: false,
          status: upstreamStatus,
          code,
          message: "denied",
        }),
      });
      expect(upstreamErr.status).toBe(upstreamStatus);
      expect(upstreamErr.headers.get("cache-control")).toContain("no-store");
      expect(upstreamErr.headers.get("referrer-policy")).toBe("no-referrer");
    }

    const boundedLimiter = createTicketRateLimiter(1, 60_000, 2);
    expect(boundedLimiter.check("k1", 1000).allowed).toBe(true);
    expect(boundedLimiter.check("k1", 1001).allowed).toBe(false);
    expect(boundedLimiter.check("k2", 1002).allowed).toBe(true);
    expect(boundedLimiter.check("k3", 1003).allowed).toBe(true);
    expect(boundedLimiter.check("k1", 1004).allowed).toBe(true);
  });

  test("[control:web-realtime-parser] [control:web-realtime-parser-boundary] parses split multi-byte UTF-8, split CRLF/CR/LF, multiline data, ping comments, and oversized frames safely", () => {
    const parser = createSseParser(256);
    const enc = new TextEncoder();
    const rawStream =
      ": ping\r\n\r\n" +
      'event: ready\r\ndata: {"workspaceId":"w1","participantId":"p1","conversationId":null}\r\n\r\n' +
      'event: message.created\rdata: {"workspaceId":"w1",\rdata: "conversationId":"c1","messageId":"m🎉日","sequence":"4"}\r\r' +
      'id: bad\0id\nretry: 1500\nevent: revoked\ndata: {"reason":"revoked"}\n\n';
    const fullBytes = enc.encode(rawStream);
    const frames = [];
    for (let i = 0; i < fullBytes.length; i += 1) {
      frames.push(...parser.feed(fullBytes.subarray(i, i + 1)));
    }
    frames.push(...parser.flush());

    expect(frames).toHaveLength(3);
    const [f0, f1, f2] = frames;
    if (f0 === undefined || f1 === undefined || f2 === undefined) {
      throw new Error("expected 3 parsed SSE frames");
    }
    expect(parseRealtimeEventFrame(f0)).toEqual({
      type: "ready",
      workspaceId: "w1",
      participantId: "p1",
      conversationId: null,
    });
    expect(parseRealtimeEventFrame(f1)).toEqual({
      type: "message.created",
      workspaceId: "w1",
      conversationId: "c1",
      messageId: "m🎉日",
      sequence: "4",
    });
    expect(f2.id).toBeUndefined();
    expect(f2.retryMs).toBe(1500);
    expect(parseRealtimeEventFrame(f2)).toEqual({
      type: "revoked",
      reason: "revoked",
    });

    const tinyParser = createSseParser(48);
    const overflowed = tinyParser.feed(
      enc.encode(
        `event: resync\ndata: {"reason":"${"x".repeat(80)}"}\n\nevent: resync\ndata: {"reason":"ok"}\n\n`,
      ),
    );
    expect(overflowed).toHaveLength(1);
    const firstOverflow = overflowed[0];
    if (firstOverflow === undefined) {
      throw new Error("expected recovery frame after oversized frame");
    }
    expect(parseRealtimeEventFrame(firstOverflow)).toEqual({
      type: "resync",
      reason: "ok",
    });

    const exactMultipleParser = createSseParser(48);
    const exactLine = `data: ${"a".repeat(43)}`;
    expect(exactLine.length).toBe(49);
    const leakedTail = exactMultipleParser.feed(
      enc.encode(
        `event: resync\n${exactLine}\ndata: {"reason":"leaked"}\n\nevent: resync\ndata: {"reason":"clean"}\n\n`,
      ),
    );
    expect(leakedTail).toHaveLength(1);
    expect(
      leakedTail[0] !== undefined
        ? parseRealtimeEventFrame(leakedTail[0])
        : undefined,
    ).toEqual({ type: "resync", reason: "clean" });

    const emptyDataParser = createSseParser(48);
    const manyEmptyLines = `event: resync\n${"data:\n".repeat(20)}data: {"reason":"too-many"}\n\nevent: resync\ndata: {"reason":"after-empty"}\n\n`;
    const emptyRes = emptyDataParser.feed(enc.encode(manyEmptyLines));
    expect(emptyRes).toHaveLength(1);
    expect(
      emptyRes[0] !== undefined
        ? parseRealtimeEventFrame(emptyRes[0])
        : undefined,
    ).toEqual({ type: "resync", reason: "after-empty" });

    const eofParser = createSseParser(256);
    const partialFrames = [
      ...eofParser.feed(enc.encode('event: resync\ndata: {"reason":"trunc')),
      ...eofParser.flush(),
    ];
    expect(partialFrames).toHaveLength(0);

    const retryOnlyParser = createSseParser(256);
    expect(retryOnlyParser.feed(enc.encode("retry: 2500\n\n"))).toHaveLength(0);
    expect(retryOnlyParser.getRetryMs()).toBe(2500);
    expect(
      computeRealtimeReconnectDelayMs(0, {
        serverRetryMs: 2500,
        random: () => 0,
      }),
    ).toBe(2500);
  });

  test("[control:web-realtime-scope-cancel] [control:web-realtime-retry-stop] enforces full-jitter backoff, Retry-After, terminal stop on 401/403/revoked, and abort on scope cancel", async () => {
    expect(parseRetryAfterMs("7")).toBe(7000);
    expect(parseRetryAfterMs("0")).toBe(1000);
    expect(parseRetryAfterMs("invalid")).toBeNull();
    const delayMin = computeRealtimeReconnectDelayMs(4, { random: () => 0 });
    const delayMax = computeRealtimeReconnectDelayMs(10, { random: () => 1 });
    expect(delayMin).toBe(1000);
    expect(delayMax).toBe(30_000);
    expect(
      computeRealtimeReconnectDelayMs(0, {
        retryAfterHeader: "12",
        random: () => 0,
      }),
    ).toBe(12_000);

    expect(
      shouldStopRealtimeReconnect({ kind: "ticket_http", status: 401 }),
    ).toBe(true);
    expect(
      shouldStopRealtimeReconnect({ kind: "ticket_http", status: 403 }),
    ).toBe(true);
    expect(
      shouldStopRealtimeReconnect({ kind: "ticket_http", status: 404 }),
    ).toBe(true);
    expect(
      shouldStopRealtimeReconnect({ kind: "ticket_http", status: 429 }),
    ).toBe(false);
    expect(
      shouldStopRealtimeReconnect({ kind: "stream_http", status: 401 }),
    ).toBe(true);
    expect(
      shouldStopRealtimeReconnect({ kind: "stream_http", status: 403 }),
    ).toBe(true);
    expect(
      shouldStopRealtimeReconnect({ kind: "stream_http", status: 503 }),
    ).toBe(false);
    expect(
      shouldStopRealtimeReconnect({ kind: "event", event: "revoked" }),
    ).toBe(true);
    expect(
      shouldStopRealtimeReconnect({ kind: "event", event: "shutdown" }),
    ).toBe(false);

    const enc = new TextEncoder();
    let ticketCalls = 0;
    let streamCalls = 0;
    let revokedCount = 0;
    const seenEvents: RealtimeEvent[] = [];
    const seenStatuses: RealtimeConnectionStatus[] = [];

    const revokedLoop = startRealtimeStreamLoop({
      ticketUrl: "/api/workspaces/acme/realtime/ticket",
      computeDelayMs: () => 10,
      fetchImpl: async (input) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        if (url.endsWith("/realtime/ticket")) {
          ticketCalls += 1;
          if (ticketCalls === 1) {
            return new Response(
              JSON.stringify({
                error: { code: "RATE_LIMITED", message: "slow down" },
              }),
              {
                status: 429,
                headers: { "retry-after": "1" },
              },
            );
          }
          return new Response(
            JSON.stringify({
              ticket:
                "nech_rt_0123456789abcdef0123456789abcdef0123456789abcdef",
              streamUrl: "http://127.0.0.1:3701/v1/realtime/events",
              workspaceId: "11111111-1111-4111-8111-111111111111",
              expiresAt: "2026-12-07T13:01:00.000Z",
            }),
            { status: 201 },
          );
        }
        streamCalls += 1;
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              enc.encode(
                'event: ready\ndata: {"workspaceId":"11111111-1111-4111-8111-111111111111","participantId":"p1","conversationId":null}\n\n' +
                  'event: revoked\ndata: {"reason":"revoked"}\n\n',
              ),
            );
            controller.close();
          },
        });
        return new Response(body, { status: 200 });
      },
      onEvent: (evt) => seenEvents.push(evt),
      onStatusChange: (status) => seenStatuses.push(status),
      onRevoked: () => {
        revokedCount += 1;
      },
    });

    await Bun.sleep(120);
    expect(ticketCalls).toBe(2);
    expect(streamCalls).toBe(1);
    expect(revokedCount).toBe(1);
    expect(seenEvents.some((e) => e.type === "revoked")).toBe(true);
    expect(seenStatuses[seenStatuses.length - 1]).toBe("revoked");
    revokedLoop.stop();

    let abortObserved = false;
    let cancelEvents = 0;
    const cancelLoop = startRealtimeStreamLoop({
      ticketUrl: "/api/workspaces/acme/realtime/ticket",
      computeDelayMs: () => 10,
      fetchImpl: async (_input, init) => {
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            abortObserved = true;
            reject(new DOMException("aborted", "AbortError"));
          });
        });
      },
      onEvent: () => {
        cancelEvents += 1;
      },
    });
    await Bun.sleep(15);
    cancelLoop.stop();
    await Bun.sleep(50);
    expect(abortObserved).toBe(true);
    expect(cancelEvents).toBe(0);

    let expiredTktCalls = 0;
    let expiredStreamCalls = 0;
    let expiredUnauthCalls = 0;
    const expiredEvents: RealtimeEvent[] = [];
    const expiredTktLoop = startRealtimeStreamLoop({
      ticketUrl: "/api/workspaces/acme/realtime/ticket",
      computeDelayMs: () => 5,
      fetchImpl: async (input) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        if (url.endsWith("/realtime/ticket")) {
          expiredTktCalls += 1;
          return new Response(
            JSON.stringify({
              ticket:
                "nech_rt_0123456789abcdef0123456789abcdef0123456789abcdef",
              streamUrl: "http://127.0.0.1:3701/v1/realtime/events",
              workspaceId: "11111111-1111-4111-8111-111111111111",
              expiresAt: "2026-12-07T13:01:00.000Z",
            }),
            { status: 201 },
          );
        }
        expiredStreamCalls += 1;
        if (expiredStreamCalls === 1) {
          return new Response(
            JSON.stringify({
              error: { code: "UNAUTHENTICATED", message: "ticket expired" },
            }),
            { status: 401 },
          );
        }
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              enc.encode(
                'event: ready\ndata: {"workspaceId":"11111111-1111-4111-8111-111111111111","participantId":"p1","conversationId":null}\n\n',
              ),
            );
          },
        });
        return new Response(body, { status: 200 });
      },
      onEvent: (evt) => expiredEvents.push(evt),
      onUnauthorized: () => {
        expiredUnauthCalls += 1;
      },
    });
    await Bun.sleep(60);
    expiredTktLoop.stop();
    expect(expiredUnauthCalls).toBe(0);
    expect(expiredTktCalls).toBe(2);
    expect(expiredStreamCalls).toBe(2);
    expect(expiredEvents.some((e) => e.type === "ready")).toBe(true);

    let repeat401StreamCalls = 0;
    let repeat401Unauth = 0;
    const repeat401Statuses: RealtimeConnectionStatus[] = [];
    const repeat401Loop = startRealtimeStreamLoop({
      ticketUrl: "/api/workspaces/acme/realtime/ticket",
      computeDelayMs: () => 5,
      fetchImpl: async (input) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        if (url.endsWith("/realtime/ticket")) {
          return new Response(
            JSON.stringify({
              ticket:
                "nech_rt_0123456789abcdef0123456789abcdef0123456789abcdef",
              streamUrl: "http://127.0.0.1:3701/v1/realtime/events",
              workspaceId: "11111111-1111-4111-8111-111111111111",
              expiresAt: "2026-12-07T13:01:00.000Z",
            }),
            { status: 201 },
          );
        }
        repeat401StreamCalls += 1;
        return new Response("{}", { status: 401 });
      },
      onEvent: () => undefined,
      onStatusChange: (s) => repeat401Statuses.push(s),
      onUnauthorized: () => {
        repeat401Unauth += 1;
      },
    });
    await Bun.sleep(60);
    repeat401Loop.stop();
    expect(repeat401StreamCalls).toBe(2);
    expect(repeat401Unauth).toBe(0);
    expect(repeat401Statuses[repeat401Statuses.length - 1]).toBe(
      "disconnected",
    );

    let tkt401Calls = 0;
    let tkt401Unauth = 0;
    const tkt401Loop = startRealtimeStreamLoop({
      ticketUrl: "/api/workspaces/acme/realtime/ticket",
      computeDelayMs: () => 5,
      fetchImpl: async () => {
        tkt401Calls += 1;
        return new Response("{}", { status: 401 });
      },
      onEvent: () => undefined,
      onUnauthorized: () => {
        tkt401Unauth += 1;
      },
    });
    await Bun.sleep(40);
    tkt401Loop.stop();
    expect(tkt401Calls).toBe(1);
    expect(tkt401Unauth).toBe(1);

    for (const status of [403, 404] as const) {
      let calls = 0;
      let revoked = 0;
      const loop = startRealtimeStreamLoop({
        ticketUrl: "/api/workspaces/acme/realtime/ticket",
        computeDelayMs: () => 5,
        fetchImpl: async () => {
          calls += 1;
          return new Response("{}", { status });
        },
        onEvent: () => undefined,
        onRevoked: () => {
          revoked += 1;
        },
      });
      await Bun.sleep(35);
      loop.stop();
      expect(calls).toBe(1);
      expect(revoked).toBe(1);
    }

    let shutStreamCalls = 0;
    const shutEvents: RealtimeEvent[] = [];
    const shutLoop = startRealtimeStreamLoop({
      ticketUrl: "/api/workspaces/acme/realtime/ticket",
      computeDelayMs: () => 5,
      fetchImpl: async (input) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        if (url.endsWith("/realtime/ticket")) {
          return new Response(
            JSON.stringify({
              ticket:
                "nech_rt_0123456789abcdef0123456789abcdef0123456789abcdef",
              streamUrl: "http://127.0.0.1:3701/v1/realtime/events",
              workspaceId: "11111111-1111-4111-8111-111111111111",
              expiresAt: "2026-12-07T13:01:00.000Z",
            }),
            { status: 201 },
          );
        }
        shutStreamCalls += 1;
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              enc.encode(
                'event: ready\ndata: {"workspaceId":"11111111-1111-4111-8111-111111111111","participantId":"p1","conversationId":null}\n\n',
              ),
            );
            if (shutStreamCalls === 1) {
              controller.enqueue(
                enc.encode('event: shutdown\ndata: {"reason":"shutdown"}\n\n'),
              );
              controller.close();
            }
          },
        });
        return new Response(body, { status: 200 });
      },
      onEvent: (evt) => shutEvents.push(evt),
    });
    await Bun.sleep(60);
    shutLoop.stop();
    expect(shutStreamCalls).toBe(2);
    expect(shutEvents.filter((e) => e.type === "ready")).toHaveLength(2);
    expect(shutEvents.some((e) => e.type === "shutdown")).toBe(true);

    let activeStreamCancelled = false;
    let activeStreamAborted = false;
    const activeReady = Promise.withResolvers<void>();
    const activeLoop = startRealtimeStreamLoop({
      ticketUrl: "/api/workspaces/acme/realtime/ticket",
      computeDelayMs: () => 5,
      fetchImpl: async (input, init) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        if (url.endsWith("/realtime/ticket")) {
          return new Response(
            JSON.stringify({
              ticket:
                "nech_rt_0123456789abcdef0123456789abcdef0123456789abcdef",
              streamUrl: "http://127.0.0.1:3701/v1/realtime/events",
              workspaceId: "11111111-1111-4111-8111-111111111111",
              expiresAt: "2026-12-07T13:01:00.000Z",
            }),
            { status: 201 },
          );
        }
        init?.signal?.addEventListener("abort", () => {
          activeStreamAborted = true;
        });
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              enc.encode(
                'event: ready\ndata: {"workspaceId":"11111111-1111-4111-8111-111111111111","participantId":"p1","conversationId":null}\n\n',
              ),
            );
          },
          cancel() {
            activeStreamCancelled = true;
          },
        });
        return new Response(body, { status: 200 });
      },
      onEvent: (evt) => {
        if (evt.type === "ready") activeReady.resolve();
      },
    });
    await activeReady.promise;
    activeLoop.stop();
    await Bun.sleep(25);
    expect(activeStreamAborted).toBe(true);
    expect(activeStreamCancelled).toBe(true);

    let timerCalls = 0;
    const timerLoop = startRealtimeStreamLoop({
      ticketUrl: "/api/workspaces/acme/realtime/ticket",
      computeDelayMs: () => 50,
      fetchImpl: async () => {
        timerCalls += 1;
        return new Response("{}", { status: 503 });
      },
      onEvent: () => undefined,
    });
    await Bun.sleep(15);
    expect(timerCalls).toBe(1);
    timerLoop.stop();
    await Bun.sleep(80);
    expect(timerCalls).toBe(1);
  });

  test("[control:b11-web-model] parses request_ref blocks, maps unknown block types to unsupported without poisoning shell/thread/search payloads, maps unknown kinds to read-only unknown, and blocks deletion on non-message kinds", () => {
    const reqId = "77777777-7777-4777-8777-777777777777";
    const corrId = "66666666-6666-4666-8666-666666666666";
    const reqMsgRaw = {
      status: "live",
      id: "88888888-8888-4888-8888-888888888881",
      conversationId: "33333333-3333-4333-8333-333333333333",
      senderParticipantId: SAMPLE_VIEW.viewer.participantId,
      senderDisplayName: "Alice",
      sequence: "10",
      postedAt: "2026-12-08T07:00:00.000Z",
      threadRootMessageId: null,
      broadcastToChannel: false,
      replyCount: 1,
      latestReplyAt: "2026-12-08T07:01:00.000Z",
      senderHandle: "bob",
      latestReply: {
        messageId: "88888888-8888-4888-8888-888888888899",
        senderParticipantId: "66666666-6666-4666-8666-666666666666",
        senderDisplayName: "Bob",
        senderHandle: "bob",
        snippet: "Latest reply",
        postedAt: "2026-12-08T07:01:00.000Z",
      },
      revisionCount: 0,
      editedAt: null,
      deletedAt: null,
      kind: "request",
      requestId: reqId,
      correlationId: corrId,
      causationId: null,
      blocks: [
        { type: "text", text: "Deploy release\n\nCheck metrics" },
        {
          type: "request_ref",
          requestId: reqId,
          action: "create",
          status: "requested",
        },
      ],
      mentions: [],
    };
    const futureBlockMsgRaw = {
      ...reqMsgRaw,
      id: "88888888-8888-4888-8888-888888888882",
      sequence: "11",
      kind: "future_artefact_kind",
      requestId: null,
      correlationId: null,
      blocks: [
        { type: "text", text: "Attached artefact" },
        { type: "artefact_ref", artefactId: "aaaa" },
        { type: "handoff_ref", handoffId: "bbbb" },
      ],
    };

    const parsedReq = parseConversationMessage(reqMsgRaw);
    expect(parsedReq?.status).toBe("live");
    if (parsedReq !== undefined && parsedReq.status === "live") {
      expect(parsedReq.kind).toBe("request");
      expect(parsedReq.requestId).toBe(reqId);
      expect(parsedReq.blocks).toEqual([
        { type: "text", text: "Deploy release\n\nCheck metrics" },
        {
          type: "request_ref",
          requestId: reqId,
          action: "create",
          status: "requested",
        },
      ]);
      expect(canViewerDeleteMessage(SAMPLE_VIEW, parsedReq)).toBe(false);
    }

    for (const nonMsgKind of ["request", "response", "event"] as const) {
      const m = parseConversationMessage({
        ...reqMsgRaw,
        kind: nonMsgKind,
      });
      expect(m).toBeDefined();
      if (m !== undefined) {
        expect(canViewerDeleteMessage(SAMPLE_VIEW, m)).toBe(false);
      }
    }

    const parsedFuture = parseConversationMessage(futureBlockMsgRaw);
    expect(parsedFuture?.status).toBe("live");
    if (parsedFuture !== undefined && parsedFuture.status === "live") {
      expect(parsedFuture.kind).toBe("unknown");
      expect(canViewerDeleteMessage(SAMPLE_VIEW, parsedFuture)).toBe(false);
      expect(parsedFuture.blocks).toEqual([
        { type: "text", text: "Attached artefact" },
        { type: "unsupported", rawType: "artefact_ref" },
        { type: "unsupported", rawType: "handoff_ref" },
      ]);
    }

    const shell = parseWorkspaceShellResponse({
      workspace: SAMPLE_VIEW.workspace,
      viewer: SAMPLE_VIEW.viewer,
      channels: SAMPLE_VIEW.channels,
      discoverableChannels: [],
      directMessages: [],
      participants: [],
      activeChannel: SAMPLE_VIEW.activeChannel,
      activeConversation: null,
      messages: [reqMsgRaw, futureBlockMsgRaw],
      nextBeforeSequence: null,
    });
    expect(shell).toBeDefined();
    expect(shell?.messages).toHaveLength(2);

    const thread = parseListThreadMessagesResponse({
      root: reqMsgRaw,
      replies: [futureBlockMsgRaw],
      hasMore: false,
      nextAfterSequence: null,
    });
    expect(thread).toBeDefined();
    expect(thread?.replies).toHaveLength(1);

    const search = parseSearchMessagesResponse({
      query: "artefact",
      hits: [
        {
          messageId: futureBlockMsgRaw.id,
          conversationId: futureBlockMsgRaw.conversationId,
          conversationKind: "public_channel",
          channelSlug: "general",
          channelName: "General",
          senderParticipantId: futureBlockMsgRaw.senderParticipantId,
          senderDisplayName: futureBlockMsgRaw.senderDisplayName,
          sequence: futureBlockMsgRaw.sequence,
          threadRootMessageId: null,
          broadcastToChannel: false,
          postedAt: futureBlockMsgRaw.postedAt,
          editedAt: null,
          kind: "future_artefact_kind",
          requestId: null,
          correlationId: null,
          causationId: null,
          snippet: "Attached artefact",
          blocks: futureBlockMsgRaw.blocks,
          mentions: [],
        },
      ],
    });
    expect(search).toBeDefined();
    expect(search?.hits[0]?.blocks[1]).toEqual({
      type: "unsupported",
      rawType: "artefact_ref",
    });
  });
});
