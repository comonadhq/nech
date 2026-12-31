import { describe, expect, test } from "bun:test";
import { STILL_READING } from "./still-reading";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type {
  ArtefactListItemDto,
  GetArtefactResponseDto,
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
import {
  buildUploadSignature,
  canDownloadArtefactVersion,
} from "../src/components/artefacts/artefacts-model";
import {
  canEditMessageCard,
  isMessageRedacted,
  renderMessageBlock,
} from "../src/components/feed/message-block-renderer";
import {
  submitHandoffCreate,
  submitHandoffExport,
} from "../src/components/handoffs/handoffs-api";
import { ChatMemoryProvider } from "../src/components/chat-memory-provider";
import { libraryPictureOf } from "../src/lib/library-picture";
import { M4ArtefactsClient } from "../src/components/m4-artefacts-client";
import {
  ArtefactAttachmentPicker,
  MessageCard,
  MessageFeed,
} from "../src/components/message-feed";
import { submitRequestCreate } from "../src/components/requests/requests-api";
import {
  WorkspaceChromeProvider,
  type WorkspaceChromeValue,
} from "../src/components/workspace-chrome";
import {
  isAmbiguousSubmissionStatus,
  parseGetArtefactResponse,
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
const HANDOFF_ID = "00000000-0000-4000-8000-000000000040";
const ARTEFACT_ID = "00000000-0000-4000-8000-000000000050";
const VERSION_ID = "00000000-0000-4000-8000-000000000051";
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

function makeShellView(
  messages: readonly WebConversationMessage[],
  archived = false,
): WorkspaceShellView {
  const channel = {
    groupPath: null,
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

const ROUTER: AppRouterInstance = {
  back: () => undefined,
  forward: () => undefined,
  refresh: () => undefined,
  push: () => undefined,
  replace: () => undefined,
  prefetch: () => undefined,
  bfcacheId: "test",
};

function inChat(element: React.ReactElement): React.ReactElement {
  return React.createElement(
    AppRouterContext.Provider,
    { value: ROUTER },
    React.createElement(ChatMemoryProvider, null, element),
  );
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
          inChat(element),
        ),
      ),
    }),
  );
}

describe("B04 Requests, Handoffs, Artefacts, and Message Feed refactor", () => {
  test("[control:library-picture-state] only the latest clean picture opens and a scan has no image yet", () => {
    const item = makeArtefactItem();
    if (!item.latestVersion) throw new Error("Expected a version");
    const version = {
      ...item.latestVersion,
      filename: "front.jpg",
      detectedMimeType: "image/jpeg",
      sizeBytes: 25 * 1024 * 1024,
    };
    const detail = {
      artefact: item,
      versions: [version],
      content: null,
      contentEncoding: null,
      contentTruncated: false,
      contentVersionNumber: 1,
      previewUnavailableReason: "unsupported_mime",
      picture: { width: 1800, height: 1200 },
    } as const;
    const read = (raw: unknown) => {
      const parsed = parseGetArtefactResponse(raw);
      if (!parsed) throw new Error("Expected file details");
      return libraryPictureOf(parsed);
    };
    expect(read(detail)).toMatchObject({
      key: VERSION_ID,
      shape: detail.picture,
      file: { state: "ready", versionNumber: 1, filename: "front.jpg" },
    });
    for (const scanStatus of ["pending", "scanning"]) {
      expect(
        read({ ...detail, versions: [{ ...version, scanStatus }] })?.file.state,
      ).toBe("checking");
    }
    for (const change of [
      { scanStatus: "scan_failed" },
      { scanStatus: "quarantined" },
      { revokedAt: item.createdAt },
      { artefactId: CONV_ID },
      { versionNumber: 2 },
    ])
      expect(
        read({ ...detail, versions: [{ ...version, ...change }] }),
      ).toBeNull();
    for (const change of [
      { artefact: { ...item, latestVersionNumber: 2 } },
      { artefact: { ...item, revokedAt: item.createdAt } },
      { contentVersionNumber: 2 },
      { picture: undefined },
      { picture: { width: 0, height: 100 } },
      { picture: { width: 200, height: "100" } },
    ])
      expect(read({ ...detail, ...change })).toBeNull();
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
    expect(html.match(/>Choose file</g)).toHaveLength(1);
    const picker = html.match(/<button\b[^>]*>Choose file<\/button>/)?.[0];
    const limitId = html.match(
      /<p\b[^>]* id="([^"]+)"[^>]*>Up to 25 MB<\/p>/,
    )?.[1];
    expect(limitId).toBeDefined();
    expect(picker).toContain(`aria-describedby="${limitId}"`);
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
            readers: {
              members: [],
              viewerParticipantId: shellView.viewer.participantId,
              channelLabel: "#general",
              isPrivate: false,
            },
            canWrite: true,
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
    const topLevelFiles = ["m4-artefacts-client.tsx", "message-feed.tsx"];
    const domainDirs = ["work", "artefacts", "feed"];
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

    expect(checkedPaths.length).toBeGreaterThanOrEqual(40);
    for (const filePath of checkedPaths) {
      const lines = readFileSync(filePath, "utf8").split("\n").length;
      expect(lines).toBeLessThanOrEqual(400);
    }
  });

  test("retains idempotency key after unparseable 2xx response across all three workflow submission helpers", async () => {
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

  test("hides stale artefact detail content after a failed refetch", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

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
              inChat(element),
            ),
          ),
        }),
      );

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
