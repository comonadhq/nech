import { describe, expect, test } from "bun:test";
import { PARTICIPANT_SCOPES } from "@nech/auth";
import { NextRequest } from "next/server";
import { ALL_PARTICIPANT_SCOPES } from "../src/lib/connections-model";
import * as downloadArtefactModule from "../src/app/api/workspaces/[workspaceSlug]/artefacts/[artefactId]/download/route";
import { POST as postArtefactRoute } from "../src/app/api/workspaces/[workspaceSlug]/artefacts/route";
import { downloadArtefactBinary } from "../src/lib/api-client";
import { POST as postHandoffActionRoute } from "../src/app/api/workspaces/[workspaceSlug]/handoffs/[handoffId]/route";
import { GET as getHandoffExportRoute } from "../src/app/api/workspaces/[workspaceSlug]/handoffs/[handoffId]/export/route";
import { POST as postHandoffRoute } from "../src/app/api/workspaces/[workspaceSlug]/handoffs/route";
import { POST as postRequestActionRoute } from "../src/app/api/workspaces/[workspaceSlug]/requests/[requestId]/route";
import { POST as postRequestRoute } from "../src/app/api/workspaces/[workspaceSlug]/requests/route";
import {
  createFilterListGuard,
  createLatestRequestGuard,
  createSelectionDetailGuard,
  filterAttachableCleanArtefacts,
  getAssigneeRequestActions,
  getRecipientHandoffActions,
  isAmbiguousSubmissionStatus,
  memoryStatusTone,
  mergePaginatedItemsById,
  parseGetHandoffResponse,
  parseHandoffManifestMemory,
  parseGetRequestStatusResponse,
  parseListArtefactsResponse,
  parseListRequestsResponse,
  realtimeStatusBadgeTone,
  resolveActiveDetail,
  resolveCursorForFilter,
  resolveSubmissionKey,
} from "../src/lib/m4-client-model";
import {
  createPendingSubmission,
  toRetrySendInput,
} from "../src/lib/pending-send";
import { parseRealtimeEventFrame } from "../src/lib/realtime-client";
import {
  DEFAULT_AUTH_RETURN_PATH,
  sanitizeReturnUrl,
} from "../src/lib/return-url";
import {
  buildEditMessagePatchBody,
  canViewerDeleteMessage,
  composeShellMessage,
  parseConversationMessage,
  parseEditMessageResponse,
  parseListMessageRevisionsResponse,
  parseSearchMessagesResponse,
  selectExplicitEditMentions,
  type WorkspaceShellView,
} from "../src/lib/workspace-shell-model";

const WS_ID = "11111111-1111-4111-8111-111111111111";
const CONV_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";
const ART_ID = "44444444-4444-4444-8444-444444444444";
const VER_ID = "55555555-5555-4555-8555-555555555555";
const HANDOFF_ID = "66666666-6666-4666-8666-666666666666";
const REQ_ID = "77777777-7777-4777-8777-777777777777";
const MSG_ID = "88888888-8888-4888-8888-888888888888";

const BASE_VIEW: WorkspaceShellView = {
  workspace: { id: WS_ID, slug: "acme-hq", name: "Acme HQ" },
  viewer: {
    participantId: USER_ID,
    handle: "alice",
    displayName: "Alice",
    kind: "human",
    role: "member",
    description: null,
    capabilities: [],
    knowledgeDomains: [],
    profileRevision: 0,
    canSend: true,
    canManageWorkspace: false,
    canCreateChannel: true,
    canCreateDm: true,
  },
  channels: [
    {
      conversationId: CONV_ID,
      slug: "general",
      name: "General",
      purpose: "Main",
      kind: "public_channel",
      lastSequence: "2",
      lastReadSequence: "2",
      unreadCount: 0,
      unreadMentionCount: 0,
      instructionVersion: 0,
      archivedAt: null,
      viewerRole: "member",
    },
  ],
  discoverableChannels: [],
  directMessages: [],
  participants: [],
  activeChannel: {
    conversationId: CONV_ID,
    slug: "general",
    name: "General",
    purpose: "Main",
    kind: "public_channel",
    lastSequence: "2",
    lastReadSequence: "2",
    unreadCount: 0,
    unreadMentionCount: 0,
    instructionVersion: 0,
    archivedAt: null,
    viewerRole: "member",
  },
  activeConversation: null,
  messages: [],
  nextBeforeSequence: null,
  memberships: [],
};

describe("apps/app B13 M4 web return-urls, realtime frames, models, attachments, and BFF guards", () => {
  test("[control:b13-web-return-url] sanitizeReturnUrl allows M4 workspace paths with canonical UUID query params and blocks traversal or arbitrary params", () => {
    expect(sanitizeReturnUrl("/w/acme-hq/requests")).toBe(
      "/w/acme-hq/requests",
    );
    expect(sanitizeReturnUrl("/w/acme-hq/artefacts")).toBe(
      "/w/acme-hq/artefacts",
    );
    expect(sanitizeReturnUrl("/w/acme-hq/handoffs")).toBe(
      "/w/acme-hq/handoffs",
    );
    expect(
      sanitizeReturnUrl(
        `/w/acme-hq/requests?requestId=${REQ_ID.toUpperCase()}&evil=1`,
      ),
    ).toBe(`/w/acme-hq/requests?requestId=${REQ_ID}`);
    expect(sanitizeReturnUrl(`/w/acme-hq/artefacts?artefactId=${ART_ID}`)).toBe(
      `/w/acme-hq/artefacts?artefactId=${ART_ID}`,
    );
    expect(
      sanitizeReturnUrl(`/w/acme-hq/handoffs?handoffId=${HANDOFF_ID}`),
    ).toBe(`/w/acme-hq/handoffs?handoffId=${HANDOFF_ID}`);
    expect(sanitizeReturnUrl("/w/acme-hq/handoffs?handoffId=not-a-uuid")).toBe(
      "/w/acme-hq/handoffs",
    );
    expect(sanitizeReturnUrl("/w/acme-hq/handoffs/../../evil")).toBe(
      DEFAULT_AUTH_RETURN_PATH,
    );
  });

  test("[control:b13-web-models] parses M4 SSE frames, handoff/artefact message blocks, edit revisions with artefact_ref, and clean attachable artefacts", () => {
    expect(
      parseRealtimeEventFrame({
        event: "request.updated",
        data: JSON.stringify({
          workspaceId: WS_ID,
          conversationId: CONV_ID,
          requestId: REQ_ID,
        }),
      }),
    ).toEqual({
      type: "request.updated",
      workspaceId: WS_ID,
      conversationId: CONV_ID,
      requestId: REQ_ID,
    });
    expect(
      parseRealtimeEventFrame({
        event: "artefact.updated",
        data: JSON.stringify({
          workspaceId: WS_ID,
          conversationId: CONV_ID,
          artefactId: ART_ID,
        }),
      }),
    ).toEqual({
      type: "artefact.updated",
      workspaceId: WS_ID,
      conversationId: CONV_ID,
      artefactId: ART_ID,
    });
    expect(
      parseRealtimeEventFrame({
        event: "handoff.updated",
        data: JSON.stringify({
          workspaceId: WS_ID,
          conversationId: CONV_ID,
          handoffId: HANDOFF_ID,
        }),
      }),
    ).toEqual({
      type: "handoff.updated",
      workspaceId: WS_ID,
      conversationId: CONV_ID,
      handoffId: HANDOFF_ID,
    });

    const handoffMsg = parseConversationMessage({
      status: "live",
      id: MSG_ID,
      conversationId: CONV_ID,
      senderParticipantId: USER_ID,
      senderDisplayName: "Alice",
      sequence: "5",
      postedAt: "2026-12-08T12:00:00.000Z",
      threadRootMessageId: null,
      broadcastToChannel: false,
      replyCount: 0,
      latestReplyAt: null,
      senderHandle: "bob",
      latestReply: null,
      revisionCount: 0,
      editedAt: null,
      deletedAt: null,
      kind: "handoff",
      requestId: null,
      handoffId: HANDOFF_ID,
      correlationId: HANDOFF_ID,
      causationId: null,
      blocks: [
        { type: "text", text: "Handoff created" },
        {
          type: "handoff_ref",
          handoffId: HANDOFF_ID,
          action: "create",
          status: "open",
        },
      ],
      mentions: [],
    });
    expect(handoffMsg?.status).toBe("live");
    if (handoffMsg?.status === "live") {
      expect(handoffMsg.kind).toBe("handoff");
      expect(handoffMsg.handoffId).toBe(HANDOFF_ID);
      expect(canViewerDeleteMessage(BASE_VIEW, handoffMsg)).toBe(false);
    }

    const artefactRefBlock = {
      type: "artefact_ref" as const,
      artefactId: ART_ID,
      versionId: VER_ID,
      versionNumber: 1,
      filename: "notes.txt",
      detectedMimeType: "text/plain",
      sizeBytes: 128,
      sha256: "a".repeat(64),
    };
    const edited = parseEditMessageResponse({
      id: MSG_ID,
      conversationId: CONV_ID,
      senderParticipantId: USER_ID,
      sequence: "6",
      revisionCount: 1,
      editedAt: "2026-12-08T12:05:00.000Z",
      postedAt: "2026-12-08T12:00:00.000Z",
      threadRootMessageId: null,
      broadcastToChannel: false,
      blocks: [{ type: "text", text: "Updated text" }, artefactRefBlock],
      mentionParticipantIds: [],
    });
    expect(edited?.blocks).toHaveLength(2);

    const revisions = parseListMessageRevisionsResponse({
      messageId: MSG_ID,
      conversationId: CONV_ID,
      revisionCount: 1,
      currentBlocks: [{ type: "text", text: "Updated text" }, artefactRefBlock],
      editedAt: "2026-12-08T12:05:00.000Z",
      revisions: [
        {
          id: "99999999-9999-4999-8999-999999999999",
          revisionNumber: 1,
          previousBlocks: [
            { type: "text", text: "Old text" },
            artefactRefBlock,
          ],
          editedByParticipantId: USER_ID,
          editedByDisplayName: "Alice",
          createdAt: "2026-12-08T12:05:00.000Z",
        },
      ],
    });
    expect(revisions?.revisions[0]?.previousBlocks).toHaveLength(2);

    const composed = composeShellMessage(BASE_VIEW, "With file", "idem-1", {
      artefactVersionIds: [VER_ID, VER_ID],
    });
    expect(composed.ok).toBe(true);
    if (composed.ok) {
      expect(composed.input.artefactVersionIds).toEqual([VER_ID]);
    }
    const pending = createPendingSubmission({
      idempotencyKey: "idem-1",
      conversationId: CONV_ID,
      channelSlug: "general",
      channelName: "General",
      text: "With file",
      artefactVersionIds: [VER_ID],
    });
    expect(toRetrySendInput(pending).artefactVersionIds).toEqual([VER_ID]);

    const parsedArtList = parseListArtefactsResponse({
      artefacts: [
        {
          id: ART_ID,
          conversationId: CONV_ID,
          requestId: null,
          sourceMessageId: null,
          title: "Clean doc",
          description: null,
          latestVersionNumber: 1,
          createdByParticipantId: USER_ID,
          revokedAt: null,
          revokedByParticipantId: null,
          revokeReason: null,
          isRestricted: false,
          createdAt: "2026-12-08T12:00:00.000Z",
          updatedAt: "2026-12-08T12:00:00.000Z",
          latestVersion: {
            id: VER_ID,
            artefactId: ART_ID,
            versionNumber: 1,
            filename: "notes.txt",
            declaredMimeType: "text/plain",
            detectedMimeType: "text/plain",
            sizeBytes: 42,
            sha256: "b".repeat(64),
            scanStatus: "clean",
            scanEngine: "builtin",
            scanVerdict: "clean",
            scannedAt: "2026-12-08T12:00:05.000Z",
            uploadedByParticipantId: USER_ID,
            revokedAt: null,
            revokedByParticipantId: null,
            revokeReason: null,
            createdAt: "2026-12-08T12:00:00.000Z",
            updatedAt: "2026-12-08T12:00:05.000Z",
          },
        },
        {
          id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          conversationId: CONV_ID,
          requestId: null,
          sourceMessageId: null,
          title: "Pending doc",
          description: null,
          latestVersionNumber: 1,
          createdByParticipantId: USER_ID,
          revokedAt: null,
          revokedByParticipantId: null,
          revokeReason: null,
          isRestricted: false,
          createdAt: "2026-12-08T12:00:00.000Z",
          updatedAt: "2026-12-08T12:00:00.000Z",
          latestVersion: {
            id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
            artefactId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            versionNumber: 1,
            filename: "pending.txt",
            declaredMimeType: "text/plain",
            detectedMimeType: "text/plain",
            sizeBytes: 10,
            sha256: "c".repeat(64),
            scanStatus: "pending",
            scanEngine: null,
            scanVerdict: null,
            scannedAt: null,
            uploadedByParticipantId: USER_ID,
            revokedAt: null,
            revokedByParticipantId: null,
            revokeReason: null,
            createdAt: "2026-12-08T12:00:00.000Z",
            updatedAt: "2026-12-08T12:00:00.000Z",
          },
        },
        {
          id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
          conversationId: CONV_ID,
          requestId: null,
          sourceMessageId: null,
          title: "Handoff export ZIP",
          description: null,
          latestVersionNumber: 1,
          createdByParticipantId: USER_ID,
          revokedAt: null,
          revokedByParticipantId: null,
          revokeReason: null,
          isRestricted: true,
          createdAt: "2026-12-08T12:00:00.000Z",
          updatedAt: "2026-12-08T12:00:00.000Z",
          latestVersion: {
            id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
            artefactId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
            versionNumber: 1,
            filename: "handoff.zip",
            declaredMimeType: "application/zip",
            detectedMimeType: "application/zip",
            sizeBytes: 512,
            sha256: "d".repeat(64),
            scanStatus: "clean",
            scanEngine: "builtin",
            scanVerdict: "clean",
            scannedAt: "2026-12-08T12:00:05.000Z",
            uploadedByParticipantId: USER_ID,
            revokedAt: null,
            revokedByParticipantId: null,
            revokeReason: null,
            createdAt: "2026-12-08T12:00:00.000Z",
            updatedAt: "2026-12-08T12:00:05.000Z",
          },
        },
      ],
      hasMore: false,
      nextCursor: null,
    });
    expect(parsedArtList?.artefacts).toHaveLength(3);
    expect(
      filterAttachableCleanArtefacts(parsedArtList?.artefacts ?? []),
    ).toHaveLength(1);

    expect(
      parseListRequestsResponse({
        requests: [],
        hasMore: false,
        nextCursor: null,
      }),
    ).toEqual({
      requests: [],
      hasMore: false,
      nextCursor: null,
    });

    const redactedDetail = parseGetHandoffResponse({
      handoff: {
        id: HANDOFF_ID,
        workspaceId: WS_ID,
        conversationId: CONV_ID,
        requestId: null,
        senderParticipantId: USER_ID,
        senderDisplayName: "Alice",
        recipientParticipantId: "99999999-9999-4999-8999-999999999999",
        recipientDisplayName: "Bob",
        status: "open",
        title: "Vault handoff",
        objective: "Check",
        summary: "Summary",
        expectedResult: "Done",
        decisions: [],
        constraints: [],
        openQuestions: [],
        citations: [],
        resultSummary: null,
        originMessageId: MSG_ID,
        latestMessageId: MSG_ID,
        closedAt: null,
        createdAt: "2026-12-08T12:00:00.000Z",
        updatedAt: "2026-12-08T12:00:00.000Z",
      },
      returnConversation: {
        id: CONV_ID,
        kind: "public_channel",
        slug: "general",
        name: "General",
      },
      items: [
        {
          itemId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
          position: 0,
          itemKind: "message",
          redacted: true,
          reason: "access_lost",
        },
      ],
      transitions: [],
      exports: [],
      manifest: {
        schemaVersion: "nech.handoff.v1",
        handoff: {
          id: HANDOFF_ID,
          workspaceId: WS_ID,
          conversationId: CONV_ID,
          requestId: null,
          senderParticipantId: USER_ID,
          senderDisplayName: "Alice",
          recipientParticipantId: "99999999-9999-4999-8999-999999999999",
          recipientDisplayName: "Bob",
          status: "open",
          title: "Vault handoff",
          objective: "Check",
          summary: "Summary",
          expectedResult: "Done",
          decisions: [],
          constraints: [],
          openQuestions: [],
          citations: [],
          resultSummary: null,
          originMessageId: MSG_ID,
          latestMessageId: MSG_ID,
          closedAt: null,
          createdAt: "2026-12-08T12:00:00.000Z",
          updatedAt: "2026-12-08T12:00:00.000Z",
        },
        returnConversation: {
          id: CONV_ID,
          kind: "public_channel",
          slug: "general",
          name: "General",
        },
        items: [
          {
            itemId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
            position: 0,
            itemKind: "message",
            redacted: true,
            reason: "access_lost",
          },
        ],
        transitions: [],
        redactedItemCount: 1,
        memories: [],
      },
      markdown: "# Vault handoff\n",
    });
    expect(redactedDetail?.items[0]?.redacted).toBe(true);

    const guard = createLatestRequestGuard();
    const first = guard.begin();
    expect(first.signal.aborted).toBe(false);
    expect(guard.isCurrent(first.seq)).toBe(true);
    const second = guard.begin();
    expect(first.signal.aborted).toBe(true);
    expect(guard.isCurrent(first.seq)).toBe(false);
    expect(second.signal.aborted).toBe(false);
    expect(guard.isCurrent(second.seq)).toBe(true);
    guard.abort();
    expect(second.signal.aborted).toBe(true);
    expect(guard.isCurrent(second.seq)).toBe(false);

    expect(getAssigneeRequestActions("needs_input")).toEqual({
      canAccept: false,
      canDecline: false,
      canRespond: true,
      canAskInput: false,
      canFail: true,
    });
    expect(getAssigneeRequestActions("accepted")).toEqual({
      canAccept: false,
      canDecline: false,
      canRespond: true,
      canAskInput: true,
      canFail: true,
    });
    expect(getRecipientHandoffActions("open")).toEqual({
      canAccept: true,
      canAskClarification: true,
      canReturnResult: true,
      canDecline: true,
    });
    expect(getRecipientHandoffActions("accepted")).toEqual({
      canAccept: false,
      canAskClarification: true,
      canReturnResult: true,
      canDecline: true,
    });
    expect(getRecipientHandoffActions("needs_clarification")).toEqual({
      canAccept: false,
      canAskClarification: false,
      canReturnResult: true,
      canDecline: true,
    });
    expect(getRecipientHandoffActions("returned")).toEqual({
      canAccept: false,
      canAskClarification: false,
      canReturnResult: false,
      canDecline: false,
    });
    expect(realtimeStatusBadgeTone("connected", false)).toBe("success");
    expect(realtimeStatusBadgeTone("revoked", false)).toBe("danger");
    expect(realtimeStatusBadgeTone("connected", true)).toBe("danger");
  });

  test("[control:b13-web-bff] M4 BFF routes enforce same-origin CSRF checks, UUID validation, and strict query parameter parsing", async () => {
    const crossOriginReq = new NextRequest(
      "http://localhost:3700/api/workspaces/acme-hq/requests",
      {
        method: "POST",
        headers: {
          origin: "https://evil.example",
          "content-type": "application/json",
        },
        body: "{}",
      },
    );
    const reqDenied = await postRequestRoute(crossOriginReq, {
      params: Promise.resolve({ workspaceSlug: "acme-hq" }),
    });
    expect(reqDenied.status).toBe(403);
    expect(reqDenied.headers.get("cache-control")).toContain("no-store");

    const artDenied = await postArtefactRoute(
      new NextRequest(
        "http://localhost:3700/api/workspaces/acme-hq/artefacts",
        {
          method: "POST",
          headers: { origin: "https://evil.example" },
        },
      ),
      { params: Promise.resolve({ workspaceSlug: "acme-hq" }) },
    );
    expect(artDenied.status).toBe(403);

    const hoDenied = await postHandoffRoute(
      new NextRequest("http://localhost:3700/api/workspaces/acme-hq/handoffs", {
        method: "POST",
        headers: { origin: "https://evil.example" },
      }),
      { params: Promise.resolve({ workspaceSlug: "acme-hq" }) },
    );
    expect(hoDenied.status).toBe(403);

    const badDownloadId = await downloadArtefactModule.GET(
      new NextRequest(
        "http://localhost:3700/api/workspaces/acme-hq/artefacts/not-a-uuid/download",
      ),
      {
        params: Promise.resolve({
          workspaceSlug: "acme-hq",
          artefactId: "not-a-uuid",
        }),
      },
    );
    expect(badDownloadId.status).toBe(400);

    const unknownDownloadQuery = await downloadArtefactModule.GET(
      new NextRequest(
        `http://localhost:3700/api/workspaces/acme-hq/artefacts/${ART_ID}/download?token=secret`,
      ),
      {
        params: Promise.resolve({
          workspaceSlug: "acme-hq",
          artefactId: ART_ID,
        }),
      },
    );
    expect(unknownDownloadQuery.status).toBe(400);

    const badDownloadVersion = await downloadArtefactModule.GET(
      new NextRequest(
        `http://localhost:3700/api/workspaces/acme-hq/artefacts/${ART_ID}/download?version=0`,
      ),
      {
        params: Promise.resolve({
          workspaceSlug: "acme-hq",
          artefactId: ART_ID,
        }),
      },
    );
    expect(badDownloadVersion.status).toBe(400);

    const missingExportId = await getHandoffExportRoute(
      new NextRequest(
        `http://localhost:3700/api/workspaces/acme-hq/handoffs/${HANDOFF_ID}/export`,
      ),
      {
        params: Promise.resolve({
          workspaceSlug: "acme-hq",
          handoffId: HANDOFF_ID,
        }),
      },
    );
    expect(missingExportId.status).toBe(400);

    const invalidSearchHit = parseSearchMessagesResponse({
      query: "test",
      hits: [
        {
          messageId: MSG_ID,
          conversationId: CONV_ID,
          conversationKind: "public_channel",
          channelSlug: "general",
          channelName: "General",
          senderParticipantId: USER_ID,
          senderDisplayName: "Alice",
          sequence: "1",
          threadRootMessageId: null,
          broadcastToChannel: false,
          postedAt: "2026-12-08T12:00:00.000Z",
          editedAt: null,
          kind: "message",
          requestId: null,
          handoffId: 123,
          correlationId: null,
          causationId: null,
          snippet: "hello",
          blocks: [{ type: "text", text: "hello" }],
          mentions: [],
        },
      ],
    });
    expect(invalidSearchHit).toBeUndefined();

    const badReqActionField = await postRequestActionRoute(
      new NextRequest(
        `http://localhost:3700/api/workspaces/acme-hq/requests/${REQ_ID}`,
        {
          method: "POST",
          headers: {
            origin: "http://localhost:3700",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            action: "return",
            idempotencyKey: "k-1",
            feedback: "Need details",
            expiresInSeconds: "30",
          }),
        },
      ),
      {
        params: Promise.resolve({
          workspaceSlug: "acme-hq",
          requestId: REQ_ID,
        }),
      },
    );
    expect(badReqActionField.status).toBe(400);

    const badHandoffActionField = await postHandoffActionRoute(
      new NextRequest(
        `http://localhost:3700/api/workspaces/acme-hq/handoffs/${HANDOFF_ID}`,
        {
          method: "POST",
          headers: {
            origin: "http://localhost:3700",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            action: "accept",
            idempotencyKey: "k-2",
            note: 42,
          }),
        },
      ),
      {
        params: Promise.resolve({
          workspaceSlug: "acme-hq",
          handoffId: HANDOFF_ID,
        }),
      },
    );
    expect(badHandoffActionField.status).toBe(400);

    const headFn =
      "HEAD" in downloadArtefactModule &&
      typeof downloadArtefactModule.HEAD === "function"
        ? downloadArtefactModule.HEAD
        : undefined;
    expect(headFn).toBeDefined();
    if (headFn !== undefined) {
      const headRes = await headFn();
      expect(headRes.status).toBe(405);
      expect(headRes.headers.get("allow")).toBe("GET");
      expect(headRes.headers.get("cache-control")).toContain("no-store");
    }

    const origFetch = globalThis.fetch;
    try {
      const stubFetch: typeof fetch = Object.assign(
        async () =>
          new Response(null, {
            status: 302,
            headers: { location: "https://evil.example/redirect" },
          }),
        { preconnect: origFetch.preconnect },
      );
      globalThis.fetch = stubFetch;
      const redirectRes = await downloadArtefactBinary("tok", WS_ID, ART_ID);
      expect(redirectRes).toMatchObject({
        ok: false,
        status: 503,
        code: "STORAGE_UNAVAILABLE",
      });

      const streamStub: typeof fetch = Object.assign(
        async () =>
          new Response(new Uint8Array([1, 2, 3, 4]), {
            status: 200,
            headers: {
              "content-type": "application/octet-stream",
              "content-length": "4",
              "content-disposition": 'attachment; filename="test.bin"',
            },
          }),
        { preconnect: origFetch.preconnect },
      );
      globalThis.fetch = streamStub;
      const streamRes = await downloadArtefactBinary("tok", WS_ID, ART_ID);
      expect(streamRes.ok).toBe(true);
      if (streamRes.ok) {
        expect(streamRes.data.contentLength).toBe("4");
        expect(streamRes.data.body).toBeInstanceOf(ReadableStream);
        await streamRes.data.body?.cancel();
      }
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test("keeps detail refreshes and rendered details bound to the active selection", () => {
    const guard = createSelectionDetailGuard(HANDOFF_ID);
    const first = guard.beginFor(HANDOFF_ID);
    expect(first).not.toBeNull();
    if (first === null) return;
    expect(guard.isCurrentFor(first.seq, HANDOFF_ID)).toBe(true);

    guard.select(REQ_ID);
    expect(first.signal.aborted).toBe(true);
    expect(guard.isCurrentFor(first.seq, HANDOFF_ID)).toBe(false);
    expect(guard.matchesSelection(HANDOFF_ID)).toBe(false);
    expect(guard.matchesSelection(REQ_ID)).toBe(true);

    const second = guard.beginFor(REQ_ID);
    expect(second).not.toBeNull();
    if (second === null) return;

    const staleRefresh = guard.beginFor(HANDOFF_ID);
    expect(staleRefresh).toBeNull();
    expect(second.signal.aborted).toBe(false);
    expect(guard.isCurrentFor(second.seq, REQ_ID)).toBe(true);

    const detailA = { id: HANDOFF_ID, title: "Handoff A" };
    const detailB = { id: REQ_ID, title: "Handoff B" };
    expect(resolveActiveDetail(detailA, REQ_ID, (d) => d.id)).toBeNull();
    expect(resolveActiveDetail(detailB, REQ_ID, (d) => d.id)).toEqual(detailB);
    expect(resolveActiveDetail(detailB, null, (d) => d.id)).toBeNull();
  });

  test("merges paginated workflow list pages without duplicating overlapping ids", () => {
    const page1 = [
      { id: "a", status: "open" },
      { id: "b", status: "open" },
    ];
    const page2 = [
      { id: "b", status: "accepted" },
      { id: "c", status: "open" },
    ];
    expect(mergePaginatedItemsById(page1, page2)).toEqual([
      { id: "a", status: "open" },
      { id: "b", status: "accepted" },
      { id: "c", status: "open" },
    ]);
    expect(mergePaginatedItemsById(page1, [])).toBe(page1);
  });

  test("reuses submission idempotency keys across ambiguous retries and rotates on new payloads", () => {
    let counter = 0;
    const nextKey = (): string => {
      counter += 1;
      return `key-${counter}`;
    };

    const first = resolveSubmissionKey(null, '{"title":"A"}', nextKey);
    expect(first).toEqual({ signature: '{"title":"A"}', key: "key-1" });

    const retrySame = resolveSubmissionKey(first, '{"title":"A"}', nextKey);
    expect(retrySame).toBe(first);
    expect(counter).toBe(1);

    const editedPayload = resolveSubmissionKey(first, '{"title":"B"}', nextKey);
    expect(editedPayload).toEqual({ signature: '{"title":"B"}', key: "key-2" });

    const afterReset = resolveSubmissionKey(null, '{"title":"A"}', nextKey);
    expect(afterReset).toEqual({ signature: '{"title":"A"}', key: "key-3" });

    expect(isAmbiguousSubmissionStatus(null)).toBe(true);
    expect(isAmbiguousSubmissionStatus(408)).toBe(true);
    expect(isAmbiguousSubmissionStatus(429)).toBe(true);
    expect(isAmbiguousSubmissionStatus(500)).toBe(true);
    expect(isAmbiguousSubmissionStatus(503)).toBe(true);
    expect(isAmbiguousSubmissionStatus(400)).toBe(false);
    expect(isAmbiguousSubmissionStatus(403)).toBe(false);
    expect(isAmbiguousSubmissionStatus(409)).toBe(false);
    expect(isAmbiguousSubmissionStatus(413)).toBe(false);
  });

  test("binds list reloads and pagination cursors strictly to the live filter key", () => {
    const serialize = (f: { readonly role: string; readonly status: string }) =>
      `${f.role}:${f.status}`;
    const initialFilter = { role: "any", status: "all" };
    const nextFilter = { role: "any", status: "completed" };
    const guard = createFilterListGuard(initialFilter, serialize);

    const first = guard.beginFor(initialFilter);
    expect(first).not.toBeNull();
    if (first === null) return;
    expect(guard.isCurrentFor(first.seq, first.filterKey)).toBe(true);

    const boundCursorFromF1 = {
      cursor: "cursor-from-unfiltered",
      filterKey: first.filterKey,
    };
    expect(resolveCursorForFilter(boundCursorFromF1, guard.currentKey())).toBe(
      "cursor-from-unfiltered",
    );

    guard.setFilter(nextFilter);
    expect(first.signal.aborted).toBe(true);
    expect(guard.isCurrentFor(first.seq, first.filterKey)).toBe(false);
    expect(guard.currentFilter()).toEqual(nextFilter);
    expect(guard.beginFor(initialFilter)).toBeNull();
    expect(
      resolveCursorForFilter(boundCursorFromF1, guard.currentKey()),
    ).toBeNull();

    const second = guard.beginFor(guard.currentFilter());
    expect(second).not.toBeNull();
    if (second === null) return;
    expect(second.filterKey).toBe("any:completed");
    expect(guard.isCurrentFor(second.seq, second.filterKey)).toBe(true);
    expect(
      resolveCursorForFilter(
        { cursor: "cursor-from-completed", filterKey: second.filterKey },
        guard.currentKey(),
      ),
    ).toBe("cursor-from-completed");
  });

  test("[control:b14-web-null-safety] parses nullable pool requests, 14 scopes, knowledge_request.updated frames, and knowledge_ref block fallback", () => {
    expect([...ALL_PARTICIPANT_SCOPES].sort()).toEqual(
      [...PARTICIPANT_SCOPES].sort(),
    );
    expect(ALL_PARTICIPANT_SCOPES).toHaveLength(14);

    const parsedPoolList = parseListRequestsResponse({
      requests: [
        {
          id: REQ_ID,
          conversationId: CONV_ID,
          requesterParticipantId: USER_ID,
          assigneeParticipantId: null,
          claimable: true,
          requiredCapabilities: ["sql"],
          lease: null,
          title: "Open Pool Task",
          status: "requested",
          awaiting: "assignee",
          requiresReview: false,
          overdue: false,
          expiresAt: "2026-12-14T12:00:00.000Z",
          createdAt: "2026-12-13T12:00:00.000Z",
          updatedAt: "2026-12-13T12:00:00.000Z",
          terminalAt: null,
          correlationId: "corr-pool-1",
          transitionCount: 1,
        },
      ],
      hasMore: false,
      nextCursor: null,
    });
    expect(parsedPoolList?.requests[0]?.assigneeParticipantId).toBeNull();
    expect(parsedPoolList?.requests[0]?.claimable).toBe(true);
    expect(parsedPoolList?.requests[0]?.requiredCapabilities).toEqual(["sql"]);
    expect(parsedPoolList?.requests[0]?.lease).toBeNull();

    const parsedPoolStatus = parseGetRequestStatusResponse({
      request: {
        id: REQ_ID,
        conversationId: CONV_ID,
        requesterParticipantId: USER_ID,
        assigneeParticipantId: USER_ID,
        claimable: true,
        requiredCapabilities: ["sql"],
        lease: { token: 2, expiresAt: "2026-12-13T12:15:00.000Z" },
        title: "Claimed Pool Task",
        body: "Process queue",
        input: {},
        status: "accepted",
        awaiting: "assignee",
        requiresReview: false,
        overdue: false,
        expiresAt: "2026-12-14T12:00:00.000Z",
        createdAt: "2026-12-13T12:00:00.000Z",
        updatedAt: "2026-12-13T12:00:00.000Z",
        terminalAt: null,
        correlationId: "corr-pool-2",
        transitionCount: 3,
      },
      transitions: [
        {
          id: "99999999-9999-4999-8999-999999999991",
          seq: 1,
          action: "claim",
          fromStatus: "requested",
          toStatus: "accepted",
          awaitingAfter: "assignee",
          actorKind: "participant",
          actorParticipantId: USER_ID,
          viaAdmin: false,
          expiryTrigger: null,
          leaseToken: 1,
          messageId: MSG_ID,
          responseId: null,
          note: null,
          occurredAt: "2026-12-13T12:01:00.000Z",
        },
        {
          id: "99999999-9999-4999-8999-999999999992",
          seq: 2,
          action: "lease_expire",
          fromStatus: "accepted",
          toStatus: "requested",
          awaitingAfter: "assignee",
          actorKind: "system_worker",
          actorParticipantId: null,
          viaAdmin: false,
          expiryTrigger: "sweep",
          leaseToken: 1,
          messageId: null,
          responseId: null,
          note: null,
          occurredAt: "2026-12-13T12:06:00.000Z",
        },
        {
          id: "99999999-9999-4999-8999-999999999993",
          seq: 3,
          action: "release",
          fromStatus: "accepted",
          toStatus: "requested",
          awaitingAfter: "assignee",
          actorKind: "participant",
          actorParticipantId: USER_ID,
          viaAdmin: false,
          expiryTrigger: null,
          leaseToken: 2,
          messageId: MSG_ID,
          responseId: null,
          note: "Handing back",
          occurredAt: "2026-12-13T12:08:00.000Z",
        },
      ],
      responses: [],
      historyTruncated: false,
    });
    expect(parsedPoolStatus?.request.lease?.token).toBe(2);
    expect(parsedPoolStatus?.transitions.map((t) => t.action)).toEqual([
      "claim",
      "lease_expire",
      "release",
    ]);

    const parsedKnowledgeMsg = parseConversationMessage({
      id: MSG_ID,
      conversationId: CONV_ID,
      senderParticipantId: USER_ID,
      senderDisplayName: "Alice",
      sequence: "5",
      kind: "knowledge_request",
      requestId: null,
      knowledgeRequestId: HANDOFF_ID,
      correlationId: "corr-kr-1",
      causationId: null,
      postedAt: "2026-12-13T12:00:00.000Z",
      threadRootMessageId: null,
      broadcastToChannel: false,
      replyCount: 0,
      latestReplyAt: null,
      senderHandle: "bob",
      latestReply: null,
      revisionCount: 0,
      editedAt: null,
      deletedAt: null,
      status: "live",
      blocks: [
        { type: "text", text: "Knowledge question: What is the SLA?" },
        { type: "knowledge_ref", knowledgeRequestId: HANDOFF_ID },
      ],
      mentions: [
        {
          participantId: USER_ID,
          displayName: "Former Member",
          handle: null,
          source: "explicit",
        },
      ],
    });
    expect(parsedKnowledgeMsg?.kind).toBe("knowledge_request");
    expect(parsedKnowledgeMsg?.knowledgeRequestId).toBe(HANDOFF_ID);
    expect(parsedKnowledgeMsg?.mentions[0]?.handle).toBeNull();
    expect(parsedKnowledgeMsg?.blocks[1]).toEqual({
      type: "unsupported",
      rawType: "knowledge_ref",
    });

    expect(
      parseRealtimeEventFrame({
        event: "knowledge_request.updated",
        data: JSON.stringify({
          workspaceId: WS_ID,
          conversationId: CONV_ID,
          knowledgeRequestId: HANDOFF_ID,
        }),
      }),
    ).toEqual({
      type: "knowledge_request.updated",
      workspaceId: WS_ID,
      conversationId: CONV_ID,
      knowledgeRequestId: HANDOFF_ID,
    });
  });

  test("F2 regression: parseGetHandoffResponse parses handoff items citing knowledge_request messages containing knowledge_ref blocks without failing closed to 503", () => {
    const knowledgeMessageItem = {
      itemId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      position: 0,
      itemKind: "message" as const,
      redacted: false as const,
      sourceConversationId: CONV_ID,
      messageId: MSG_ID,
      sequence: "5",
      senderParticipantId: USER_ID,
      senderDisplayName: "Alice",
      postedAt: "2026-12-13T12:00:00.000Z",
      note: null,
      blocks: [
        { type: "text", text: "Knowledge request: What is the SLA?" },
        {
          type: "knowledge_ref",
          knowledgeRequestId: HANDOFF_ID,
          action: "ask",
          status: "open",
          outcome: null,
        },
      ],
    };
    const handoffSummary = {
      id: HANDOFF_ID,
      workspaceId: WS_ID,
      conversationId: CONV_ID,
      requestId: null,
      senderParticipantId: USER_ID,
      senderDisplayName: "Alice",
      recipientParticipantId: "99999999-9999-4999-8999-999999999999",
      recipientDisplayName: "Bob",
      status: "open" as const,
      title: "Knowledge-linked Handoff",
      objective: "Verify knowledge_ref block parsing",
      summary: "Includes a knowledge_request origin message",
      expectedResult: "Handoff detail renders without 503",
      decisions: [],
      constraints: [],
      openQuestions: [],
      citations: [],
      resultSummary: null,
      originMessageId: MSG_ID,
      latestMessageId: MSG_ID,
      closedAt: null,
      createdAt: "2026-12-13T12:00:00.000Z",
      updatedAt: "2026-12-13T12:00:00.000Z",
    };
    const returnConversation = {
      id: CONV_ID,
      kind: "public_channel" as const,
      slug: "general",
      name: "General",
    };
    const parsed = parseGetHandoffResponse({
      handoff: handoffSummary,
      returnConversation,
      items: [knowledgeMessageItem],
      transitions: [],
      exports: [],
      manifest: {
        schemaVersion: "nech.handoff.v1",
        handoff: handoffSummary,
        returnConversation,
        items: [knowledgeMessageItem],
        transitions: [],
        redactedItemCount: 0,
        memories: [],
      },
      markdown: "# Knowledge-linked Handoff\n",
    });
    expect(parsed).toBeDefined();
    expect(parsed?.items[0]?.redacted).toBe(false);
    if (
      parsed !== undefined &&
      parsed.items[0]?.redacted === false &&
      parsed.items[0].itemKind === "message"
    ) {
      expect(parsed.items[0].blocks[1]).toEqual({
        type: "knowledge_ref",
        knowledgeRequestId: HANDOFF_ID,
        action: "ask",
        status: "open",
        outcome: null,
      });
    }
  });

  test("F3 regression: preserves mention source provenance on parsed messages so web edit keeps inline mentions out of explicit picker payloads", () => {
    const bobId = "99999999-9999-4999-8999-999999999999";
    const carolId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const parsed = parseConversationMessage({
      id: MSG_ID,
      conversationId: CONV_ID,
      senderParticipantId: USER_ID,
      senderDisplayName: "Alice",
      sequence: "6",
      kind: "message",
      requestId: null,
      knowledgeRequestId: null,
      correlationId: null,
      causationId: null,
      postedAt: "2026-12-13T12:00:00.000Z",
      threadRootMessageId: null,
      broadcastToChannel: false,
      replyCount: 0,
      latestReplyAt: null,
      senderHandle: "bob",
      latestReply: null,
      revisionCount: 0,
      editedAt: null,
      deletedAt: null,
      status: "live",
      blocks: [{ type: "text", text: "Hello @bob-member" }],
      mentions: [
        {
          participantId: bobId,
          displayName: "Bob Member",
          handle: "bob-member",
          source: "inline",
        },
        {
          participantId: carolId,
          displayName: "Carol Explicit",
          handle: "carol",
          source: "explicit",
        },
      ],
    });
    expect(parsed).toBeDefined();
    if (parsed === undefined) return;
    expect(parsed.mentions.map((m) => m.source)).toEqual([
      "inline",
      "explicit",
    ]);

    const initialExplicit = selectExplicitEditMentions(parsed.mentions);
    expect(initialExplicit).toEqual([carolId]);

    const cleanTextPatch = buildEditMessagePatchBody({
      conversationId: CONV_ID,
      messageId: MSG_ID,
      blocks: [{ type: "text", text: "Hello without inline mention" }],
      expectedRevision: 0,
      mentionsDirty: false,
      explicitMentionIds: initialExplicit,
    });
    expect("mentionParticipantIds" in cleanTextPatch).toBe(false);

    const pickerEditedPatch = buildEditMessagePatchBody({
      conversationId: CONV_ID,
      messageId: MSG_ID,
      blocks: [{ type: "text", text: "Hello @bob-member" }],
      expectedRevision: 0,
      mentionsDirty: true,
      explicitMentionIds: [...initialExplicit, USER_ID],
    });
    expect(pickerEditedPatch.mentionParticipantIds).toEqual([carolId, USER_ID]);
    expect(pickerEditedPatch.mentionParticipantIds).not.toContain(bobId);
  });

  test("[control:b15-web-memories] parses strict 4-key redacted and 17-key visible handoff manifest memories and rejects leaks, missing keys, and personal scope", () => {
    const visibleRaw = {
      memoryItemId: "11111111-1111-4111-8111-111111111111",
      position: 1,
      redacted: false,
      id: "22222222-2222-4222-8222-222222222222",
      title: "Use PostgreSQL 17",
      version: 2,
      kind: "decision",
      scope: "conversation",
      conversationId: CONV_ID,
      summary: "Agreed in review",
      body: "Full text",
      tags: ["infra"],
      knowledgeDomains: ["db"],
      versionCreatedAt: "2026-12-15T10:00:00.000Z",
      currentStatus: "disputed",
      currentVersion: 3,
      note: "Binding",
    };
    const redactedRaw = {
      memoryItemId: "33333333-3333-4333-8333-333333333333",
      position: 2,
      redacted: true,
      reason: "access_lost",
    };

    const parsedVisible = parseHandoffManifestMemory(visibleRaw);
    expect(parsedVisible).toBeDefined();
    expect(parsedVisible?.redacted).toBe(false);

    const parsedRedacted = parseHandoffManifestMemory(redactedRaw);
    expect(parsedRedacted).toEqual({
      memoryItemId: "33333333-3333-4333-8333-333333333333",
      position: 2,
      redacted: true,
      reason: "access_lost",
    });

    expect(
      parseHandoffManifestMemory({
        ...redactedRaw,
        memoryId: "22222222-2222-4222-8222-222222222222",
      }),
    ).toBeUndefined();

    const { note: _missingNote, ...missingKeyVisible } = visibleRaw;
    expect(parseHandoffManifestMemory(missingKeyVisible)).toBeUndefined();

    expect(
      parseHandoffManifestMemory({
        ...visibleRaw,
        scope: "personal",
        conversationId: null,
      }),
    ).toBeUndefined();

    expect(memoryStatusTone("active")).toBe("success");
    expect(memoryStatusTone("disputed")).toBe("warning");
    expect(memoryStatusTone("superseded")).toBe("neutral");
    expect(memoryStatusTone("archived")).toBe("neutral");
    expect(memoryStatusTone("proposed")).toBe("neutral");

    expect(
      parseRealtimeEventFrame({
        event: "memory.updated",
        data: JSON.stringify({
          workspaceId: WS_ID,
          memoryId: "22222222-2222-4222-8222-222222222222",
          scope: "conversation",
          conversationId: CONV_ID,
        }),
      }),
    ).toEqual({
      type: "memory.updated",
      workspaceId: WS_ID,
      memoryId: "22222222-2222-4222-8222-222222222222",
      scope: "conversation",
      conversationId: CONV_ID,
    });

    expect(
      parseRealtimeEventFrame({
        event: "memory.updated",
        data: JSON.stringify({
          workspaceId: WS_ID,
          memoryId: "22222222-2222-4222-8222-222222222222",
          scope: "workspace",
          conversationId: null,
        }),
      }),
    ).toEqual({
      type: "memory.updated",
      workspaceId: WS_ID,
      memoryId: "22222222-2222-4222-8222-222222222222",
      scope: "workspace",
      conversationId: null,
    });

    expect(
      parseRealtimeEventFrame({
        event: "memory.updated",
        data: JSON.stringify({
          workspaceId: WS_ID,
          memoryId: "22222222-2222-4222-8222-222222222222",
          scope: "conversation",
          conversationId: null,
        }),
      }),
    ).toBeUndefined();
  });
});
