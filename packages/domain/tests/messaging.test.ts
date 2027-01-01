import { randomUUID } from "node:crypto";
import { describe, expect, test } from "bun:test";
import {
  parseArtefactVersionId,
  parseConversationId,
  parseMessageId,
  parseOutboxId,
  parseParticipantId,
  parseWorkspaceId,
} from "@nech/auth";
import { Effect, Exit, Schema } from "effect";
import {
  applyMessagePosted,
  ConversationMessageSchema,
  CreateWorkspaceInputSchema,
  DeliveryMessageSchema,
  EditMessageInputSchema,
  ListMessagesInputSchema,
  ListThreadMessagesInputSchema,
  MAX_FEED_PAGE_LIMIT,
  MAX_REPLY_SNIPPET_CODE_POINTS,
  parseCreateWorkspaceCommand,
  parseEditMessageCommand,
  parseListMessagesQuery,
  parseListThreadMessagesQuery,
  parseRenameWorkspaceCommand,
  parseSendMessageCommand,
  RenameWorkspaceInputSchema,
  SendMessageInputSchema,
  MessageReactionInputSchema,
  SendMessageResponseSchema,
  StoredBlocksSchema,
  toConversationMessageWireRecord,
  toDeliveryMessageWireRecord,
  toMessagePosted,
  toReplySnippet,
  toSendMessageWireRecord,
  WorkspaceSlugSchema,
  type Conversation,
  type LiveConversationMessageSnapshot,
  type PostedMessage,
  type StoredBlock,
} from "../src";
import { SERVER_KEY_WORDS, toServerKey } from "../src/message-keys";

describe("packages/domain messaging contracts and aggregate", () => {
  test("parses valid send input into a branded SendMessage command and rejects malformed inputs", async () => {
    const conversationId = randomUUID();
    const decoded = await Effect.runPromise(
      Schema.decodeUnknownEffect(SendMessageInputSchema)(
        {
          conversationId,
          idempotencyKey: "  req-123  ",
          blocks: [{ type: "text", text: "Hello Nech" }],
        },
        { onExcessProperty: "error" },
      ).pipe(Effect.flatMap(parseSendMessageCommand)),
    );

    expect(decoded._tag).toBe("SendMessage");
    expect(`${decoded.conversationId}`).toBe(conversationId.toLowerCase());
    expect(`${decoded.idempotencyKey}`).toBe("req-123");
    expect(decoded.blocks).toEqual([{ type: "text", text: "Hello Nech" }]);

    const badUuid = await Effect.runPromiseExit(
      Schema.decodeUnknownEffect(SendMessageInputSchema)(
        {
          conversationId: "not-a-uuid",
          idempotencyKey: "req-1",
          blocks: [{ type: "text", text: "Hello" }],
        },
        { onExcessProperty: "error" },
      ),
    );
    expect(Exit.isFailure(badUuid)).toBe(true);

    const excessProp = await Effect.runPromiseExit(
      Schema.decodeUnknownEffect(SendMessageInputSchema)(
        {
          conversationId,
          idempotencyKey: "req-2",
          blocks: [{ type: "text", text: "Hello" }],
          workspaceId: randomUUID(),
        },
        { onExcessProperty: "error" },
      ),
    );
    expect(Exit.isFailure(excessProp)).toBe(true);

    const blankKey = await Effect.runPromiseExit(
      parseSendMessageCommand({
        conversationId,
        idempotencyKey: "   ",
        blocks: [{ type: "text", text: "Hello" }],
      }),
    );
    expect(Exit.isFailure(blankKey)).toBe(true);

    const fiftyUnique = Array.from({ length: 50 }, () => randomUUID());
    const firstUnique = fiftyUnique[0];
    expect(firstUnique).toBeDefined();
    if (firstUnique === undefined) return;
    const fiftyOneWithDup = [...fiftyUnique, firstUnique.toUpperCase()];
    const dedupSendDecoded = await Effect.runPromise(
      Schema.decodeUnknownEffect(SendMessageInputSchema)(
        {
          conversationId,
          idempotencyKey: "req-50-dedup",
          blocks: [{ type: "text", text: "Hello team" }],
          mentionParticipantIds: fiftyOneWithDup,
        },
        { onExcessProperty: "error" },
      ).pipe(Effect.flatMap(parseSendMessageCommand)),
    );
    expect(dedupSendDecoded.mentionParticipantIds).toHaveLength(50);

    const dedupEditDecoded = await Effect.runPromise(
      Schema.decodeUnknownEffect(EditMessageInputSchema)(
        {
          conversationId,
          messageId: randomUUID(),
          blocks: [{ type: "text", text: "Edited team" }],
          mentionParticipantIds: fiftyOneWithDup,
        },
        { onExcessProperty: "error" },
      ).pipe(Effect.flatMap(parseEditMessageCommand)),
    );
    expect(dedupEditDecoded.mentionParticipantIds).toHaveLength(50);

    const fiftyOneUnique = [...fiftyUnique, randomUUID()];
    const overCapSend = await Effect.runPromiseExit(
      Schema.decodeUnknownEffect(SendMessageInputSchema)(
        {
          conversationId,
          idempotencyKey: "req-51-unique",
          blocks: [{ type: "text", text: "Too many mentions" }],
          mentionParticipantIds: fiftyOneUnique,
        },
        { onExcessProperty: "error" },
      ),
    );
    expect(Exit.isFailure(overCapSend)).toBe(true);
  });

  test("advances Conversation aggregate monotonically and encodes valid JSON wire responses", async () => {
    const ws = parseWorkspaceId(randomUUID());
    const conv = parseConversationId(randomUUID());
    const sender = parseParticipantId(randomUUID());
    const msgId = parseMessageId(randomUUID());
    const outboxId = parseOutboxId(randomUUID());
    expect(ws.ok && conv.ok && sender.ok && msgId.ok && outboxId.ok).toBe(true);
    if (!ws.ok || !conv.ok || !sender.ok || !msgId.ok || !outboxId.ok) return;

    const initial: Conversation = {
      id: conv.value,
      workspaceId: ws.value,
      lastSequence: 0n,
    };

    const posted: PostedMessage = {
      id: msgId.value,
      conversationId: conv.value,
      sequence: 1n,
      postedAt: new Date("2026-12-03T06:00:00.000Z"),
      outboxId: outboxId.value,
      inboxCount: 2,
      replayed: false,
      threadRootMessageId: null,
      broadcastToChannel: false,
      mentionParticipantIds: [],
    };

    const event = toMessagePosted(ws.value, sender.value, posted);
    expect(event._tag).toBe("MessagePosted");
    expect(event.sequence).toBe(1n);

    const next = applyMessagePosted(initial, event);
    expect(next.lastSequence).toBe(1n);

    const replayedEvent = toMessagePosted(ws.value, sender.value, {
      ...posted,
      outboxId: undefined,
      inboxCount: 0,
      replayed: true,
    });
    expect(applyMessagePosted(next, replayedEvent).lastSequence).toBe(1n);

    const wire = toSendMessageWireRecord(posted);
    const verified = await Effect.runPromise(
      Schema.decodeUnknownEffect(SendMessageResponseSchema)(wire, {
        onExcessProperty: "error",
      }),
    );
    expect(verified).toEqual({
      id: msgId.value,
      conversationId: conv.value,
      sequence: "1",
      postedAt: "2026-12-03T06:00:00.000Z",
      inboxCount: 2,
      replayed: false,
      threadRootMessageId: null,
      syncExternal: true,
      broadcastToChannel: false,
      mentionParticipantIds: [],
    });
  });

  const sendWithKey = (idempotencyKey: string) =>
    Effect.runSyncExit(
      parseSendMessageCommand({
        conversationId: randomUUID(),
        idempotencyKey,
        blocks: [{ type: "text", text: "Hello Nech" }],
      }).pipe(
        Effect.map((command): string => command.idempotencyKey),
        Effect.catchTag("InvalidInput", ({ reason }) => Effect.succeed(reason)),
      ),
    );
  const ID = "0B8F3C52-7a11-4c3e-9d20-5e6f7a8b9c0d";

  test.each([
    ...SERVER_KEY_WORDS.map((word) => toServerKey(word, ID.toLowerCase())),
    `share-notice:${ID}`,
    `share-notice:${ID.replaceAll("-", "")}`,
    `  share-notice:${ID}  `,
    `approval-response:${ID}:2`,
  ])("[control:server-key-form] a sender cannot choose the key %s", (key) => {
    expect(sendWithKey(key)).toEqual(
      Exit.succeed(
        "idempotencyKey has the form of a key that Nech makes for its own messages. Use a new key, such as a UUID",
      ),
    );
  });

  test.each([
    ...SERVER_KEY_WORDS.map((word) => `${word}:monday`),
    `webhook:grok:${ID}:1`,
    `adapter:email:${ID}:share-notice:${ID}`,
    `my-share-notice:${ID}`,
    `share-notice:${ID}:monday`,
    ID,
  ])("[control:server-key-free] the key %s stays free", (key) => {
    expect(sendWithKey(key)).toEqual(Exit.succeed(key));
  });

  test("[control:server-key-list] each fixed word that the database puts in front of an ID is in the list, or has no message", async () => {
    const folder = new URL("../../supabase/supabase/schemas/", import.meta.url);
    const files = await Array.fromAsync(
      new Bun.Glob("*.sql").scan(folder.pathname),
    );
    const texts = await Promise.all(
      files.map((file) => Bun.file(new URL(file, folder)).text()),
    );
    const found = texts.flatMap((text) =>
      [...text.matchAll(/'([a-z][a-z_-]*(?::[a-z_-]+)*):'\s*\|\|/gu)].map(
        ([, word]) => word,
      ),
    );
    expect([...new Set(found)].sort()).toEqual(
      [
        ...SERVER_KEY_WORDS,
        "answer_waits_for_person",
        "create",
        "create_ws",
        "data",
        "extract",
        "files",
        "h",
        "handoff-export",
        "message_waits_for_person",
        "p",
        "plan",
        "redeem_ws",
        "upload-address",
      ].sort(),
    );
  });

  test("[control:send-can-wait] the reply of a send can say that the message waits, and nothing sends that yet", async () => {
    const sent = {
      id: randomUUID(),
      conversationId: randomUUID(),
      sequence: "1",
      postedAt: "2026-12-03T06:00:00.000Z",
      inboxCount: 0,
      replayed: false,
      threadRootMessageId: null,
      syncExternal: true,
      broadcastToChannel: false,
      mentionParticipantIds: [],
    };
    const waits = {
      ...sent,
      id: null,
      sequence: null,
      postedAt: null,
      waitsForPerson: true,
      nextStep: "Your person must say yes before this message goes out.",
    };
    for (const reply of [sent, waits]) {
      const decoded: unknown = await Effect.runPromise(
        Schema.decodeUnknownEffect(SendMessageResponseSchema)(reply, {
          onExcessProperty: "error",
        }),
      );
      expect(decoded).toEqual(reply);
    }
  });

  test("[control:next-step-took-the-place] an AI reads that its newer text took the place of its earlier reply, when the text waits and when it went out", () => {
    const conversationId = parseConversationId(randomUUID());
    const messageId = parseMessageId(randomUUID());
    if (!conversationId.ok || !messageId.ok)
      throw new Error("expected two IDs");
    const place = {
      conversationId: conversationId.value,
      replayed: false,
      threadRootMessageId: messageId.value,
      broadcastToChannel: false,
      mentionParticipantIds: [],
    };
    const stepsOf = (change: { readonly tookPlaceOfReply?: true }) =>
      [
        toSendMessageWireRecord({
          ...place,
          ...change,
          waitsForPerson: true,
          isNewerText: false,
        }),
        toSendMessageWireRecord({
          ...place,
          ...change,
          id: messageId.value,
          sequence: 7n,
          postedAt: new Date(),
          outboxId: undefined,
          inboxCount: 0,
        }),
      ].map(({ nextStep }) => nextStep ?? "");
    const words =
      "This text took the place of your earlier reply here, and nobody reads that reply now. If it had something more, send one text with all of it.";
    for (const step of stepsOf({ tookPlaceOfReply: true }))
      expect(step).toContain(words);
    for (const step of stepsOf({})) expect(step).not.toContain(words);
  });

  test("[control:next-step-reply-waits] only a waiting reply in a thread says that it becomes the answer after the yes", () => {
    const conversationId = parseConversationId(randomUUID());
    const threadRootMessageId = parseMessageId(randomUUID());
    if (!conversationId.ok || !threadRootMessageId.ok)
      throw new Error("expected two IDs");
    const stepOf = (root: typeof threadRootMessageId.value | null) =>
      toSendMessageWireRecord({
        waitsForPerson: true,
        conversationId: conversationId.value,
        isNewerText: false,
        replayed: false,
        threadRootMessageId: root,
        broadcastToChannel: false,
        mentionParticipantIds: [],
      }).nextStep;
    const promise =
      "When this thread began with an open question to you, this message can become your answer after the yes.";
    expect(stepOf(threadRootMessageId.value)).toContain(promise);
    expect(stepOf(null)).not.toContain(promise);
  });

  test("enforces 120-character Unicode code-point ceilings and workspace slug constraints matching SQL", async () => {
    const emoji61 = "🏡".repeat(61);
    const emoji121 = "🏡".repeat(121);
    const tooLong = "a".repeat(121);

    const emoji61SchemaExit = await Effect.runPromiseExit(
      Schema.decodeUnknownEffect(CreateWorkspaceInputSchema)({
        slug: "acme-120",
        name: emoji61,
      }),
    );
    expect(Exit.isSuccess(emoji61SchemaExit)).toBe(true);

    const emoji61CmdExit = await Effect.runPromiseExit(
      parseCreateWorkspaceCommand({
        slug: "acme-120",
        name: emoji61,
      }),
    );
    expect(Exit.isSuccess(emoji61CmdExit)).toBe(true);

    const emoji121SchemaExit = await Effect.runPromiseExit(
      Schema.decodeUnknownEffect(CreateWorkspaceInputSchema)({
        slug: "acme-120",
        name: emoji121,
      }),
    );
    expect(Exit.isFailure(emoji121SchemaExit)).toBe(true);

    const schemaExit = await Effect.runPromiseExit(
      Schema.decodeUnknownEffect(CreateWorkspaceInputSchema)({
        slug: "acme-120",
        name: tooLong,
      }),
    );
    expect(Exit.isFailure(schemaExit)).toBe(true);

    const cmdExit = await Effect.runPromiseExit(
      parseCreateWorkspaceCommand({
        slug: "acme-120",
        name: tooLong,
      }),
    );
    expect(Exit.isFailure(cmdExit)).toBe(true);

    const reservedSchemaExit = await Effect.runPromiseExit(
      Schema.decodeUnknownEffect(CreateWorkspaceInputSchema)({
        slug: "api",
        name: "Valid Name",
      }),
    );
    expect(Exit.isFailure(reservedSchemaExit)).toBe(true);

    const longSlugSchemaExit = await Effect.runPromiseExit(
      Schema.decodeUnknownEffect(CreateWorkspaceInputSchema)({
        slug: "a".repeat(64),
        name: "Valid Name",
      }),
    );
    expect(Exit.isFailure(longSlugSchemaExit)).toBe(true);

    const trailingHyphenCreate = await Effect.runPromiseExit(
      Schema.decodeUnknownEffect(CreateWorkspaceInputSchema)({
        slug: "acme-",
        name: "Valid Name",
      }),
    );
    expect(Exit.isFailure(trailingHyphenCreate)).toBe(true);

    const doubleHyphenCreate = await Effect.runPromiseExit(
      Schema.decodeUnknownEffect(CreateWorkspaceInputSchema)({
        slug: "acme--team",
        name: "Valid Name",
      }),
    );
    expect(Exit.isFailure(doubleHyphenCreate)).toBe(true);

    const legacyOutputOk = await Effect.runPromiseExit(
      Schema.decodeUnknownEffect(WorkspaceSlugSchema)("a--b"),
    );
    expect(Exit.isSuccess(legacyOutputOk)).toBe(true);

    const blockedBrandCreate = await Effect.runPromiseExit(
      parseCreateWorkspaceCommand({
        slug: "slack",
        name: "Slack Migration",
      }),
    );
    expect(Exit.isFailure(blockedBrandCreate)).toBe(true);

    const allowedPhraseCreate = await Effect.runPromiseExit(
      parseCreateWorkspaceCommand({
        slug: "alex",
        name: "Slack Migration",
      }),
    );
    expect(Exit.isSuccess(allowedPhraseCreate)).toBe(true);

    const createJsonSchemaText = JSON.stringify(
      Schema.toJsonSchemaDocument(CreateWorkspaceInputSchema),
    );
    expect(createJsonSchemaText).not.toContain('"not"');
    expect(createJsonSchemaText).not.toContain("fuck");
    expect(createJsonSchemaText).not.toContain("slack");
  });

  test("[control:workspace-rename-command] parses Workspace rename commands structurally, rejects empty patches, and preserves legacy slug passthrough", async () => {
    const emptySchema = await Effect.runPromiseExit(
      Schema.decodeUnknownEffect(RenameWorkspaceInputSchema)({}),
    );
    expect(Exit.isFailure(emptySchema)).toBe(true);

    const emptyCmd = await Effect.runPromiseExit(
      parseRenameWorkspaceCommand({}),
    );
    expect(Exit.isFailure(emptyCmd)).toBe(true);

    const nameOnly = await Effect.runPromise(
      Schema.decodeUnknownEffect(RenameWorkspaceInputSchema)({
        name: "  Alex  ",
      }).pipe(Effect.flatMap(parseRenameWorkspaceCommand)),
    );
    expect(nameOnly).toEqual({
      _tag: "RenameWorkspaceCommand",
      name: "Alex",
    });

    const slugAndName = await Effect.runPromise(
      Schema.decodeUnknownEffect(RenameWorkspaceInputSchema)({
        slug: "  Alex  ",
        name: "Alex",
      }).pipe(Effect.flatMap(parseRenameWorkspaceCommand)),
    );
    expect(slugAndName).toEqual({
      _tag: "RenameWorkspaceCommand",
      slug: "alex",
      name: "Alex",
    });

    const legacyPassthrough = await Effect.runPromise(
      Schema.decodeUnknownEffect(RenameWorkspaceInputSchema)({
        slug: "a--b",
        name: "Updated Name",
      }).pipe(Effect.flatMap(parseRenameWorkspaceCommand)),
    );
    expect(legacyPassthrough).toEqual({
      _tag: "RenameWorkspaceCommand",
      slug: "a--b",
      name: "Updated Name",
    });

    const controlCharName = await Effect.runPromiseExit(
      parseRenameWorkspaceCommand({ name: "Alex\u0007" }),
    );
    expect(Exit.isFailure(controlCharName)).toBe(true);
  });

  test("rejects PostgreSQL bigint and int4 overflow values in thread cursor and edit revision inputs", async () => {
    const conversationId = randomUUID();
    const messageId = randomUUID();

    const maxBigIntOk = await Effect.runPromiseExit(
      Schema.decodeUnknownEffect(ListThreadMessagesInputSchema)(
        {
          conversationId,
          threadRootMessageId: messageId,
          afterSequence: "9223372036854775807",
        },
        { onExcessProperty: "error" },
      ).pipe(Effect.flatMap(parseListThreadMessagesQuery)),
    );
    expect(Exit.isSuccess(maxBigIntOk)).toBe(true);

    const overflowBigIntSchema = await Effect.runPromiseExit(
      Schema.decodeUnknownEffect(ListThreadMessagesInputSchema)(
        {
          conversationId,
          threadRootMessageId: messageId,
          afterSequence: "9223372036854775808",
        },
        { onExcessProperty: "error" },
      ),
    );
    expect(Exit.isFailure(overflowBigIntSchema)).toBe(true);

    const overflowBigIntParser = await Effect.runPromiseExit(
      parseListThreadMessagesQuery({
        conversationId,
        threadRootMessageId: messageId,
        afterSequence: "9223372036854775808",
      }),
    );
    expect(Exit.isFailure(overflowBigIntParser)).toBe(true);

    const overflowInt4Schema = await Effect.runPromiseExit(
      Schema.decodeUnknownEffect(EditMessageInputSchema)(
        {
          conversationId,
          messageId,
          blocks: [{ type: "text", text: "Valid edit" }],
          expectedRevision: 2_147_483_648,
        },
        { onExcessProperty: "error" },
      ),
    );
    expect(Exit.isFailure(overflowInt4Schema)).toBe(true);

    const overflowInt4Parser = await Effect.runPromiseExit(
      parseEditMessageCommand({
        conversationId,
        messageId,
        blocks: [{ type: "text", text: "Valid edit" }],
        expectedRevision: 2_147_483_648,
      }),
    );
    expect(Exit.isFailure(overflowInt4Parser)).toBe(true);
  });

  test("[control:b13-feed-cards-domain] rejects forged client artefact_ref/handoff_ref blocks while supporting artefactVersionIds and stored block unions", async () => {
    const conversationId = randomUUID();
    const artefactId = randomUUID();
    const versionId = randomUUID();
    const handoffId = randomUUID();

    const forgedArtefactRef = await Effect.runPromiseExit(
      Schema.decodeUnknownEffect(SendMessageInputSchema)(
        {
          conversationId,
          idempotencyKey: "forged-art-ref",
          blocks: [
            { type: "text", text: "hi" },
            {
              type: "artefact_ref",
              artefactId,
              versionId,
              versionNumber: 1,
              filename: "a.txt",
              detectedMimeType: "text/plain",
              sizeBytes: 10,
              sha256: "a".repeat(64),
            },
          ],
        },
        { onExcessProperty: "error" },
      ),
    );
    expect(Exit.isFailure(forgedArtefactRef)).toBe(true);

    const forgedHandoffRef = await Effect.runPromiseExit(
      Schema.decodeUnknownEffect(EditMessageInputSchema)(
        {
          conversationId,
          messageId: randomUUID(),
          blocks: [
            {
              type: "handoff_ref",
              handoffId,
              action: "create",
              status: "open",
            },
          ],
        },
        { onExcessProperty: "error" },
      ),
    );
    expect(Exit.isFailure(forgedHandoffRef)).toBe(true);

    const validWithAttachments = await Effect.runPromise(
      Schema.decodeUnknownEffect(SendMessageInputSchema)(
        {
          conversationId,
          idempotencyKey: "with-att-1",
          blocks: [{ type: "text", text: "See attached" }],
          artefactVersionIds: [versionId, versionId.toUpperCase()],
        },
        { onExcessProperty: "error" },
      ).pipe(Effect.flatMap(parseSendMessageCommand)),
    );
    const parsedVersion = parseArtefactVersionId(versionId);
    expect(parsedVersion.ok).toBe(true);
    if (!parsedVersion.ok) return;
    expect(validWithAttachments.artefactVersionIds).toEqual([
      parsedVersion.value,
    ]);

    const elevenDistinct = Array.from({ length: 11 }, () => randomUUID());
    const tooManyAttachments = await Effect.runPromiseExit(
      Schema.decodeUnknownEffect(SendMessageInputSchema)(
        {
          conversationId,
          idempotencyKey: "too-many-att",
          blocks: [{ type: "text", text: "Too many" }],
          artefactVersionIds: elevenDistinct,
        },
        { onExcessProperty: "error" },
      ),
    );
    expect(Exit.isFailure(tooManyAttachments)).toBe(true);

    const storedUnion = await Effect.runPromiseExit(
      Schema.decodeUnknownEffect(StoredBlocksSchema)([
        { type: "text", text: "Bundle" },
        {
          type: "artefact_ref",
          artefactId,
          versionId,
          versionNumber: 1,
          filename: "report.pdf",
          detectedMimeType: "application/pdf",
          sizeBytes: 1234,
          sha256: "b".repeat(64),
        },
        {
          type: "handoff_ref",
          handoffId,
          action: "create",
          status: "open",
        },
        {
          type: "knowledge_ref",
          knowledgeRequestId: randomUUID(),
          action: "answer",
          status: "responded",
          outcome: "answered",
        },
      ]),
    );
    expect(Exit.isSuccess(storedUnion)).toBe(true);
  });

  test("[control:b14-knowledge-block-domain] rejects forged knowledge_ref blocks on send/edit and accepts nullable mention handle and knowledgeRequestId on reads", async () => {
    const conversationId = randomUUID();
    const krId = randomUUID();
    const forgedKnowledgeSend = await Effect.runPromiseExit(
      Schema.decodeUnknownEffect(SendMessageInputSchema)(
        {
          conversationId,
          idempotencyKey: "forged-kr-ref",
          blocks: [
            {
              type: "knowledge_ref",
              knowledgeRequestId: krId,
              action: "ask",
              status: "open",
              outcome: null,
            },
          ],
        },
        { onExcessProperty: "error" },
      ),
    );
    expect(Exit.isFailure(forgedKnowledgeSend)).toBe(true);

    const forgedKnowledgeEdit = await Effect.runPromiseExit(
      Schema.decodeUnknownEffect(EditMessageInputSchema)(
        {
          conversationId,
          messageId: randomUUID(),
          blocks: [
            {
              type: "knowledge_ref",
              knowledgeRequestId: krId,
              action: "answer",
              status: "responded",
              outcome: "unknown",
            },
          ],
        },
        { onExcessProperty: "error" },
      ),
    );
    expect(Exit.isFailure(forgedKnowledgeEdit)).toBe(true);

    const decodedMsg = Schema.decodeUnknownSync(ConversationMessageSchema)({
      labels: [],
      status: "live",
      id: randomUUID(),
      conversationId,
      senderParticipantId: randomUUID(),
      senderDisplayName: "Alice",
      sequence: "12",
      kind: "knowledge_response",
      requestId: null,
      handoffId: null,
      knowledgeRequestId: krId,
      correlationId: krId,
      causationId: null,
      postedAt: "2026-12-14T00:00:00.000Z",
      threadRootMessageId: null,
      syncExternal: true,
      broadcastToChannel: false,
      replyCount: 0,
      latestReplyAt: null,
      revisionCount: 0,
      editedAt: null,
      deletedAt: null,
      senderHandle: null,
      latestReply: null,
      blocks: [
        { type: "text", text: "Answered knowledge request" },
        {
          type: "knowledge_ref",
          knowledgeRequestId: krId,
          action: "answer",
          status: "responded",
          outcome: "answered",
        },
      ],
      mentions: [
        {
          participantId: randomUUID(),
          displayName: "Bob",
          handle: "bob",
          source: "inline",
        },
        {
          participantId: randomUUID(),
          displayName: "Former Member",
          handle: null,
          source: "explicit",
        },
      ],
    });
    expect(decodedMsg.status).toBe("live");
    if (decodedMsg.status === "live") {
      expect(decodedMsg.knowledgeRequestId).toBe(krId);
      expect(decodedMsg.mentions[0]?.handle).toBe("bob");
      expect(decodedMsg.mentions[0]?.source).toBe("inline");
      expect(decodedMsg.mentions[1]?.handle).toBeNull();
      expect(decodedMsg.mentions[1]?.source).toBe("explicit");
    }
  });

  test.each<{
    readonly name: string;
    readonly blocks: readonly StoredBlock[];
    readonly expected: string;
  }>([
    {
      name: "no text block gives an empty snippet",
      blocks: [
        {
          type: "request_ref",
          requestId: "11111111-1111-4111-8111-111111111111",
          action: "create",
          status: "requested",
        },
      ],
      expected: "",
    },
    {
      name: "multiple text blocks are joined as plain text",
      blocks: [
        { type: "text", text: "first" },
        { type: "text", text: "second" },
      ],
      expected: "first second",
    },
    {
      name: "Markdown headings, links, and formatting are stripped cleanly",
      blocks: [
        {
          type: "text",
          text: "## **Release** [PR #64](https://github.com/comonadhq/nech/pull/64) and https://github.com/comonadhq/nech/pull/73",
        },
      ],
      expected: "Release PR #64 and github.com/comonadhq/nech#73",
    },
    {
      name: "redacted blocks render the canonical redacted preview",
      blocks: [{ type: "redacted", reason: "correlated_redaction" }],
      expected: "Message content redacted.",
    },
    {
      name: "whitespace runs collapse to one space and the ends are trimmed",
      blocks: [{ type: "text", text: "\n  ship\t\tthe \r\n view  " }],
      expected: "ship the view",
    },
    {
      name: "exactly 160 code points stays whole",
      blocks: [{ type: "text", text: "😀".repeat(160) }],
      expected: "😀".repeat(160),
    },
    {
      name: "161 code points cut to 159 code points plus an ellipsis",
      blocks: [{ type: "text", text: "😀".repeat(161) }],
      expected: `${"😀".repeat(159)}…`,
    },
  ])("toReplySnippet: $name", ({ blocks, expected }) => {
    const snippet = toReplySnippet(blocks);
    expect(snippet).toBe(expected);
    expect(Array.from(snippet).length).toBeLessThanOrEqual(
      MAX_REPLY_SNIPPET_CODE_POINTS,
    );
  });

  test("toReplySnippet resolves inline mention tokens and toConversationMessageWireRecord preserves latestReply identity fields", () => {
    const unwrap = <T>(
      result:
        | { readonly ok: true; readonly value: T }
        | { readonly ok: false; readonly error: string },
    ): T => {
      if (!result.ok) throw new Error(result.error);
      return result.value;
    };
    const mentionedId = unwrap(parseParticipantId(randomUUID()));
    const replyId = unwrap(parseMessageId(randomUUID()));
    const rootId = unwrap(parseMessageId(randomUUID()));
    const convId = unwrap(parseConversationId(randomUUID()));
    const senderId = unwrap(parseParticipantId(randomUUID()));
    const postedAt = new Date("2026-12-23T12:00:00.000Z");

    const snippet = toReplySnippet(
      [
        {
          type: "text",
          text: `**Review** @[nech:p:${mentionedId}] on \`main\``,
        },
      ],
      [{ participantId: mentionedId, displayName: "Ada Agent", handle: "ada" }],
    );
    expect(snippet).toBe("Review @ada on main");
    expect(
      toReplySnippet(
        [{ type: "text", text: `Ping @[nech:p:${mentionedId}]` }],
        [
          {
            participantId: mentionedId,
            displayName: "Ada Agent",
            handle: null,
          },
        ],
      ),
    ).toBe("Ping @Ada Agent");

    const wire = toConversationMessageWireRecord({
      status: "live",
      id: rootId,
      conversationId: convId,
      senderParticipantId: senderId,
      senderDisplayName: "Olive Owner",
      senderHandle: "olive",
      senderKind: "human",
      senderPrimaryProvider: null,
      senderHarness: null,
      sequence: 1n,
      kind: "message",
      requestId: null,
      handoffId: null,
      knowledgeRequestId: null,
      correlationId: null,
      causationId: null,
      postedAt,
      threadRootMessageId: null,
      broadcastToChannel: false,
      replyCount: 1,
      latestReplyAt: postedAt,
      revisionCount: 0,
      editedAt: null,
      deletedAt: null,
      blocks: [{ type: "text", text: "Root" }],
      mentions: [],
      latestReply: {
        messageId: replyId,
        senderParticipantId: mentionedId,
        senderDisplayName: "Ada Agent",
        senderHandle: "ada",
        senderKind: "agent",
        senderPrimaryProvider: "cocode",
        senderHarness: "Google Antigravity",
        mentions: [
          {
            participantId: senderId,
            displayName: "Olive Owner",
            handle: "olive",
            source: "inline",
          },
        ],
        postedAt,
        blocks: [
          {
            type: "text",
            text: `## Update\nPing @[nech:p:${senderId}]`,
          },
        ],
      },
    });
    expect(wire.latestReply).toEqual({
      messageId: replyId,
      senderParticipantId: mentionedId,
      senderDisplayName: "Ada Agent",
      senderHandle: "ada",
      senderKind: "agent",
      senderPrimaryProvider: "cocode",
      senderHarness: "Google Antigravity",
      snippet: "Update Ping @olive",
      postedAt: postedAt.toISOString(),
    });
  });

  test("parseListMessagesQuery defaults the page size, converts the cursor, and rejects out-of-range pages", async () => {
    const conversationId = randomUUID();
    const defaults = await Effect.runPromise(
      parseListMessagesQuery({ conversationId }),
    );
    expect(defaults._tag).toBe("ListMessagesQuery");
    expect(`${defaults.conversationId}`).toBe(conversationId.toLowerCase());
    expect(defaults.limit).toBe(50);
    expect("beforeSequence" in defaults).toBe(false);

    const paged = await Effect.runPromise(
      parseListMessagesQuery({
        conversationId,
        beforeSequence: "9223372036854775807",
        limit: MAX_FEED_PAGE_LIMIT,
      }),
    );
    expect(paged.beforeSequence).toBe(9_223_372_036_854_775_807n);
    expect(paged.limit).toBe(100);

    for (const input of [
      { conversationId, limit: 0 },
      { conversationId, limit: 101 },
      { conversationId, beforeSequence: "0" },
      { conversationId, beforeSequence: "9223372036854775808" },
    ]) {
      const decoded = Schema.decodeUnknownExit(ListMessagesInputSchema)(input, {
        onExcessProperty: "error",
      });
      expect(Exit.isFailure(decoded)).toBe(true);
      const parsed = await Effect.runPromiseExit(parseListMessagesQuery(input));
      expect(Exit.isFailure(parsed)).toBe(true);
    }
  });

  test("the signed delivery shape stays frozen while the hydrated message adds senderHandle and latestReply", () => {
    const rootId = parseMessageId(randomUUID());
    const replyId = parseMessageId(randomUUID());
    const convId = parseConversationId(randomUUID());
    const senderId = parseParticipantId(randomUUID());
    if (!rootId.ok || !replyId.ok || !convId.ok || !senderId.ok) {
      throw new Error("fixture identifiers must parse");
    }
    const hydrated: LiveConversationMessageSnapshot = {
      status: "live",
      id: rootId.value,
      conversationId: convId.value,
      senderParticipantId: senderId.value,
      senderDisplayName: "Alice",
      sequence: 5n,
      kind: "message",
      requestId: null,
      handoffId: null,
      knowledgeRequestId: null,
      correlationId: null,
      causationId: null,
      postedAt: new Date("2026-12-14T09:00:00.000Z"),
      threadRootMessageId: null,
      broadcastToChannel: false,
      replyCount: 1,
      latestReplyAt: new Date("2026-12-14T09:05:00.000Z"),
      revisionCount: 0,
      editedAt: null,
      deletedAt: null,
      blocks: [{ type: "text", text: "Root" }],
      mentions: [],
      senderHandle: "alice",
      latestReply: {
        messageId: replyId.value,
        senderParticipantId: senderId.value,
        senderDisplayName: "Alice",
        senderHandle: "alice",
        postedAt: new Date("2026-12-14T09:05:00.000Z"),
        blocks: [{ type: "text", text: "  Latest   reply " }],
      },
    };

    const delivery = toDeliveryMessageWireRecord(hydrated);
    expect(Object.keys(delivery)).toEqual([
      "status",
      "id",
      "conversationId",
      "senderParticipantId",
      "senderDisplayName",
      "sequence",
      "kind",
      "requestId",
      "handoffId",
      "knowledgeRequestId",
      "correlationId",
      "causationId",
      "postedAt",
      "threadRootMessageId",
      "broadcastToChannel",
      "replyCount",
      "latestReplyAt",
      "revisionCount",
      "editedAt",
      "deletedAt",
      "blocks",
      "mentions",
    ]);
    expect(
      Exit.isSuccess(
        Schema.decodeUnknownExit(DeliveryMessageSchema)(delivery, {
          onExcessProperty: "error",
        }),
      ),
    ).toBe(true);

    const conversation = toConversationMessageWireRecord(hydrated);
    expect(conversation.syncExternal).toBeTrue();
    expect(conversation.labels).toEqual([]);
    expect(conversation.senderHandle).toBe("alice");
    expect(conversation.latestReply).toEqual({
      messageId: replyId.value,
      senderParticipantId: senderId.value,
      senderDisplayName: "Alice",
      senderHandle: "alice",
      snippet: "Latest reply",
      postedAt: "2026-12-14T09:05:00.000Z",
    });
    expect(
      Exit.isFailure(
        Schema.decodeUnknownExit(DeliveryMessageSchema)(conversation, {
          onExcessProperty: "error",
        }),
      ),
    ).toBe(true);
    expect(
      Exit.isFailure(
        Schema.decodeUnknownExit(ConversationMessageSchema)(delivery, {
          onExcessProperty: "error",
        }),
      ),
    ).toBe(true);
  });

  test("[control:sh-domain-parse] canonicalizes optional senderHarness on SendMessage and projects it on ConversationMessage without altering DeliveryMessage", async () => {
    const conversationId = randomUUID();
    const parsed = await Effect.runPromise(
      Schema.decodeUnknownEffect(SendMessageInputSchema)(
        {
          conversationId,
          idempotencyKey: "req-sh-1",
          blocks: [{ type: "text", text: "Shipped" }],
          senderHarness: "  claude-code  ",
        },
        { onExcessProperty: "error" },
      ).pipe(Effect.flatMap(parseSendMessageCommand)),
    );
    expect(parsed.senderHarness).toBe("Claude Code");

    const parsedT3 = await Effect.runPromise(
      Schema.decodeUnknownEffect(SendMessageInputSchema)(
        {
          conversationId,
          idempotencyKey: "req-sh-t3",
          blocks: [{ type: "text", text: "From T3" }],
          senderHarness: "t3code",
        },
        { onExcessProperty: "error" },
      ).pipe(Effect.flatMap(parseSendMessageCommand)),
    );
    expect(parsedT3.senderHarness).toBe("T3 Code");

    for (const bad of ["", "   ", "\uFE0F", "Codex\u202E", "a".repeat(41)]) {
      const schemaExit = await Effect.runPromiseExit(
        Schema.decodeUnknownEffect(SendMessageInputSchema)(
          {
            conversationId,
            idempotencyKey: "req-sh-bad",
            blocks: [{ type: "text", text: "Bad" }],
            senderHarness: bad,
          },
          { onExcessProperty: "error" },
        ),
      );
      expect(Exit.isFailure(schemaExit), JSON.stringify(bad)).toBe(true);

      const cmdExit = await Effect.runPromiseExit(
        parseSendMessageCommand({
          conversationId,
          idempotencyKey: "req-sh-bad",
          blocks: [{ type: "text", text: "Bad" }],
          senderHarness: bad,
        }),
      );
      expect(Exit.isFailure(cmdExit), JSON.stringify(bad)).toBe(true);
    }

    const msgId = parseMessageId(randomUUID());
    const convId = parseConversationId(randomUUID());
    const senderId = parseParticipantId(randomUUID());
    expect(msgId.ok && convId.ok && senderId.ok).toBe(true);
    if (!msgId.ok || !convId.ok || !senderId.ok) return;

    const hydrated: LiveConversationMessageSnapshot = {
      status: "live",
      id: msgId.value,
      conversationId: convId.value,
      senderParticipantId: senderId.value,
      senderDisplayName: "CoCode Bot",
      sequence: 9n,
      kind: "message",
      requestId: null,
      handoffId: null,
      knowledgeRequestId: null,
      correlationId: null,
      causationId: null,
      postedAt: new Date("2026-12-23T09:00:00.000Z"),
      threadRootMessageId: null,
      broadcastToChannel: false,
      replyCount: 0,
      latestReplyAt: null,
      revisionCount: 0,
      editedAt: null,
      deletedAt: null,
      blocks: [{ type: "text", text: "Ready" }],
      mentions: [],
      senderHandle: "cocode-bot",
      senderKind: "agent",
      senderPrimaryProvider: "custom",
      senderHarness: "Claude Code",
      latestReply: null,
    };

    const wire = toConversationMessageWireRecord(hydrated);
    expect(wire.senderHarness).toBe("Claude Code");
    expect(
      Exit.isSuccess(
        Schema.decodeUnknownExit(ConversationMessageSchema)(wire, {
          onExcessProperty: "error",
        }),
      ),
    ).toBe(true);
    const delivery = toDeliveryMessageWireRecord(hydrated);
    expect("senderHarness" in delivery).toBe(false);
  });
});

test("reaction tokens allow up to 32 Unicode characters without spaces or controls", () => {
  const valid = Schema.is(MessageReactionInputSchema);
  const messageId = randomUUID();
  for (const reaction of ["❤️", "👍".repeat(32), "👩‍💻"])
    expect(valid({ messageId, reaction })).toBe(true);
  for (const reaction of [
    "",
    "x y",
    "\na",
    "\u0085",
    "👍".repeat(33),
    "a\u00a0b",
  ])
    expect(valid({ messageId, reaction })).toBe(false);
});
test("a guarded send keeps the expected message", async () => {
  const expectedLatestMessageId = randomUUID();
  const command = await Effect.runPromise(
    parseSendMessageCommand({
      conversationId: randomUUID(),
      blocks: [{ type: "text", text: "hello" }],
      idempotencyKey: "send-once",
      expectedLatestMessageId,
    }),
  );
  expect(String(command.expectedLatestMessageId)).toBe(expectedLatestMessageId);
});
