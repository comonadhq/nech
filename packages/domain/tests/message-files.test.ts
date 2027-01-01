import { expect, test } from "bun:test";
import {
  parseConversationId,
  parseMessageId,
  parseParticipantId,
  type Result,
} from "@nech/auth";
import { Effect, Schema } from "effect";
import {
  DeleteMessageInputSchema,
  DeleteMessageResponseSchema,
  EditMessageInputSchema,
  HANDOFF_SCHEMA_VERSION,
  parseDeleteMessageCommand,
  parsePreviewMessageDeletionQuery,
  parseSendMessageCommand,
  PreviewMessageDeletionInputSchema,
  PreviewMessageDeletionResponseSchema,
  renderHandoffMarkdown,
  SendMessageInputSchema,
  toDeleteMessageWireRecord,
  toPreviewMessageDeletionWireRecord,
  type SendMessageInput,
  type StoredBlock,
} from "../src";

const CHAT = "00000000-0000-4000-8000-000000000001";
const MESSAGE = "00000000-0000-4000-8000-000000000002";
const FILE = "00000000-0000-4000-8000-000000000003";
const BOB = "00000000-0000-4000-8000-000000000004";

function must<T>(parsed: Result<T, string>): T {
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}

const text = { type: "text", text: "The sign" } as const;
const outgoing = (
  blocks: SendMessageInput["blocks"],
  artefactVersionIds?: readonly string[],
): SendMessageInput => ({
  conversationId: CHAT,
  idempotencyKey: "send-1",
  blocks,
  ...(artefactVersionIds === undefined ? {} : { artefactVersionIds }),
});

const refusalOf = async (
  schema: Schema.Codec<unknown, unknown, never, never>,
  input: unknown,
) =>
  (
    await Schema.toStandardSchemaV1(schema, {
      parseOptions: { onExcessProperty: "error" },
    })["~standard"].validate(input)
  ).issues?.map(({ message }) => message);

test("[control:message-text-or-file] a send needs a text or a file, and says so", async () => {
  const refusal = ["Write a text or add a file"];
  expect(await refusalOf(SendMessageInputSchema, outgoing([]))).toEqual(
    refusal,
  );
  expect(await refusalOf(SendMessageInputSchema, outgoing([], []))).toEqual(
    refusal,
  );
  for (const allowed of [
    outgoing([], [FILE]),
    outgoing([text]),
    outgoing([text], [FILE]),
    outgoing(Array.from({ length: 64 }, () => text)),
  ])
    expect(await refusalOf(SendMessageInputSchema, allowed)).toBeUndefined();
  for (const refused of [
    outgoing([{ type: "text", text: "" }], [FILE]),
    outgoing(
      Array.from({ length: 65 }, () => text),
      [FILE],
    ),
  ])
    expect(await refusalOf(SendMessageInputSchema, refused)).toHaveLength(1);
});

test("[control:message-text-or-file-command] the command of a send with only a file has no text block", async () => {
  const command = await Effect.runPromise(
    parseSendMessageCommand(outgoing([], [FILE])),
  );
  expect([command.blocks, command.artefactVersionIds?.map(String)]).toEqual([
    [],
    [FILE],
  ]);
  for (const nothing of [outgoing([]), outgoing([], [])]) {
    const refused = await Effect.runPromise(
      Effect.flip(parseSendMessageCommand(nothing)),
    );
    expect(refused.issues).toEqual(["Write a text or add a file"]);
  }
});

test("[control:message-edit-needs-text] an edit still needs a text", async () => {
  expect(
    await refusalOf(EditMessageInputSchema, {
      conversationId: CHAT,
      messageId: MESSAGE,
      blocks: [],
    }),
  ).toHaveLength(1);
});

test("[control:message-delete-files-input] a deletion keeps the choice about the files, and has none when nobody made it", async () => {
  const target = { conversationId: CHAT, messageId: MESSAGE };
  for (const [input, choice] of [
    [target, {}],
    [{ ...target, deleteFiles: true }, { deleteFiles: true }],
    [{ ...target, deleteFiles: false }, { deleteFiles: false }],
    [
      { ...target, deleteFiles: true, artefactIds: [CHAT] },
      { deleteFiles: true, artefactIds: [CHAT] },
    ],
  ] as const) {
    expect(await refusalOf(DeleteMessageInputSchema, input)).toBeUndefined();
    const { _tag, conversationId, messageId, ...rest } =
      await Effect.runPromise(parseDeleteMessageCommand(input));
    expect([_tag, `${conversationId}`, `${messageId}`]).toEqual([
      "DeleteMessageCommand",
      CHAT,
      MESSAGE,
    ]);
    expect(rest).toEqual(choice);
  }
  for (const refused of [
    { deleteFiles: null },
    { artefactIds: [CHAT] },
    { deleteFiles: false, artefactIds: [CHAT] },
    { deleteFiles: true, artefactIds: ["no-id"] },
    { deleteFiles: true, artefactIds: Array.from({ length: 11 }, () => CHAT) },
  ])
    expect(
      await refusalOf(DeleteMessageInputSchema, { ...target, ...refused }),
    ).toHaveLength(1);
});

test("[control:message-delete-files-answer] the answer names each file with its fate, and says nothing about files when there were none", async () => {
  const deleted = {
    id: must(parseMessageId(MESSAGE)),
    conversationId: must(parseConversationId(CHAT)),
    sequence: 7n,
    deletedAt: new Date("2026-12-26T10:00:00.000Z"),
    deletedByParticipantId: must(parseParticipantId(BOB)),
    alreadyDeleted: false,
  };
  const plain = {
    id: MESSAGE,
    conversationId: CHAT,
    sequence: "7",
    deletedAt: "2026-12-26T10:00:00.000Z",
    deletedByParticipantId: BOB,
    alreadyDeleted: false,
  };
  expect(JSON.stringify(toDeleteMessageWireRecord(deleted))).toBe(
    JSON.stringify(plain),
  );
  const files = [
    { artefactId: FILE, filename: "photo.png", result: "gone" },
    { artefactId: MESSAGE, filename: "offer.pdf", result: "message" },
    { artefactId: CHAT, filename: "plan.pdf", result: "kept" },
  ] as const;
  const answer = toDeleteMessageWireRecord({ ...deleted, files });
  expect(answer).toEqual({ ...plain, files });
  expect(await refusalOf(DeleteMessageResponseSchema, answer)).toBeUndefined();
  expect(
    await refusalOf(DeleteMessageResponseSchema, {
      ...plain,
      files: [{ ...files[0], result: "lost" }],
    }),
  ).toHaveLength(1);
});

test("[control:message-deletion-preview] the preview says which files go, which stay and who uploaded them", async () => {
  const target = { conversationId: CHAT, messageId: MESSAGE };
  expect(
    await refusalOf(PreviewMessageDeletionInputSchema, target),
  ).toBeUndefined();
  expect(
    await refusalOf(PreviewMessageDeletionInputSchema, {
      conversationId: CHAT,
    }),
  ).toHaveLength(1);
  const query = await Effect.runPromise(
    parsePreviewMessageDeletionQuery(target),
  );
  expect([query._tag, `${query.conversationId}`, `${query.messageId}`]).toEqual(
    ["PreviewMessageDeletionQuery", CHAT, MESSAGE],
  );

  const goes = {
    artefactId: FILE,
    filename: "photo.png",
    staysBecause: null,
    uploadedByParticipantId: null,
  };
  const stays = {
    artefactId: MESSAGE,
    filename: "offer.pdf",
    staysBecause: "other_person",
    uploadedByParticipantId: must(parseParticipantId(BOB)),
  } as const;
  const answer = toPreviewMessageDeletionWireRecord({ files: [goes, stays] });
  expect(answer).toEqual({ files: [goes, stays] });
  expect(
    await refusalOf(PreviewMessageDeletionResponseSchema, answer),
  ).toBeUndefined();
  expect(
    await refusalOf(PreviewMessageDeletionResponseSchema, {
      files: [{ ...goes, staysBecause: "kept" }],
    }),
  ).toHaveLength(1);
});

test("[control:message-files-handoff] the export of a handoff names the file of a message without a text", () => {
  const at = "2026-12-26T10:00:00.000Z";
  const file = (filename: string): StoredBlock => ({
    type: "artefact_ref",
    artefactId: FILE,
    versionId: FILE,
    versionNumber: 1,
    filename,
    detectedMimeType: "application/pdf",
    sizeBytes: 1,
    sha256: "a".repeat(64),
  });
  const lineOf = (blocks: readonly [StoredBlock, ...StoredBlock[]]) =>
    renderHandoffMarkdown({
      schemaVersion: HANDOFF_SCHEMA_VERSION,
      handoff: {
        id: FILE,
        workspaceId: FILE,
        conversationId: CHAT,
        requestId: null,
        senderParticipantId: BOB,
        senderDisplayName: "Bob",
        recipientParticipantId: BOB,
        recipientDisplayName: "Bob",
        status: "open",
        title: "Offer",
        objective: "Send the offer",
        summary: "The offer is ready",
        expectedResult: "An answer",
        decisions: [],
        constraints: [],
        openQuestions: [],
        citations: [],
        resultSummary: null,
        originMessageId: null,
        latestMessageId: null,
        closedAt: null,
        createdAt: at,
        updatedAt: at,
      },
      returnConversation: { id: CHAT, kind: "dm", slug: null, name: null },
      items: [
        {
          itemId: FILE,
          position: 1,
          itemKind: "message",
          redacted: false,
          messageId: MESSAGE,
          sourceConversationId: CHAT,
          sequence: "1",
          senderParticipantId: BOB,
          senderDisplayName: "Bob",
          postedAt: at,
          blocks,
          note: null,
        },
      ],
      transitions: [],
      redactedItemCount: 0,
    })
      .split("\n")
      .find((line) => line.startsWith("1. Message"));
  const start = `1. Message \`${MESSAGE}\` by Bob at ${at}: `;
  expect(lineOf([file("offer.pdf")])).toBe(`${start}offer.pdf`);
  expect(lineOf([file("offer.pdf"), file("plan.pdf")])).toBe(`${start}2 files`);
  expect(lineOf([text, file("offer.pdf")])).toBe(`${start}The sign`);
});
