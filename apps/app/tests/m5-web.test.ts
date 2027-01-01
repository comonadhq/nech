import * as renameRoute from "../src/app/api/workspaces/[workspaceSlug]/participants/[participantId]/rename/route";
import { describe, expect, test, spyOn } from "bun:test";
import {
  DEFAULT_WORKSPACE_ORIGINS,
  type MessageMentionDto,
  type MemorySourceViewDto,
} from "@nech/contracts";
import * as ui from "@nech/ui";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as m5 from "../src/lib/m5-client-model";
import {
  segmentMessageText,
  renderMessageMentions,
} from "../src/lib/mention-render";
import {
  buildRichMessageView,
  type RichMessageSurfaceInput,
} from "../src/lib/rich-message";
import {
  bindCursor,
  computeThreadRefreshTarget,
  createFeedHistoryController,
  createLatestRequestGuard,
  emptyFeedHistory,
  mergePaginatedItems,
  needsFeedHistorySync,
  pinFirstSelection,
  reloadFeedHistoryPages,
  resolveCursorForFilter,
  resolveFeedHistoryCursor,
  resolvePendingLoadMoreTarget,
  type FetchFeedHistoryPageResult,
} from "../src/lib/list-sync";
import { listWorkspaces } from "../src/lib/api-client";
import { relayApiResult } from "../src/lib/route-helpers";
import {
  formatUtcDateTime,
  formatUtcTime,
  initialsFor,
  readApiErrorDto,
} from "../src/lib/shared";
import {
  buildMessageFeedRows,
  canGroupFeedMessages,
  DEFAULT_CLIENT_TIME_CONTEXT,
  formatDayDividerLabel,
  formatMessageTimestamp,
  getCalendarDayKey,
  msUntilNextLocalMidnight,
  reconcileClientTimeContext,
} from "../src/lib/message-feed-model";
import {
  parseConversationMessage,
  type WebConversationMessage,
} from "../src/lib/workspace-shell-model";
import { NextRequest } from "next/server";
import { MemberConnectionsClient } from "../src/components/member-connections-client";
import { getCanonicalWebOrigin } from "../src/lib/origin";
import * as requestDetail from "../src/app/api/workspaces/[workspaceSlug]/requests/[requestId]/route";
import type { RealtimeEvent } from "../src/lib/realtime-client";
import {
  createRefreshConsumer,
  type RefreshConsumer,
  type RefreshContext,
  type RefreshIntent,
} from "../src/lib/realtime-refresh";
import * as participantsRoute from "../src/app/api/workspaces/[workspaceSlug]/participants/route";
import * as knowledgeSourcesRoute from "../src/app/api/workspaces/[workspaceSlug]/participants/knowledge-sources/route";
import * as selfProfileRoute from "../src/app/api/workspaces/[workspaceSlug]/participants/me/route";
import * as adminProfileRoute from "../src/app/api/workspaces/[workspaceSlug]/participants/[participantId]/route";
import * as knowledgeRoute from "../src/app/api/workspaces/[workspaceSlug]/knowledge/route";
import * as knowledgeDetailRoute from "../src/app/api/workspaces/[workspaceSlug]/knowledge/[knowledgeRequestId]/route";
import * as memoriesRoute from "../src/app/api/workspaces/[workspaceSlug]/memories/route";
import * as memorySearchRoute from "../src/app/api/workspaces/[workspaceSlug]/memories/search/route";
import * as extractMemoriesRoute from "../src/app/api/workspaces/[workspaceSlug]/memories/extract/route";
import * as memoryDetailRoute from "../src/app/api/workspaces/[workspaceSlug]/memories/[memoryId]/route";
import * as memoryVersionsRoute from "../src/app/api/workspaces/[workspaceSlug]/memories/[memoryId]/versions/route";
import * as memoryConflictsRoute from "../src/app/api/workspaces/[workspaceSlug]/memories/[memoryId]/conflicts/route";
import * as messagesRoute from "../src/app/api/workspaces/[workspaceSlug]/messages/route";
import * as requestList from "../src/app/api/workspaces/[workspaceSlug]/requests/route";
import * as handoffList from "../src/app/api/workspaces/[workspaceSlug]/handoffs/route";
import config from "../next.config";
import * as shell from "../src/lib/workspace-shell";
import {
  createWorkspaceReadController,
  createWorkspaceWriteState,
  syncWorkspaceReadPath,
  useWorkspaceChrome,
  WorkspaceChromeProvider,
  type WorkspaceReadState,
} from "../src/components/workspace-chrome";
import ChannelPage from "../src/app/w/[workspaceSlug]/channels/[channelSlug]/page";
import DmPage from "../src/app/w/[workspaceSlug]/dm/[conversationId]/page";
import ConnectionsPage from "../src/app/w/[workspaceSlug]/connections/page";
import * as authServer from "../src/lib/supabase-server";
import * as api from "../src/lib/api-client";

const aliceId = "11111111-1111-4111-8111-111111111111";
const bobId = "22222222-2222-4222-8222-222222222222";
const alice: MessageMentionDto = {
  participantId: aliceId,
  displayName: "Alice",
  handle: "alice",
  source: "inline",
};
const bob: MessageMentionDto = {
  participantId: bobId,
  displayName: "Bob",
  handle: "bob",
  source: "explicit",
};
const textBlock = (text: string) => ({ type: "text", text });
const plain = (text: string) => ({ kind: "text", text }) as const;
const link = (text: string, participantId: string, label: string) =>
  ({ kind: "mention", text, participantId, label }) as const;

describe("[control:b16-mention-linkify] only stored visible targets link", () => {
  test("typed handles use the current stored holder, including a dual-stored swap", () => {
    const blocks = [textBlock("Ask @ALICE, @bob.")];
    expect(segmentMessageText({ blocks, mentions: [alice, bob] })).toEqual([
      [
        plain("Ask "),
        link("@ALICE", aliceId, "@alice"),
        plain(", "),
        link("@bob", bobId, "@bob"),
        plain("."),
      ],
    ]);
    const renamed = { ...alice, handle: "bob" };
    expect(segmentMessageText({ blocks, mentions: [renamed] })).toEqual([
      [plain("Ask @ALICE, "), link("@bob", aliceId, "@bob"), plain(".")],
    ]);
    expect(
      segmentMessageText({
        blocks,
        mentions: [renamed, { ...bob, handle: "alice" }],
      }),
    ).toEqual([
      [
        plain("Ask "),
        link("@ALICE", bobId, "@alice"),
        plain(", "),
        link("@bob", aliceId, "@bob"),
        plain("."),
      ],
    ]);
  });
  test("stored, hidden and unstored ids stay distinct across search hits and blocks", () => {
    const idToken = `@[nech:p:${aliceId}]`;
    const blocks = [
      textBlock(idToken),
      { type: "artefact_ref" },
      textBlock("`@alice` @alice"),
    ];
    expect(renderMessageMentions({ blocks, mentions: [alice] })).toEqual([
      [link(idToken, aliceId, "@alice")],
      [],
      [plain("`@alice` "), link("@alice", aliceId, "@alice")],
    ]);
    expect(
      renderMessageMentions({
        blocks,
        mentions: [{ ...alice, handle: null }],
      }),
    ).toEqual([[plain("@Former Member")], [], [plain("`@alice` @alice")]]);
    expect(renderMessageMentions({ blocks, mentions: [bob] })).toEqual([
      [plain(idToken)],
      [],
      [plain("`@alice` @alice")],
    ]);
  });
  test("the 51st token can link and unlinked stored mentions receive chips", () => {
    const prefix = Array.from({ length: 50 }, (_, i) => `@user${i} `).join("");
    const blocks = [textBlock(prefix + "@alice")];
    const mentions = [alice, bob];
    const segments = segmentMessageText({ blocks, mentions });
    expect(segments).toEqual([
      [plain(prefix), link("@alice", aliceId, "@alice")],
    ]);
    const surface = {
      kind: "workspace",
      workspaceSlug: "alex",
      workspaceOrigins: DEFAULT_WORKSPACE_ORIGINS,
      accessibleChannelSlugs: [],
      linkMentions: true,
    } satisfies RichMessageSurfaceInput;
    expect(
      buildRichMessageView({ blocks, mentions, surface }).unlinkedChips,
    ).toEqual([bob]);
    expect(
      buildRichMessageView({
        blocks: [textBlock("[@alice](https://example.com) @bob")],
        mentions,
        surface,
      }).unlinkedChips,
    ).toEqual([alice]);
    expect(
      buildRichMessageView({
        blocks: [textBlock("@alice @bob")],
        mentions,
        surface,
      }).unlinkedChips,
    ).toEqual([]);
    expect(segmentMessageText({ blocks, mentions: [] })).toEqual([
      [plain(prefix + "@alice")],
    ]);
  });
  test("renders mentions when Map.groupBy is unavailable in older browsers", () => {
    const descriptor = Object.getOwnPropertyDescriptor(Map, "groupBy");
    Object.defineProperty(Map, "groupBy", {
      value: undefined,
      configurable: true,
      writable: true,
    });
    try {
      expect(
        renderMessageMentions({
          blocks: [textBlock("Hi @alice"), textBlock("Ping @bob")],
          mentions: [alice, bob],
        }),
      ).toEqual([
        [plain("Hi "), link("@alice", aliceId, "@alice")],
        [plain("Ping "), link("@bob", bobId, "@bob")],
      ]);
    } finally {
      if (descriptor) Object.defineProperty(Map, "groupBy", descriptor);
    }
  });
});

describe("[control:b16-latest-request-guard] current tickets and keyed lists", () => {
  test("A then B then A rejects the old A even after a late response, and cancel stops the last ticket", () => {
    const guard = createLatestRequestGuard();
    const firstA = guard.begin();
    const b = guard.begin();
    const lastA = guard.begin();
    expect(
      [firstA, b, lastA].map((ticket) => [
        ticket.signal.aborted,
        ticket.isLatest(),
      ]),
    ).toEqual([
      [true, false],
      [true, false],
      [false, true],
    ]);
    guard.cancel();
    expect([lastA.signal.aborted, lastA.isLatest()]).toEqual([true, false]);
    const bound = bindCursor("A", "cursor");
    expect(resolveCursorForFilter(bound, "A")).toBe("cursor");
    expect(resolveCursorForFilter(bound, "B")).toBeNull();
    expect(bindCursor("A", null)).toBeNull();
  });
  test("overlapping pages replace in place and two messages in a thread stay separate", () => {
    const a = [{ thread: "same", messageId: "1", body: "old" }];
    const b = [{ thread: "same", messageId: "2", body: "two" }];
    const c = [{ thread: "same", messageId: "1", body: "new" }];
    const merge = (left: typeof a, right: typeof a) => [
      ...mergePaginatedItems(left, right, (item) => item.messageId),
    ];
    expect(merge(merge(a, b), c)).toEqual([...c, ...b]);
    expect(merge(a, merge(b, c))).toEqual([...c, ...b]);
    expect(merge([], a)).toEqual(a);
    expect(merge(a, [])).toEqual(a);
    expect(merge(a, [...b, ...b])).toEqual([...a, ...b]);
  });
  test("feed history cursor tracks head refreshes before pagination and refills shifted rows after pagination", async () => {
    const convA = "77777777-7777-4777-8777-777777777777";
    const initial = emptyFeedHistory<{
      readonly id: string;
      readonly seq: number;
    }>(convA);
    expect(resolveFeedHistoryCursor(initial, convA, "71")).toBe("71");
    expect(resolveFeedHistoryCursor(initial, convA, "72")).toBe("72");

    const allRoots = Array.from({ length: 121 }, (_, idx) => ({
      id: `m-${idx + 1}`,
      seq: idx + 1,
    }));
    const synced = await reloadFeedHistoryPages({
      conversationId: convA,
      headNextBeforeSequence: "72",
      pagesLoaded: 1,
      fetchPage: async (beforeSequence) => {
        const beforeNum = Number(beforeSequence);
        const page = allRoots.filter(
          (row) => row.seq < beforeNum && row.seq >= beforeNum - 50,
        );
        const oldest = page[0];
        return {
          ok: true,
          messages: page,
          nextBeforeSequence:
            oldest && oldest.seq > 1 ? String(oldest.seq) : null,
        };
      },
      getKey: (item) => item.id,
    });
    expect(synced.ok).toBe(true);
    if (!synced.ok) return;
    expect(synced.history.items.map((row) => row.seq)).toContain(71);
    expect(resolveFeedHistoryCursor(synced.history, convA, "72")).toBe("22");
    expect(resolveFeedHistoryCursor(synced.history, "other-conv", "99")).toBe(
      "99",
    );

    let olderRevision = 0;
    let olderText = "v1";
    const beforeEdit = await reloadFeedHistoryPages({
      conversationId: convA,
      headNextBeforeSequence: "72",
      pagesLoaded: 1,
      fetchPage: async () => ({
        ok: true,
        messages: [
          { id: "older-1", seq: 71, text: olderText, rev: olderRevision },
        ],
        nextBeforeSequence: null,
      }),
      getKey: (item) => item.id,
    });
    expect(beforeEdit.ok).toBe(true);
    olderRevision = 1;
    olderText = "v2";
    const afterEdit = await reloadFeedHistoryPages({
      conversationId: convA,
      headNextBeforeSequence: "72",
      pagesLoaded: 1,
      fetchPage: async () => ({
        ok: true,
        messages: [
          { id: "older-1", seq: 71, text: olderText, rev: olderRevision },
        ],
        nextBeforeSequence: null,
      }),
      getKey: (item) => item.id,
    });
    expect(afterEdit.ok).toBe(true);
    if (!afterEdit.ok) return;
    expect(afterEdit.history.items).toEqual([
      { id: "older-1", seq: 71, text: "v2", rev: 1 },
    ]);
  });
});

describe("[control:b16-error-details] API to BFF to browser", () => {
  const details = { memoryId: aliceId, currentVersion: 2 };
  const conflict = {
    code: "MEMORY_VERSION_CONFLICT",
    message: "New version",
    details,
  } as const;
  async function roundTrip(
    status: number,
    error: unknown,
    headers?: Readonly<Record<string, string>>,
  ) {
    const original = globalThis.fetch;
    try {
      globalThis.fetch = Object.assign(
        async () => Response.json({ error }, { status }),
        {
          preconnect: original.preconnect,
        },
      );
      const result = await listWorkspaces("test");
      const response = relayApiResult(result, headers);
      expect(response.status).toBe(status);
      expect(response.headers.get("Cache-Control")).toBe(
        "no-store, private, max-age=0",
      );
      for (const [key, value] of Object.entries(headers ?? {}))
        expect(response.headers.get(key)).toBe(value);
      const payload: unknown = await response.json();
      return { result, payload, view: readApiErrorDto(payload) };
    } finally {
      globalThis.fetch = original;
    }
  }
  test("valid conflict details cross both boundaries", async () => {
    expect(await roundTrip(409, conflict)).toEqual({
      result: { ok: false, status: 409, ...conflict },
      payload: { error: conflict },
      view: conflict,
    });
  });
  test("malformed or missing details downgrade the conflict and keep the message", async () => {
    const generic = {
      code: "CONFLICT",
      message: conflict.message,
    } as const;
    for (const bad of [
      undefined,
      null,
      {},
      { ...details, memoryId: "invalid" },
      { ...details, currentVersion: 0 },
      { ...details, currentVersion: 1.5 },
      { ...details, extra: true },
    ]) {
      const error = { ...conflict, details: bad };
      expect(readApiErrorDto({ error })).toEqual(generic);
      expect(await roundTrip(409, error)).toEqual({
        result: { ok: false, status: 409, ...generic },
        payload: { error: generic },
        view: generic,
      });
    }
  });
  test("ordinary failures never expose details and retain secret and ticket headers", async () => {
    const denied = { code: "FORBIDDEN", message: "Access denied" } as const;
    expect(
      await roundTrip(
        403,
        { ...denied, details },
        { "Referrer-Policy": "no-referrer" },
      ),
    ).toEqual({
      result: { ok: false, status: 403, ...denied },
      payload: { error: denied },
      view: denied,
    });
    const limited = { code: "RATE_LIMITED", message: "Slow down" } as const;
    expect(
      (
        await roundTrip(429, limited, {
          "Retry-After": "60",
          "Referrer-Policy": "no-referrer",
        })
      ).view,
    ).toEqual(limited);
    expect(
      readApiErrorDto({ error: { code: "invalid", message: "test" } }),
    ).toBeNull();
  });
  test("shared labels use UTC and preserve invalid input", () => {
    expect(initialsFor("  Alice Smith ")).toBe("AS");
    expect(initialsFor("👩‍💻 Alice")).toBe("👩‍💻A");
    expect(initialsFor("張偉")).toBe("張偉");
    expect(initialsFor("\u200B  ")).toBe("?");
    expect(formatUtcTime("2026-05-01T01:30:00+02:00")).toBe("23:30");
    expect(formatUtcDateTime("invalid")).toBe("invalid");
  });

  test("[control:ce-feed-grouping-and-time] groups messages across 5-minute and non-UTC midnight boundaries with SSR-safe UTC-then-local labels and latestReply identity parsing", () => {
    type LiveMessage = Extract<
      WebConversationMessage,
      { readonly deletedAt: null }
    >;
    const baseMsg = (
      overrides: Partial<LiveMessage> & {
        readonly id: string;
        readonly sequence: string;
        readonly postedAt: string;
      },
    ): LiveMessage => ({
      status: "live",
      conversationId: bobId,
      senderParticipantId: aliceId,
      senderDisplayName: "Alice",
      senderHandle: "alice",
      senderKind: "agent",
      senderPrimaryProvider: "claude-code",
      senderHarness: "Claude Code",
      threadRootMessageId: null,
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
      blocks: [{ type: "text", text: "Update" }],
      mentions: [],
      latestReply: null,
      ...overrides,
    });

    const m1 = baseMsg({
      id: "11111111-1111-4111-8111-111111111101",
      sequence: "1",
      postedAt: "2026-12-23T07:58:00.000Z",
    });
    const m2Within5Min = baseMsg({
      id: "11111111-1111-4111-8111-111111111102",
      sequence: "2",
      postedAt: "2026-12-23T08:02:00.000Z",
    });
    const m3Over5Min = baseMsg({
      id: "11111111-1111-4111-8111-111111111103",
      sequence: "3",
      postedAt: "2026-12-23T08:07:01.000Z",
    });
    const m4DiffHarness = baseMsg({
      id: "11111111-1111-4111-8111-111111111104",
      sequence: "4",
      postedAt: "2026-12-23T08:08:00.000Z",
      senderHarness: "Codex",
    });
    const m5Broadcast = baseMsg({
      id: "11111111-1111-4111-8111-111111111105",
      sequence: "5",
      postedAt: "2026-12-23T08:09:00.000Z",
      senderHarness: "Codex",
      broadcastToChannel: true,
    });
    const m6WithReplies = baseMsg({
      id: "11111111-1111-4111-8111-111111111106",
      sequence: "6",
      postedAt: "2026-12-23T08:10:00.000Z",
      senderHarness: "Codex",
      replyCount: 2,
    });
    const m7AfterReplies = baseMsg({
      id: "11111111-1111-4111-8111-111111111107",
      sequence: "7",
      postedAt: "2026-12-23T08:11:00.000Z",
      senderHarness: "Codex",
    });

    expect(canGroupFeedMessages(m1, m2Within5Min, "UTC")).toBe(true);
    expect(canGroupFeedMessages(m1, m2Within5Min, "America/Los_Angeles")).toBe(
      false,
    );
    expect(canGroupFeedMessages(m2Within5Min, m3Over5Min, "UTC")).toBe(false);
    expect(canGroupFeedMessages(m3Over5Min, m4DiffHarness, "UTC")).toBe(false);
    expect(canGroupFeedMessages(m4DiffHarness, m5Broadcast, "UTC")).toBe(false);
    expect(canGroupFeedMessages(m6WithReplies, m7AfterReplies, "UTC")).toBe(
      false,
    );

    const ssrLabel = formatDayDividerLabel(
      "2026-12-23T08:02:00.000Z",
      DEFAULT_CLIENT_TIME_CONTEXT,
    );
    expect(ssrLabel).not.toBe("Today");
    expect(ssrLabel).not.toBe("Yesterday");
    expect(ssrLabel).toContain("23 Dec 2026");

    const ssrTime = formatMessageTimestamp(
      "2026-12-23T08:02:00.000Z",
      DEFAULT_CLIENT_TIME_CONTEXT,
    );
    expect(ssrTime.label).toBe("08:02 UTC");
    expect(ssrTime.tooltip).toContain("23 Dec 2026");
    expect(ssrTime.tooltip).toContain("08:02 UTC");

    const tokyoCtx = {
      timeZone: "Asia/Tokyo",
      isLocal: true,
      nowIso: "2026-12-24T01:00:00.000Z",
    };
    expect(getCalendarDayKey("2026-12-23T15:30:00.000Z", "Asia/Tokyo")).toBe(
      "2026-12-24",
    );
    expect(formatDayDividerLabel("2026-12-23T15:30:00.000Z", tokyoCtx)).toBe(
      "Today",
    );
    expect(formatDayDividerLabel("2026-12-23T14:30:00.000Z", tokyoCtx)).toBe(
      "Yesterday",
    );
    const tokyoTime = formatMessageTimestamp(
      "2026-12-23T15:30:00.000Z",
      tokyoCtx,
    );
    expect(tokyoTime.label).toBe("00:30");
    expect(tokyoTime.tooltip).toContain("15:30 UTC");

    const laRows = buildMessageFeedRows([m1, m2Within5Min], {
      timeZone: "America/Los_Angeles",
      isLocal: true,
      nowIso: "2026-12-23T16:00:00.000Z",
    });
    expect(laRows.map((row) => row.kind)).toEqual([
      "day_divider",
      "message",
      "day_divider",
      "message",
    ]);

    expect(
      msUntilNextLocalMidnight(
        Date.parse("2026-12-23T07:59:50.000Z"),
        "America/Los_Angeles",
      ),
    ).toBe(10_250);
    expect(
      msUntilNextLocalMidnight(
        Date.parse("2026-12-23T12:00:00.000Z"),
        "America/Los_Angeles",
      ),
    ).toBe(60 * 60 * 1000);

    const beforeMidnight = reconcileClientTimeContext(
      DEFAULT_CLIENT_TIME_CONTEXT,
      Date.parse("2026-12-23T07:59:50.000Z"),
      "America/Los_Angeles",
    );
    expect(
      formatDayDividerLabel("2026-12-23T07:58:00.000Z", beforeMidnight),
    ).toBe("Today");
    const sameDayLater = reconcileClientTimeContext(
      beforeMidnight,
      Date.parse("2026-12-23T07:59:55.000Z"),
      "America/Los_Angeles",
    );
    expect(sameDayLater).toBe(beforeMidnight);

    const afterMidnight = reconcileClientTimeContext(
      beforeMidnight,
      Date.parse("2026-12-23T08:00:05.000Z"),
      "America/Los_Angeles",
    );
    expect(afterMidnight).not.toBe(beforeMidnight);
    expect(
      formatDayDividerLabel("2026-12-23T07:58:00.000Z", afterMidnight),
    ).toBe("Yesterday");
    expect(
      formatDayDividerLabel("2026-12-23T08:00:05.000Z", afterMidnight),
    ).toBe("Today");

    const parsedReplyIdentity = parseConversationMessage({
      ...m6WithReplies,
      latestReply: {
        messageId: "11111111-1111-4111-8111-111111111199",
        senderParticipantId: bobId,
        senderDisplayName: "Codex Bot",
        senderHandle: "codex-bot",
        senderKind: "agent",
        senderPrimaryProvider: "codex",
        senderHarness: "Codex",
        snippet: "Shipped clean preview",
        postedAt: "2026-12-23T08:10:30.000Z",
      },
    });
    expect(parsedReplyIdentity?.latestReply?.senderKind).toBe("agent");
    expect(parsedReplyIdentity?.latestReply?.senderPrimaryProvider).toBe(
      "codex",
    );
    expect(parsedReplyIdentity?.latestReply?.senderHarness).toBe("Codex");
    expect(
      parseConversationMessage({
        ...m6WithReplies,
        latestReply: {
          messageId: "11111111-1111-4111-8111-111111111199",
          senderParticipantId: bobId,
          senderDisplayName: "Bad",
          senderHandle: null,
          senderKind: "invalid_kind",
          snippet: "Bad",
          postedAt: "2026-12-23T08:10:30.000Z",
        },
      }),
    ).toBeUndefined();
  });
});

const postedAt = "2026-12-01T07:20:00.000Z";
const profile = {
  participantId: aliceId,
  displayName: "Alice",
  kind: "human",
  role: "member",
  ownerParticipantId: null,
  handle: "alice",
  active: true,
  profileRevision: 0,
  description: null,
  capabilities: ["review"],
  knowledgeDomains: ["docs"],
} as const;
const page = { hasMore: false, nextCursor: null };
const key = "write-once";
const memory = {
  id: aliceId,
  workspaceId: bobId,
  ownerParticipantId: null,
  conversationId: null,
  scope: "workspace",
  kind: "fact",
  status: "active",
  origin: "direct",
  title: "A fact",
  summary: "Keep this",
  body: "My draft",
  tags: ["docs"],
  knowledgeDomains: ["qa"],
  currentVersion: 1,
  createdAt: postedAt,
  updatedAt: postedAt,
  confirmedAt: null,
  confirmedByParticipantId: null,
  replacesMemoryId: null,
  supersededByMemoryId: null,
  terminalAt: null,
} as const;
const hidden = { index: 0, redacted: true, reason: "access_lost" } as const;

describe("[control:b16-bff-contracts] M5 typed web requests and responses", () => {
  test("directory queries reject duplicate keys, malformed lists and excessive limits", () => {
    const input = {
      query: "alice",
      kinds: ["agent", "service"],
      capabilities: ["review", "edit"],
      limit: 50,
    } as const;
    const query = m5.buildListQuery(input);
    expect(query.get("kinds")).toBe("agent,service");
    expect(m5.parseFindAgentsInput(query)).toEqual(input);
    for (const invalid of [
      "kinds=human,",
      "capabilities=foo,,bar",
      "limit=51",
      "limit=1&limit=2",
      "limit=2e1",
      "role=owner",
    ]) {
      expect(
        m5.parseFindAgentsInput(new URLSearchParams(invalid)),
      ).toBeUndefined();
    }
    expect(m5.parseFindKnowledgeSourcesInput({ domains: [] })).toBeUndefined();
    expect(m5.parseFindKnowledgeSourcesInput({ domains: ["docs"] })).toEqual({
      domains: ["docs"],
    });
    expect(m5.parseFindAgentsResponse({ ...page, agents: [profile] })).toEqual({
      ...page,
      agents: [profile],
    });
    expect(
      m5.parseFindKnowledgeSourcesResponse({ ...page, sources: [profile] }),
    ).toBeUndefined();
    const source = { ...profile, matchedDomains: ["docs"] };
    expect(
      m5.parseFindKnowledgeSourcesResponse({ ...page, sources: [source] }),
    ).toEqual({
      ...page,
      sources: [source],
    });
    const self = {
      participant: profile,
      workspaceId: bobId,
      principalKind: "human",
      scopes: ["memory:read"],
      credentialExpiresAt: null,
    } as const;
    expect(m5.parseGetSelfProfileResponse(self)).toEqual(self);
    expect(
      m5.parseGetSelfProfileResponse({ ...self, scopes: ["unexpected"] }),
    ).toBeUndefined();
    expect(
      m5.parseGetParticipantResponse({
        participant: { ...profile, extra: true },
      }),
    ).toBeUndefined();
    expect(m5.parseProfilePatch({ expectedRevision: 0 })).toBeUndefined();
    expect(
      m5.parseProfilePatch({ expectedRevision: 0, handle: "all" }),
    ).toBeUndefined();
    const patch = { expectedRevision: 0, description: null };
    expect(m5.parseProfilePatch(patch)).toEqual(patch);
    expect(
      m5.parseProfilePatch({ ...patch, participantId: aliceId }),
    ).toBeUndefined();
    expect(
      m5.parseAdminUpdateParticipantProfileInput({
        ...patch,
        participantId: aliceId,
      }),
    ).toEqual({ ...patch, participantId: aliceId });
  });
  test("message paging keeps bigint sequences as strings and rejects malformed replies", () => {
    const input = {
      conversationId: aliceId,
      beforeSequence: "9223372036854775807",
      limit: 100,
    };
    expect(m5.parseListMessagesInput(m5.buildListQuery(input))).toEqual(input);
    expect(
      m5.parseListMessagesInput({
        ...input,
        beforeSequence: "9223372036854775808",
      }),
    ).toBeUndefined();
    const empty = {
      messages: [],
      hasMore: false,
      nextBeforeSequence: null,
    };
    expect(m5.parseListMessagesResponse(empty)).toEqual(empty);
    expect(
      m5.parseListMessagesResponse({
        ...empty,
        messages: [{ status: "live" }],
      }),
    ).toBeUndefined();
  });
  test("withheld answers strip all draft content, and path ids cannot override the route", () => {
    const content = {
      answer: "Yes",
      note: "note",
      uncertainties: ["date"],
      sources: [{ kind: "url", url: "https://example.com" }],
      asOfAt: postedAt,
      idempotencyKey: key,
    } as const;
    for (const outcome of ["restricted", "declined", "unknown"] as const) {
      const body = {
        action: "answer",
        outcome,
        idempotencyKey: key,
      } as const;
      expect(m5.buildKnowledgeAnswerBody({ ...content, outcome })).toEqual(
        body,
      );
      expect(m5.parseKnowledgeActionBody(body)).toEqual(body);
      expect(
        m5.parseKnowledgeActionBody({ ...body, note: "secret" }),
      ).toBeUndefined();
    }
    for (const outcome of ["answered", "partial"] as const) {
      const body = { action: "answer", ...content, outcome } as const;
      expect(
        m5.parseKnowledgeActionBody(
          m5.buildKnowledgeAnswerBody({ ...content, outcome }),
        ),
      ).toEqual(body);
      expect(
        m5.parseKnowledgeActionBody({ ...body, knowledgeRequestId: bobId }),
      ).toBeUndefined();
      expect(
        m5.parseKnowledgeActionBody({
          ...body,
          sources: [{ kind: "message", messageId: "bad" }],
        }),
      ).toBeUndefined();
    }
    expect(m5.parseKnowledgeActionBody({ action: "cancel" })).toEqual({
      action: "cancel",
    });
    expect(
      m5.parseKnowledgeActionBody({
        action: "cancel",
        idempotencyKey: key,
      }),
    ).toBeUndefined();
    const ask = {
      conversationId: aliceId,
      recipientParticipantId: bobId,
      idempotencyKey: key,
      question: "Why?",
      purpose: "Review",
    };
    expect(m5.parseAskKnowledgeInput(ask)).toEqual(ask);
    expect(
      m5.parseAskKnowledgeInput({ ...ask, expiresInSeconds: 59 }),
    ).toBeUndefined();
  });
  test("claim and release require keys, renew uses the observed lease without a key", () => {
    const claim = {
      action: "claim",
      idempotencyKey: key,
      leaseSeconds: 60,
    } as const;
    const renew = {
      action: "renew_lease",
      leaseToken: 4,
      leaseSeconds: 3600,
    } as const;
    const release = {
      action: "release",
      idempotencyKey: key,
      leaseToken: 4,
      reason: "Done",
    } as const;
    for (const body of [claim, renew, release])
      expect(m5.parsePoolActionBody(body)).toEqual(body);
    for (const bad of [
      { ...claim, leaseSeconds: 59 },
      { ...renew, idempotencyKey: key },
      { ...release, leaseToken: 0 },
      { action: "claim" },
      { action: "release", leaseToken: 4 },
    ])
      expect(m5.parsePoolActionBody(bad)).toBeUndefined();
    const receipt = {
      requestId: aliceId,
      leaseToken: 4,
      leaseExpiresAt: postedAt,
    };
    expect(m5.parseRenewRequestLeaseResponse(receipt)).toEqual(receipt);
    expect(
      m5.parseRenewRequestLeaseResponse({ ...receipt, leaseToken: 0 }),
    ).toBeUndefined();
  });
  test("memory pages and extraction keep scope, statuses and source redactions", () => {
    const filters = {
      scope: "workspace",
      statuses: ["active", "disputed"],
      text: "notes",
      tags: ["qa"],
    } as const;
    expect(m5.parseMemorySearchInput(m5.buildListQuery(filters))).toEqual(
      filters,
    );
    expect(m5.parseListMemoriesInput({ scope: "personal" })).toBeUndefined();
    expect(m5.parseListMemoriesInput({ statuses: ["bad"] })).toBeUndefined();
    const list = { ...page, records: [memory] };
    expect(m5.parseListMemoriesResponse(list)).toEqual(list);
    expect(
      m5.parseListMemoriesResponse({
        ...page,
        records: [{ ...memory, currentVersion: 0 }],
      }),
    ).toBeUndefined();
    const search = { ...page, hits: [{ record: memory, rank: 0.45 }] };
    expect(m5.parseMemorySearchResponse(search)).toEqual(search);
    const detail = {
      record: memory,
      latestSources: [hidden],
      openConflict: null,
    };
    expect(m5.parseGetMemoryResponse(detail)).toEqual(detail);
    expect(
      m5.parseGetMemoryResponse({
        ...detail,
        latestSources: [{ ...hidden, messageId: bobId }],
      }),
    ).toBeUndefined();
    const extract = {
      scope: "personal",
      conversationId: aliceId,
      messageIds: [bobId],
      idempotencyKey: key,
    } as const;
    expect(m5.parseExtractMemoriesInput(extract)).toEqual(extract);
    expect(
      m5.parseExtractMemoriesInput({
        ...extract,
        messageIds: [bobId, bobId],
      }),
    ).toBeUndefined();
    expect(
      m5.parseListMemoryVersionsInput({
        memoryId: aliceId,
        beforeVersion: 0,
      }),
    ).toBeUndefined();
    expect(
      m5.parseListMemoryConflictsInput({
        memoryId: aliceId,
        status: "closed",
      }),
    ).toBeUndefined();
  });
  test("memory actions reject mixed intents and require a version for every write", () => {
    const base = { expectedVersion: 1, idempotencyKey: key };
    const create = {
      scope: "workspace",
      kind: "fact",
      title: "Notes",
      idempotencyKey: key,
    } as const;
    expect(m5.parseCreateMemoryInput(create)).toEqual(create);
    expect(
      m5.parseCreateMemoryInput({ ...create, scope: "conversation" }),
    ).toBeUndefined();
    const actions = [
      { action: "confirm", expectedReplacedVersion: 2 },
      { action: "reject" },
      { action: "dispute", reason: "Wrong" },
      { action: "resolve", resolution: "kept" },
      { action: "supersede", replacementMemoryId: bobId },
      { action: "archive", note: "Old" },
    ] as const;
    for (const action of actions) {
      const body = { ...base, ...action };
      expect(m5.parseMemoryActionBody(body)).toEqual(body);
      expect(
        m5.parseMemoryActionBody({ ...body, expectedVersion: 0 }),
      ).toBeUndefined();
      expect(
        m5.parseMemoryActionBody({ ...body, memoryId: aliceId }),
      ).toBeUndefined();
    }
    expect(
      m5.parseMemoryActionBody({
        ...base,
        action: "resolve",
        resolution: "kept",
        title: "replace",
      }),
    ).toBeUndefined();
    expect(
      m5.parseMemoryActionBody({
        ...base,
        action: "resolve",
        resolution: "updated",
      }),
    ).toBeUndefined();
  });
  for (const intent of [
    { action: "update", changeReason: "edit" },
    { action: "resolve", resolution: "updated", note: "fixed" },
  ] as const) {
    test(`${intent.action} preserves the full draft, omits untouched sources and locks after either refresh`, () => {
      const head = {
        ...intent,
        expectedVersion: 1,
        title: "Draft",
        body: "Body",
        summary: "Summary",
        tags: ["docs"],
        knowledgeDomains: ["qa"],
        idempotencyKey: key,
      };
      const sources = [{ kind: "message", messageId: bobId }] as const;
      const edited = { ...head, sources, sourcesEdited: true };
      expect(
        m5.buildMemoryEditBody({ ...edited, sourcesEdited: false }, []),
      ).toEqual(head);
      expect(
        m5.parseMemoryActionBody(m5.buildMemoryEditBody(edited, [])),
      ).toEqual({
        ...head,
        sources,
      });
      expect(m5.buildMemoryEditBody({ ...edited, sources: [] }, [])).toEqual({
        ...head,
        sources: [],
      });
      expect(m5.buildMemoryEditBody(edited, [hidden])).toEqual(head);
      for (const event of ["open", "conflict", "realtime"] as const) {
        const refreshed = m5.refreshMemoryDraft(
          edited,
          { ...memory, currentVersion: 2 },
          [hidden],
          event,
        );
        expect(refreshed).toEqual({
          draft: { ...head, sources: [], sourcesEdited: false },
          sourcesLocked: true,
          hiddenSourceCount: 1,
          needsReview: true,
        });
        expect(m5.buildMemoryEditBody(refreshed.draft, [])).toEqual(head);
      }
    });
  }
});

test("[control:b16-ui-sdk] the public UI package exports the five sets of primitives", () => {
  const names = [
    "Command",
    "CommandInput",
    "CommandList",
    "CommandItem",
    "CommandItemText",
    "CommandItemIcon",
    "CommandGroup",
    "CommandGroupLabel",
    "CommandSeparator",
    "CommandEmpty",
    "CommandStatus",
    "CommandShortcut",
    "useShortcut",
    "useShortcutHint",
    "TriggerMenu",
    "TriggerMenuInput",
    "TriggerMenuContent",
    "TriggerMenuList",
    "TriggerMenuItem",
    "TriggerMenuItemIcon",
    "TriggerMenuEmpty",
    "TriggerMenuStatus",
    "AlertDialog",
    "AlertDialogTrigger",
    "AlertDialogBackdrop",
    "AlertDialogContent",
    "AlertDialogTitle",
    "AlertDialogDescription",
    "AlertDialogClose",
    "Combobox",
    "ComboboxInput",
    "ComboboxContent",
    "ComboboxList",
    "ComboboxItem",
    "ComboboxItemText",
    "ComboboxEmpty",
    "ComboboxCreate",
    "ComboboxChips",
    "ComboboxChip",
    "ComboboxChipRemove",
  ] as const;
  expect(names.filter((name) => typeof ui[name] !== "function")).toEqual([]);
});

describe("M5 write intent and recovery", () => {
  test("the profile patch sends only edited fields on the observed revision", () => {
    expect(
      m5.buildProfilePatch(profile, { ...profile, description: "Docs" }),
    ).toEqual({
      expectedRevision: 0,
      description: "Docs",
    });
    expect(
      m5.buildProfilePatch(profile, {
        ...profile,
        capabilities: ["review"],
      }),
    ).toBeUndefined();
  });
  test("lease forms keep their observed epoch across refreshes and require explicit reload", () => {
    const form = {
      action: "renew_lease",
      leaseSeconds: 60,
      leaseToken: 5,
    } as const;
    expect(m5.buildPoolActionBody(form, 5)).toEqual(form);
    expect(m5.buildPoolActionBody(form, 6)).toBeUndefined();
    expect(m5.buildPoolActionBody(form, null)).toBeUndefined();
    expect(m5.buildPoolActionBody({ ...form, leaseToken: 6 }, 6)).toEqual({
      ...form,
      leaseToken: 6,
    });
    expect(
      m5.parsePoolActionBody({ ...form, leaseToken: 2147483648 }),
    ).toBeUndefined();
    expect(
      m5.buildPoolActionBody(
        { action: "release", leaseToken: 5, idempotencyKey: key },
        5,
      ),
    ).toEqual({ action: "release", leaseToken: 5, idempotencyKey: key });
    expect(
      m5.buildPoolActionBody({ action: "claim", idempotencyKey: key }, null),
    ).toEqual({
      action: "claim",
      idempotencyKey: key,
    });
  });
  test("replacement confirmation uses the two observed versions and rejects a missing or wrong target", () => {
    const proposal = {
      ...memory,
      status: "proposed",
      replacesMemoryId: bobId,
    } as const;
    const target = { ...memory, id: bobId, currentVersion: 9 };
    expect(m5.buildMemoryConfirmBody(proposal, target, key)).toEqual({
      action: "confirm",
      idempotencyKey: key,
      expectedVersion: 1,
      expectedReplacedVersion: 9,
    });
    expect(m5.buildMemoryConfirmBody(proposal, null, key)).toBeUndefined();
    expect(m5.buildMemoryConfirmBody(proposal, memory, key)).toBeUndefined();
    expect(
      m5.buildMemoryConfirmBody(
        { ...proposal, replacesMemoryId: null },
        null,
        key,
      ),
    ).toEqual({
      action: "confirm",
      expectedVersion: 1,
      idempotencyKey: key,
    });
    for (const memoryId of [aliceId, bobId]) {
      expect(
        m5.memoryConflictReloadIds(proposal, {
          memoryId,
          currentVersion: 10,
        }),
      ).toEqual([aliceId, bobId]);
    }
    expect(
      m5.memoryConflictReloadIds(memory, {
        memoryId: bobId,
        currentVersion: 10,
      }),
    ).toEqual([]);
  });
  test("replayed claim receipts retain their original epoch", () => {
    const request = {
      id: aliceId,
      claimable: true,
      requiredCapabilities: ["review"],
      assigneeParticipantId: bobId,
      lease: { token: 7, expiresAt: postedAt },
      status: "accepted",
      awaiting: "assignee",
      conversationId: aliceId,
      correlationId: aliceId,
      createdAt: postedAt,
      updatedAt: postedAt,
      expiresAt: postedAt,
      terminalAt: null,
      overdue: false,
      requesterParticipantId: aliceId,
      requiresReview: false,
      title: "Review",
      transitionCount: 2,
      dependsOnRequestIds: [],
      waitingOnRequestIds: [],
      ready: false,
    } as const;
    const transition = {
      request,
      transitionSeq: 1,
      messageId: null,
      replayed: true,
    };
    const receipt = {
      ...transition,
      claimedLeaseToken: 5,
      claimedLeaseExpiresAt: null,
    };
    expect(m5.parseClaimRequestResponse(receipt)).toEqual(receipt);
    expect(
      m5.parseClaimRequestResponse({ ...receipt, claimedLeaseToken: 0 }),
    ).toBeUndefined();
    expect(
      m5.parseReleaseRequestResponse({ ...transition, responseId: null }),
    ).toEqual({
      ...transition,
      responseId: null,
    });
    expect(
      m5.parseReleaseRequestResponse({
        ...transition,
        responseId: null,
        leaseToken: 4,
      }),
    ).toBeUndefined();
  });
  test("withheld details never expose answer content and hidden sources cannot carry extra fields", () => {
    const request = {
      conversationId: aliceId,
      correlationId: bobId,
      createdAt: postedAt,
      domains: ["docs"],
      expiresAt: postedAt,
      expiryTrigger: null,
      followUpAllowed: false,
      id: bobId,
      originMessageId: null,
      overdue: false,
      persistencePreference: "thread",
      purpose: "Review",
      question: "Why?",
      recipientParticipantId: aliceId,
      requesterParticipantId: bobId,
      responseOutcome: "restricted",
      sourcesRequested: true,
      status: "responded",
      terminalAt: postedAt,
      updatedAt: postedAt,
    } as const;
    const response = {
      answer: null,
      asOfAt: null,
      createdAt: postedAt,
      id: aliceId,
      messageId: bobId,
      note: null,
      outcome: "restricted",
      responderParticipantId: aliceId,
      sources: [],
      uncertainties: [],
    } as const;
    expect(
      m5.parseListKnowledgeRequestsResponse({
        ...page,
        requests: [request],
      }),
    ).toEqual({ ...page, requests: [request] });
    expect(m5.parseGetKnowledgeRequestResponse({ request, response })).toEqual({
      request,
      response,
    });
    expect(
      m5.parseGetKnowledgeRequestResponse({
        request,
        response: { ...response, answer: "leak" },
      }),
    ).toBeUndefined();
    const answered = {
      request: { ...request, responseOutcome: "partial" },
      response: {
        ...response,
        outcome: "partial",
        answer: "Yes",
        sources: [hidden],
      },
    } as const;
    expect(m5.parseGetKnowledgeRequestResponse(answered)).toEqual(answered);
    expect(
      m5.parseGetKnowledgeRequestResponse({
        ...answered,
        response: {
          ...answered.response,
          sources: [{ ...hidden, messageId: bobId }],
        },
      }),
    ).toBeUndefined();
  });
  test("version receipts and extraction usage reject corrupted lineage", () => {
    const { currentVersion, createdAt, updatedAt, terminalAt, ...fields } =
      memory;
    const record = {
      ...fields,
      version: currentVersion,
      authorParticipantId: bobId,
      recordCreatedAt: createdAt,
      versionCreatedAt: updatedAt,
    };
    const receipt = { record, replaced: null, replayed: false };
    expect(m5.parseMemoryWriteResponse(receipt)).toEqual(receipt);
    expect(
      m5.parseMemoryWriteResponse({
        ...receipt,
        record: { ...record, terminalAt },
      }),
    ).toBeUndefined();
    const usage = {
      model: "test",
      provider: "local",
      operation: "memory.extract_candidates",
      promptVersion: 1,
      promptSha256: "a".repeat(64),
      inputTokens: 4,
      outputTokens: 5,
      latencyMs: 3,
    } as const;
    const extraction = { status: "completed", usage } as const;
    const report = {
      records: [record],
      extraction,
      conflictDetection: { status: "not_run" },
      replayed: false,
    } as const;
    expect(m5.parseExtractMemoriesResponse(report)).toEqual(report);
    expect(
      m5.parseExtractMemoriesResponse({
        ...report,
        extraction: {
          ...extraction,
          usage: { ...usage, promptSha256: "bad" },
        },
      }),
    ).toBeUndefined();
    const versions = {
      versions: [],
      nextBeforeVersion: null,
      hasMore: false,
    };
    expect(m5.parseListMemoryVersionsResponse(versions)).toEqual(versions);
    expect(
      m5.parseListMemoryVersionsResponse({
        ...versions,
        nextBeforeVersion: 0,
      }),
    ).toBeUndefined();
    const conflicts = { ...page, conflicts: [] };
    expect(m5.parseListMemoryConflictsResponse(conflicts)).toEqual(conflicts);
    expect(
      m5.parseListMemoryConflictsResponse({
        ...conflicts,
        conflicts: [{}],
      }),
    ).toBeUndefined();
  });
});

test("memory pagination invalidates a cursor for a different search or scope", () => {
  const filters = {
    scope: "conversation",
    conversationId: aliceId,
    statuses: ["active"],
    tags: ["docs"],
    knowledgeDomains: ["qa"],
    kinds: ["fact"],
    text: "notes",
  } as const;
  const bound = bindCursor(m5.memoryFilterKey(filters), "after");
  expect(
    resolveCursorForFilter(
      bound,
      m5.memoryFilterKey({ ...filters, cursor: "after", limit: 20 }),
    ),
  ).toBe("after");
  for (const change of [
    { text: "news" },
    { conversationId: bobId },
    { scope: "workspace" },
    { statuses: ["archived"] },
    { kinds: ["decision"] },
    { tags: ["ops"] },
    { knowledgeDomains: ["ops"] },
  ] as const) {
    expect(
      resolveCursorForFilter(
        bound,
        m5.memoryFilterKey({ ...filters, ...change }),
      ),
    ).toBeNull();
  }
});

test("the shell keeps reply snippets plain and only the message body can contribute links", () => {
  const latestReply = {
    messageId: bobId,
    senderParticipantId: bobId,
    senderDisplayName: "Bob",
    senderHandle: "bob",
    snippet: "@alice",
    postedAt,
  };
  const message = {
    status: "live",
    id: aliceId,
    conversationId: bobId,
    senderParticipantId: aliceId,
    senderDisplayName: "Alice",
    senderHandle: "alice",
    kind: "message",
    sequence: "101",
    postedAt,
    threadRootMessageId: null,
    broadcastToChannel: false,
    replyCount: 1,
    latestReplyAt: postedAt,
    latestReply,
    revisionCount: 0,
    editedAt: null,
    deletedAt: null,
    requestId: null,
    handoffId: null,
    knowledgeRequestId: null,
    correlationId: null,
    causationId: null,
    blocks: [{ type: "text", text: "Hello" }],
    mentions: [alice],
  } as const;
  const feed = {
    messages: [message],
    hasMore: true,
    nextBeforeSequence: "101",
  };
  const parsed = m5.parseListMessagesResponse(feed);
  expect(parsed).toEqual(feed);
  expect(parsed?.messages.map(segmentMessageText)).toEqual([
    [[plain("Hello")]],
  ]);
  expect(
    m5.parseListMessagesResponse({
      ...feed,
      messages: [
        { ...message, latestReply: { ...latestReply, snippet: null } },
      ],
    }),
  ).toBeUndefined();
});

test("command input forwards its accessible name and caller sizing to the SDK", () => {
  const markup = renderToStaticMarkup(
    createElement(
      ui.Command,
      {},
      createElement(ui.CommandInput, {
        "aria-label": "Search messages",
        className: "h-12",
      }),
    ),
  );
  expect(markup).toContain('aria-label="Search messages"');
  expect(markup).toContain('data-slot="command-input"');
  expect(markup).toContain("h-12");
  expect(markup).not.toContain("h-9");
});

const routeParams = {
  params: Promise.resolve({
    workspaceSlug: "team",
    requestId: aliceId,
    participantId: bobId,
    memoryId: aliceId,
    knowledgeRequestId: bobId,
  }),
};
const origin = getCanonicalWebOrigin();
test("request detail rejects repeated keys before workspace discovery", async () => {
  const response = await requestDetail.GET(
    new NextRequest(
      origin + "/api/workspaces/team/requests/" + aliceId + "?q=1&q=2",
    ),
    routeParams,
  );
  expect(response.status).toBe(400);
  expect(response.headers.get("cache-control")).toContain("no-store");
});
test("[control:b16-plan-refresh] exact refresh targets include open details and membership loss", async () => {
  const { planRefresh } = await import("../src/lib/realtime-refresh");
  const base = { workspaceId: "w", conversationId: "c" };
  const ctx = {
    ...base,
    participantId: "p",
    threadRootMessageId: "r",
    messageId: "m",
    requestId: "a",
    knowledgeRequestId: "k",
    memoryId: "b",
  };
  const all = [
    "shell",
    "requests",
    "request-detail",
    "artefacts",
    "handoffs",
    "knowledge",
    "knowledge-detail",
    "memory",
    "memory-detail",
    "agents",
    "contacts",
    "invitations",
    "thread",
    "revisions",
  ] as const;
  const cases: readonly (readonly [
    RealtimeEvent,
    readonly import("../src/lib/realtime-refresh").RefreshIntent[],
  ])[] = [
    [{ ...ctx, type: "ready" }, []],
    [{ type: "shutdown", reason: "end" }, []],
    [{ type: "revoked", reason: "end" }, []],
    [{ type: "resync", reason: "gap" }, all],
    [{ type: "resync", reason: "membership_changed" }, [...all, "router"]],
    [{ ...ctx, type: "membership.changed" }, [...all, "router"]],
    [{ ...base, type: "conversation.updated" }, [...all, "router"]],
    [
      { ...ctx, type: "message.created", sequence: "1" },
      ["shell", "knowledge", "knowledge-detail", "thread", "revisions"],
    ],
    [
      { ...base, type: "message.created", messageId: "n", sequence: "1" },
      ["shell"],
    ],
    [
      { ...ctx, type: "message.updated", messageId: "r" },
      ["shell", "knowledge", "knowledge-detail", "thread"],
    ],
    [
      { ...ctx, type: "message.deleted", conversationId: "else" },
      ["shell", "knowledge", "knowledge-detail"],
    ],
    [{ ...ctx, type: "read_cursor.updated" }, ["shell"]],
    [{ ...ctx, type: "pending_message.updated" }, ["knowledge"]],
    [{ ...base, type: "channel.updated" }, ["shell"]],
    [
      { ...ctx, type: "request.updated" },
      ["shell", "requests", "request-detail"],
    ],
    [
      { ...base, type: "artefact.updated", artefactId: "a" },
      ["shell", "artefacts", "handoffs", "thread"],
    ],
    [
      { ...base, type: "handoff.updated", handoffId: "h" },
      ["shell", "handoffs"],
    ],
    [
      { ...ctx, type: "knowledge_request.updated" },
      ["shell", "knowledge", "knowledge-detail"],
    ],
    [
      { ...ctx, type: "memory.updated", scope: "personal" },
      ["shell", "handoffs", "memory", "memory-detail"],
    ],
  ];
  for (const [event, intents] of cases)
    expect(planRefresh(event, ctx)).toEqual(intents);
  expect(
    planRefresh({ ...ctx, type: "memory.updated", scope: "workspace" }, {}),
  ).toEqual(["shell", "handoffs", "memory"]);
});
test("[control:b16-chrome] authentication outages and unknown workspaces stay distinct", async () => {
  const { lookupWorkspaceChrome } = await import("../src/lib/workspace-shell");
  const session = async () =>
    ({
      authenticated: true,
      accessToken: "local",
      userId: aliceId,
      email: "a@example.test",
    }) as const;
  for (const status of [401, 403, 503]) {
    const result = await lookupWorkspaceChrome("team", session, async () => ({
      ok: false,
      status,
      code: "FORBIDDEN",
      message: "offline",
    }));
    expect(result).toEqual(
      status === 401
        ? { kind: "unauthenticated" }
        : { kind: "unavailable", message: "offline" },
    );
  }
  expect(
    await lookupWorkspaceChrome("team", session, async () => ({
      ok: true,
      status: 200,
      data: { workspaces: [] },
    })),
  ).toEqual({ kind: "not_found" });
});

test("every workspace read rejects repeated filters, and writes reject foreign origins without caching", async () => {
  for (const read of [
    participantsRoute.GET,
    knowledgeSourcesRoute.GET,
    selfProfileRoute.GET,
    adminProfileRoute.GET,
    knowledgeRoute.GET,
    knowledgeDetailRoute.GET,
    memoriesRoute.GET,
    memorySearchRoute.GET,
    memoryDetailRoute.GET,
    memoryVersionsRoute.GET,
    memoryConflictsRoute.GET,
    messagesRoute.GET,
    requestList.GET,
    requestDetail.GET,
    handoffList.GET,
  ]) {
    const response = await read(
      new NextRequest(origin + "/?limit=1&limit=2"),
      routeParams,
    );
    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toContain("no-store");
  }
  for (const write of [
    selfProfileRoute.PATCH,
    adminProfileRoute.PATCH,
    knowledgeRoute.POST,
    knowledgeDetailRoute.POST,
    memoriesRoute.POST,
    extractMemoriesRoute.POST,
    memoryDetailRoute.POST,
    messagesRoute.POST,
    messagesRoute.PATCH,
    requestList.POST,
    requestDetail.POST,
    handoffList.POST,
  ]) {
    const response = await write(
      new NextRequest(origin, {
        method: "POST",
        headers: { origin: "https://other.example" },
      }),
      routeParams,
    );
    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toContain("no-store");
  }
});
test("empty lists, hidden answer content and extra mutation fields fail before auth", async () => {
  for (const [read, filter] of [
    [participantsRoute.GET, "capabilities=go,"],
    [knowledgeSourcesRoute.GET, "domains=,db"],
    [memoriesRoute.GET, "scope=workspace"],
    [memorySearchRoute.GET, "text=xyz&statuses=active,"],
  ] as const) {
    expect(
      (await read(new NextRequest(origin + "/?" + filter), routeParams)).status,
    ).toBe(400);
  }
  for (const write of [
    selfProfileRoute.PATCH,
    adminProfileRoute.PATCH,
    knowledgeDetailRoute.POST,
    memoryDetailRoute.POST,
    requestList.POST,
    handoffList.POST,
    requestDetail.POST,
  ]) {
    const request = new NextRequest(origin, {
      method: "POST",
      headers: { origin },
      body: JSON.stringify({
        action: "answer",
        outcome: "declined",
        answer: "private",
        idempotencyKey: "k",
        unexpected: 1,
      }),
    });
    expect((await write(request, routeParams)).status).toBe(400);
  }
});

const team = {
  workspaceSlug: "team",
  workspaceId: aliceId,
  workspaceName: "Team",
  participantId: bobId,
  role: "member",
} as const;
const general = {
  groupPath: null,
  conversationId: aliceId,
  slug: "general",
  name: "General",
  purpose: "",
  kind: "public_channel",
  viewerRole: "member",
  instructionVersion: 0,
  archivedAt: null,
  lastSequence: "0",
  lastReadSequence: "0",
  unreadCount: 0,
  unreadMentionCount: 0,
} as const;
const dm = {
  conversationId: bobId,
  kind: "dm",
  participants: [],
  lastSequence: "0",
  lastReadSequence: "0",
  unreadCount: 0,
  unreadMentionCount: 0,
} as const;
const teamView: shell.WorkspaceShellView = {
  workspace: { id: aliceId, slug: "team", name: "Team" },
  viewer: {
    participantId: bobId,
    handle: "bob",
    kind: "human",
    role: "member",
    displayName: "Bob",
    canManageWorkspace: false,
    canCreateChannel: true,
    canCreateDm: true,
    canSend: true,
    profileRevision: 0,
    capabilities: [],
    knowledgeDomains: [],
    description: null,
  },
  memberships: [team],
  channels: [general],
  activeChannel: general,
  directMessages: [dm],
  participants: [],
  discoverableChannels: [],
  messages: [],
  nextBeforeSequence: null,
  activeConversation: {
    kind: "channel",
    channel: general,
    members: [],
    instructions: { conversationId: aliceId, latest: null, versions: [] },
  },
};
test("the chrome lookup maps shell failures and reads one message after workspace discovery", async () => {
  const auth = async () =>
    ({
      authenticated: true,
      accessToken: "local",
      userId: aliceId,
      email: "a@example.test",
    }) as const;
  const discover = async () =>
    ({ ok: true, status: 200, data: { workspaces: [team] } }) as const;
  for (const status of [401, 403, 404, 503]) {
    const outcome = await shell.lookupWorkspaceChrome(
      "team",
      auth,
      discover,
      async () => ({
        ok: false,
        status,
        code: "FORBIDDEN",
        message: "unavailable",
      }),
    );
    expect(outcome).toEqual(
      status === 401
        ? { kind: "unauthenticated" }
        : status === 503
          ? { kind: "unavailable", message: "unavailable" }
          : { kind: "not_found" },
    );
  }
  const calls: unknown[] = [];
  const result = await shell.lookupWorkspaceChrome(
    "team",
    auth,
    discover,
    async (...args) => {
      calls.push(args);
      return { ok: true, status: 200, data: teamView };
    },
  );
  expect(calls).toEqual([["local", aliceId, { messageLimit: 1 }]]);
  expect(result).toEqual({
    kind: "ok",
    accessToken: "local",
    viewerRole: "member",
    view: teamView,
  });
});
test("a ready child can render under an unavailable provider and only a missing provider throws", () => {
  function Child() {
    const chrome = useWorkspaceChrome();
    return createElement(
      "p",
      null,
      chrome.status === "ready" ? chrome.viewer.handle : "Reload workspace",
      teamView.workspace.name,
    );
  }
  expect(
    renderToStaticMarkup(
      createElement(
        WorkspaceChromeProvider,
        {
          value: {
            workspaceSlug: "team",
            status: "unavailable",
            outcome: { kind: "unavailable", message: "down" },
          },
        },
        createElement(Child),
      ),
    ),
  ).toBe("<p>Reload workspaceTeam</p>");
  expect(
    renderToStaticMarkup(
      createElement(
        WorkspaceChromeProvider,
        {
          value: {
            workspaceSlug: "team",
            status: "ready",
            viewerRole: "member",
            workspace: teamView.workspace,
            viewer: teamView.viewer,
            sidebar: teamView,
            realtimeStatus: "connected",
            listeners: new Set<RefreshConsumer>(),
            refreshSidebar: async () => {},
          },
        },
        createElement(Child),
      ),
    ),
  ).toBe("<p>bobTeam</p>");
  expect(() => renderToStaticMarkup(createElement(Child))).toThrow(
    "MissingWorkspaceChromeError",
  );
});
test("realtime refresh consumer plans intents at arrival time and drops stale scoped intents across target switches", () => {
  const deliveries: Array<readonly RefreshIntent[]> = [];
  const convId = "33333333-3333-4333-8333-333333333333";
  const threadAId = "44444444-4444-4444-8444-444444444444";
  const threadBId = "55555555-5555-4555-8555-555555555555";
  const replyId = "66666666-6666-4666-8666-666666666666";
  let context: RefreshContext = {
    conversationId: convId,
    threadRootMessageId: null,
    messageId: null,
  };
  const consumer = createRefreshConsumer(() => ({
    intents: ["thread", "revisions", "artefacts"],
    handler: (matched) => {
      deliveries.push([...matched].sort());
    },
    context,
  }));

  consumer.onEvent({ type: "resync", reason: "connected" });
  context = {
    conversationId: convId,
    threadRootMessageId: threadAId,
    messageId: null,
  };
  consumer.flush();
  expect(deliveries).toEqual([["artefacts"]]);

  consumer.onEvent({ type: "resync", reason: "connected" });
  context = {
    conversationId: convId,
    threadRootMessageId: threadBId,
    messageId: null,
  };
  consumer.flush();
  expect(deliveries).toEqual([["artefacts"], ["artefacts"]]);

  consumer.onEvent({
    type: "message.created",
    workspaceId: aliceId,
    conversationId: convId,
    messageId: replyId,
    threadRootMessageId: threadBId,
    sequence: "102",
  });
  consumer.flush();
  expect(deliveries).toEqual([["artefacts"], ["artefacts"], ["thread"]]);

  consumer.onEvent({ type: "resync", reason: "connected" });
  consumer.clear();
  consumer.flush();
  expect(deliveries).toEqual([["artefacts"], ["artefacts"], ["thread"]]);

  const memoryDeliveries: Array<readonly RefreshIntent[]> = [];
  let memoryCtx: RefreshContext = {
    memoryId: threadAId,
    replacementId: null,
  };
  const memoryConsumer = createRefreshConsumer(() => ({
    intents: ["memory-detail"],
    handler: (matched) => {
      memoryDeliveries.push([...matched]);
    },
    context: memoryCtx,
  }));

  memoryConsumer.onEvent({
    type: "memory.updated",
    workspaceId: aliceId,
    memoryId: threadAId,
    scope: "workspace",
    conversationId: null,
  });
  memoryCtx = { memoryId: threadAId, replacementId: threadBId };
  memoryConsumer.flush();
  expect(memoryDeliveries).toEqual([["memory-detail"]]);

  memoryCtx = { memoryId: threadAId, replacementId: null };
  memoryConsumer.onEvent({ type: "resync", reason: "connected" });
  memoryCtx = { memoryId: threadAId, replacementId: threadBId };
  memoryConsumer.flush();
  expect(memoryDeliveries).toEqual([["memory-detail"], ["memory-detail"]]);

  memoryConsumer.onEvent({
    type: "memory.updated",
    workspaceId: aliceId,
    memoryId: threadBId,
    scope: "workspace",
    conversationId: null,
  });
  memoryCtx = { memoryId: replyId, replacementId: null };
  memoryConsumer.flush();
  expect(memoryDeliveries).toEqual([["memory-detail"], ["memory-detail"]]);
});

test("canonical routes request distinct strict selectors and reject fallback results and malformed parameters", async () => {
  const lookup = spyOn(shell, "loadWorkspaceShell").mockImplementation(
    async (_, selector) => {
      if (selector?.channelSlug === "unknown") return { kind: "not_found" };
      if (selector?.conversationId === bobId)
        return {
          kind: "ok",
          view: {
            ...teamView,
            activeChannel: null,
            activeConversation: {
              kind: "direct_message",
              directMessage: dm,
              members: [],
            },
          },
        };
      return { kind: "ok", view: teamView };
    },
  );
  const chrome = spyOn(shell, "loadWorkspaceChrome").mockResolvedValue({
    kind: "ok",
    accessToken: "local",
    viewerRole: "member",
    view: teamView,
  });
  const previous = process.env.__NEXT_EXPERIMENTAL_AUTH_INTERRUPTS;
  if (config.experimental?.authInterrupts)
    process.env.__NEXT_EXPERIMENTAL_AUTH_INTERRUPTS = "1";
  const channel = (channelSlug: string) =>
    ChannelPage({
      params: Promise.resolve({ workspaceSlug: "team", channelSlug }),
      searchParams: Promise.resolve({}),
    });
  const direct = (conversationId: string) =>
    DmPage({
      params: Promise.resolve({ workspaceSlug: "team", conversationId }),
      searchParams: Promise.resolve({}),
    });
  try {
    expect((await channel("general")).props.routeKind).toBe("channel");
    expect((await direct(bobId)).props.routeKind).toBe("dm");
    await expect(direct(aliceId)).rejects.toThrow("404");
    await expect(
      direct("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
    ).rejects.toThrow("404");
    await expect(channel("unknown")).rejects.toThrow("404");
    await expect(channel("MALFORMED")).rejects.toThrow("404");
    expect(lookup.mock.calls).toEqual(
      [
        { channelSlug: "general" },
        { conversationId: bobId },
        { conversationId: aliceId },
        { conversationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
        { channelSlug: "unknown" },
      ].map((selector) => [
        "team",
        { ...selector, messageLimit: 50, includeUnread: true },
        { allowFallback: false },
      ]),
    );
    const connectionsSpy = spyOn(api, "listConnections").mockResolvedValueOnce({
      ok: true,
      status: 200,
      data: { connections: [] },
    });
    try {
      const memberConnectionsEl = await ConnectionsPage({
        params: Promise.resolve({ workspaceSlug: "team" }),
      });
      expect(memberConnectionsEl.type).toBe(MemberConnectionsClient);
      expect(memberConnectionsEl.props.workspaceSlug).toBe("team");
      expect(memberConnectionsEl.props.initialConnections).toEqual([]);
      connectionsSpy.mockResolvedValueOnce({
        ok: false,
        status: 403,
        code: "FORBIDDEN",
        message: "forbidden",
      });
      await expect(
        ConnectionsPage({
          params: Promise.resolve({ workspaceSlug: "team" }),
        }),
      ).rejects.toThrow("403");
    } finally {
      connectionsSpy.mockRestore();
    }
  } finally {
    lookup.mockRestore();
    chrome.mockRestore();
    if (previous === undefined)
      delete process.env.__NEXT_EXPERIMENTAL_AUTH_INTERRUPTS;
    else process.env.__NEXT_EXPERIMENTAL_AUTH_INTERRUPTS = previous;
  }
});

test("routes enforce admin access, supply path ids and send three fields for withheld outcomes", async () => {
  const auth = spyOn(authServer, "getAccessToken").mockResolvedValue({
    authenticated: true,
    accessToken: "local",
    userId: aliceId,
    email: "a@example.test",
  });
  const discovery = spyOn(api, "listWorkspaces").mockResolvedValue({
    ok: true,
    status: 200,
    data: { workspaces: [team] },
  });
  const original = globalThis.fetch;
  const calls: unknown[] = [];
  const input = (body: object) =>
    new NextRequest(origin, {
      method: "POST",
      headers: { origin },
      body: JSON.stringify(body),
    });
  try {
    globalThis.fetch = Object.assign(
      async (path: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const body: unknown =
          typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
        calls.push([new URL(String(path)).pathname, init?.method, body]);
        return Response.json(
          { error: { code: "FORBIDDEN", message: "closed" } },
          { status: 403 },
        );
      },
      { preconnect: original.preconnect },
    );
    for (const outcome of [
      "answered",
      "partial",
      "unknown",
      "restricted",
      "declined",
    ]) {
      const fields = {
        outcome,
        idempotencyKey: aliceId,
        ...(outcome === "answered" || outcome === "partial"
          ? { answer: "Details", note: "As requested" }
          : {}),
      };
      const response = await knowledgeDetailRoute.POST(
        input({ ...fields, action: "answer" }),
        routeParams,
      );
      expect(response.status).toBe(403);
      expect(response.headers.get("Cache-Control")).toContain("no-store");
      expect(calls.splice(0)).toEqual([
        [
          "/v1/knowledge/requests/answer",
          "POST",
          { ...fields, knowledgeRequestId: bobId },
        ],
      ]);
    }
    const rename = { displayName: "Mac", expectedRevision: 3 };
    expect(
      (
        await renameRoute.POST(
          input({ ...rename, handle: "other" }),
          routeParams,
        )
      ).status,
    ).toBe(400);
    expect((await renameRoute.POST(input(rename), routeParams)).status).toBe(
      403,
    );
    expect(calls.splice(0)).toEqual([
      [
        "/v1/participants/rename-agent",
        "POST",
        { ...rename, participantId: bobId },
      ],
    ]);
    const patch = { description: "Updated", expectedRevision: 3 };
    expect(
      (await adminProfileRoute.PATCH(input(patch), routeParams)).status,
    ).toBe(403);
    expect(calls).toEqual([]);
    await selfProfileRoute.PATCH(input(patch), routeParams);
    discovery.mockResolvedValue({
      ok: true,
      status: 200,
      data: { workspaces: [{ ...team, role: "owner" }] },
    });
    await adminProfileRoute.PATCH(input(patch), routeParams);
    expect(calls).toEqual([
      ["/v1/participants/profile", "POST", patch],
      [
        "/v1/participants/admin-profile",
        "POST",
        { ...patch, participantId: bobId },
      ],
    ]);
  } finally {
    globalThis.fetch = original;
    auth.mockRestore();
    discovery.mockRestore();
  }
});

test("plain DM setup calls preserve a pending keyed question idempotency key across ambiguous retries", () => {
  const tracker = createWorkspaceWriteState();
  const payload = {
    conversationId: "01950000-0000-7000-8000-000000000010",
    recipientParticipantId: "01950000-0000-7000-8000-000000000011",
    question: "How is rotation configured?",
    purpose: "Release check",
  };
  expect(
    tracker.begin(
      "/api/workspaces/acme/direct-messages",
      { participantIds: [payload.recipientParticipantId] },
      "plain",
    ),
  ).toBeNull();
  tracker.finish("plain", 200, true);

  const first = tracker.begin(
    "/api/workspaces/acme/knowledge",
    payload,
    "key",
    "key-first",
  );
  expect(first?.key).toBe("key-first");
  tracker.finish("key", 502, false);
  expect(tracker.current()?.key).toBe("key-first");

  expect(
    tracker.begin(
      "/api/workspaces/acme/direct-messages",
      { participantIds: [payload.recipientParticipantId] },
      "plain",
    ),
  ).toBeNull();
  tracker.finish("plain", 200, true);
  expect(tracker.current()?.key).toBe("key-first");

  const retry = tracker.begin(
    "/api/workspaces/acme/knowledge",
    payload,
    "key",
    "key-second",
  );
  expect(retry?.key).toBe("key-first");
  tracker.finish("key", 201, true);
  expect(tracker.current()).toBeNull();
});

test("workspace read state clears cached data across path -> null -> path reopen", () => {
  const mePath = "/api/workspaces/acme/participants/me";
  const loaded: WorkspaceReadState<{ revision: number }> = {
    activePath: mePath,
    result: { path: mePath, data: { revision: 1 }, error: "", status: 200 },
  };
  expect(syncWorkspaceReadPath(loaded, mePath)).toBe(loaded);
  const closed = syncWorkspaceReadPath(loaded, null);
  expect(closed).toEqual({ activePath: null, result: null });
  const reopened = syncWorkspaceReadPath(closed, mePath);
  expect(reopened).toEqual({ activePath: mePath, result: null });
});

test("first auto-selected list row stays pinned when a newer row prepends on realtime refresh", () => {
  let selected: string | null = null;
  expect(pinFirstSelection(selected, undefined)).toBeNull();
  selected = pinFirstSelection(selected, "req-1");
  expect(selected).toBe("req-1");
  expect(pinFirstSelection(selected, "req-0")).toBe("req-1");
  selected = null;
  expect(pinFirstSelection(selected, "req-9")).toBe("req-9");
});

test("untouched memory draft sources stay synced when hidden sources become visible or change", () => {
  const srcA: MemorySourceViewDto = {
    index: 0,
    kind: "url",
    url: "https://example.com/a",
    redacted: false,
    verified: false,
  };
  const srcE: MemorySourceViewDto = {
    index: 1,
    kind: "url",
    url: "https://example.com/e",
    redacted: false,
    verified: false,
  };
  const hiddenSource: MemorySourceViewDto = {
    index: 1,
    redacted: true,
    reason: "access_lost",
  };
  const srcC: m5.MemoryEditDraft["sources"][number] = {
    kind: "url",
    url: "https://example.com/c",
  };
  const initialDraft: m5.MemoryEditDraft = {
    action: "update",
    expectedVersion: 1,
    idempotencyKey: "k-sync-1",
    title: "Policy",
    summary: null,
    body: "Body",
    tags: [],
    knowledgeDomains: [],
    sources: m5.extractVisibleMemorySources([srcA, hiddenSource]),
    sourcesEdited: false,
  };
  expect(initialDraft.sources).toEqual([]);
  const synced = m5.syncUntouchedMemorySources(initialDraft, [srcA, srcE]);
  expect(synced.sources).toEqual([
    { kind: "url", url: "https://example.com/a" },
    { kind: "url", url: "https://example.com/e" },
  ]);
  const afterUserAdd: m5.MemoryEditDraft = {
    ...synced,
    sources: [...synced.sources, srcC],
    sourcesEdited: true,
  };
  expect(m5.buildMemoryEditBody(afterUserAdd, [srcA, srcE]).sources).toEqual([
    { kind: "url", url: "https://example.com/a" },
    { kind: "url", url: "https://example.com/e" },
    srcC,
  ]);
  expect(m5.syncUntouchedMemorySources(afterUserAdd, [srcA])).toBe(
    afterUserAdd,
  );
});

test("transient memory reload failure preserves edited draft sources until hidden sources are observed", () => {
  const srcA: MemorySourceViewDto = {
    index: 0,
    kind: "url",
    url: "https://example.com/a",
    redacted: false,
    verified: false,
  };
  const srcB: MemorySourceViewDto = {
    index: 1,
    kind: "url",
    url: "https://example.com/b",
    redacted: false,
    verified: false,
  };
  const hiddenSource: MemorySourceViewDto = {
    index: 1,
    redacted: true,
    reason: "access_lost",
  };
  const editedDraft: m5.MemoryEditDraft = {
    action: "update",
    expectedVersion: 1,
    idempotencyKey: "k-unavail-1",
    title: "Policy",
    summary: null,
    body: "Body",
    tags: [],
    knowledgeDomains: [],
    sources: [{ kind: "url", url: "https://example.com/a" }],
    sourcesEdited: true,
  };
  const duringOutage = m5.reconcileMemoryDraftSources(
    editedDraft,
    [srcA, srcB],
    true,
  );
  expect(duringOutage).toBe(editedDraft);
  expect(duringOutage.sourcesEdited).toBe(true);
  expect(duringOutage.sources).toEqual([
    { kind: "url", url: "https://example.com/a" },
  ]);
  const afterRecovery = m5.reconcileMemoryDraftSources(
    duringOutage,
    [srcA, srcB],
    false,
  );
  expect(afterRecovery.sourcesEdited).toBe(true);
  expect(m5.buildMemoryEditBody(afterRecovery, [srcA, srcB]).sources).toEqual([
    { kind: "url", url: "https://example.com/a" },
  ]);
  const afterHidden = m5.reconcileMemoryDraftSources(
    afterRecovery,
    [srcA, hiddenSource],
    false,
  );
  expect(afterHidden.sourcesEdited).toBe(false);
  expect(afterHidden.sources).toEqual([]);
});

test("ambiguous memory write retains its original key and expected version across realtime rebase", () => {
  const firstCandidate: m5.MemoryActionBody = {
    action: "update",
    expectedVersion: 1,
    idempotencyKey: "k-ambiguous-1",
    title: "Updated policy",
    summary: null,
    body: "Use UTC everywhere",
    tags: ["ops"],
    knowledgeDomains: ["release"],
  };
  const pending = m5.resolveMemorySubmission(null, firstCandidate);
  expect(pending.idempotencyKey).toBe("k-ambiguous-1");
  expect(pending.fields.expectedVersion).toBe(1);

  const rebasedSameIntent: m5.MemoryActionBody = {
    ...firstCandidate,
    expectedVersion: 2,
    idempotencyKey: "k-ambiguous-2",
  };
  const retried = m5.resolveMemorySubmission(pending, rebasedSameIntent);
  expect(retried).toBe(pending);
  expect(retried.idempotencyKey).toBe("k-ambiguous-1");
  expect(retried.fields.expectedVersion).toBe(1);

  const editedIntent: m5.MemoryActionBody = {
    ...rebasedSameIntent,
    title: "Different policy",
    idempotencyKey: "k-ambiguous-3",
  };
  const fresh = m5.resolveMemorySubmission(pending, editedIntent);
  expect(fresh.idempotencyKey).toBe("k-ambiguous-3");
  expect(fresh.fields.expectedVersion).toBe(2);
});

test("stored https source URL views tolerate U+FEFF while inputs keep strict whitespace rejection", () => {
  const detail = m5.parseGetMemoryResponse({
    record: memory,
    latestSources: [
      {
        index: 0,
        kind: "url",
        redacted: false,
        verified: false,
        url: "https://example.com/\uFEFFdoc",
      },
    ],
    openConflict: null,
  });
  expect(detail?.latestSources).toHaveLength(1);
  expect(
    m5.parseMemoryActionBody({
      action: "update",
      expectedVersion: 1,
      idempotencyKey: "k-feff-1",
      title: "Policy",
      summary: null,
      body: "Body",
      tags: [],
      knowledgeDomains: [],
      sources: [{ kind: "url", url: "https://example.com/\uFEFFdoc" }],
    }),
  ).toBeUndefined();
});

test("feed history sync superseding loadOlder clears loading on both success and failure", async () => {
  type Row = { readonly id: string; readonly seq: number };
  const conv = "conv-loading";
  const page2Gate = Promise.withResolvers<FetchFeedHistoryPageResult<Row>>();
  let syncShouldFail = false;
  let calls = 0;
  const controller = createFeedHistoryController<Row>({
    initialConversationId: conv,
    fetchPage: async (_conv, before, _signal) => {
      calls += 1;
      if (calls === 1) {
        return {
          ok: true,
          messages: [{ id: "m1", seq: 70 }],
          nextBeforeSequence: "70",
        };
      }
      if (before === "70") return page2Gate.promise;
      if (syncShouldFail) return { ok: false, error: "Transient error" };
      return {
        ok: true,
        messages: [{ id: "m1", seq: 70 }],
        nextBeforeSequence: "70",
      };
    },
    getKey: (row) => row.id,
  });

  await controller.loadOlder(conv, "71");
  expect(controller.getState().loading).toBe(false);
  expect(controller.getState().history.pagesLoaded).toBe(1);

  const olderPromise = controller.loadOlder(conv, "71");
  expect(controller.getState().loading).toBe(true);

  await controller.sync(conv, "72");
  expect(controller.getState().loading).toBe(false);

  page2Gate.resolve({ ok: false, error: "Aborted" });
  await olderPromise;
  expect(controller.getState().loading).toBe(false);

  const page2Gate2 = Promise.withResolvers<FetchFeedHistoryPageResult<Row>>();
  syncShouldFail = true;
  const controller2 = createFeedHistoryController<Row>({
    initialConversationId: conv,
    fetchPage: async (_conv, before) => {
      if (before === "71") {
        return {
          ok: true,
          messages: [{ id: "m1", seq: 70 }],
          nextBeforeSequence: "70",
        };
      }
      if (before === "70") return page2Gate2.promise;
      return { ok: false, error: "Sync failed" };
    },
    getKey: (row) => row.id,
  });
  await controller2.loadOlder(conv, "71");
  const older2 = controller2.loadOlder(conv, "71");
  expect(controller2.getState().loading).toBe(true);
  await controller2.sync(conv, "72");
  expect(controller2.getState().loading).toBe(false);
  expect(controller2.getState().error).toBe("Sync failed");
  page2Gate2.resolve({ ok: false, error: "Aborted" });
  await older2;
  expect(controller2.getState().loading).toBe(false);
});

test("feed history closes gap races when head advances during loadOlder, loadOlder cancels sync, or sync fails before loadOlder", async () => {
  type Row = { readonly id: string; readonly seq: number };
  const conv = "conv-races";
  const allRows: readonly Row[] = Array.from({ length: 121 }, (_, idx) => ({
    id: `m-${idx + 1}`,
    seq: idx + 1,
  }));
  const servePage = (
    beforeSequence: string,
  ): FetchFeedHistoryPageResult<Row> => {
    const bound = Number(beforeSequence);
    const matching = allRows.filter((row) => row.seq < bound).slice(-50);
    const oldest = matching[0];
    return {
      ok: true,
      messages: matching,
      nextBeforeSequence: oldest && oldest.seq > 1 ? String(oldest.seq) : null,
    };
  };

  const page1Gate = Promise.withResolvers<FetchFeedHistoryPageResult<Row>>();
  const ctrlA = createFeedHistoryController<Row>({
    initialConversationId: conv,
    fetchPage: async (_conv, before) =>
      before === "71" ? page1Gate.promise : servePage(before),
    getKey: (row) => row.id,
  });
  const firstLoadA = ctrlA.loadOlder(conv, "71");
  await ctrlA.sync(conv, "72");
  page1Gate.resolve(servePage("71"));
  await firstLoadA;
  expect(needsFeedHistorySync(ctrlA.getState().history, conv, "72")).toBe(true);
  await ctrlA.sync(conv, "72");
  expect(needsFeedHistorySync(ctrlA.getState().history, conv, "72")).toBe(
    false,
  );
  expect(ctrlA.getState().history.items.some((r) => r.seq === 71)).toBe(true);

  const syncGateB = Promise.withResolvers<FetchFeedHistoryPageResult<Row>>();
  let syncBlocked = true;
  const ctrlB = createFeedHistoryController<Row>({
    initialConversationId: conv,
    fetchPage: async (_conv, before) => {
      if (before === "72" && syncBlocked) {
        syncBlocked = false;
        return syncGateB.promise;
      }
      return servePage(before);
    },
    getKey: (row) => row.id,
  });
  await ctrlB.loadOlder(conv, "71");
  const pendingSyncB = ctrlB.sync(conv, "72");
  await ctrlB.loadOlder(conv, "72");
  syncGateB.resolve({ ok: false, error: "Aborted" });
  await pendingSyncB;
  expect(ctrlB.getState().history.items.some((r) => r.seq === 71)).toBe(true);
  expect(ctrlB.getState().history.pagesLoaded).toBe(2);
  expect(ctrlB.getState().history.anchorHeadCursor).toBe("72");

  let failSyncOnce = true;
  const ctrlC = createFeedHistoryController<Row>({
    initialConversationId: conv,
    fetchPage: async (_conv, before) => {
      if (before === "72" && failSyncOnce) {
        failSyncOnce = false;
        return { ok: false, error: "Temporary 503" };
      }
      return servePage(before);
    },
    getKey: (row) => row.id,
  });
  await ctrlC.loadOlder(conv, "71");
  await ctrlC.sync(conv, "72");
  expect(ctrlC.getState().error).toBe("Temporary 503");
  expect(needsFeedHistorySync(ctrlC.getState().history, conv, "72")).toBe(true);
  await ctrlC.loadOlder(conv, "72");
  expect(ctrlC.getState().error).toBe("");
  expect(ctrlC.getState().history.anchorHeadCursor).toBe("72");
  expect(ctrlC.getState().history.items.some((r) => r.seq === 71)).toBe(true);
});

test("workspace read controller keeps the active detail when an earlier mutation callback triggers reload after switching rows", async () => {
  const fetched: string[] = [];
  const controller = createWorkspaceReadController<string>({
    initialPath: "/api/workspaces/acme/knowledge/q1",
    read: async (path) => {
      fetched.push(path);
      return { ok: true, data: `detail:${path}` };
    },
  });

  await controller.load();
  expect(controller.getState().result?.data).toBe(
    "detail:/api/workspaces/acme/knowledge/q1",
  );
  const capturedReloadFromQ1 = controller.load;

  controller.setPath("/api/workspaces/acme/knowledge/q2");
  expect(controller.getState().result).toBeNull();
  await controller.load();
  expect(controller.getState().result?.data).toBe(
    "detail:/api/workspaces/acme/knowledge/q2",
  );

  await capturedReloadFromQ1();
  expect(controller.getState().activePath).toBe(
    "/api/workspaces/acme/knowledge/q2",
  );
  expect(controller.getState().result?.data).toBe(
    "detail:/api/workspaces/acme/knowledge/q2",
  );
  expect(fetched).toEqual([
    "/api/workspaces/acme/knowledge/q1",
    "/api/workspaces/acme/knowledge/q2",
    "/api/workspaces/acme/knowledge/q2",
  ]);
});

test("thread drawer preserves pending load-more target across back-to-back refresh ticks until replies load", () => {
  let pendingTarget = 0;
  const target1 = computeThreadRefreshTarget({
    loadedCount: 100,
    wasLoadingMore: true,
    pendingLoadMoreTarget: pendingTarget,
  });
  expect(target1).toBe(200);
  pendingTarget = target1;

  const target2 = computeThreadRefreshTarget({
    loadedCount: 100,
    wasLoadingMore: false,
    pendingLoadMoreTarget: pendingTarget,
  });
  expect(target2).toBe(200);

  expect(
    resolvePendingLoadMoreTarget({
      currentTarget: pendingTarget,
      mergedCount: 100,
      hasMore: true,
      pageError: "Transient 503",
    }),
  ).toBe(200);

  expect(
    resolvePendingLoadMoreTarget({
      currentTarget: pendingTarget,
      mergedCount: 101,
      hasMore: false,
      pageError: null,
    }),
  ).toBe(0);
});
