import { describe, expect, test } from "bun:test";
import { STILL_READING } from "./still-reading";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type {
  ArtefactListItemDto,
  GetArtefactResponseDto,
  GetHandoffResponseDto,
  GetRequestStatusResponseDto,
  HandoffSummaryDto,
  MemoryRecordDto,
  RequestSummaryDto,
  WorkspaceShellParticipantDto,
} from "@nech/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  buildUploadSignature,
  canDownloadArtefactVersion,
} from "../src/components/artefacts/artefacts-model";
import { submitArtefactUpload } from "../src/components/artefacts/artefacts-api";
import {
  canEditMessageCard,
  isMessageRedacted,
  renderMessageBlock,
} from "../src/components/feed/message-block-renderer";
import {
  submitHandoffCreate,
  submitHandoffExport,
} from "../src/components/handoffs/handoffs-api";
import {
  buildCreateHandoffPayload,
  canSubmitHandoffPinReview,
  filterCleanHandoffArtefacts,
  isHandoffCreateLocked,
  memoryLiveStatusLabel,
  reconcilePinReviewAfterChange,
} from "../src/components/handoffs/handoffs-model";
import { M4ArtefactsClient } from "../src/components/m4-artefacts-client";
import { M4HandoffsClient } from "../src/components/m4-handoffs-client";
import { RequestsPanel } from "../src/components/m4-requests-client";
import {
  ArtefactAttachmentPicker,
  MessageCard,
  MessageFeed,
} from "../src/components/message-feed";
import { submitRequestCreate } from "../src/components/requests/requests-api";
import {
  buildCreateRequestPayload,
  evaluatePoolLeaseGuard,
  formatAssigneeLabel,
  formatPoolBadgeLabel,
  isLeaseBoundRequestAction,
  resolveRequestTransitionError,
  shouldSyncStandaloneRequestUrl,
} from "../src/components/requests/requests-model";
import {
  WorkspaceChromeProvider,
  type WorkspaceChromeValue,
} from "../src/components/workspace-chrome";
import {
  isAmbiguousSubmissionStatus,
  resolveSubmissionKey,
} from "../src/lib/m4-client-model";
import type { M4ConversationOption } from "../src/lib/m4-page-context";
import type {
  WebConversationMessage,
  WebStoredBlock,
  WorkspaceShellView,
} from "../src/lib/workspace-shell-model";
import { renderPage } from "./render-page";

const APP_COMPONENTS_DIR = resolve(import.meta.dir, "..", "src", "components");

const WS_ID = "00000000-0000-4000-8000-000000000001";
const CONV_ID = "00000000-0000-4000-8000-000000000010";
const VIEWER_ID = "00000000-0000-4000-8000-000000000020";
const OTHER_ID = "00000000-0000-4000-8000-000000000021";
const REQ_ID = "00000000-0000-4000-8000-000000000030";
const HANDOFF_ID = "00000000-0000-4000-8000-000000000040";
const ARTEFACT_ID = "00000000-0000-4000-8000-000000000050";
const VERSION_ID = "00000000-0000-4000-8000-000000000051";
const MEMORY_ID_1 = "00000000-0000-4000-8000-000000000061";
const MEMORY_ID_2 = "00000000-0000-4000-8000-000000000062";
const MSG_ID = "00000000-0000-4000-8000-000000000070";

const CONVERSATIONS: readonly M4ConversationOption[] = [
  {
    id: CONV_ID,
    kind: "public_channel",
    label: "#general",
    archived: false,
  },
];

const PARTICIPANTS: readonly WorkspaceShellParticipantDto[] = [
  {
    participantId: VIEWER_ID,
    kind: "human",
    displayName: "Alice",
    handle: "alice",
    role: "admin",
  },
  {
    participantId: OTHER_ID,
    kind: "agent",
    displayName: "Scout Bot",
    handle: "scout",
    role: "member",
  },
];

function makeRequestSummary(
  overrides: Partial<RequestSummaryDto> = {},
): RequestSummaryDto {
  return {
    id: REQ_ID,
    conversationId: CONV_ID,
    correlationId: REQ_ID,
    requesterParticipantId: VIEWER_ID,
    assigneeParticipantId: null,
    awaiting: null,
    claimable: true,
    requiredCapabilities: ["sql"],
    lease: { token: 3, expiresAt: "2026-12-19T12:00:00.000Z" },
    overdue: false,
    status: "accepted",
    title: "Verify release checklist",
    requiresReview: true,
    expiresAt: "2026-12-20T10:00:00.000Z",
    terminalAt: null,
    transitionCount: 2,
    createdAt: "2026-12-19T10:00:00.000Z",
    updatedAt: "2026-12-19T10:05:00.000Z",
    ...overrides,
  };
}

function makeMemory(
  id: string,
  version: number,
  title: string,
): MemoryRecordDto {
  return {
    id,
    workspaceId: WS_ID,
    scope: "workspace",
    conversationId: null,
    title,
    summary: `Summary for ${title}`,
    body: `Body for ${title}`,
    kind: "decision",
    origin: "direct",
    status: "active",
    currentVersion: version,
    tags: [],
    knowledgeDomains: [],
    ownerParticipantId: VIEWER_ID,
    confirmedAt: "2026-12-19T09:05:00.000Z",
    confirmedByParticipantId: VIEWER_ID,
    replacesMemoryId: null,
    supersededByMemoryId: null,
    terminalAt: null,
    createdAt: "2026-12-19T09:00:00.000Z",
    updatedAt: "2026-12-19T09:10:00.000Z",
  };
}

function makeArtefactItem(
  overrides: Partial<ArtefactListItemDto> = {},
): ArtefactListItemDto {
  return {
    id: ARTEFACT_ID,
    conversationId: CONV_ID,
    createdByParticipantId: VIEWER_ID,
    title: "Release report",
    description: "Verification summary",
    latestVersionNumber: 1,
    requestId: null,
    sourceMessageId: null,
    revokeReason: null,
    revokedAt: null,
    revokedByParticipantId: null,
    isRestricted: false,
    createdAt: "2026-12-19T10:00:00.000Z",
    updatedAt: "2026-12-19T10:01:00.000Z",
    latestVersion: {
      id: VERSION_ID,
      artefactId: ARTEFACT_ID,
      versionNumber: 1,
      filename: "report.txt",
      declaredMimeType: "text/plain",
      detectedMimeType: "text/plain",
      sizeBytes: 128,
      sha256: "a".repeat(64),
      scanStatus: "clean",
      scanEngine: "clamav",
      scanVerdict: "clean",
      scannedAt: "2026-12-19T10:00:30.000Z",
      revokeReason: null,
      revokedAt: null,
      revokedByParticipantId: null,
      uploadedByParticipantId: VIEWER_ID,
      createdAt: "2026-12-19T10:00:00.000Z",
      updatedAt: "2026-12-19T10:00:30.000Z",
    },
    ...overrides,
  };
}

function makeHandoffSummary(): HandoffSummaryDto {
  return {
    id: HANDOFF_ID,
    workspaceId: WS_ID,
    conversationId: CONV_ID,
    senderParticipantId: VIEWER_ID,
    senderDisplayName: "Alice",
    recipientParticipantId: OTHER_ID,
    recipientDisplayName: "Scout Bot",
    requestId: null,
    originMessageId: MSG_ID,
    latestMessageId: MSG_ID,
    title: "Production launch handoff",
    objective: "Hand over rollout tasks",
    summary: "All checks green",
    expectedResult: "Confirm rollout",
    decisions: [],
    constraints: [],
    openQuestions: [],
    citations: [],
    resultSummary: null,
    status: "open",
    closedAt: null,
    createdAt: "2026-12-19T10:00:00.000Z",
    updatedAt: "2026-12-19T10:05:00.000Z",
  };
}

function makeShellView(
  messages: readonly WebConversationMessage[],
  archived = false,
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
    archivedAt: archived ? "2026-12-19T11:00:00.000Z" : null,
    unreadCount: 0,
    unreadMentionCount: 0,
    viewerRole: "owner" as const,
  };
  return {
    workspace: {
      id: WS_ID,
      slug: "team",
      name: "Team",
    },
    viewer: {
      participantId: VIEWER_ID,
      displayName: "Alice",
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
    directMessages: [],
    activeChannel: channel,
    activeConversation: {
      kind: "channel",
      channel,
      instructions: {
        conversationId: CONV_ID,
        latest: null,
        versions: [],
      },
      members: [],
    },
    participants: PARTICIPANTS,
    messages,
    nextBeforeSequence: null,
    memberships: [],
  };
}

const CHROME_SIDEBAR = makeShellView([]);
const CHROME_VALUE: WorkspaceChromeValue = {
  workspaceSlug: "team",
  status: "ready",
  sidebar: CHROME_SIDEBAR,
  viewerRole: "admin",
  viewer: CHROME_SIDEBAR.viewer,
  workspace: CHROME_SIDEBAR.workspace,
  realtimeStatus: "connected",
  refreshSidebar: async () => undefined,
  listeners: new Set(),
};

function makeMessage(
  overrides: {
    readonly id?: string;
    readonly sequence?: string;
    readonly blocks?: readonly [WebStoredBlock, ...WebStoredBlock[]];
  } = {},
): WebConversationMessage {
  return {
    id: overrides.id ?? MSG_ID,
    conversationId: CONV_ID,
    senderParticipantId: VIEWER_ID,
    senderDisplayName: "Alice",
    senderHandle: "alice",
    sequence: overrides.sequence ?? "1",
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
    blocks: overrides.blocks ?? [{ type: "text", text: "Hello team" }],
    mentions: [],
  };
}

function renderWithQueryAndNuqs(
  element: React.ReactElement,
  searchParams: Record<string, string> = {},
): string {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return renderToStaticMarkup(
    React.createElement(NuqsTestingAdapter, {
      searchParams,
      children: React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(
          WorkspaceChromeProvider,
          { value: CHROME_VALUE },
          element,
        ),
      ),
    }),
  );
}

describe("B04 Requests, Handoffs, Artefacts, and Message Feed refactor", () => {
  test("[control:b04-requests-model] enforces pool lease drift lock, standalone vs lockedId nuqs scoping, and SSR", () => {
    expect(
      evaluatePoolLeaseGuard({
        claimable: false,
        stale: true,
        observedToken: 1,
        currentToken: 2,
      }),
    ).toBe(false);
    expect(
      evaluatePoolLeaseGuard({
        claimable: true,
        stale: false,
        observedToken: 3,
        currentToken: 3,
      }),
    ).toBe(false);
    expect(
      evaluatePoolLeaseGuard({
        claimable: true,
        stale: false,
        observedToken: 3,
        currentToken: 4,
      }),
    ).toBe(true);
    expect(
      evaluatePoolLeaseGuard({
        claimable: true,
        stale: true,
        observedToken: 3,
        currentToken: 3,
      }),
    ).toBe(true);
    expect(
      evaluatePoolLeaseGuard({
        claimable: true,
        stale: false,
        observedToken: undefined,
        currentToken: 3,
      }),
    ).toBe(false);

    expect(shouldSyncStandaloneRequestUrl(undefined)).toBe(true);
    expect(shouldSyncStandaloneRequestUrl("")).toBe(true);
    expect(shouldSyncStandaloneRequestUrl(CONV_ID)).toBe(false);

    expect(isLeaseBoundRequestAction(true, "respond")).toBe(true);
    expect(isLeaseBoundRequestAction(true, "claim")).toBe(false);
    expect(isLeaseBoundRequestAction(false, "respond")).toBe(false);

    const poolReq = makeRequestSummary();
    expect(formatPoolBadgeLabel(poolReq)).toBe("Open pool");
    expect(
      formatAssigneeLabel(
        makeRequestSummary({ assigneeParticipantId: OTHER_ID }),
        new Map([[OTHER_ID, "Scout Bot"]]),
      ),
    ).toBe("Claimed pool (Scout Bot)");

    expect(
      buildCreateRequestPayload({
        conversationId: CONV_ID,
        pool: true,
        assigneeId: OTHER_ID,
        requiredCapabilities: ["sql", "ops"],
        title: "  Check logs  ",
        body: "  Inspect errors  ",
        requiresReview: false,
      }),
    ).toEqual({
      conversationId: CONV_ID,
      claimable: true,
      requiredCapabilities: ["sql", "ops"],
      title: "Check logs",
      body: "Inspect errors",
      requiresReview: false,
    });

    expect(
      resolveRequestTransitionError({
        status: 409,
        raw: { error: { code: "CLAIM_LEASE_STALE", message: "stale" } },
        claimable: true,
        needsToken: true,
        requiredCapabilities: ["sql"],
        viewerCapabilities: [],
      }),
    ).toEqual({
      message: "Your claim lease is no longer current. Reload the request.",
      markStale: true,
      markMissing: false,
    });
    expect(
      resolveRequestTransitionError({
        status: 403,
        raw: {
          error: { code: "CLAIM_CAPABILITY_MISSING", message: "missing" },
        },
        claimable: true,
        needsToken: false,
        requiredCapabilities: ["sql", "deploy"],
        viewerCapabilities: ["sql"],
      }),
    ).toEqual({
      message: "Missing capabilities · deploy",
      markStale: false,
      markMissing: true,
    });

    const standaloneHtml = renderWithQueryAndNuqs(
      React.createElement(RequestsPanel, {
        workspaceSlug: "team",
        viewerParticipantId: VIEWER_ID,
        canManageWorkspace: true,
        conversations: CONVERSATIONS,
        participants: PARTICIPANTS,
        initialRequests: [poolReq],
        initialSelectedRequestId: REQ_ID,
      }),
      { requestId: REQ_ID },
    );
    expect(standaloneHtml).toContain("<main");
    expect(standaloneHtml).toContain("Verify release checklist");
    expect(standaloneHtml).toContain('data-testid="requests-list"');

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const embeddedHtml = renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(
          WorkspaceChromeProvider,
          { value: CHROME_VALUE },
          React.createElement(RequestsPanel, {
            lockedId: CONV_ID,
            workspaceSlug: "team",
            viewerParticipantId: VIEWER_ID,
            canManageWorkspace: true,
            conversations: CONVERSATIONS,
            participants: PARTICIPANTS,
            initialRequests: [poolReq],
            initialSelectedRequestId: REQ_ID,
          }),
        ),
      ),
    );
    expect(embeddedHtml).toContain("<section");
    expect(embeddedHtml).not.toContain("<main");
    expect(embeddedHtml).toContain("Verify release checklist");
  });

  test("[control:b04-handoffs-model] enforces 409 pin-review lock, clean artefact filtering, status labels, and SSR", () => {
    expect(
      canSubmitHandoffPinReview({
        pinCount: 2,
        availableReviewCount: 1,
        reviewActive: true,
      }),
    ).toBe(false);
    expect(
      canSubmitHandoffPinReview({
        pinCount: 2,
        availableReviewCount: 2,
        reviewActive: true,
      }),
    ).toBe(true);
    expect(
      canSubmitHandoffPinReview({
        pinCount: 2,
        availableReviewCount: 2,
        reviewActive: false,
      }),
    ).toBe(false);

    expect(isHandoffCreateLocked(false, true)).toBe(true);
    expect(isHandoffCreateLocked(true, false)).toBe(true);
    expect(isHandoffCreateLocked(false, false)).toBe(false);

    expect(memoryLiveStatusLabel("disputed")).toBe("disputed");
    expect(memoryLiveStatusLabel("superseded")).toBe("superseded since");
    expect(memoryLiveStatusLabel("archived")).toBe("archived since");
    expect(memoryLiveStatusLabel("proposed")).toBe("proposed");

    const cleanArt = makeArtefactItem();
    const pendingArt = makeArtefactItem({
      id: "00000000-0000-4000-8000-000000000052",
      latestVersion: {
        id: "00000000-0000-4000-8000-000000000059",
        artefactId: "00000000-0000-4000-8000-000000000052",
        versionNumber: 1,
        filename: "pending.txt",
        declaredMimeType: "text/plain",
        detectedMimeType: "text/plain",
        sizeBytes: 128,
        sha256: "b".repeat(64),
        scanStatus: "pending",
        scanEngine: null,
        scanVerdict: null,
        scannedAt: null,
        revokeReason: null,
        revokedAt: null,
        revokedByParticipantId: null,
        uploadedByParticipantId: VIEWER_ID,
        createdAt: "2026-12-19T10:00:00.000Z",
        updatedAt: "2026-12-19T10:00:00.000Z",
      },
    });
    const restrictedArt = makeArtefactItem({
      id: "00000000-0000-4000-8000-000000000053",
      isRestricted: true,
    });
    const clean = filterCleanHandoffArtefacts([
      cleanArt,
      pendingArt,
      restrictedArt,
    ]);
    expect(clean.map((a) => a.id)).toEqual([ARTEFACT_ID]);

    const mem1 = makeMemory(MEMORY_ID_1, 1, "Policy A");
    const mem1v2 = makeMemory(MEMORY_ID_1, 2, "Policy A");
    const mem2 = makeMemory(MEMORY_ID_2, 1, "Policy B");
    expect(
      reconcilePinReviewAfterChange([mem1, mem2], [mem1], [mem1v2]),
    ).toEqual([mem1v2]);

    const payload = buildCreateHandoffPayload({
      conversationId: CONV_ID,
      recipientId: OTHER_ID,
      linkedRequestId: "none",
      title: "  Shift handoff  ",
      objective: "  Keep monitors green  ",
      summary: "  All healthy  ",
      expectedResult: "  Ack  ",
      decisionsText: "Keep blue-green\nLog errors",
      constraintsText: "No downtime",
      selectedArtefactIds: [ARTEFACT_ID],
      cleanArtefacts: clean,
      pins: [mem1v2],
    });
    expect(payload).toMatchObject({
      conversationId: CONV_ID,
      recipientParticipantId: OTHER_ID,
      title: "Shift handoff",
      decisions: ["Keep blue-green", "Log errors"],
      constraints: ["No downtime"],
      memories: [{ memoryId: MEMORY_ID_1, expectedVersion: 2 }],
      items: [
        {
          itemKind: "artefact_version",
          artefactId: ARTEFACT_ID,
          artefactVersionId: VERSION_ID,
        },
      ],
    });

    const html = renderWithQueryAndNuqs(
      React.createElement(M4HandoffsClient, {
        workspaceSlug: "team",
        viewerParticipantId: VIEWER_ID,
        canManageWorkspace: true,
        conversations: CONVERSATIONS,
        participants: PARTICIPANTS,
        initialHandoffs: [makeHandoffSummary()],
        initialRequests: [makeRequestSummary()],
        initialArtefacts: [cleanArt],
        initialSelectedHandoffId: HANDOFF_ID,
      }),
      { handoffId: HANDOFF_ID },
    );
    expect(html).toContain("Production launch handoff");
    expect(html).toContain('data-testid="handoffs-list"');
    expect(html).toContain("Create handoff");
  });

  test("[control:b04-artefacts-model] enforces clean unrevoked download gating, upload signature stability, and WCAG 2.5.3 label-in-name", () => {
    expect(
      canDownloadArtefactVersion({
        artefactRevoked: false,
        versionRevoked: false,
        scanStatus: "clean",
      }),
    ).toBe(true);
    for (const scanStatus of ["pending", "infected", "failed"]) {
      expect(
        canDownloadArtefactVersion({
          artefactRevoked: false,
          versionRevoked: false,
          scanStatus,
        }),
      ).toBe(false);
    }
    expect(
      canDownloadArtefactVersion({
        artefactRevoked: true,
        versionRevoked: false,
        scanStatus: "clean",
      }),
    ).toBe(false);
    expect(
      canDownloadArtefactVersion({
        artefactRevoked: false,
        versionRevoked: true,
        scanStatus: "clean",
      }),
    ).toBe(false);

    const fileA = new File(["hello"], "report.txt", {
      type: "text/plain",
      lastModified: 1700000000000,
    });
    const fileB = new File(["world!"], "report.txt", {
      type: "text/plain",
      lastModified: 1700000000000,
    });
    const sig1 = buildUploadSignature({
      conversationId: CONV_ID,
      title: "  Report  ",
      description: "  Notes  ",
      file: fileA,
    });
    const sig2 = buildUploadSignature({
      conversationId: CONV_ID,
      title: "Report",
      description: "Notes",
      file: fileA,
    });
    const sig3 = buildUploadSignature({
      conversationId: CONV_ID,
      title: "Report",
      description: "Notes",
      file: fileB,
    });
    expect(sig1).toBe(sig2);
    expect(sig1).not.toBe(sig3);

    const html = renderWithQueryAndNuqs(
      React.createElement(M4ArtefactsClient, {
        workspaceSlug: "team",
        viewerParticipantId: VIEWER_ID,
        canManageWorkspace: true,
        conversations: CONVERSATIONS,
        initialArtefacts: [makeArtefactItem()],
        initialSelectedArtefactId: ARTEFACT_ID,
      }),
      { artefactId: ARTEFACT_ID },
    );
    expect(html).toContain('id="artefact-file-input"');
    expect(html).toContain(">Choose file</label>");
    expect(html).toContain(">Choose file</button>");
    expect(html).toContain('data-testid="artefacts-list"');
    expect(html).toContain("Release report");
  });

  test("[control:b04-feed-model] forbids editing immutable or redacted rows and preserves provider-free SSR and exports", () => {
    expect(
      canEditMessageCard({
        status: "live",
        kind: "message",
        isAuthor: true,
        canSend: true,
        isArchived: false,
        isRedacted: false,
      }),
    ).toBe(true);
    expect(
      canEditMessageCard({
        status: "deleted",
        kind: "message",
        isAuthor: true,
        canSend: true,
        isArchived: false,
        isRedacted: false,
      }),
    ).toBe(false);
    expect(
      canEditMessageCard({
        status: "live",
        kind: "event",
        isAuthor: true,
        canSend: true,
        isArchived: false,
        isRedacted: false,
      }),
    ).toBe(false);
    expect(
      canEditMessageCard({
        status: "live",
        kind: "message",
        isAuthor: true,
        canSend: true,
        isArchived: true,
        isRedacted: false,
      }),
    ).toBe(false);
    expect(
      canEditMessageCard({
        status: "live",
        kind: "message",
        isAuthor: true,
        canSend: true,
        isArchived: false,
        isRedacted: true,
      }),
    ).toBe(false);
    expect(
      canEditMessageCard({
        status: "live",
        kind: "message",
        isAuthor: false,
        canSend: true,
        isArchived: false,
        isRedacted: false,
      }),
    ).toBe(false);

    expect(
      isMessageRedacted(
        [{ type: "redacted", reason: "correlated_redaction" }],
        false,
      ),
    ).toBe(true);
    expect(isMessageRedacted([{ type: "text", text: "ok" }], true)).toBe(true);
    expect(isMessageRedacted([{ type: "text", text: "ok" }], false)).toBe(
      false,
    );

    const unsupportedHtml = renderPage(
      renderMessageBlock(
        "team",
        MSG_ID,
        { type: "unsupported", rawType: "poll_v2" },
        0,
        [],
      ),
    );
    expect(unsupportedHtml).toContain("Unsupported content block (poll_v2).");

    const liveMsg = makeMessage();
    const redactedMsg = makeMessage({
      id: "00000000-0000-4000-8000-000000000071",
      sequence: "2",
      blocks: [{ type: "redacted", reason: "correlated_redaction" }],
    });
    const shellView = makeShellView([liveMsg, redactedMsg]);
    const feedHtml = renderPage(
      React.createElement(
        WorkspaceChromeProvider,
        { value: CHROME_VALUE },
        React.createElement(
          React.Fragment,
          null,
          React.createElement(MessageFeed, {
            reading: STILL_READING,
            workspaceSlug: "team",
            view: shellView,
            activeLabel: "#general",
            members: [],
            onOpenThread: () => undefined,
            onOpenRevisions: () => undefined,
            onMutated: async () => undefined,
          }),
          React.createElement(MessageCard, {
            workspaceSlug: "team",
            view: shellView,
            message: redactedMsg,
            members: [],
            onOpenRevisions: () => undefined,
            onMutated: async () => undefined,
          }),
          React.createElement(ArtefactAttachmentPicker, {
            artefacts: [
              {
                artefactId: ARTEFACT_ID,
                versionId: VERSION_ID,
                title: "Release report",
                filename: "report.txt",
                detectedMimeType: "text/plain",
                versionNumber: 1,
                sizeBytes: 128,
              },
            ],
            selectedVersionIds: [VERSION_ID],
            onChange: () => undefined,
          }),
        ),
      ),
    );
    expect(feedHtml).toContain('data-testid="message-feed"');
    expect(feedHtml).toContain("Hello team");
    expect(feedHtml).toContain("Content redacted");
    expect(feedHtml).toContain('data-testid="artefact-attachment-picker"');
    expect(feedHtml).toContain("report.txt (v1)");
  });

  test("[control:b04-module-size] keeps every refactored B04 workflow and feed module at or below 400 lines", () => {
    const topLevelFiles = [
      "m4-requests-client.tsx",
      "m4-handoffs-client.tsx",
      "m4-artefacts-client.tsx",
      "message-feed.tsx",
    ];
    const domainDirs = ["requests", "handoffs", "artefacts", "feed"];
    const checkedPaths: string[] = [];

    for (const file of topLevelFiles) {
      checkedPaths.push(join(APP_COMPONENTS_DIR, file));
    }
    for (const dir of domainDirs) {
      const fullDir = join(APP_COMPONENTS_DIR, dir);
      const entries = readdirSync(fullDir).filter(
        (name) => name.endsWith(".ts") || name.endsWith(".tsx"),
      );
      expect(entries.length).toBeGreaterThanOrEqual(5);
      for (const name of entries) {
        checkedPaths.push(join(fullDir, name));
      }
    }

    expect(checkedPaths.length).toBeGreaterThanOrEqual(28);
    for (const filePath of checkedPaths) {
      const lines = readFileSync(filePath, "utf8").split("\n").length;
      expect(lines).toBeLessThanOrEqual(400);
    }
  });

  test("retains idempotency key after unparseable 2xx response across all four workflow submission helpers", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = Object.assign(
      async () =>
        new Response(JSON.stringify({ unexpected: true }), {
          status: 201,
          headers: { "content-type": "application/json" },
        }),
      { preconnect: originalFetch.preconnect },
    );
    try {
      const file = new File(["hello"], "report.txt", { type: "text/plain" });
      const results = [
        await submitRequestCreate({
          workspaceSlug: "team",
          payload: { title: "Check" },
          idempotencyKey: "k1",
        }),
        await submitHandoffCreate({
          workspaceSlug: "team",
          payload: { title: "Handoff" },
          idempotencyKey: "k1",
        }),
        await submitHandoffExport({
          workspaceSlug: "team",
          handoffId: HANDOFF_ID,
          idempotencyKey: "k1",
        }),
        await submitArtefactUpload({
          workspaceSlug: "team",
          input: {
            conversationId: CONV_ID,
            title: "Report",
            description: "",
            file,
          },
          idempotencyKey: "k1",
        }),
      ];

      for (const result of results) {
        expect(result.ok).toBe(false);
        if (result.ok) continue;
        expect(result.status).toBeNull();
        expect(isAmbiguousSubmissionStatus(result.status)).toBe(true);
        const pending = isAmbiguousSubmissionStatus(result.status)
          ? { signature: "sig", key: "k1" }
          : null;
        expect(resolveSubmissionKey(pending, "sig", () => "k2").key).toBe("k1");
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("hides stale request, handoff, and artefact detail content after a failed refetch", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const requestDetail: GetRequestStatusResponseDto = {
      historyTruncated: false,
      request: {
        ...makeRequestSummary(),
        body: "Sensitive request secret body",
        input: {},
      },
      responses: [],
      transitions: [],
    };
    const handoffSummary = makeHandoffSummary();
    const returnConversation = {
      id: CONV_ID,
      kind: "public_channel" as const,
      name: "general",
      slug: "general",
    };
    const handoffDetail: GetHandoffResponseDto = {
      handoff: {
        ...handoffSummary,
        summary: "Confidential handoff summary body",
      },
      returnConversation,
      items: [],
      transitions: [],
      exports: [],
      markdown: "# Confidential handoff markdown",
      manifest: {
        schemaVersion: "nech.handoff.v1",
        handoff: {
          ...handoffSummary,
          summary: "Confidential handoff summary body",
        },
        returnConversation,
        items: [],
        redactedItemCount: 0,
        transitions: [],
      },
    };
    const artefactItem = makeArtefactItem();
    const artefactDetail: GetArtefactResponseDto = {
      artefact: {
        id: artefactItem.id,
        conversationId: artefactItem.conversationId,
        createdByParticipantId: artefactItem.createdByParticipantId,
        title: artefactItem.title,
        description: artefactItem.description,
        latestVersionNumber: artefactItem.latestVersionNumber,
        requestId: artefactItem.requestId,
        sourceMessageId: artefactItem.sourceMessageId,
        revokeReason: artefactItem.revokeReason,
        revokedAt: artefactItem.revokedAt,
        revokedByParticipantId: artefactItem.revokedByParticipantId,
        isRestricted: artefactItem.isRestricted,
        createdAt: artefactItem.createdAt,
        updatedAt: artefactItem.updatedAt,
      },
      versions: artefactItem.latestVersion ? [artefactItem.latestVersion] : [],
      content: "Confidential artefact preview payload",
      contentEncoding: "utf8",
      contentTruncated: false,
      contentVersionNumber: 1,
      previewUnavailableReason: null,
    };

    const seedAndFail = async <T>(
      queryKey: readonly unknown[],
      value: T,
      errorMessage: string,
    ): Promise<void> => {
      await queryClient.fetchQuery({
        queryKey,
        queryFn: async () => value,
      });
      await queryClient
        .fetchQuery({
          queryKey,
          queryFn: async () => {
            throw new Error(errorMessage);
          },
          staleTime: 0,
        })
        .catch(() => undefined);
    };

    await seedAndFail(
      ["request-detail", "team", REQ_ID],
      requestDetail,
      "Request access revoked",
    );
    await seedAndFail(
      ["handoff-detail", "team", HANDOFF_ID],
      handoffDetail,
      "Handoff access revoked",
    );
    await seedAndFail(
      ["artefact-detail", "team", ARTEFACT_ID],
      artefactDetail,
      "Artefact access revoked",
    );

    const renderWithExistingClient = (
      element: React.ReactElement,
      searchParams: Record<string, string>,
    ): string =>
      renderToStaticMarkup(
        React.createElement(NuqsTestingAdapter, {
          searchParams,
          children: React.createElement(
            QueryClientProvider,
            { client: queryClient },
            React.createElement(
              WorkspaceChromeProvider,
              { value: CHROME_VALUE },
              element,
            ),
          ),
        }),
      );

    const requestHtml = renderWithExistingClient(
      React.createElement(RequestsPanel, {
        workspaceSlug: "team",
        viewerParticipantId: VIEWER_ID,
        canManageWorkspace: true,
        conversations: CONVERSATIONS,
        participants: PARTICIPANTS,
        initialRequests: [makeRequestSummary()],
        initialSelectedRequestId: REQ_ID,
      }),
      { requestId: REQ_ID },
    );
    expect(requestHtml).toContain("Request access revoked");
    expect(requestHtml).not.toContain("Sensitive request secret body");

    const handoffHtml = renderWithExistingClient(
      React.createElement(M4HandoffsClient, {
        workspaceSlug: "team",
        viewerParticipantId: VIEWER_ID,
        canManageWorkspace: true,
        conversations: CONVERSATIONS,
        participants: PARTICIPANTS,
        initialHandoffs: [handoffSummary],
        initialRequests: [makeRequestSummary()],
        initialArtefacts: [artefactItem],
        initialSelectedHandoffId: HANDOFF_ID,
      }),
      { handoffId: HANDOFF_ID },
    );
    expect(handoffHtml).toContain("Handoff access revoked");
    expect(handoffHtml).not.toContain("Confidential handoff summary body");

    const artefactHtml = renderWithExistingClient(
      React.createElement(M4ArtefactsClient, {
        workspaceSlug: "team",
        viewerParticipantId: VIEWER_ID,
        canManageWorkspace: true,
        conversations: CONVERSATIONS,
        initialArtefacts: [artefactItem],
        initialSelectedArtefactId: ARTEFACT_ID,
      }),
      { artefactId: ARTEFACT_ID },
    );
    expect(artefactHtml).toContain("Artefact access revoked");
    expect(artefactHtml).not.toContain("Confidential artefact preview payload");
  });
});
