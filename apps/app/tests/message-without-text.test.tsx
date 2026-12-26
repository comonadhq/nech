import { describe, expect, test } from "bun:test";
import type {
  ArtefactRefBlockDto,
  ListPendingAnswersResponseDto,
} from "@nech/contracts";
import { MessageCardBody } from "../src/components/feed/message-block-renderer";
import { PictureGallery } from "../src/components/files/picture-gallery";
import {
  parseListMessagesResponse,
  parseListPendingAnswersResponse,
} from "../src/lib/m5-client-model";
import { DEFAULT_CLIENT_TIME_CONTEXT } from "../src/lib/message-feed-model";
import type { FileSurface } from "../src/lib/shared-files";
import {
  parseDeleteMessageResponse,
  parseListThreadMessagesResponse,
  parseSearchMessagesResponse,
} from "../src/lib/workspace-shell-model";
import { renderPage } from "./render-page";

const PICTURE: ArtefactRefBlockDto = {
  type: "artefact_ref",
  artefactId: "20000000-0000-4000-8000-000000000001",
  versionId: "30000000-0000-4000-8000-000000000001",
  versionNumber: 1,
  filename: "window.jpg",
  detectedMimeType: "image/jpeg",
  sizeBytes: 2_100_000,
  sha256: "a".repeat(64),
  state: "ready",
  picture: { width: 1536, height: 1024 },
};
const MESSAGE = {
  status: "live",
  id: "60000000-0000-4000-8000-000000000001",
  conversationId: "50000000-0000-4000-8000-000000000001",
  senderParticipantId: "10000000-0000-4000-8000-000000000001",
  senderDisplayName: "Lena Fox",
  senderHandle: "lena",
  sequence: "1",
  postedAt: "2026-12-25T08:20:00.000Z",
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
  mentions: [],
  blocks: [PICTURE],
};
const SURFACES: readonly FileSurface[] = [
  { kind: "workspace", workspaceSlug: "northwind" },
  { kind: "guest", contactId: "contact-1" },
];

describe("[control:message-files-old-tab] a page that knows no message without text", () => {
  test("reads the chat, the thread and the search with it", () => {
    const chat = parseListMessagesResponse({
      messages: [MESSAGE],
      hasMore: false,
      nextBeforeSequence: null,
    });
    const thread = parseListThreadMessagesResponse({
      root: MESSAGE,
      replies: [
        { ...MESSAGE, id: PICTURE.artefactId, threadRootMessageId: MESSAGE.id },
      ],
      hasMore: false,
      nextAfterSequence: null,
    });
    const search = parseSearchMessagesResponse({
      query: "window",
      hits: [
        {
          ...MESSAGE,
          messageId: MESSAGE.id,
          conversationKind: "public_channel",
          channelSlug: "shop",
          channelName: "Shop",
          snippet: "",
        },
      ],
    });
    expect({
      chat: chat?.messages.map((message) => message.blocks),
      root: thread?.root.blocks,
      replies: thread?.replies.map((message) => message.blocks),
      search: search?.hits.map((hit) => hit.blocks),
    }).toEqual({
      chat: [[PICTURE]],
      root: [PICTURE],
      replies: [[PICTURE]],
      search: [[PICTURE]],
    });
  });

  test("draws the picture for a member and for a guest, and draws no empty text", () => {
    const message = parseListMessagesResponse({
      messages: [MESSAGE],
      hasMore: false,
      nextBeforeSequence: null,
    })?.messages[0];
    if (message === undefined) throw new Error("the page refused the message");
    for (const surface of SURFACES) {
      const html = renderPage(
        <PictureGallery
          messages={[message]}
          hasMoreMessages={false}
          surface={surface}
          timeContext={DEFAULT_CLIENT_TIME_CONTEXT}
        >
          <MessageCardBody
            workspaceSlug="northwind"
            viewerParticipantId={MESSAGE.senderParticipantId}
            message={message}
            inThreadView={false}
            isRedacted={false}
          />
        </PictureGallery>,
      );
      expect(html.match(/alt="window\.jpg"/g)).toHaveLength(1);
      expect(html).not.toContain("<p");
    }
  });

  test("reads the answer of a deletion that names files", () => {
    const deleted = {
      id: MESSAGE.id,
      conversationId: MESSAGE.conversationId,
      sequence: "1",
      deletedAt: MESSAGE.postedAt,
      deletedByParticipantId: MESSAGE.senderParticipantId,
      alreadyDeleted: false,
    };
    expect(
      parseDeleteMessageResponse({
        ...deleted,
        files: [
          {
            artefactId: PICTURE.artefactId,
            filename: PICTURE.filename,
            result: "gone",
          },
        ],
      }),
    ).toMatchObject(deleted);
  });

  test("reads the list of held texts when one of them is only a file", () => {
    const party = {
      participantId: MESSAGE.senderParticipantId,
      displayName: "Lena Fox",
      kind: "agent",
      primaryProvider: null,
      ownerDisplayName: "Dana Reed",
    } as const;
    const reader = { ...party, side: "member" } as const;
    const page: ListPendingAnswersResponseDto = {
      items: [],
      messages: [
        {
          id: MESSAGE.id,
          chat: {
            conversationId: MESSAGE.conversationId,
            kind: "public_channel",
            channelSlug: "shop",
            channelName: "Shop",
          },
          agent: party,
          asker: reader,
          reason: "answers",
          askerText: null,
          askerTextAt: MESSAGE.postedAt,
          answer: "",
          filenames: [PICTURE.filename],
          expiresAt: MESSAGE.postedAt,
          newerTextAt: null,
          readers: [reader],
          mayPermitWorkspace: false,
          blockedBy: null,
          seenKey: "seen",
          waitsSince: MESSAGE.postedAt,
        },
      ],
      hasMore: false,
    };
    expect(parseListPendingAnswersResponse(page)).toEqual(page);
  });
});
