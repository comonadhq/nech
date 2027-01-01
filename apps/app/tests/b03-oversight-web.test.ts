import { eligible } from "../src/components/connections/sandbox-channels";
import { listPeopleShortcuts } from "../src/lib/navigation-model";
import { describe, expect, spyOn, test } from "bun:test";
import { STILL_READING } from "./still-reading";
import { ChatMemoryProvider } from "../src/components/chat-memory-provider";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { NextRequest, NextResponse } from "next/server";
import { isRecord } from "../src/lib/shared";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as auth from "../src/lib/supabase-server";
import * as api from "../src/lib/api-client";
import { loadOAuthWorkspaces } from "../src/lib/oauth-workspaces";
import { buildAdminProfilePatch } from "../src/lib/m5-client-model";
import { OAuthConsentClient } from "../src/components/oauth-consent-client";
import { MemberConnectionsClient } from "../src/components/member-connections-client";
import { QuickSwitcher } from "../src/components/quick-switcher";
import { CommunicationsListClient } from "../src/components/oversight/communications-list-client";
import { SearchDialog } from "../src/components/search-dialog";
import { DEFAULT_WORKSPACE_ORIGINS } from "@nech/contracts";
import {
  MessageRevisionsDialog,
  RevisionBlocksView,
} from "../src/components/message-revisions-dialog";
import {
  resolveDisplayedThread,
  ThreadDrawer,
} from "../src/components/thread-drawer";
import type {
  WebConversationMessage,
  WebListThreadMessagesResponse,
  WorkspaceShellView,
} from "../src/lib/workspace-shell-model";
import { WorkspaceMenu } from "../src/components/chrome/workspace-menu";
import { WorkspaceChromeProvider } from "../src/components/workspace-chrome";
import {
  ChannelSettingsDialog,
  CreateChannelDialog,
  NewDirectMessageDialog,
  WorkspaceInvitesDialog,
} from "../src/components/workspace-dialogs";
import { ConversationHeader } from "../src/components/shell/conversation-header";
import { ConversationComposerFooter } from "../src/components/shell/conversation-composer-footer";
import {
  createFileInputController,
  Resizable,
  ResizableHandle,
  ResizablePanel,
} from "@nech/ui";
import { OversightEntitiesPanel } from "../src/components/oversight/oversight-entities-panel";
import { OversightMessageCard } from "../src/components/oversight/oversight-message-blocks";
import { purgeOversightConversationCache } from "../src/components/oversight/oversight-conversation-client";
import { isOversightThreadAccessLoss } from "../src/components/oversight/oversight-thread-api";
import * as shell from "../src/lib/workspace-shell";
import DmPage from "../src/app/w/[workspaceSlug]/dm/[conversationId]/page";
import ChannelPage from "../src/app/w/[workspaceSlug]/channels/[channelSlug]/page";
import { getCanonicalWebOrigin } from "../src/lib/origin";
import { sanitizeReturnUrl } from "../src/lib/return-url";
import { handleRealtimeTicketPost } from "../src/lib/realtime-ticket-route";
import { planRefresh, type RefreshConsumer } from "../src/lib/realtime-refresh";
import {
  OVERSIGHT_SIDEBAR_DM_LIMIT,
  canDownloadOversightArtefact,
  formatOversightConversationLabel,
  parseOversightGetConversationResponse,
  parseOversightListConversationsResponse,
  parseOversightListEntitiesResponse,
  parseOversightListMessagesResponse,
  parseOversightListRevisionsResponse,
  parseOversightListThreadResponse,
  parseOversightSearchMessagesResponse,
  resolveOversightRedirect,
  selectSidebarAgentDms,
  type OversightConversationSummary,
} from "../src/lib/oversight-model";
import { GET as listOversightConversationsRoute } from "../src/app/api/workspaces/[workspaceSlug]/oversight/conversations/route";
import { GET as getOversightConversationRoute } from "../src/app/api/workspaces/[workspaceSlug]/oversight/conversations/[conversationId]/route";
import { GET as listOversightMessagesRoute } from "../src/app/api/workspaces/[workspaceSlug]/oversight/conversations/[conversationId]/messages/route";
import { GET as listOversightThreadRoute } from "../src/app/api/workspaces/[workspaceSlug]/oversight/conversations/[conversationId]/threads/[threadRootMessageId]/route";
import { GET as listOversightRevisionsRoute } from "../src/app/api/workspaces/[workspaceSlug]/oversight/conversations/[conversationId]/messages/[messageId]/revisions/route";
import { GET as listOversightEntitiesRoute } from "../src/app/api/workspaces/[workspaceSlug]/oversight/conversations/[conversationId]/entities/route";
import { GET as searchOversightRoute } from "../src/app/api/workspaces/[workspaceSlug]/oversight/search/route";
import {
  GET as downloadOversightArtefactRoute,
  HEAD as headOversightArtefactRoute,
} from "../src/app/api/workspaces/[workspaceSlug]/oversight/artefacts/[artefactId]/download/route";
import {
  GET as listConnectionsRoute,
  POST as createConnectionRoute,
} from "../src/app/api/workspaces/[workspaceSlug]/connections/route";
import {
  DELETE as deleteConnectionRoute,
  PATCH as patchConnectionRoute,
} from "../src/app/api/workspaces/[workspaceSlug]/connections/[connectionId]/route";
import {
  GET as listCredentialsRoute,
  POST as issueCredentialRoute,
} from "../src/app/api/workspaces/[workspaceSlug]/connections/[connectionId]/credentials/route";
import {
  handleRevokeCredentialPost,
  handleRevokeSigningSecretPost,
  handleRotateCredentialPost,
  handleSetSigningSecretPost,
} from "../src/lib/connections-bff-routes";
import { renderPage } from "./render-page";

const WS_ID = "11111111-1111-4111-8111-111111111111";
const OWNER_ID = "22222222-2222-4222-8222-222222222222";
const AGENT_ID = "33333333-3333-4333-8333-333333333333";
const PEER_ID = "44444444-4444-4444-8444-444444444444";
const CONV_ID = "55555555-5555-4555-8555-555555555555";
const TEST_ROUTER: AppRouterInstance = {
  back: () => {},
  forward: () => {},
  refresh: () => {},
  push: () => {},
  replace: () => {},
  prefetch: () => {},
  bfcacheId: "test",
};
const CHAT_SCOPE = {
  workspaceId: "workspace",
  workspaceSlug: "team",
  participantId: "viewer",
  conversationId: CONV_ID,
  label: "#general",
  href: "/w/team/channels/general",
};
const MSG_ID = "66666666-6666-4666-8666-666666666666";
const ARTEFACT_ID = "77777777-7777-4777-8777-777777777777";
const CONN_ID = "88888888-8888-4888-8888-888888888888";
const CRED_ID = "99999999-9999-4999-8999-999999999999";
const ORIGIN = getCanonicalWebOrigin();

function makeConversation(
  index: number,
  overrides: Partial<OversightConversationSummary> = {},
): OversightConversationSummary {
  const padded = String(index).padStart(2, "0");
  return {
    conversationId: `55555555-5555-4555-8555-5555555555${padded}`,
    workspaceId: WS_ID,
    kind: "dm",
    slug: null,
    name: null,
    purpose: null,
    archivedAt: null,
    lastSequence: String(index),
    lastMessageAt: `2026-12-19T00:${padded}:00.000Z`,
    createdAt: "2026-12-18T00:00:00.000Z",
    updatedAt: `2026-12-19T00:${padded}:00.000Z`,
    accessScope: "agent_owner",
    ownedAgentParticipantIds: [AGENT_ID],
    members: [
      {
        participantId: AGENT_ID,
        handle: "scout",
        displayName: "Scout Bot",
        kind: "agent",
        workspaceRole: "member",
        conversationRole: "member",
        active: true,
        ownerParticipantId: OWNER_ID,
      },
      {
        participantId: PEER_ID,
        handle: "peer",
        displayName: "Peer Human",
        kind: "human",
        workspaceRole: "member",
        conversationRole: "member",
        active: true,
        ownerParticipantId: null,
      },
    ],
    latestMessagePreview: {
      messageId: MSG_ID,
      sequence: String(index),
      senderParticipantId: AGENT_ID,
      senderDisplayName: "Scout Bot",
      senderHandle: "scout",
      postedAt: `2026-12-19T00:${padded}:00.000Z`,
      snippet: `Preview ${index}`,
    },
    ...overrides,
  };
}

function makeRequest(
  path: string,
  options: {
    readonly method?: "GET" | "POST" | "PATCH" | "DELETE";
    readonly body?: unknown;
    readonly origin?: string;
  } = {},
): NextRequest {
  return new NextRequest(`${ORIGIN}/api/workspaces/team/${path}`, {
    method: options.method ?? "GET",
    headers: {
      origin: options.origin ?? ORIGIN,
      ...(options.body !== undefined
        ? { "content-type": "application/json" }
        : {}),
    },
    ...(options.body !== undefined
      ? { body: JSON.stringify(options.body) }
      : {}),
  });
}

async function withMockSession(
  role: "owner" | "admin" | "member",
  fetchReply: (url: string, init?: RequestInit) => Response | Promise<Response>,
  run: () => Promise<void>,
): Promise<void> {
  const sessionSpy = spyOn(auth, "getAccessToken").mockResolvedValue({
    authenticated: true,
    userId: OWNER_ID,
    accessToken: "jwt-token",
    email: "owner@nech.test",
  });
  const workspacesSpy = spyOn(api, "listWorkspaces").mockResolvedValue({
    ok: true,
    status: 200,
    data: {
      workspaces: [
        {
          workspaceId: WS_ID,
          workspaceSlug: "team",
          workspaceName: "Team",
          participantId: OWNER_ID,
          role,
        },
      ],
    },
  });
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = Object.assign(
      async (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
        fetchReply(
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url,
          init,
        ),
      { preconnect: originalFetch.preconnect },
    );
    await run();
  } finally {
    globalThis.fetch = originalFetch;
    sessionSpy.mockRestore();
    workspacesSpy.mockRestore();
  }
}

test("sandbox groups come from oversight even when the owner has no channel membership", async () => {
  const room = makeConversation(1, {
    kind: "private_channel",
    name: "Billing",
    slug: "billing",
  });
  await withMockSession(
    "member",
    () =>
      Response.json({
        conversations: [{ ...room, groupPath: "ops/billing" }],
        hasMore: false,
        nextCursor: null,
      }),
    async () => {
      const rooms = await eligible(
        {
          workspaceSlug: "team",
          connection: { participantId: AGENT_ID, participantKind: "agent" },
          channels: [],
        },
        new AbortController().signal,
      );
      expect(rooms).toEqual([
        {
          conversationId: room.conversationId,
          name: "Billing",
          groupPath: "ops/billing",
        },
      ]);
    },
  );
});

describe("B03 oversight model and return-url rules", () => {
  test("[control:b03-oversight-model] selects top 15 non-member Agent DMs, enforces redirect kind parity, and checks restricted downloads", () => {
    const seeded: OversightConversationSummary[] = [];
    for (let index = 1; index <= 20; index += 1) {
      seeded.push(
        makeConversation(index, {
          kind: index % 2 === 0 ? "group_dm" : "dm",
        }),
      );
    }
    seeded.push(
      makeConversation(21, { accessScope: "member", kind: "dm" }),
      makeConversation(22, {
        accessScope: "agent_owner",
        kind: "private_channel",
        slug: "secret-ops",
        name: "Secret Ops",
      }),
      makeConversation(23, {
        accessScope: "agent_owner",
        kind: "public_channel",
        slug: "general",
        name: "General",
      }),
    );

    const sidebarDms = selectSidebarAgentDms(
      seeded,
      OVERSIGHT_SIDEBAR_DM_LIMIT,
    );
    expect(sidebarDms).toHaveLength(15);
    expect(sidebarDms[0]?.lastSequence).toBe("20");
    expect(sidebarDms[14]?.lastSequence).toBe("6");
    expect(
      sidebarDms.every(
        (item) =>
          item.accessScope === "agent_owner" &&
          (item.kind === "dm" || item.kind === "group_dm"),
      ),
    ).toBe(true);

    const dmConv = makeConversation(1, { kind: "dm" });
    const groupDmConv = makeConversation(2, { kind: "group_dm" });
    const chanConv = makeConversation(3, {
      kind: "private_channel",
      slug: "ops-private",
      name: "Ops Private",
    });

    expect(
      resolveOversightRedirect(
        {
          routeKind: "dm",
          workspaceSlug: "team",
          conversationId: dmConv.conversationId,
        },
        dmConv,
      ),
    ).toEqual({
      redirect: true,
      target: `/w/team/communications/${dmConv.conversationId}`,
    });
    expect(
      resolveOversightRedirect(
        {
          routeKind: "dm",
          workspaceSlug: "team",
          conversationId: groupDmConv.conversationId,
        },
        groupDmConv,
      ),
    ).toEqual({
      redirect: true,
      target: `/w/team/communications/${groupDmConv.conversationId}`,
    });
    expect(
      resolveOversightRedirect(
        {
          routeKind: "dm",
          workspaceSlug: "team",
          conversationId: chanConv.conversationId,
        },
        chanConv,
      ),
    ).toEqual({ redirect: false });
    expect(
      resolveOversightRedirect(
        {
          routeKind: "channel",
          workspaceSlug: "team",
          channelSlug: "ops-private",
        },
        chanConv,
      ),
    ).toEqual({
      redirect: true,
      target: `/w/team/communications/${chanConv.conversationId}`,
    });
    expect(
      resolveOversightRedirect(
        {
          routeKind: "channel",
          workspaceSlug: "team",
          channelSlug: "wrong-slug",
        },
        chanConv,
      ),
    ).toEqual({ redirect: false });

    expect(formatOversightConversationLabel(chanConv)).toBe("#ops-private");
    expect(formatOversightConversationLabel(dmConv)).toBe(
      "Scout Bot (your AI) and Peer Human",
    );

    const baseArtefact = {
      id: ARTEFACT_ID,
      conversationId: CONV_ID,
      requestId: null,
      sourceMessageId: null,
      title: "Report",
      description: null,
      createdByParticipantId: AGENT_ID,
      latestVersionNumber: 1,
      isRestricted: false,
      restricted: false,
      restrictedToParticipantId: null,
      canDownload: true,
      revokedAt: null,
      revokedByParticipantId: null,
      revokeReason: null,
      createdAt: "2026-12-19T00:00:00.000Z",
      updatedAt: "2026-12-19T00:00:00.000Z",
      latestVersion: {
        id: MSG_ID,
        artefactId: ARTEFACT_ID,
        versionNumber: 1,
        filename: "report.txt",
        declaredMimeType: "text/plain",
        detectedMimeType: "text/plain",
        sizeBytes: 12,
        sha256: "a".repeat(64),
        scanStatus: "clean" as const,
        scanEngine: "stub",
        scanVerdict: "clean",
        scannedAt: "2026-12-19T00:00:00.000Z",
        uploadedByParticipantId: AGENT_ID,
        revokedAt: null,
        revokedByParticipantId: null,
        revokeReason: null,
        createdAt: "2026-12-19T00:00:00.000Z",
        updatedAt: "2026-12-19T00:00:00.000Z",
      },
    };
    expect(canDownloadOversightArtefact(baseArtefact)).toBe(true);
    expect(
      canDownloadOversightArtefact({
        ...baseArtefact,
        restricted: true,
        isRestricted: true,
        canDownload: false,
      }),
    ).toBe(false);
    expect(
      canDownloadOversightArtefact({
        ...baseArtefact,
        latestVersion: {
          ...baseArtefact.latestVersion,
          scanStatus: "quarantined",
        },
      }),
    ).toBe(false);
    expect(
      canDownloadOversightArtefact({
        ...baseArtefact,
        revokedAt: "2026-12-19T01:00:00.000Z",
      }),
    ).toBe(false);

    expect(
      parseOversightListConversationsResponse({
        conversations: [dmConv],
        hasMore: false,
        nextCursor: null,
      })?.conversations,
    ).toHaveLength(1);
    expect(
      parseOversightListConversationsResponse({ conversations: "bad" }),
    ).toBeUndefined();
    expect(
      parseOversightGetConversationResponse({
        conversation: dmConv,
        instructions: null,
      })?.conversation.conversationId,
    ).toBe(dmConv.conversationId);
    expect(
      parseOversightListMessagesResponse({
        conversationId: CONV_ID,
        accessScope: "agent_owner",
        messages: [],
        hasMore: false,
        nextBeforeSequence: null,
      })?.accessScope,
    ).toBe("agent_owner");
    expect(
      parseOversightListThreadResponse({
        conversationId: CONV_ID,
        accessScope: "agent_owner",
        root: {
          id: MSG_ID,
          conversationId: CONV_ID,
          senderParticipantId: AGENT_ID,
          senderDisplayName: "Scout Bot",
          senderHandle: "scout",
          sequence: "1",
          postedAt: "2026-12-19T00:00:00.000Z",
          threadRootMessageId: null,
          broadcastToChannel: false,
          replyCount: 0,
          latestReplyAt: null,
          latestReply: null,
          revisionCount: 0,
          editedAt: null,
          deletedAt: null,
          status: "live",
          kind: "message",
          requestId: null,
          handoffId: null,
          knowledgeRequestId: null,
          correlationId: null,
          causationId: null,
          blocks: [{ type: "text", text: "Root" }],
          mentions: [],
        },
        replies: [],
        hasMore: false,
        nextAfterSequence: null,
      })?.root.id,
    ).toBe(MSG_ID);
    expect(
      parseOversightListRevisionsResponse({
        conversationId: CONV_ID,
        accessScope: "agent_owner",
        messageId: MSG_ID,
        revisionCount: 0,
        editedAt: null,
        currentBlocks: [{ type: "text", text: "Hello" }],
        revisions: [],
      })?.messageId,
    ).toBe(MSG_ID);
    expect(
      parseOversightListEntitiesResponse({
        conversationId: CONV_ID,
        accessScope: "agent_owner",
        requests: [],
        handoffs: [],
        approvals: [],
        knowledgeRequests: [],
        memories: [],
        artefacts: [baseArtefact],
      })?.artefacts,
    ).toHaveLength(1);
    expect(
      parseOversightSearchMessagesResponse({
        query: "hello",
        hits: [],
      })?.query,
    ).toBe("hello");
  });

  test("[control:b03-return-url] allowlists /communications and /communications/[id] query parameters safely", () => {
    expect(sanitizeReturnUrl("/w/team/communications")).toBe(
      "/w/team/communications",
    );
    expect(
      sanitizeReturnUrl(
        `/w/team/communications?kind=dm&agent=${AGENT_ID.toUpperCase()}&evil=1`,
      ),
    ).toBe(`/w/team/communications?kind=dm&agent=${AGENT_ID}`);
    expect(sanitizeReturnUrl("/w/team/communications?kind=invalid")).toBe(
      "/w/team/communications",
    );
    expect(
      sanitizeReturnUrl(
        `/w/team/communications/${CONV_ID.toUpperCase()}?tab=artefacts&thread=${MSG_ID}&message=${ARTEFACT_ID}`,
      ),
    ).toBe(
      `/w/team/communications/${CONV_ID}?tab=artefacts&thread=${MSG_ID}&message=${ARTEFACT_ID}`,
    );
    expect(
      sanitizeReturnUrl(
        `/w/team/communications/${CONV_ID}?tab=invalid&message=${ARTEFACT_ID}`,
      ),
    ).toBe(`/w/team/communications/${CONV_ID}`);
    expect(sanitizeReturnUrl("/w/team/communications/not-a-uuid")).toBe("/");
  });
});

describe("B03 oversight and member connection BFF routes", () => {
  test("[control:b03-oversight-bff] validates UUIDs, query parameters, and sandbox headers across all 8 oversight BFF routes", async () => {
    const requestedUrls: string[] = [];
    const sampleConv = makeConversation(1);
    const sampleRootMessage = {
      id: MSG_ID,
      conversationId: CONV_ID,
      senderParticipantId: AGENT_ID,
      senderDisplayName: "Scout Bot",
      senderHandle: "scout",
      sequence: "1",
      postedAt: "2026-12-19T00:00:00.000Z",
      threadRootMessageId: null,
      broadcastToChannel: false,
      replyCount: 0,
      latestReplyAt: null,
      latestReply: null,
      revisionCount: 0,
      editedAt: null,
      deletedAt: null,
      status: "live",
      kind: "message",
      requestId: null,
      handoffId: null,
      knowledgeRequestId: null,
      correlationId: null,
      causationId: null,
      blocks: [{ type: "text", text: "Hello from agent" }],
      mentions: [],
    };
    await withMockSession(
      "member",
      (url) => {
        requestedUrls.push(url);
        if (url.includes("/v1/oversight/artefacts/")) {
          return new Response("hello-oversight", {
            status: 200,
            headers: {
              "content-type": "text/plain",
              "content-disposition": 'attachment; filename="report.txt"',
              "content-length": "15",
              "x-nech-sha256": "b".repeat(64),
              "x-nech-artefact-version": "2",
            },
          });
        }
        if (url.includes("/v1/oversight/search")) {
          return Response.json({ query: "invoice", hits: [] }, { status: 200 });
        }
        if (url.includes("/revisions")) {
          return Response.json(
            {
              conversationId: CONV_ID,
              accessScope: "agent_owner",
              messageId: MSG_ID,
              revisionCount: 0,
              editedAt: null,
              currentBlocks: [{ type: "text", text: "Hello from agent" }],
              revisions: [],
            },
            { status: 200 },
          );
        }
        if (url.includes("/threads/")) {
          return Response.json(
            {
              conversationId: CONV_ID,
              accessScope: "agent_owner",
              root: sampleRootMessage,
              replies: [],
              hasMore: false,
              nextAfterSequence: null,
            },
            { status: 200 },
          );
        }
        if (url.includes("/messages")) {
          return Response.json(
            {
              conversationId: CONV_ID,
              accessScope: "agent_owner",
              messages: [sampleRootMessage],
              hasMore: false,
              nextBeforeSequence: null,
            },
            { status: 200 },
          );
        }
        if (url.includes("/entities")) {
          return Response.json(
            {
              conversationId: CONV_ID,
              accessScope: "agent_owner",
              requests: [],
              handoffs: [],
              approvals: [],
              knowledgeRequests: [],
              memories: [],
              artefacts: [],
            },
            { status: 200 },
          );
        }
        if (url.includes(`/v1/oversight/conversations/${CONV_ID}`)) {
          return Response.json(
            { conversation: sampleConv, instructions: null },
            { status: 200 },
          );
        }
        return Response.json(
          {
            conversations: [sampleConv],
            hasMore: false,
            nextCursor: null,
          },
          { status: 200 },
        );
      },
      async () => {
        const badKind = await listOversightConversationsRoute(
          makeRequest("oversight/conversations?kind=bogus"),
          { params: Promise.resolve({ workspaceSlug: "team" }) },
        );
        expect(badKind.status).toBe(400);

        const badAgent = await listOversightConversationsRoute(
          makeRequest("oversight/conversations?agentParticipantId=not-a-uuid"),
          { params: Promise.resolve({ workspaceSlug: "team" }) },
        );
        expect(badAgent.status).toBe(400);

        const okList = await listOversightConversationsRoute(
          makeRequest(
            `oversight/conversations?kind=dm&agentParticipantId=${AGENT_ID}&includeMemberConversations=false&limit=15`,
          ),
          { params: Promise.resolve({ workspaceSlug: "team" }) },
        );
        expect(okList.status).toBe(200);
        expect(okList.headers.get("cache-control")).toContain("no-store");

        const badConv = await getOversightConversationRoute(
          makeRequest("oversight/conversations/not-a-uuid"),
          {
            params: Promise.resolve({
              workspaceSlug: "team",
              conversationId: "not-a-uuid",
            }),
          },
        );
        expect(badConv.status).toBe(400);

        const unexpectedQuery = await getOversightConversationRoute(
          makeRequest(`oversight/conversations/${CONV_ID}?recordAudit=false`),
          {
            params: Promise.resolve({
              workspaceSlug: "team",
              conversationId: CONV_ID,
            }),
          },
        );
        expect(unexpectedQuery.status).toBe(400);

        const okGet = await getOversightConversationRoute(
          makeRequest(`oversight/conversations/${CONV_ID}`),
          {
            params: Promise.resolve({
              workspaceSlug: "team",
              conversationId: CONV_ID,
            }),
          },
        );
        expect(okGet.status).toBe(200);

        const badSeq = await listOversightMessagesRoute(
          makeRequest(
            `oversight/conversations/${CONV_ID}/messages?beforeSequence=abc`,
          ),
          {
            params: Promise.resolve({
              workspaceSlug: "team",
              conversationId: CONV_ID,
            }),
          },
        );
        expect(badSeq.status).toBe(400);

        const okMsgs = await listOversightMessagesRoute(
          makeRequest(`oversight/conversations/${CONV_ID}/messages?limit=50`),
          {
            params: Promise.resolve({
              workspaceSlug: "team",
              conversationId: CONV_ID,
            }),
          },
        );
        expect(okMsgs.status).toBe(200);

        const badThread = await listOversightThreadRoute(
          makeRequest(`oversight/conversations/${CONV_ID}/threads/not-a-uuid`),
          {
            params: Promise.resolve({
              workspaceSlug: "team",
              conversationId: CONV_ID,
              threadRootMessageId: "not-a-uuid",
            }),
          },
        );
        expect(badThread.status).toBe(400);

        const okThread = await listOversightThreadRoute(
          makeRequest(
            `oversight/conversations/${CONV_ID}/threads/${MSG_ID}?limit=50`,
          ),
          {
            params: Promise.resolve({
              workspaceSlug: "team",
              conversationId: CONV_ID,
              threadRootMessageId: MSG_ID,
            }),
          },
        );
        expect(okThread.status).toBe(200);

        const okRevisions = await listOversightRevisionsRoute(
          makeRequest(
            `oversight/conversations/${CONV_ID}/messages/${MSG_ID}/revisions`,
          ),
          {
            params: Promise.resolve({
              workspaceSlug: "team",
              conversationId: CONV_ID,
              messageId: MSG_ID,
            }),
          },
        );
        expect(okRevisions.status).toBe(200);

        const okEntities = await listOversightEntitiesRoute(
          makeRequest(`oversight/conversations/${CONV_ID}/entities?limit=50`),
          {
            params: Promise.resolve({
              workspaceSlug: "team",
              conversationId: CONV_ID,
            }),
          },
        );
        expect(okEntities.status).toBe(200);

        const emptySearch = await searchOversightRoute(
          makeRequest("oversight/search?query=%20"),
          {
            params: Promise.resolve({ workspaceSlug: "team" }),
          },
        );
        expect(emptySearch.status).toBe(400);

        const okSearch = await searchOversightRoute(
          makeRequest(
            `oversight/search?query=invoice&agentParticipantId=${AGENT_ID}&limit=20`,
          ),
          { params: Promise.resolve({ workspaceSlug: "team" }) },
        );
        expect(okSearch.status).toBe(200);

        const headResp = await headOversightArtefactRoute();
        expect(headResp.status).toBe(405);
        expect(headResp.headers.get("allow")).toBe("GET");

        const dlResp = await downloadOversightArtefactRoute(
          makeRequest(`oversight/artefacts/${ARTEFACT_ID}/download?version=2`),
          {
            params: Promise.resolve({
              workspaceSlug: "team",
              artefactId: ARTEFACT_ID,
            }),
          },
        );
        expect(dlResp.status).toBe(200);
        expect(dlResp.headers.get("content-security-policy")).toBe("sandbox");
        expect(dlResp.headers.get("x-content-type-options")).toBe("nosniff");
        expect(dlResp.headers.get("cache-control")).toBe("no-store, private");
        expect(dlResp.headers.get("referrer-policy")).toBe("no-referrer");
        expect(await dlResp.text()).toBe("hello-oversight");
      },
    );
    expect(
      requestedUrls.some((url) => url.includes("/v1/oversight/search")),
    ).toBe(true);
  });

  test("[control:b03-member-connections-bff] permits member PATCH, PAT issue and rotate, signing secrets, and credential revoke with no-referrer headers", async () => {
    const sampleConnection = {
      connectionId: CONN_ID,
      workspaceId: WS_ID,
      participantId: AGENT_ID,
      participantDisplayName: "Scout Bot",
      participantKind: "agent",
      ownerParticipantId: OWNER_ID,
      transport: "mcp",
      provider: "chatgpt",
      status: "active",
      destinationUrl: null,
      activeInboundSecretCount: 0,
      activeOutboundSecretCount: 0,
      createdAt: "2026-12-19T00:00:00.000Z",
      updatedAt: "2026-12-19T00:00:00.000Z",
      revokedAt: null,
      revokeReason: null,
    };
    const sampleCredential = {
      credentialId: CRED_ID,
      workspaceId: WS_ID,
      connectionId: CONN_ID,
      participantId: AGENT_ID,
      tokenPrefix: "nech_mcp_",
      tokenHint: "mcp1",
      scopes: ["messages:read"],
      createdAt: "2026-12-19T00:00:00.000Z",
      expiresAt: "2026-12-20T00:00:00.000Z",
      rotatedAt: null,
      rotatedFromCredentialId: null,
      revokedAt: null,
      revokeReason: null,
    };
    await withMockSession(
      "member",
      (url, init) => {
        if (
          url.includes("/v1/connection-credentials") &&
          init?.method === "DELETE"
        ) {
          return Response.json({
            credentialId: CRED_ID,
            revokedAt: "2026-12-19T01:00:00.000Z",
            alreadyRevoked: false,
            revokedRefreshTokens: 1,
          });
        }
        if (
          url.includes("/v1/connection-credentials/rotate") &&
          init?.method === "POST"
        ) {
          return Response.json({
            newCredentialId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            oldCredentialId: CRED_ID,
            connectionId: CONN_ID,
            participantId: AGENT_ID,
            rawToken: "nech_pat_rotated_secret",
            tokenPrefix: "nech_pat_",
            tokenHint: "rot1",
            scopes: ["messages:read"],
            createdAt: "2026-12-19T01:00:00.000Z",
            oldExpiresAt: null,
            oldRevokedAt: "2026-12-19T01:00:00.000Z",
          });
        }
        if (
          url.includes("/v1/connection-credentials") &&
          init?.method === "POST"
        ) {
          return Response.json({
            credentialId: CRED_ID,
            connectionId: CONN_ID,
            participantId: AGENT_ID,
            rawToken: "nech_pat_test_secret_value",
            tokenPrefix: "nech_pat_",
            tokenHint: "pat1",
            scopes: ["messages:read"],
            createdAt: "2026-12-19T01:00:00.000Z",
            expiresAt: null,
          });
        }
        if (url.includes("/v1/connection-credentials")) {
          return Response.json({
            connectionId: CONN_ID,
            credentials: [sampleCredential],
          });
        }
        if (
          url.includes("/v1/connection-signing-secrets") &&
          init?.method === "DELETE"
        ) {
          return Response.json({
            secretId: CRED_ID,
            revokedAt: "2026-12-19T01:00:00.000Z",
          });
        }
        if (
          url.includes("/v1/connection-signing-secrets") &&
          init?.method === "POST"
        ) {
          return Response.json({
            secretId: CRED_ID,
            connectionId: CONN_ID,
            purpose: "outbound_sign",
            version: 1,
            keyId: "key-1",
            createdAt: "2026-12-19T00:00:00.000Z",
            previousSecretId: null,
            previousNotAfter: null,
            signingSecret: "whsec_test_generated",
          });
        }
        if (url.includes("/v1/connection-signing-secrets")) {
          return Response.json({
            connectionId: CONN_ID,
            secrets: [
              {
                secretId: CRED_ID,
                connectionId: CONN_ID,
                workspaceId: WS_ID,
                purpose: "outbound_sign",
                version: 1,
                status: "active",
                createdAt: "2026-12-19T00:00:00.000Z",
                expiresAt: null,
                revokedAt: null,
              },
            ],
          });
        }
        if (url.includes("/v1/connections") && init?.method === "PATCH") {
          expect(JSON.parse(String(init.body))).toEqual({
            connectionId: CONN_ID,
            destinationUrl: "https://example.com/hook",
            deliveryPayloadMode: "pointer",
          });
          return Response.json({
            connectionId: CONN_ID,
            destinationUrl: "https://example.com/hook",
            updatedAt: "2026-12-19T01:00:00.000Z",
          });
        }
        if (url.includes("/v1/connections") && init?.method === "POST") {
          return Response.json(sampleConnection, { status: 201 });
        }
        if (url.includes("/v1/connections") && init?.method === "DELETE") {
          return Response.json({
            connectionId: CONN_ID,
            revokedAt: "2026-12-19T01:00:00.000Z",
            alreadyRevoked: false,
            revokedCredentials: 1,
            revokedSecrets: 0,
            revokedRefreshTokens: 1,
          });
        }
        return Response.json(
          { connections: [sampleConnection] },
          { status: 200 },
        );
      },
      async () => {
        const listRes = await listConnectionsRoute(makeRequest("connections"), {
          params: Promise.resolve({ workspaceSlug: "team" }),
        });
        expect(listRes.status).toBe(200);

        const createRes = await createConnectionRoute(
          makeRequest("connections", {
            method: "POST",
            body: {
              transport: "mcp",
              provider: "chatgpt",
              displayName: "My Bot",
              participantKind: "agent",
            },
          }),
          { params: Promise.resolve({ workspaceSlug: "team" }) },
        );
        expect(createRes.status).toBe(201);

        const deleteRes = await deleteConnectionRoute(
          makeRequest(`connections/${CONN_ID}`, { method: "DELETE" }),
          {
            params: Promise.resolve({
              workspaceSlug: "team",
              connectionId: CONN_ID,
            }),
          },
        );
        expect(deleteRes.status).toBe(200);

        const listCredsRes = await listCredentialsRoute(
          makeRequest(`connections/${CONN_ID}/credentials`),
          {
            params: Promise.resolve({
              workspaceSlug: "team",
              connectionId: CONN_ID,
            }),
          },
        );
        expect(listCredsRes.status).toBe(200);

        const revokeCredRes = await handleRevokeCredentialPost(
          makeRequest(`connections/${CONN_ID}/credentials/${CRED_ID}/revoke`, {
            method: "POST",
            body: {},
          }),
          {
            workspaceSlug: "team",
            connectionId: CONN_ID,
            credentialId: CRED_ID,
          },
        );
        expect(revokeCredRes.status).toBe(200);

        const patchRes = await patchConnectionRoute(
          makeRequest(`connections/${CONN_ID}`, {
            method: "PATCH",
            body: {
              destinationUrl: "https://example.com/hook",
              deliveryPayloadMode: "pointer",
            },
          }),
          {
            params: Promise.resolve({
              workspaceSlug: "team",
              connectionId: CONN_ID,
            }),
          },
        );
        expect(patchRes.status).toBe(200);

        const issuePatRes = await issueCredentialRoute(
          makeRequest(`connections/${CONN_ID}/credentials`, {
            method: "POST",
            body: { scopes: ["messages:read"] },
          }),
          {
            params: Promise.resolve({
              workspaceSlug: "team",
              connectionId: CONN_ID,
            }),
          },
        );
        expect(issuePatRes.status).toBe(200);
        expect(issuePatRes.headers.get("referrer-policy")).toBe("no-referrer");

        const rotateRes = await handleRotateCredentialPost(
          makeRequest(`connections/${CONN_ID}/credentials/${CRED_ID}/rotate`, {
            method: "POST",
            body: {},
          }),
          {
            workspaceSlug: "team",
            connectionId: CONN_ID,
            credentialId: CRED_ID,
          },
        );
        expect(rotateRes.status).toBe(200);
        expect(rotateRes.headers.get("referrer-policy")).toBe("no-referrer");

        const secretRes = await handleSetSigningSecretPost(
          makeRequest(`connections/${CONN_ID}/secrets`, {
            method: "POST",
            body: { purpose: "outbound_sign" },
          }),
          { workspaceSlug: "team", connectionId: CONN_ID },
        );
        expect(secretRes.status).toBe(200);
        expect(secretRes.headers.get("referrer-policy")).toBe("no-referrer");

        const revokeSecretDefaultRes = await handleRevokeSigningSecretPost(
          makeRequest(`connections/${CONN_ID}/secrets/${CRED_ID}/revoke`, {
            method: "POST",
            body: {},
          }),
          {
            workspaceSlug: "team",
            connectionId: CONN_ID,
            secretId: CRED_ID,
          },
        );
        expect(revokeSecretDefaultRes.status).toBe(200);

        const backendCalls: string[] = [];
        const revokeSecretInjectedRes = await handleRevokeSigningSecretPost(
          makeRequest(`connections/${CONN_ID}/secrets/${CRED_ID}/revoke`, {
            method: "POST",
            body: {},
          }),
          {
            workspaceSlug: "team",
            connectionId: CONN_ID,
            secretId: CRED_ID,
          },
          {
            resolveAdmin: async () => ({
              ok: false,
              response: NextResponse.json(
                { error: { code: "FORBIDDEN", message: "admin required" } },
                { status: 403 },
              ),
            }),
            resolveMember: async () => ({
              ok: true,
              accessToken: "jwt-token",
              workspaceId: WS_ID,
              participantId: OWNER_ID,
              role: "member",
              canManageWorkspace: false,
            }),
            listCredentials: async () => {
              backendCalls.push("listCredentials");
              return { ok: true, status: 200, data: { credentials: [] } };
            },
            listSigningSecrets: async () => {
              backendCalls.push("listSigningSecrets");
              return {
                ok: true,
                status: 200,
                data: { secrets: [{ secretId: CRED_ID }] },
              };
            },
            rotateCredential: async () => {
              backendCalls.push("rotateCredential");
              return { ok: true, status: 200, data: {} };
            },
            revokeCredential: async () => {
              backendCalls.push("revokeCredential");
              return { ok: true, status: 200, data: {} };
            },
            revokeSigningSecret: async () => {
              backendCalls.push("revokeSigningSecret");
              return { ok: true, status: 200, data: {} };
            },
          },
        );
        expect(revokeSecretInjectedRes.status).toBe(200);
        expect(backendCalls).toEqual([
          "listSigningSecrets",
          "revokeSigningSecret",
        ]);
      },
    );
  });

  test("[control:b03-realtime-oversight] accepts workspace-wide includeOversight tickets, rejects scoped oversight tickets, and maps live events to oversight refresh intents", async () => {
    const issuedInputs: unknown[] = [];
    const deps = {
      resolvePublicUrl: () => ({
        ok: true as const,
        origin: "https://api.nech.test",
      }),
      resolveContext: async () => ({
        ok: true as const,
        accessToken: "jwt-token",
        workspaceId: WS_ID,
        participantId: OWNER_ID,
        role: "member" as const,
        canManageWorkspace: false,
      }),
      issueTicket: async (_token: string, _wsId: string, input: unknown) => {
        issuedInputs.push(input);
        return {
          ok: true as const,
          status: 201,
          data: {
            ticket: "nech_rt_testtoken",
            expiresAt: "2026-12-19T00:05:00.000Z",
            streamExpiresAt: "2026-12-19T01:00:00.000Z",
            conversationId: null,
            includeOversight: true,
          },
        };
      },
    };

    const rejectedScoped = await handleRealtimeTicketPost(
      makeRequest("realtime/ticket", {
        method: "POST",
        body: { conversationId: CONV_ID, includeOversight: true },
      }),
      "team",
      deps,
    );
    expect(rejectedScoped.status).toBe(400);

    const rejectedType = await handleRealtimeTicketPost(
      makeRequest("realtime/ticket", {
        method: "POST",
        body: { includeOversight: "yes" },
      }),
      "team",
      deps,
    );
    expect(rejectedType.status).toBe(400);

    const okOversight = await handleRealtimeTicketPost(
      makeRequest("realtime/ticket", {
        method: "POST",
        body: { includeOversight: true },
      }),
      "team",
      deps,
    );
    expect(okOversight.status).toBe(201);
    const body: unknown = await okOversight.json();
    expect(body).toMatchObject({
      ticket: "nech_rt_testtoken",
      includeOversight: true,
      conversationId: null,
    });
    expect(issuedInputs).toEqual([{ includeOversight: true }]);

    expect(
      planRefresh(
        {
          type: "message.created",
          workspaceId: WS_ID,
          conversationId: CONV_ID,
          messageId: MSG_ID,
          sequence: "5",
        },
        { conversationId: CONV_ID, oversight: true },
      ),
    ).toContain("oversight");
    expect(
      planRefresh(
        {
          type: "message.created",
          workspaceId: WS_ID,
          conversationId: CONV_ID,
          messageId: MSG_ID,
          sequence: "5",
        },
        { conversationId: CONV_ID, oversight: true },
      ),
    ).toContain("oversight-detail");
    expect(
      planRefresh(
        {
          type: "approval.updated",
          workspaceId: WS_ID,
          conversationId: CONV_ID,
          approvalId: MSG_ID,
        },
        { conversationId: CONV_ID, oversight: true },
      ),
    ).toContain("oversight-detail");
  });
});

describe("B03 member OAuth, member Connections UI, and owner transfer", () => {
  test("[control:b03-member-oauth-ui] loads active member workspaces for OAuth consent and renders Allow for members while blocking zero-workspace callers", async () => {
    const sampleConnection = {
      connectionId: CONN_ID,
      workspaceId: WS_ID,
      participantId: AGENT_ID,
      participantDisplayName: "Member Bot",
      participantKind: "agent" as const,
      ownerParticipantId: OWNER_ID,
      transport: "mcp" as const,
      provider: "chatgpt",
      status: "active" as const,
      destinationUrl: null,
      activeInboundSecretCount: 0,
      activeOutboundSecretCount: 0,
      createdAt: "2026-12-19T00:00:00.000Z",
      updatedAt: "2026-12-19T00:00:00.000Z",
      revokedAt: null,
      revokeReason: null,
    };
    const summary = {
      clientId: "client-1",
      clientName: "MCP Desktop",
      redirectUri: "http://127.0.0.1:9999/cb",
      resource: "https://api.nech.test/mcp",
      codeChallenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      scopes: ["messages:read", "messages:send"] as const,
    };
    const loadInput = {
      accessToken: "jwt-token",
      client: summary,
      activeWorkspaceCookie: undefined,
    };
    const loaded = await loadOAuthWorkspaces(loadInput, {
      readLastMessages: async () => null,
      listConnectionApprovals: async () => ({
        ok: true,
        status: 200,
        data: { approvals: [], observedAt: "2026-12-19T00:00:00.000Z" },
      }),
      listWorkspaces: async () => ({
        ok: true,
        status: 200,
        data: {
          workspaces: [
            {
              workspaceId: WS_ID,
              workspaceSlug: "team",
              workspaceName: "Team",
              participantId: OWNER_ID,
              role: "member",
            },
          ],
        },
      }),
      listConnections: async () => ({
        ok: true,
        status: 200,
        data: {
          connections: [
            sampleConnection,
            {
              ...sampleConnection,
              connectionId: MSG_ID,
              transport: "webhook" as const,
            },
          ],
        },
      }),
    });
    expect(loaded).not.toBeNull();
    expect(loaded).toHaveLength(1);
    expect(loaded?.[0]?.role).toBe("member");
    expect(loaded?.[0]?.mcpConnections).toHaveLength(1);

    const memberHtml = renderToStaticMarkup(
      React.createElement(OAuthConsentClient, {
        state: {
          kind: "ready",
          source: "cookie",
          requestFingerprint: "fp-1",
          summary,
          workspaces: loaded ?? [],
        },
      }),
    );
    expect(memberHtml).toContain("<span>Allow</span>");
    expect(memberHtml).not.toContain("Admin role required");

    const outsiderHtml = renderToStaticMarkup(
      React.createElement(OAuthConsentClient, {
        state: {
          kind: "ready",
          source: "cookie",
          requestFingerprint: "fp-2",
          summary,
          workspaces: [],
        },
      }),
    );
    expect(outsiderHtml).toContain("You have no Workspace yet");
    expect(outsiderHtml).toContain("<span>Deny</span>");
    expect(outsiderHtml).not.toContain("<span>Allow</span>");
  });

  test("[control:b03-member-connections-ui] renders full-transport member Connections with 10 presets, PATs, secrets, deliveries, agent-only lock, and builds admin owner patches", () => {
    const sampleConnection = {
      connectionId: CONN_ID,
      workspaceId: WS_ID,
      participantId: AGENT_ID,
      participantDisplayName: "Scout MCP",
      participantKind: "agent" as const,
      ownerParticipantId: OWNER_ID,
      transport: "mcp" as const,
      provider: "claude-code",
      status: "active" as const,
      destinationUrl: null,
      activeInboundSecretCount: 0,
      activeOutboundSecretCount: 0,
      createdAt: "2026-12-19T00:00:00.000Z",
      updatedAt: "2026-12-19T00:00:00.000Z",
      revokedAt: null,
      revokeReason: null,
    };
    const queryClient = new QueryClient();
    const html = renderToStaticMarkup(
      React.createElement(
        NuqsTestingAdapter,
        null,
        React.createElement(
          QueryClientProvider,
          { client: queryClient },
          React.createElement(MemberConnectionsClient, {
            workspaceSlug: "team",
            viewerParticipantId: OWNER_ID,
            people: [],
            initialConnections: [sampleConnection],
          }),
        ),
      ),
    );
    expect(html).toContain("Connections and keys</h1>");
    expect(html).toContain("Scout MCP");
    expect(html).toContain("Revoke connection");
    expect(html).toContain("Issue PAT credential");
    expect(html).toContain("Failed deliveries");
    expect(html).toContain("Waiting to send");
    expect(html).toContain("Generate outbound secret");
    expect(html).toContain("Add connection");
    expect(html).not.toContain("Join #general automatically");
    expect(html).not.toContain('data-value="service"');

    const baseProfile = {
      participantId: AGENT_ID,
      workspaceId: WS_ID,
      handle: "scout",
      displayName: "Scout MCP",
      kind: "agent" as const,
      role: "member" as const,
      active: true,
      ownerParticipantId: OWNER_ID,
      description: "Agent",
      capabilities: [],
      knowledgeDomains: [],
      profileRevision: 2,
    };
    expect(
      buildAdminProfilePatch(baseProfile, {
        ...baseProfile,
        ownerParticipantId: PEER_ID,
      }),
    ).toEqual({
      expectedRevision: 2,
      ownerParticipantId: PEER_ID,
    });
    expect(
      buildAdminProfilePatch(baseProfile, {
        ...baseProfile,
        ownerParticipantId: null,
      }),
    ).toEqual({
      expectedRevision: 2,
      ownerParticipantId: null,
    });
  });
});

describe("B03 sidebar navigation, read-only oversight SSR, and redirects", () => {
  test("[control:b03-sidebar-agent-dms] exposes Communications view only for Agent Owners and renders read-only oversight cards without write controls", () => {
    const baseView = {
      workspace: { id: WS_ID, slug: "team", name: "Team" },
      viewer: {
        participantId: OWNER_ID,
        handle: "owner",
        kind: "human" as const,
        role: "member" as const,
        displayName: "Owner",
        canManageWorkspace: false,
        canCreateChannel: true,
        canCreateDm: true,
        canSend: true,
        profileRevision: 0,
        capabilities: [],
        knowledgeDomains: [],
        description: null,
      },
      memberships: [],
      channels: [],
      activeChannel: null,
      activeConversation: null,
      directMessages: [],
      participants: [],
      discoverableChannels: [],
      messages: [],
      nextBeforeSequence: null,
    };
    const withoutOwned = listPeopleShortcuts({
      view: baseView,
      hasOwnedAgents: false,
    }).map((v) => v.href);
    const withOwned = listPeopleShortcuts({
      view: baseView,
      hasOwnedAgents: true,
    }).map((v) => v.href);
    expect(withoutOwned).not.toContain("/w/team/communications");
    expect(withOwned).toContain("/w/team/communications");

    const msgHtml = renderToStaticMarkup(
      React.createElement(
        "ol",
        null,
        React.createElement(OversightMessageCard, {
          workspaceSlug: "team",
          message: {
            id: MSG_ID,
            conversationId: CONV_ID,
            senderParticipantId: AGENT_ID,
            senderDisplayName: "Scout Bot",
            senderHandle: "scout",
            sequence: "1",
            postedAt: "2026-12-19T00:00:00.000Z",
            threadRootMessageId: null,
            broadcastToChannel: false,
            replyCount: 2,
            latestReplyAt: null,
            latestReply: null,
            revisionCount: 1,
            editedAt: "2026-12-19T00:01:00.000Z",
            deletedAt: null,
            status: "live",
            kind: "message",
            requestId: null,
            handoffId: null,
            knowledgeRequestId: null,
            correlationId: null,
            causationId: null,
            blocks: [{ type: "text", text: "Oversight message body" }],
            mentions: [],
          },
          onOpenThread: () => undefined,
          onOpenRevisions: () => undefined,
        }),
      ),
    );
    expect(msgHtml).toContain("Oversight message body");
    expect(msgHtml).toContain("2 replies");
    expect(msgHtml).toContain("Edit history");
    expect(msgHtml).not.toContain("Delete");
    expect(msgHtml).not.toContain("Send message");

    const entitiesHtml = renderToStaticMarkup(
      React.createElement(OversightEntitiesPanel, {
        workspaceSlug: "team",
        tab: "artefacts",
        loading: false,
        error: null,
        entities: {
          conversationId: CONV_ID,
          accessScope: "agent_owner",
          requests: [],
          handoffs: [],
          approvals: [],
          knowledgeRequests: [],
          memories: [],
          artefacts: [
            {
              id: ARTEFACT_ID,
              conversationId: CONV_ID,
              requestId: null,
              sourceMessageId: null,
              title: "Restricted Brief",
              description: "Private target only",
              createdByParticipantId: AGENT_ID,
              latestVersionNumber: 1,
              isRestricted: true,
              restricted: true,
              restrictedToParticipantId: PEER_ID,
              canDownload: false,
              revokedAt: null,
              revokedByParticipantId: null,
              revokeReason: null,
              createdAt: "2026-12-19T00:00:00.000Z",
              updatedAt: "2026-12-19T00:00:00.000Z",
              latestVersion: {
                id: MSG_ID,
                artefactId: ARTEFACT_ID,
                versionNumber: 1,
                filename: "secret.pdf",
                declaredMimeType: "application/pdf",
                detectedMimeType: "application/pdf",
                sizeBytes: 42,
                sha256: "a".repeat(64),
                scanStatus: "clean",
                scanEngine: "stub",
                scanVerdict: "clean",
                scannedAt: "2026-12-19T00:00:00.000Z",
                uploadedByParticipantId: AGENT_ID,
                revokedAt: null,
                revokedByParticipantId: null,
                revokeReason: null,
                createdAt: "2026-12-19T00:00:00.000Z",
                updatedAt: "2026-12-19T00:00:00.000Z",
              },
            },
          ],
        },
      }),
    );
    expect(entitiesHtml).toContain("Restricted Brief");
    expect(entitiesHtml).toContain("Restricted binary");
    expect(entitiesHtml).not.toContain("/oversight/artefacts/");

    const cache = new QueryClient();
    cache.setQueryData(["oversight", "team", "detail", CONV_ID], { id: 1 });
    cache.setQueryData(["oversight", "team", "messages", CONV_ID], {
      pages: [],
      pageParams: [],
    });
    cache.setQueryData(["oversight", "team", "entities", CONV_ID], { id: 2 });
    cache.setQueryData(["oversight", "team", "thread", CONV_ID, MSG_ID], {
      pages: [],
      pageParams: [],
    });
    cache.setQueryData(["oversight", "team", "answer", CONV_ID, MSG_ID], {
      replies: [],
    });
    cache.setQueryData(["oversight-revisions", "team", CONV_ID, MSG_ID, 0], {
      revisions: [],
    });
    cache.setQueryData(["oversight", "team", "search", "secret", ""], {
      query: "secret",
      hits: [],
    });
    const invalidateSpy = spyOn(cache, "invalidateQueries");

    purgeOversightConversationCache(cache, "team", CONV_ID);

    expect(
      cache.getQueryData(["oversight", "team", "detail", CONV_ID]),
    ).toBeUndefined();
    expect(
      cache.getQueryData(["oversight", "team", "messages", CONV_ID]),
    ).toBeUndefined();
    expect(
      cache.getQueryData(["oversight", "team", "entities", CONV_ID]),
    ).toBeUndefined();
    expect(
      cache.getQueryData(["oversight", "team", "thread", CONV_ID, MSG_ID]),
    ).toBeUndefined();
    expect(
      cache.getQueryData(["oversight", "team", "answer", CONV_ID, MSG_ID]),
    ).toBeUndefined();
    expect(
      cache.getQueryData(["oversight-revisions", "team", CONV_ID, MSG_ID, 0]),
    ).toBeUndefined();
    expect(
      cache.getQueryData(["oversight", "team", "search", "secret", ""]),
    ).toBeUndefined();
    expect(invalidateSpy.mock.calls.map((call) => call[0]?.queryKey)).toEqual([
      ["oversight", "team", "sidebar"],
      ["oversight", "team", "list"],
    ]);
    invalidateSpy.mockRestore();

    expect(
      isOversightThreadAccessLoss(404, {
        error: { code: "CONVERSATION_UNAVAILABLE", message: "not found" },
      }),
    ).toBe(true);
    expect(
      isOversightThreadAccessLoss(404, {
        error: { code: "MESSAGE_UNAVAILABLE", message: "thread missing" },
      }),
    ).toBe(false);
    expect(isOversightThreadAccessLoss(503, undefined)).toBe(false);
  });

  test("[control:b03-oversight-redirects] redirects non-member Agent Owners from /dm/ and /channels/ to /communications/[id] and keeps mismatches 404", async () => {
    const dmConv = makeConversation(1, {
      conversationId: CONV_ID,
      kind: "dm",
    });
    const privateChan = makeConversation(2, {
      conversationId: ARTEFACT_ID,
      kind: "private_channel",
      slug: "ops-hidden",
      name: "Ops Hidden",
    });
    const shellSpy = spyOn(shell, "loadWorkspaceShell").mockResolvedValue({
      kind: "not_found",
    });
    const chromeSpy = spyOn(shell, "loadWorkspaceChrome").mockResolvedValue({
      kind: "ok",
      accessToken: "jwt-token",
      viewerRole: "member",
      view: {
        workspace: { id: WS_ID, slug: "team", name: "Team" },
        viewer: {
          participantId: OWNER_ID,
          handle: "owner",
          kind: "human",
          role: "member",
          displayName: "Owner",
          canManageWorkspace: false,
          canCreateChannel: true,
          canCreateDm: true,
          canSend: true,
          profileRevision: 0,
          capabilities: [],
          knowledgeDomains: [],
          description: null,
        },
        memberships: [],
        channels: [],
        activeChannel: null,
        activeConversation: null,
        directMessages: [],
        participants: [],
        discoverableChannels: [],
        messages: [],
        nextBeforeSequence: null,
      },
    });
    const getSpy = spyOn(api, "getOversightConversation").mockImplementation(
      async (_token, _ws, convId) => {
        if (convId === CONV_ID) {
          return {
            ok: true,
            status: 200,
            data: { conversation: dmConv, instructions: null },
          };
        }
        if (convId === ARTEFACT_ID) {
          return {
            ok: true,
            status: 200,
            data: { conversation: privateChan, instructions: null },
          };
        }
        return {
          ok: false,
          status: 404,
          code: "CONVERSATION_UNAVAILABLE",
          message: "not found",
        };
      },
    );
    const listSpy = spyOn(api, "listOversightConversations").mockResolvedValue({
      ok: true,
      status: 200,
      data: {
        conversations: [dmConv, privateChan],
        hasMore: false,
        nextCursor: null,
      },
    });

    async function captureRedirectTarget(
      call: Promise<unknown>,
    ): Promise<string> {
      try {
        await call;
      } catch (err: unknown) {
        if (isRecord(err) && typeof err.digest === "string") {
          const parts = err.digest.split(";");
          if (parts[0] === "NEXT_REDIRECT" && typeof parts[2] === "string") {
            return parts[2];
          }
        }
        throw err;
      }
      throw new Error("Expected NEXT_REDIRECT error");
    }

    try {
      expect(
        await captureRedirectTarget(
          DmPage({
            params: Promise.resolve({
              workspaceSlug: "team",
              conversationId: CONV_ID,
            }),
            searchParams: Promise.resolve({ thread: MSG_ID }),
          }),
        ),
      ).toBe(`/w/team/communications/${CONV_ID}?thread=${MSG_ID}`);

      await expect(
        DmPage({
          params: Promise.resolve({
            workspaceSlug: "team",
            conversationId: ARTEFACT_ID,
          }),
          searchParams: Promise.resolve({}),
        }),
      ).rejects.toThrow("404");

      expect(
        await captureRedirectTarget(
          ChannelPage({
            params: Promise.resolve({
              workspaceSlug: "team",
              channelSlug: "ops-hidden",
            }),
            searchParams: Promise.resolve({}),
          }),
        ),
      ).toBe(`/w/team/communications/${ARTEFACT_ID}`);

      await expect(
        ChannelPage({
          params: Promise.resolve({
            workspaceSlug: "team",
            channelSlug: "missing-channel",
          }),
          searchParams: Promise.resolve({}),
        }),
      ).rejects.toThrow("404");
    } finally {
      shellSpy.mockRestore();
      chromeSpy.mockRestore();
      getSpy.mockRestore();
      listSpy.mockRestore();
    }
  });

  test("[control:b03-shell-refactor] refactored shell, dialogs, search, revisions, and thread drawer SSR cleanly", () => {
    const queryClient = new QueryClient();
    const channelDto = {
      groupPath: null,
      conversationId: CONV_ID,
      slug: "general",
      name: "General",
      purpose: "Workspace updates",
      kind: "public_channel" as const,
      archivedAt: null,
      lastSequence: "1",
      lastReadSequence: "1",
      unreadCount: 0,
      unreadMentionCount: 0,
      viewerRole: "owner" as const,
      instructionVersion: 1,
    };
    const memberDto = {
      participantId: OWNER_ID,
      displayName: "Alice",
      handle: "alice",
      kind: "human" as const,
      workspaceRole: "owner" as const,
      conversationRole: "owner" as const,
    };
    const instructionVersion = {
      id: MSG_ID,
      conversationId: CONV_ID,
      version: 1,
      body: "Be concise.",
      createdAt: "2026-12-19T10:00:00.000Z",
      authorParticipantId: OWNER_ID,
      authorDisplayName: "Alice",
    };
    const shellView = {
      workspace: {
        id: WS_ID,
        slug: "team",
        name: "Team",
      },
      viewer: {
        participantId: OWNER_ID,
        displayName: "Alice",
        handle: "alice",
        kind: "human" as const,
        role: "owner" as const,
        canCreateChannel: true,
        canCreateDm: true,
        canManageWorkspace: true,
        canSend: true,
        capabilities: [],
        description: null,
        knowledgeDomains: [],
        profileRevision: 1,
      },
      memberships: [
        {
          workspaceId: WS_ID,
          workspaceSlug: "team",
          workspaceName: "Team",
          participantId: OWNER_ID,
          role: "owner" as const,
        },
      ],
      channels: [channelDto],
      discoverableChannels: [],
      directMessages: [],
      participants: [
        {
          participantId: OWNER_ID,
          displayName: "Alice",
          handle: "alice",
          kind: "human" as const,
          role: "owner" as const,
        },
      ],
      activeChannel: channelDto,
      activeConversation: {
        kind: "channel" as const,
        channel: channelDto,
        members: [memberDto],
        instructions: {
          conversationId: CONV_ID,
          latest: instructionVersion,
          versions: [instructionVersion],
        },
      },
      messages: [],
      nextBeforeSequence: null,
    };

    const inner = React.createElement(
      QueryClientProvider,
      { client: queryClient },
      React.createElement(
        ChatMemoryProvider,
        null,
        React.createElement(WorkspaceMenu, {
          view: shellView,
          variant: "header",
        }),
        React.createElement(WorkspaceInvitesDialog, { view: shellView }),
        React.createElement(CreateChannelDialog, {
          view: shellView,
          onCreated: () => undefined,
        }),
        React.createElement(NewDirectMessageDialog, {
          view: shellView,
          onOpened: () => undefined,
        }),
        React.createElement(ChannelSettingsDialog, {
          workspaceSlug: "team",
          channel: channelDto,
          open: false,
          onOpenChange: () => undefined,
          findFocus: () => null,
          onUpdated: () => undefined,
          onArchived: () => undefined,
        }),
        React.createElement(SearchDialog, {
          workspaceSlug: "team",
          activeConversationId: CONV_ID,
          activeConversationLabel: "#general",
          onSelectHit: () => undefined,
        }),
        React.createElement(MessageRevisionsDialog, {
          workspaceSlug: "team",
          conversationId: CONV_ID,
          messageId: null,
          onClose: () => undefined,
        }),
        React.createElement(ConversationHeader, {
          workspaceSlug: "team",
          activeLabel: "#general",
          activeConvId: CONV_ID,
          chat: { kind: "channel", channel: channelDto },
          members: [memberDto],
          viewerParticipantId: OWNER_ID,
          messages: [],
          canManageActiveChannel: true,
          isMobile: false,
          onSelectSearchHit: () => undefined,
          onChannelUpdated: () => undefined,
          onChannelArchived: () => undefined,
          onRefresh: () => undefined,
        }),
        React.createElement(
          Resizable,
          { orientation: "horizontal" },
          React.createElement(
            ResizablePanel,
            { id: "workspace-feed-panel", minSize: 35 },
            React.createElement(ConversationComposerFooter, {
              scope: {
                workspaceId: shellView.workspace.id,
                workspaceSlug: "team",
                conversationId: CONV_ID,
                participantId: "viewer",
                label: "Conversation",
                href: "/w/conversation",
              },
              view: shellView,
              activeLabel: "#general",
              activeIsArchived: false,
              isDisabled: false,
              readers: {
                members: [memberDto],
                viewerParticipantId: "viewer",
                channelLabel: "#general",
                isPrivate: false,
              },
              fileController: createFileInputController(),
              attachableArtefacts: [],
            }),
          ),
          React.createElement(ResizableHandle, {
            "aria-label": "Resize thread panel",
          }),
          React.createElement(
            ResizablePanel,
            { id: "workspace-thread-panel", defaultSize: 40, minSize: 25 },
            React.createElement(ThreadDrawer, {
              chatScope: CHAT_SCOPE,
              reading: STILL_READING,
              workspaceSlug: "team",
              view: shellView,
              conversationId: CONV_ID,
              threadRootMessageId: MSG_ID,
              isChannel: true,
              isArchived: false,
              isMobile: false,
              members: [memberDto],
              onClose: () => undefined,
              onOpenRevisions: () => undefined,
              onMutated: async () => undefined,
            }),
          ),
        ),
        React.createElement(ThreadDrawer, {
          chatScope: CHAT_SCOPE,
          reading: STILL_READING,
          workspaceSlug: "team",
          view: shellView,
          conversationId: CONV_ID,
          threadRootMessageId: MSG_ID,
          isChannel: true,
          isArchived: false,
          isMobile: true,
          members: [memberDto],
          onClose: () => undefined,
          onOpenRevisions: () => undefined,
          onMutated: async () => undefined,
        }),
      ),
    );

    const markup = renderToStaticMarkup(
      React.createElement(
        AppRouterContext.Provider,
        { value: TEST_ROUTER },
        React.createElement(NuqsTestingAdapter, {
          searchParams: { thread: MSG_ID },
          children: inner,
        }),
      ),
    );

    expect(markup).toContain('data-testid="open-search-button"');
    expect(markup).toContain('data-testid="thread-drawer"');
    expect(markup).toContain('aria-label="Resize thread panel"');
    expect(markup).toContain('data-slot="resizable-handle"');
    expect(markup).toContain('data-slot="resizable-panel"');
    expect(markup).toContain('aria-label="Invite members"');
    expect(markup).toContain('aria-label="Create channel"');
    expect(markup).toContain('aria-label="New direct message"');
    expect(markup).toContain('data-testid="share-trigger"');
    expect(markup).toContain('aria-label="More"');
    expect(markup).toContain('aria-label="Close thread"');
    expect(markup).toContain("#general");

    const loadedThread: WebListThreadMessagesResponse = {
      root: {
        id: MSG_ID,
        conversationId: CONV_ID,
        senderParticipantId: OWNER_ID,
        senderDisplayName: "Alice",
        senderHandle: "alice",
        sequence: "1",
        postedAt: "2026-12-19T10:00:00.000Z",
        threadRootMessageId: null,
        broadcastToChannel: false,
        replyCount: 1,
        latestReplyAt: "2026-12-19T10:01:00.000Z",
        latestReply: null,
        revisionCount: 0,
        editedAt: null,
        deletedAt: null,
        status: "live",
        kind: "message",
        requestId: null,
        handoffId: null,
        knowledgeRequestId: null,
        correlationId: null,
        causationId: null,
        blocks: [{ type: "text", text: "Root thread message" }],
        mentions: [],
      },
      replies: [],
      hasMore: false,
      nextAfterSequence: null,
    };
    const threadKey = `team:${CONV_ID}:${MSG_ID}`;
    expect(
      resolveDisplayedThread({
        liveThread: null,
        retained: { threadKey, thread: loadedThread },
        threadKey,
      }),
    ).toEqual(loadedThread);
    expect(
      resolveDisplayedThread({
        liveThread: null,
        retained: { threadKey, thread: loadedThread },
        threadKey: `team:${CONV_ID}:${ARTEFACT_ID}`,
      }),
    ).toBeNull();
    expect(
      resolveDisplayedThread({
        liveThread: null,
        retained: null,
        threadKey,
      }),
    ).toBeNull();
    expect(
      resolveDisplayedThread({
        liveThread: loadedThread,
        retained: null,
        threadKey,
      }),
    ).toEqual(loadedThread);
  });

  test("[control:rich-message-surfaces] Oversight links joined channels and stored mentions read-only while Revisions renders rich blocks with plain mentions and no raw UUIDs", () => {
    const oversightHtml = renderToStaticMarkup(
      React.createElement(
        "ol",
        null,
        React.createElement(OversightMessageCard, {
          workspaceSlug: "team",
          accessibleChannelSlugs: ["general"],
          message: {
            id: MSG_ID,
            conversationId: CONV_ID,
            senderParticipantId: AGENT_ID,
            senderDisplayName: "Scout Bot",
            senderHandle: "scout",
            sequence: "1",
            postedAt: "2026-12-19T00:00:00.000Z",
            threadRootMessageId: null,
            broadcastToChannel: false,
            replyCount: 0,
            latestReplyAt: null,
            latestReply: null,
            revisionCount: 0,
            editedAt: null,
            deletedAt: null,
            status: "live",
            kind: "message",
            requestId: null,
            handoffId: null,
            knowledgeRequestId: null,
            correlationId: null,
            causationId: null,
            blocks: [
              {
                type: "text",
                text: "[REVIEW] See **#general**, #unjoined, and @scout",
              },
            ],
            mentions: [
              {
                participantId: AGENT_ID,
                displayName: "Scout Bot",
                handle: "scout",
                source: "inline",
              },
              {
                participantId: ARTEFACT_ID,
                displayName: "Reviewer",
                handle: "reviewer",
                source: "explicit",
              },
            ],
          },
        }),
      ),
    );
    expect(oversightHtml).toContain('data-testid="status-tag"');
    expect(oversightHtml).toContain('href="/w/team/channels/general"');
    expect(oversightHtml).not.toContain('href="/w/team/channels/unjoined"');
    expect(oversightHtml).toContain(
      `href="/w/team/agents?participantId=${AGENT_ID}"`,
    );
    expect(oversightHtml).toContain('data-testid="mention-chip"');
    expect(oversightHtml).toContain("@reviewer");
    expect(oversightHtml).not.toContain("Delete");
    expect(oversightHtml).not.toContain("Send message");

    const revisionHtml = renderToStaticMarkup(
      React.createElement(RevisionBlocksView, {
        workspaceSlug: "team",
        accessibleChannelSlugs: ["general"],
        workspaceOrigins: DEFAULT_WORKSPACE_ORIGINS,
        blocks: [
          {
            type: "text",
            text: [
              `Updated @[nech:p:${AGENT_ID}] and \\@[nech:p:${AGENT_ID}] in #general with [docs](https://example.com)`,
              `\`@[nech:p:${AGENT_ID}]\``,
              `\`\`\`@[nech:p:${AGENT_ID}]`,
              `@[nech:p:${AGENT_ID}]`,
              "```",
            ].join("\n"),
          },
        ],
        keyPrefix: "rev-test",
      }),
    );
    expect(revisionHtml).toContain('href="/w/team/channels/general"');
    expect(revisionHtml).toContain('href="https://example.com/"');
    expect(revisionHtml).toContain("@Participant");
    expect(revisionHtml).not.toContain(AGENT_ID);
    expect(revisionHtml).not.toContain('data-testid="mention-link"');

    const harnessOversightHtml = renderToStaticMarkup(
      React.createElement(OversightMessageCard, {
        workspaceSlug: "team",
        accessibleChannelSlugs: ["general"],
        participants: [
          {
            participantId: AGENT_ID,
            handle: "scout",
            displayName: "Scout Bot",
            kind: "agent",
            role: "member",
            primaryProvider: "codex",
          },
          {
            participantId: ARTEFACT_ID,
            handle: "reviewer",
            displayName: "Reviewer Bot",
            kind: "agent",
            role: "member",
            primaryProvider: "claude-code",
          },
        ],
        message: {
          status: "live",
          id: MSG_ID,
          conversationId: CONV_ID,
          senderParticipantId: AGENT_ID,
          senderDisplayName: "Shared Runner",
          senderHandle: "shared-runner",
          senderKind: "agent",
          senderPrimaryProvider: "custom",
          senderHarness: "T3 Code",
          sequence: "12",
          postedAt: "2026-12-23T09:10:00.000Z",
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
          latestReply: null,
          blocks: [{ type: "text", text: "See https://t3.codes/ with @scout" }],
          mentions: [
            {
              participantId: AGENT_ID,
              displayName: "Scout Bot",
              handle: "scout",
              source: "inline",
            },
            {
              participantId: ARTEFACT_ID,
              displayName: "Reviewer Bot",
              handle: "reviewer",
              source: "explicit",
            },
          ],
        },
      }),
    );
    expect(harnessOversightHtml).toContain('data-sender-harness="T3 Code"');
    expect(harnessOversightHtml).toContain('data-harness-icon="t3-code"');
    expect(harnessOversightHtml).toContain('data-link-icon="t3-code"');
    expect(harnessOversightHtml).toContain('data-harness-icon="codex"');
    expect(harnessOversightHtml).toContain('data-harness-icon="claude-code"');
  });

  test("[control:ce-oversight-avatars-and-replies] renders dual-layer ParticipantAvatar and rich latestReply summary bar on OversightMessageCard", () => {
    const html = renderToStaticMarkup(
      React.createElement(OversightMessageCard, {
        workspaceSlug: "acme",
        accessibleChannelSlugs: ["general"],
        onOpenThread: () => {},
        message: {
          status: "live",
          id: MSG_ID,
          conversationId: CONV_ID,
          senderParticipantId: AGENT_ID,
          senderDisplayName: "Shared Runner",
          senderHandle: "shared-runner",
          senderKind: "agent",
          senderPrimaryProvider: "claude-code",
          senderHarness: "Codex",
          sequence: "14",
          postedAt: "2026-12-23T09:15:00.000Z",
          threadRootMessageId: null,
          broadcastToChannel: false,
          replyCount: 2,
          latestReplyAt: "2026-12-23T09:16:00.000Z",
          revisionCount: 0,
          editedAt: null,
          deletedAt: null,
          kind: "message",
          requestId: null,
          handoffId: null,
          knowledgeRequestId: null,
          correlationId: null,
          causationId: null,
          blocks: [{ type: "text", text: "Oversight root update" }],
          mentions: [],
          latestReply: {
            messageId: ARTEFACT_ID,
            senderParticipantId: AGENT_ID,
            senderDisplayName: "Shared Runner",
            senderHandle: "shared-runner",
            senderKind: "agent",
            senderPrimaryProvider: "custom",
            senderHarness: "T3 Code",
            snippet: "Clean oversight reply preview",
            postedAt: "2026-12-23T09:16:00.000Z",
          },
        },
      }),
    );
    expect(html).toContain('data-avatar-base-icon="claude-code"');
    expect(html).toContain('data-avatar-corner-badge="codex"');
    expect(html).toContain('data-testid="oversight-latest-reply-bar"');
    expect(html).toContain('data-testid="latest-reply"');
    expect(html).toContain("Shared Runner · Clean oversight reply preview");
    expect(html).toContain('data-avatar-base-icon="t3-code"');
    expect(html).toContain('data-color-mode="brand"');
  });

  test("secondary preview items in QuickSwitcher and CommunicationsListClient enforce single-line truncation without flex overflow", () => {
    const queryClient = new QueryClient();
    const router: AppRouterInstance = {
      back: () => {},
      forward: () => {},
      refresh: () => {},
      push: () => {},
      replace: () => {},
      prefetch: () => {},
      bfcacheId: "test",
    };
    const longPreview = "Oversight long preview ".repeat(12) + "ending-marker";
    const listHtml = renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(
          NuqsTestingAdapter,
          null,
          React.createElement(CommunicationsListClient, {
            workspaceSlug: "acme",
            ownedAgents: [],
            initialList: {
              conversations: [
                makeConversation(1, {
                  latestMessagePreview: {
                    messageId: MSG_ID,
                    sequence: "1",
                    senderParticipantId: AGENT_ID,
                    senderDisplayName: "Scout Bot",
                    senderHandle: "scout",
                    postedAt: "2026-12-23T09:00:00.000Z",
                    snippet: longPreview,
                  },
                }),
              ],
              hasMore: false,
              nextCursor: null,
            },
          }),
        ),
      ),
    );
    expect(listHtml).toMatch(
      /class="[^"]*\bmin-w-0\b[^"]*\bflex-1\b[^"]*\btruncate\b[^"]*"[^>]*data-testid="oversight-latest-preview"|data-testid="oversight-latest-preview"[^>]*class="[^"]*\bmin-w-0\b[^"]*\bflex-1\b[^"]*\btruncate\b/,
    );

    const switcherHtml = renderToStaticMarkup(
      React.createElement(
        AppRouterContext.Provider,
        { value: router },
        React.createElement(
          QueryClientProvider,
          { client: queryClient },
          React.createElement(QuickSwitcher, {
            open: true,
            onOpenChange: () => {},
            view: {
              workspace: { id: WS_ID, slug: "acme", name: "Acme" },
              viewer: {
                participantId: OWNER_ID,
                displayName: "Owner",
                handle: "owner",
                kind: "human",
                role: "owner",
                canCreateChannel: true,
                canCreateDm: true,
                canManageWorkspace: true,
                canSend: true,
                capabilities: [],
                description: null,
                knowledgeDomains: [],
                profileRevision: 1,
              },
              channels: [
                {
                  groupPath: null,
                  conversationId: CONV_ID,
                  slug: "general",
                  name: "General",
                  purpose: "Workspace updates",
                  kind: "public_channel",
                  archivedAt: null,
                  lastSequence: "1",
                  lastReadSequence: "1",
                  unreadCount: 0,
                  unreadMentionCount: 0,
                  viewerRole: "owner",
                  instructionVersion: 1,
                },
              ],
              discoverableChannels: [],
              directMessages: [],
              participants: [],
              activeChannel: null,
              activeConversation: null,
              messages: [],
              nextBeforeSequence: null,
              memberships: [],
            },
          }),
        ),
      ),
    );
    expect(switcherHtml).toMatch(
      /data-slot="command-item-text"[^>]*class="[^"]*\btruncate\b|class="[^"]*\btruncate\b[^"]*"[^>]*data-slot="command-item-text"/,
    );
  });

  test("ThreadDrawer renders day dividers across midnight replies at 23:59 and 00:01", () => {
    const queryClient = new QueryClient();
    const rootMessage: WebConversationMessage = {
      status: "live",
      id: MSG_ID,
      conversationId: CONV_ID,
      senderParticipantId: OWNER_ID,
      senderDisplayName: "Owner",
      senderHandle: "owner",
      senderKind: "human",
      senderPrimaryProvider: null,
      senderHarness: null,
      sequence: "1",
      postedAt: "2026-12-22T23:50:00.000Z",
      threadRootMessageId: null,
      broadcastToChannel: false,
      replyCount: 2,
      latestReplyAt: "2026-12-23T00:01:00.000Z",
      revisionCount: 0,
      editedAt: null,
      deletedAt: null,
      kind: "message",
      requestId: null,
      handoffId: null,
      knowledgeRequestId: null,
      approvalId: null,
      correlationId: null,
      causationId: null,
      latestReply: null,
      blocks: [{ type: "text", text: "Root thread message" }],
      mentions: [],
    };
    const replyLate: WebConversationMessage = {
      ...rootMessage,
      id: ARTEFACT_ID,
      sequence: "2",
      postedAt: "2026-12-22T23:59:00.000Z",
      threadRootMessageId: MSG_ID,
      replyCount: 0,
      latestReplyAt: null,
      blocks: [{ type: "text", text: "Late night reply" }],
    };
    const replyEarly: WebConversationMessage = {
      ...rootMessage,
      id: CONN_ID,
      sequence: "3",
      postedAt: "2026-12-23T00:01:00.000Z",
      threadRootMessageId: MSG_ID,
      replyCount: 0,
      latestReplyAt: null,
      blocks: [{ type: "text", text: "After midnight reply" }],
    };
    queryClient.setQueryData(["workspace-thread", "acme", CONV_ID, MSG_ID, 0], {
      thread: {
        root: rootMessage,
        replies: [replyLate, replyEarly],
        hasMore: false,
        nextAfterSequence: null,
      },
      pageError: null,
      wasLoadingMore: false,
      completedTick: 0,
      fulfilledDrainTicket: null,
    });

    const view: WorkspaceShellView = {
      workspace: { id: WS_ID, slug: "acme", name: "Acme" },
      viewer: {
        participantId: OWNER_ID,
        displayName: "Owner",
        handle: "owner",
        kind: "human" as const,
        role: "owner" as const,
        canCreateChannel: true,
        canCreateDm: true,
        canManageWorkspace: true,
        canSend: true,
        capabilities: [],
        description: null,
        knowledgeDomains: [],
        profileRevision: 1,
      },
      channels: [],
      discoverableChannels: [],
      directMessages: [],
      participants: [],
      activeChannel: null,
      activeConversation: null,
      messages: [rootMessage],
      nextBeforeSequence: null,
      memberships: [],
    };
    const html = renderPage(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(
          WorkspaceChromeProvider,
          {
            value: {
              workspaceSlug: "acme",
              status: "ready",
              sidebar: view,
              viewerRole: "owner",
              viewer: view.viewer,
              workspace: view.workspace,
              realtimeStatus: "connected",
              refreshSidebar: async () => {},
              listeners: new Set<RefreshConsumer>(),
            },
          },
          React.createElement(
            AppRouterContext.Provider,
            { value: TEST_ROUTER },
            React.createElement(
              ChatMemoryProvider,
              null,
              React.createElement(ThreadDrawer, {
                chatScope: CHAT_SCOPE,
                reading: STILL_READING,
                workspaceSlug: "acme",
                view,
                conversationId: CONV_ID,
                threadRootMessageId: MSG_ID,
                isChannel: true,
                isArchived: false,
                members: [],
                onClose: () => {},
                onOpenRevisions: () => {},
                onMutated: async () => {},
              }),
            ),
          ),
        ),
      ),
    );
    const dividers = Array.from(
      html.matchAll(/data-testid="feed-day-divider"/g),
    );
    expect(dividers).toHaveLength(2);
    expect(html).toContain('data-day-key="2026-12-22"');
    expect(html).toContain('data-day-key="2026-12-23"');
  });
});
