import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type {
  GetChannelInstructionsResponseDto,
  GetKnowledgeRequestResponseDto,
  GetMemoryResponseDto,
  GetParticipantResponseDto,
  KnowledgeRequestSummaryDto,
  MemoryRecordDto,
  ParticipantProfileDto,
  WorkspaceShellParticipantDto,
} from "@nech/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AgentsClient } from "../src/components/agents-client";
import { submitProfilePatch } from "../src/components/agents/agents-api";
import {
  canAdminEditProfile,
  canMessageOrAskProfile,
  formatAgentOwnerLabel,
  isSourcesQueryEnabled,
  resolveProfileSavePatch,
} from "../src/components/agents/agents-model";
import {
  ChannelInstructionsPanel,
  ConversationMembersPanel,
} from "../src/components/conversation-panels";
import {
  canPublishChannelInstructions,
  canRemoveMember,
  canToggleMemberRole,
  deriveConversationPermissions,
  filterAddableParticipants,
} from "../src/components/conversations/conversation-panels-model";
import { DecisionStoresProvider } from "../src/components/home/decision-store";
import {
  AskQuestion,
  KnowledgePanel,
  SourceEditor,
  SourceList,
} from "../src/components/knowledge-client";
import {
  submitKnowledgeAnswer,
  submitKnowledgeCancel,
  submitKnowledgeQuestion,
} from "../src/components/knowledge/knowledge-api";
import {
  buildKnowledgeAnswerPayload,
  canAnswerKnowledgeRequest,
  canCancelKnowledgeRequest,
  isValidSourceInput,
  outcomeCarriesContent,
  shouldSyncStandaloneKnowledgeUrl,
} from "../src/components/knowledge/knowledge-model";
import {
  MemoryPanel,
  ThreadMemoryActions,
} from "../src/components/memory-client";
import {
  submitMemoryAction,
  submitMemoryCreate,
  submitMemoryExtract,
} from "../src/components/memory/memory-api";
import { MemoryDetail } from "../src/components/memory/memory-detail";
import {
  availableMemoryActions,
  editableMemoryHead,
  evaluateMemoryVersionGuard,
  memoryVisibilitySummary,
  parseMemoryScopeParam,
  shouldSyncStandaloneMemoryUrl,
} from "../src/components/memory/memory-model";
import {
  WorkspaceChromeProvider,
  type WorkspaceChromeValue,
} from "../src/components/workspace-chrome";
import { isAmbiguousSubmissionStatus } from "../src/lib/m4-client-model";
import type {
  WebConversationMessage,
  WorkspaceShellView,
} from "../src/lib/workspace-shell-model";

const APP_COMPONENTS_DIR = resolve(import.meta.dir, "..", "src", "components");

const WS_ID = "00000000-0000-4000-8000-000000000001";
const CONV_ID = "00000000-0000-4000-8000-000000000010";
const DM_ID = "00000000-0000-4000-8000-000000000011";
const GROUP_DM_ID = "00000000-0000-4000-8000-000000000012";
const VIEWER_ID = "00000000-0000-4000-8000-000000000020";
const AGENT_ID = "00000000-0000-4000-8000-000000000021";
const MEMBER_ID = "00000000-0000-4000-8000-000000000022";
const GUEST_ID = "00000000-0000-4000-8000-000000000023";
const MEMORY_ID = "00000000-0000-4000-8000-000000000030";
const KNOWLEDGE_ID = "00000000-0000-4000-8000-000000000040";
const MSG_ID = "00000000-0000-4000-8000-000000000050";

const PARTICIPANTS: readonly WorkspaceShellParticipantDto[] = [
  {
    participantId: VIEWER_ID,
    kind: "human",
    displayName: "Alice Owner",
    handle: "alice",
    role: "admin",
  },
  {
    participantId: AGENT_ID,
    kind: "agent",
    displayName: "Scout Bot",
    handle: "scout",
    role: "member",
  },
  {
    participantId: MEMBER_ID,
    kind: "human",
    displayName: "Bob Member",
    handle: "bob",
    role: "member",
  },
  {
    participantId: GUEST_ID,
    kind: "external_contact",
    displayName: "Vendor Guest",
    handle: "vendor",
    role: "contact",
  },
];

function makeMemoryRecord(
  overrides: Partial<MemoryRecordDto> = {},
): MemoryRecordDto {
  return {
    id: MEMORY_ID,
    workspaceId: WS_ID,
    scope: "workspace",
    conversationId: null,
    title: "Release checklist",
    summary: "Verify live probes",
    body: "Run smoke checks after rollout.",
    kind: "decision",
    origin: "direct",
    status: "active",
    currentVersion: 2,
    tags: ["release"],
    knowledgeDomains: ["ops"],
    ownerParticipantId: VIEWER_ID,
    confirmedAt: "2026-12-19T09:05:00.000Z",
    confirmedByParticipantId: VIEWER_ID,
    replacesMemoryId: null,
    supersededByMemoryId: null,
    terminalAt: null,
    createdAt: "2026-12-19T09:00:00.000Z",
    updatedAt: "2026-12-19T09:10:00.000Z",
    ...overrides,
  };
}

function makeKnowledgeRequest(
  overrides: Partial<KnowledgeRequestSummaryDto> = {},
): KnowledgeRequestSummaryDto {
  return {
    id: KNOWLEDGE_ID,
    conversationId: CONV_ID,
    correlationId: KNOWLEDGE_ID,
    requesterParticipantId: VIEWER_ID,
    recipientParticipantId: AGENT_ID,
    question: "Is release smoke green?",
    purpose: "Deployment gate",
    domains: ["ops"],
    sourcesRequested: true,
    followUpAllowed: true,
    persistencePreference: "thread",
    status: "open",
    originMessageId: MSG_ID,
    expiryTrigger: null,
    overdue: false,
    responseOutcome: null,
    expiresAt: "2026-12-20T10:00:00.000Z",
    terminalAt: null,
    createdAt: "2026-12-19T10:00:00.000Z",
    updatedAt: "2026-12-19T10:01:00.000Z",
    ...overrides,
  };
}

function makeParticipantProfile(
  overrides: Partial<ParticipantProfileDto> = {},
): ParticipantProfileDto {
  return {
    participantId: AGENT_ID,
    active: true,
    displayName: "Scout Bot",
    handle: "scout",
    kind: "agent",
    role: "member",
    ownerParticipantId: VIEWER_ID,
    profileRevision: 3,
    description: "Handles ops checks",
    capabilities: ["sql"],
    knowledgeDomains: ["ops"],
    ...overrides,
  };
}

function makeInstructions(
  latestVersion: number | null = 1,
): GetChannelInstructionsResponseDto {
  if (latestVersion === null) {
    return { conversationId: CONV_ID, latest: null, versions: [] };
  }
  const latest = {
    id: MSG_ID,
    conversationId: CONV_ID,
    version: latestVersion,
    body: `Channel rule v${latestVersion}`,
    authorParticipantId: VIEWER_ID,
    authorDisplayName: "Alice Owner",
    createdAt: "2026-12-19T10:00:00.000Z",
  };
  return { conversationId: CONV_ID, latest, versions: [latest] };
}

function makeShellView(
  mode: "channel" | "archived_channel" | "dm" | "group_dm" | "none" = "channel",
): WorkspaceShellView {
  const channel = {
    conversationId: CONV_ID,
    slug: "general",
    name: "general",
    purpose: "General updates",
    kind: "public_channel" as const,
    instructionVersion: 1,
    lastReadSequence: "1",
    lastSequence: "1",
    archivedAt: mode === "archived_channel" ? "2026-12-19T11:00:00.000Z" : null,
    unreadCount: 0,
    unreadMentionCount: 0,
    viewerRole: "owner" as const,
  };
  const dm = {
    conversationId: mode === "group_dm" ? GROUP_DM_ID : DM_ID,
    kind: mode === "group_dm" ? ("group_dm" as const) : ("dm" as const),
    lastReadSequence: "1",
    lastSequence: "1",
    unreadCount: 0,
    unreadMentionCount: 0,
    participants: [
      {
        participantId: VIEWER_ID,
        kind: "human" as const,
        displayName: "Alice Owner",
        handle: "alice",
        role: "admin" as const,
      },
      {
        participantId: AGENT_ID,
        kind: "agent" as const,
        displayName: "Scout Bot",
        handle: "scout",
        role: "member" as const,
      },
    ],
  };
  const activeConversation: WorkspaceShellView["activeConversation"] =
    mode === "none"
      ? null
      : mode === "channel" || mode === "archived_channel"
        ? {
            kind: "channel",
            channel,
            instructions: makeInstructions(1),
            members: [
              {
                participantId: VIEWER_ID,
                kind: "human",
                displayName: "Alice Owner",
                handle: "alice",
                workspaceRole: "admin",
                conversationRole: "owner",
              },
              {
                participantId: GUEST_ID,
                kind: "external_contact",
                displayName: "Vendor Guest",
                handle: "vendor",
                workspaceRole: "contact",
                conversationRole: "member",
              },
            ],
          }
        : {
            kind: "direct_message",
            directMessage: dm,
            members: [
              {
                participantId: VIEWER_ID,
                kind: "human",
                displayName: "Alice Owner",
                handle: "alice",
                workspaceRole: "admin",
                conversationRole: "member",
              },
              {
                participantId: AGENT_ID,
                kind: "agent",
                displayName: "Scout Bot",
                handle: "scout",
                workspaceRole: "member",
                conversationRole: "member",
              },
            ],
          };

  return {
    workspace: { id: WS_ID, slug: "team", name: "Team" },
    viewer: {
      participantId: VIEWER_ID,
      displayName: "Alice Owner",
      handle: "alice",
      kind: "human",
      role: "admin",
      description: null,
      capabilities: [],
      knowledgeDomains: [],
      profileRevision: 1,
      canSend: true,
      canCreateChannel: true,
      canCreateDm: true,
      canManageWorkspace: true,
    },
    channels: [channel],
    discoverableChannels: [],
    directMessages: [dm],
    activeChannel:
      mode === "channel" || mode === "archived_channel" ? channel : null,
    activeConversation,
    participants: PARTICIPANTS,
    messages: [],
    nextBeforeSequence: null,
    memberships: [],
  };
}

const CHROME_VIEW = makeShellView("channel");
const CHROME_VALUE: WorkspaceChromeValue = {
  workspaceSlug: "team",
  status: "ready",
  sidebar: CHROME_VIEW,
  viewerRole: "admin",
  viewer: CHROME_VIEW.viewer,
  workspace: CHROME_VIEW.workspace,
  realtimeStatus: "connected",
  refreshSidebar: async () => undefined,
  listeners: new Set(),
};

function makeMessage(): WebConversationMessage {
  return {
    id: MSG_ID,
    conversationId: CONV_ID,
    senderParticipantId: VIEWER_ID,
    senderDisplayName: "Alice Owner",
    senderHandle: "alice",
    sequence: "1",
    postedAt: "2026-12-19T10:00:00.000Z",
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
    approvalId: null,
    correlationId: null,
    causationId: null,
    blocks: [{ type: "text", text: "Archive release records" }],
    mentions: [],
  };
}

const TEST_ROUTER: AppRouterInstance = {
  bfcacheId: "test",
  back: () => undefined,
  forward: () => undefined,
  refresh: () => undefined,
  push: () => undefined,
  replace: () => undefined,
  prefetch: () => undefined,
};

function renderWithProviders(
  element: React.ReactElement,
  options: {
    readonly searchParams?: Record<string, string>;
    readonly queryClient?: QueryClient;
    readonly withNuqs?: boolean;
  } = {},
): string {
  const client =
    options.queryClient ??
    new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapped = React.createElement(
    AppRouterContext.Provider,
    { value: TEST_ROUTER },
    React.createElement(
      WorkspaceChromeProvider,
      { value: CHROME_VALUE },
      React.createElement(
        QueryClientProvider,
        { client },
        React.createElement(DecisionStoresProvider, null, element),
      ),
    ),
  );
  if (options.withNuqs === false) {
    return renderToStaticMarkup(wrapped);
  }
  return renderToStaticMarkup(
    React.createElement(NuqsTestingAdapter, {
      searchParams: options.searchParams ?? {},
      children: wrapped,
    }),
  );
}

describe("B05 Memory, Knowledge, Agents, and Conversation Panels", () => {
  test("[control:b05-memory-model] enforces memory version guards, scope URL sync, unparseable-2xx retry retention, and SSR hiding on error", async () => {
    expect(
      evaluateMemoryVersionGuard({
        conflictVersion: null,
        observedVersion: 2,
        currentVersion: 2,
        replacing: false,
        observedTargetVersion: undefined,
        currentTargetVersion: undefined,
        hasTarget: false,
        busy: false,
        recovering: false,
        unavailable: false,
      }),
    ).toEqual({ targetChanged: false, changed: false, blocked: false });

    expect(
      evaluateMemoryVersionGuard({
        conflictVersion: null,
        observedVersion: 2,
        currentVersion: 3,
        replacing: false,
        observedTargetVersion: undefined,
        currentTargetVersion: undefined,
        hasTarget: false,
        busy: false,
        recovering: false,
        unavailable: false,
      }),
    ).toEqual({ targetChanged: false, changed: true, blocked: true });

    expect(
      evaluateMemoryVersionGuard({
        conflictVersion: null,
        observedVersion: 1,
        currentVersion: 1,
        replacing: true,
        observedTargetVersion: 1,
        currentTargetVersion: 2,
        hasTarget: true,
        busy: false,
        recovering: false,
        unavailable: false,
      }),
    ).toEqual({ targetChanged: true, changed: true, blocked: true });

    expect(
      evaluateMemoryVersionGuard({
        conflictVersion: null,
        observedVersion: 1,
        currentVersion: 1,
        replacing: true,
        observedTargetVersion: undefined,
        currentTargetVersion: undefined,
        hasTarget: false,
        busy: false,
        recovering: false,
        unavailable: false,
      }).blocked,
    ).toBe(true);

    expect(availableMemoryActions("proposed", true)).toEqual([
      "update",
      "confirm",
      "reject",
    ]);
    expect(availableMemoryActions("proposed", false)).toEqual(["update"]);
    expect(availableMemoryActions("active", true)).toEqual([
      "update",
      "dispute",
      "supersede",
      "archive",
    ]);
    expect(availableMemoryActions("disputed", true)).toEqual([
      "resolve",
      "supersede",
      "archive",
    ]);
    expect(availableMemoryActions("archived", true)).toEqual([]);

    expect(shouldSyncStandaloneMemoryUrl(undefined)).toBe(true);
    expect(shouldSyncStandaloneMemoryUrl(CONV_ID)).toBe(false);
    expect(parseMemoryScopeParam("workspace")).toBe("workspace");
    expect(parseMemoryScopeParam("invalid")).toBe("personal");
    expect(memoryVisibilitySummary("personal", "fact")).toBe("Owner only");
    expect(memoryVisibilitySummary("workspace", "decision")).toBe(
      "Owner or admin approval",
    );
    expect(memoryVisibilitySummary("conversation", "instruction")).toBe(
      "Human member approval",
    );

    const record = makeMemoryRecord();
    const detailDto: GetMemoryResponseDto = {
      record,
      latestSources: [
        { index: 0, redacted: true, reason: "access_lost" },
        {
          index: 1,
          redacted: false,
          kind: "url",
          url: "https://nech.ai",
          verified: false,
        },
      ],
      openConflict: null,
    };
    expect(editableMemoryHead(detailDto).sources).toEqual([]);

    const prevFetch = globalThis.fetch;
    globalThis.fetch = Object.assign(
      async () =>
        new Response(JSON.stringify({ unexpected: true }), { status: 201 }),
      { preconnect: prevFetch.preconnect },
    );
    try {
      const createRes = await submitMemoryCreate({
        workspaceSlug: "team",
        payload: { title: "Memo" },
        idempotencyKey: "k1",
      });
      const actionRes = await submitMemoryAction({
        workspaceSlug: "team",
        memoryId: MEMORY_ID,
        fields: { action: "archive", expectedVersion: 2 },
        idempotencyKey: "k2",
      });
      const extractRes = await submitMemoryExtract({
        workspaceSlug: "team",
        payload: {
          conversationId: CONV_ID,
          scope: "conversation",
          messageIds: [MSG_ID],
        },
        idempotencyKey: "k3",
      });
      for (const res of [createRes, actionRes, extractRes]) {
        expect(res.ok).toBe(false);
        if (!res.ok) {
          expect(res.status).toBeNull();
          expect(isAmbiguousSubmissionStatus(res.status)).toBe(true);
        }
      }
    } finally {
      globalThis.fetch = prevFetch;
    }

    const standaloneHtml = renderWithProviders(
      React.createElement(MemoryPanel, { view: CHROME_VIEW }),
      { searchParams: { scope: "workspace", memoryId: MEMORY_ID } },
    );
    expect(standaloneHtml).toContain("Memory");
    expect(standaloneHtml).toContain("Personal");
    expect(standaloneHtml).toContain("Workspace");

    const embeddedHtml = renderWithProviders(
      React.createElement(MemoryPanel, {
        view: CHROME_VIEW,
        conversationId: CONV_ID,
      }),
      { withNuqs: false },
    );
    expect(embeddedHtml).toContain("Memory");
    expect(embeddedHtml).not.toContain('role="tab"');

    const threadHtml = renderWithProviders(
      React.createElement(ThreadMemoryActions, {
        conversationId: CONV_ID,
        messages: [makeMessage()],
      }),
      { withNuqs: false },
    );
    expect(threadHtml).toContain("Extract memories");
    expect(threadHtml).toContain("Save as memory");

    const erroredClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    erroredClient.setQueryData(["memory-detail", "team", MEMORY_ID], {
      ...detailDto,
      record: makeMemoryRecord({ title: "STALE_MEMORY_SHOULD_HIDE" }),
    });
    const detailQuery = erroredClient
      .getQueryCache()
      .find({ queryKey: ["memory-detail", "team", MEMORY_ID] });
    detailQuery?.setState({
      status: "error",
      error: new Error("Memory refetch failed"),
      fetchStatus: "idle",
    });
    const erroredDetailHtml = renderWithProviders(
      React.createElement(MemoryDetail, {
        id: MEMORY_ID,
        human: true,
        onChange: () => undefined,
      }),
      { queryClient: erroredClient, withNuqs: false },
    );
    expect(erroredDetailHtml).toContain("Memory refetch failed");
    expect(erroredDetailHtml).not.toContain("STALE_MEMORY_SHOULD_HIDE");
  });

  test("[control:b05-knowledge-model] strips content on withheld outcomes, enforces standalone URL sync, retains keys on unparseable 2xx, and hides stale error details", async () => {
    for (const outcome of ["unknown", "restricted", "declined"] as const) {
      expect(outcomeCarriesContent(outcome)).toBe(false);
      const payload = buildKnowledgeAnswerPayload({
        outcome,
        answer: "Should vanish",
        note: "Private note",
        asOfDate: "2026-12-19",
        sources: [{ kind: "url", url: "https://nech.ai" }],
        uncertaintiesText: "Line one",
      });
      expect(Object.keys(payload).sort()).toEqual(["action", "outcome"]);
      expect(payload).toEqual({ action: "answer", outcome });
    }

    const answered = buildKnowledgeAnswerPayload({
      outcome: "answered",
      answer: "All green",
      note: "Checked live",
      asOfDate: "2026-12-19",
      sources: [{ kind: "url", url: "https://nech.ai" }],
      uncertaintiesText: "One\n\nTwo",
    });
    expect(answered).toEqual({
      action: "answer",
      outcome: "answered",
      answer: "All green",
      note: "Checked live",
      asOfAt: "2026-12-19T00:00:00.000Z",
      sources: [{ kind: "url", url: "https://nech.ai" }],
      uncertainties: ["One", "Two"],
    });

    expect(shouldSyncStandaloneKnowledgeUrl(undefined)).toBe(true);
    expect(shouldSyncStandaloneKnowledgeUrl(CONV_ID)).toBe(false);
    expect(isValidSourceInput("url", "https://nech.ai/docs")).toBe(true);
    expect(isValidSourceInput("url", "http://nech.ai/docs")).toBe(false);
    expect(isValidSourceInput("message", MSG_ID)).toBe(true);
    expect(isValidSourceInput("message", "not-a-uuid")).toBe(false);

    const openReq = makeKnowledgeRequest();
    expect(canAnswerKnowledgeRequest(openReq, AGENT_ID)).toBe(true);
    expect(canAnswerKnowledgeRequest(openReq, VIEWER_ID)).toBe(false);
    expect(canCancelKnowledgeRequest(openReq, VIEWER_ID)).toBe(true);
    expect(canCancelKnowledgeRequest(openReq, AGENT_ID)).toBe(false);
    expect(
      canAnswerKnowledgeRequest(
        makeKnowledgeRequest({ status: "responded" }),
        AGENT_ID,
      ),
    ).toBe(false);

    const capturedBodies: unknown[] = [];
    const prevFetch = globalThis.fetch;
    globalThis.fetch = Object.assign(
      async (_input: string | URL | Request, init?: RequestInit) => {
        if (typeof init?.body === "string") {
          capturedBodies.push(JSON.parse(init.body));
        }
        return new Response(JSON.stringify({ unexpected: true }), {
          status: 201,
        });
      },
      { preconnect: prevFetch.preconnect },
    );
    try {
      const askRes = await submitKnowledgeQuestion({
        workspaceSlug: "team",
        payload: { question: "Q" },
        idempotencyKey: "k1",
      });
      const ansRes = await submitKnowledgeAnswer({
        workspaceSlug: "team",
        knowledgeRequestId: KNOWLEDGE_ID,
        payload: { action: "answer", outcome: "declined" },
        idempotencyKey: "k2",
      });
      await submitKnowledgeCancel({
        workspaceSlug: "team",
        knowledgeRequestId: KNOWLEDGE_ID,
      });
      for (const res of [askRes, ansRes]) {
        expect(res.ok).toBe(false);
        if (!res.ok) {
          expect(res.status).toBeNull();
          expect(isAmbiguousSubmissionStatus(res.status)).toBe(true);
        }
      }
      expect(capturedBodies[1]).toEqual({
        action: "answer",
        outcome: "declined",
        idempotencyKey: "k2",
      });
      expect(capturedBodies[2]).toEqual({ action: "cancel" });
    } finally {
      globalThis.fetch = prevFetch;
    }

    const erroredClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const staleDetail: GetKnowledgeRequestResponseDto = {
      request: makeKnowledgeRequest({
        question: "STALE_KNOWLEDGE_SHOULD_HIDE",
      }),
      response: null,
    };
    erroredClient.setQueryData(
      ["knowledge-detail", "team", KNOWLEDGE_ID],
      staleDetail,
    );
    const kQuery = erroredClient
      .getQueryCache()
      .find({ queryKey: ["knowledge-detail", "team", KNOWLEDGE_ID] });
    kQuery?.setState({
      status: "error",
      error: new Error("Knowledge refetch failed"),
      fetchStatus: "idle",
    });

    const erroredKnowledgeHtml = renderWithProviders(
      React.createElement(KnowledgePanel, { view: CHROME_VIEW }),
      {
        searchParams: { knowledgeRequestId: KNOWLEDGE_ID },
        queryClient: erroredClient,
      },
    );
    expect(erroredKnowledgeHtml).toContain("Knowledge refetch failed");
    expect(erroredKnowledgeHtml).not.toContain("STALE_KNOWLEDGE_SHOULD_HIDE");

    const embeddedKnowledgeHtml = renderWithProviders(
      React.createElement(KnowledgePanel, {
        view: CHROME_VIEW,
        conversationId: CONV_ID,
      }),
      { withNuqs: false },
    );
    expect(embeddedKnowledgeHtml).toContain("Knowledge");

    const sourceListHtml = renderToStaticMarkup(
      React.createElement(SourceList, {
        sources: [
          { index: 0, redacted: true, reason: "access_lost" },
          {
            index: 1,
            redacted: false,
            kind: "url",
            url: "https://nech.ai",
            verified: false,
          },
        ],
      }),
    );
    expect(sourceListHtml).toContain("Source unavailable · access_lost");
    expect(sourceListHtml).toContain("https://nech.ai");

    const sourceEditorHtml = renderToStaticMarkup(
      React.createElement(SourceEditor, {
        value: [],
        onChange: () => undefined,
        memory: true,
      }),
    );
    expect(sourceEditorHtml).toContain("Add source");

    const askHtml = renderWithProviders(
      React.createElement(AskQuestion, {
        view: CHROME_VIEW,
        onCreated: () => undefined,
        onClose: () => undefined,
      }),
      { withNuqs: false },
    );
    expect(askHtml).toContain("Ask question");
    const askIn = (conversationId: string) =>
      renderWithProviders(
        React.createElement(AskQuestion, {
          view: CHROME_VIEW,
          conversationId,
          onCreated: () => undefined,
          onClose: () => undefined,
        }),
        { withNuqs: false },
      ).includes("Keep an answer with a source as a fact of the channel");
    expect({
      channel: askIn(CHROME_VIEW.channels[0]?.conversationId ?? ""),
      directMessage: askIn(CHROME_VIEW.directMessages[0]?.conversationId ?? ""),
    }).toEqual({ channel: true, directMessage: false });
  });

  test("[control:b05-agents-model] gates knowledge-sources directory queries, admin edits, 409 conflicts, and SSR stale error hiding", async () => {
    const sources = { tab: "sources", kinds: ["agent"], domains: ["ops"] };
    expect(isSourcesQueryEnabled({ ...sources, tab: "sources" })).toBe(true);
    expect(isSourcesQueryEnabled({ ...sources, tab: "people" })).toBe(false);
    expect(
      isSourcesQueryEnabled({ ...sources, tab: "sources", kinds: [] }),
    ).toBe(false);
    expect(
      isSourcesQueryEnabled({ ...sources, tab: "sources", domains: [] }),
    ).toBe(false);

    expect(canAdminEditProfile(true, "agent")).toBe(true);
    expect(canAdminEditProfile(true, "service")).toBe(true);
    expect(canAdminEditProfile(true, "human")).toBe(false);
    expect(canAdminEditProfile(false, "agent")).toBe(false);

    const agentProfile = makeParticipantProfile();
    expect(canMessageOrAskProfile(agentProfile, VIEWER_ID)).toBe(true);
    expect(canMessageOrAskProfile(agentProfile, AGENT_ID)).toBe(false);
    expect(
      canMessageOrAskProfile(
        makeParticipantProfile({ active: false }),
        VIEWER_ID,
      ),
    ).toBe(false);

    expect(
      canMessageOrAskProfile(
        makeParticipantProfile({ kind: "external_contact" }),
        VIEWER_ID,
      ),
    ).toBe(false);

    expect(formatAgentOwnerLabel(null, PARTICIPANTS)).toBe("Unassigned");
    expect(formatAgentOwnerLabel(VIEWER_ID, PARTICIPANTS)).toBe(
      "Alice Owner (@alice)",
    );
    expect(formatAgentOwnerLabel(KNOWLEDGE_ID, PARTICIPANTS)).toBe(
      KNOWLEDGE_ID,
    );

    const adminPatch = resolveProfileSavePatch({
      self: false,
      observed: agentProfile,
      edited: { ...agentProfile, ownerParticipantId: MEMBER_ID },
    });
    expect(adminPatch).toEqual({
      expectedRevision: 3,
      ownerParticipantId: MEMBER_ID,
    });

    const prevFetch = globalThis.fetch;
    globalThis.fetch = Object.assign(
      async () => new Response(JSON.stringify({}), { status: 409 }),
      { preconnect: prevFetch.preconnect },
    );
    try {
      const conflictRes = await submitProfilePatch({
        workspaceSlug: "team",
        self: true,
        participantId: VIEWER_ID,
        patch: { expectedRevision: 1, description: "New" },
      });
      expect(conflictRes).toEqual({
        ok: false,
        status: 409,
        message: "This profile changed. Reload the profile before saving.",
      });
    } finally {
      globalThis.fetch = prevFetch;
    }

    const erroredClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const staleParticipant: GetParticipantResponseDto = {
      participant: makeParticipantProfile({
        displayName: "STALE_AGENT_SHOULD_HIDE",
      }),
    };
    erroredClient.setQueryData(
      ["agent-detail", "team", AGENT_ID],
      staleParticipant,
    );
    const aQuery = erroredClient
      .getQueryCache()
      .find({ queryKey: ["agent-detail", "team", AGENT_ID] });
    aQuery?.setState({
      status: "error",
      error: new Error("Profile refetch failed"),
      fetchStatus: "idle",
    });

    const agentsHtml = renderWithProviders(
      React.createElement(AgentsClient, {
        view: CHROME_VIEW,
        aiSetupLinks: {
          guideUrl: "https://nech.ai/start",
          mcpUrl: "https://api.nech.ai/mcp",
          docsUrl: "https://nech.ai/docs/api",
        },
      }),
      {
        searchParams: { participantId: AGENT_ID },
        queryClient: erroredClient,
      },
    );
    expect(agentsHtml).toContain("People and AI");
    expect(agentsHtml).toContain("Profile refetch failed");
    expect(agentsHtml).not.toContain("STALE_AGENT_SHOULD_HIDE");
  });

  test("[control:b05-conversations-model] enforces 1-to-1 DM, group DM external-contact, channel role, and instruction publish bounds", () => {
    const channelView = makeShellView("channel");
    const archivedView = makeShellView("archived_channel");
    const dmView = makeShellView("dm");
    const groupDmView = makeShellView("group_dm");

    if (
      channelView.activeConversation === null ||
      archivedView.activeConversation === null ||
      dmView.activeConversation === null ||
      groupDmView.activeConversation === null
    ) {
      throw new Error("Expected active conversations in test fixtures");
    }

    const channelPerms = deriveConversationPermissions({
      active: channelView.activeConversation,
      viewer: channelView.viewer,
    });
    expect(channelPerms.canManageChannel).toBe(true);
    expect(channelPerms.canAddMember).toBe(true);
    expect(channelPerms.canLeave).toBe(true);

    const archivedPerms = deriveConversationPermissions({
      active: archivedView.activeConversation,
      viewer: archivedView.viewer,
    });
    expect(archivedPerms.isArchived).toBe(true);
    expect(archivedPerms.canManageChannel).toBe(false);
    expect(archivedPerms.canAddMember).toBe(false);
    expect(archivedPerms.canLeave).toBe(false);

    const dmPerms = deriveConversationPermissions({
      active: dmView.activeConversation,
      viewer: dmView.viewer,
    });
    expect(dmPerms.isOneToOneDm).toBe(true);
    expect(dmPerms.canManageChannel).toBe(false);
    expect(dmPerms.canAddMember).toBe(false);
    expect(dmPerms.canLeave).toBe(false);

    const groupDmPerms = deriveConversationPermissions({
      active: groupDmView.activeConversation,
      viewer: groupDmView.viewer,
    });
    expect(groupDmPerms.isGroupDm).toBe(true);
    expect(groupDmPerms.canAddMember).toBe(true);
    expect(groupDmPerms.canLeave).toBe(true);

    const groupAddable = filterAddableParticipants(
      groupDmView.activeConversation,
      PARTICIPANTS,
      true,
    );
    expect(groupAddable.map((item) => item.participantId)).toEqual([MEMBER_ID]);

    expect(canToggleMemberRole(true, "human")).toBe(true);
    expect(canToggleMemberRole(true, "external_contact")).toBe(false);
    expect(canRemoveMember(true, GUEST_ID, VIEWER_ID)).toBe(true);
    expect(canRemoveMember(true, VIEWER_ID, VIEWER_ID)).toBe(false);
    expect(canPublishChannelInstructions(true, false, "Rules")).toBe(true);
    expect(canPublishChannelInstructions(true, true, "Rules")).toBe(false);
    expect(canPublishChannelInstructions(false, false, "Rules")).toBe(false);
    expect(canPublishChannelInstructions(true, false, "   ")).toBe(false);

    const membersHtml = renderWithProviders(
      React.createElement(ConversationMembersPanel, {
        view: channelView,
        onMutated: async () => undefined,
        onLeft: () => undefined,
      }),
      { withNuqs: false },
    );
    expect(membersHtml).toContain("Active members (2)");
    expect(membersHtml).toContain("Vendor Guest");
    expect(membersHtml).toContain("Leave channel");

    const dmMembersHtml = renderWithProviders(
      React.createElement(ConversationMembersPanel, {
        view: dmView,
        onMutated: async () => undefined,
        onLeft: () => undefined,
      }),
      { withNuqs: false },
    );
    expect(dmMembersHtml).not.toContain("Leave channel");
    expect(dmMembersHtml).not.toContain("Leave group DM");

    const instructionsHtml = renderWithProviders(
      React.createElement(ChannelInstructionsPanel, {
        workspaceSlug: "team",
        conversationId: CONV_ID,
        instructions: makeInstructions(1),
        canPublish: true,
        isArchived: false,
        onPublished: async () => undefined,
      }),
      { withNuqs: false },
    );
    expect(instructionsHtml).toContain("Channel rule v1");
    expect(instructionsHtml).toContain("Publish v2");

    const archivedInstructionsHtml = renderWithProviders(
      React.createElement(ChannelInstructionsPanel, {
        workspaceSlug: "team",
        conversationId: CONV_ID,
        instructions: makeInstructions(1),
        canPublish: true,
        isArchived: true,
        onPublished: async () => undefined,
      }),
      { withNuqs: false },
    );
    expect(archivedInstructionsHtml).not.toContain("Publish v2");
  });

  test("[control:b05-module-size] every refactored B05 top-level and domain module stays at or below 400 lines", () => {
    const folders = ["memory", "knowledge", "agents", "conversations"] as const;
    const files: string[] = [
      join(APP_COMPONENTS_DIR, "memory-client.tsx"),
      join(APP_COMPONENTS_DIR, "knowledge-client.tsx"),
      join(APP_COMPONENTS_DIR, "agents-client.tsx"),
      join(APP_COMPONENTS_DIR, "conversation-panels.tsx"),
    ];
    for (const folder of folders) {
      const dir = join(APP_COMPONENTS_DIR, folder);
      for (const entry of readdirSync(dir)) {
        if (entry.endsWith(".ts") || entry.endsWith(".tsx")) {
          files.push(join(dir, entry));
        }
      }
    }
    expect(files.length).toBeGreaterThanOrEqual(24);
    for (const file of files) {
      const lines = readFileSync(file, "utf8").split("\n").length;
      expect(lines, `${file} has ${lines} lines`).toBeLessThanOrEqual(400);
    }
  });
});
