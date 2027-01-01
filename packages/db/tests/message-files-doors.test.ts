import { randomUUID } from "node:crypto";
import { expect, test } from "bun:test";
import type { ConversationId, MessageId } from "@nech/auth";
import {
  appendOrHoldMessageInTx,
  decideApprovalInTx,
  deleteMessageInTx,
  listAgentReportFacts,
  listConversationMessages,
  listOversightConversations,
  listOversightMessages,
  listPendingMessagesInTx,
  listWaitingItemFacts,
  previewMessageDeletionInTx,
  requestApprovalInTx,
  withRlsTransaction,
  type RlsTx,
} from "@nech/db";
import { sql } from "drizzle-orm";
import { fixture, must, type Fixture } from "./b17-schema-counts.test";
import {
  blocksOf,
  isOpen,
  storeFile,
  type StoredFile,
} from "./message-files-fixture";
import {
  decide,
  idOf,
  key,
  office,
  onlyWaiting,
  say,
  type Somebody,
} from "./pending-messages-fixture";

interface Outgoing {
  readonly text?: string;
  readonly files?: readonly StoredFile[];
  readonly thread?: MessageId;
  readonly mentions?: readonly Somebody[];
}

const send = (
  f: Fixture,
  by: Somebody,
  conversationId: ConversationId,
  { text, files, thread, mentions = [] }: Outgoing,
) =>
  withRlsTransaction(f.db, by.principal, (tx) =>
    appendOrHoldMessageInTx(tx, by.principal, {
      conversationId,
      idempotencyKey: key(),
      blocks: text === undefined ? [] : [{ type: "text", text }],
      ...(files === undefined
        ? {}
        : { artefactVersionIds: files.map(({ version }) => version) }),
      ...(thread === undefined ? {} : { threadRootMessageId: thread }),
      mentionParticipantIds: mentions.map(({ id }) => id),
    }),
  );

const sent = (...args: Parameters<typeof send>) => idOf(send(...args));

const remove = (
  f: Fixture,
  by: Somebody,
  conversationId: ConversationId,
  messageId: MessageId,
  deleteFiles?: boolean,
) =>
  withRlsTransaction(f.db, by.principal, (tx) =>
    deleteMessageInTx(tx, by.principal, {
      conversationId,
      messageId,
      ...(deleteFiles === undefined ? {} : { deleteFiles }),
    }),
  );

const preview = (
  f: Fixture,
  by: Somebody,
  conversationId: ConversationId,
  messageId: MessageId,
) =>
  withRlsTransaction(f.db, by.principal, (tx) =>
    previewMessageDeletionInTx(tx, by.principal, { conversationId, messageId }),
  );

test("[control:message-files-send] a send with no text block and one file stores the file, and a send with neither gets a refusal", () =>
  fixture(async (f) => {
    const { alice, person, chat } = await office(f);
    const bob = await person();
    const room = await chat(alice, bob);
    const photo = await storeFile(f, bob, room);
    const id = await sent(f, bob, room, { files: [photo] });
    expect(await blocksOf(f, id)).toEqual(["artefact_ref"]);
    for (const nothing of [{}, { files: [] }])
      expect(await send(f, bob, room, nothing)).toEqual({
        ok: false,
        error: { _tag: "InvalidInput", reason: "invalid message payload" },
      });
  }));

test("[control:message-files-delete] the deletion names each file with its fate, and has no word about files when there were none", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await office(f);
    const bob = await person();
    const claude = await ai(bob);
    const room = await chat(alice, bob, claude);
    const own = await storeFile(f, bob, room, "own.png");
    const hers = await storeFile(f, alice, room, "hers.png");
    const files = async (message: MessageId, by: Somebody, choice?: boolean) =>
      must(await remove(f, by, room, message, choice)).files?.map(
        ({ filename, result }) => [filename, result],
      );
    const both = () => sent(f, bob, room, { files: [own, hers] });

    expect(await files(await both(), bob)).toEqual([
      ["own.png", "kept"],
      ["hers.png", "other_person"],
    ]);
    expect(await files(await both(), bob, false)).toEqual([
      ["own.png", "kept"],
      ["hers.png", "other_person"],
    ]);
    expect(await isOpen(f, own)).toBe(true);
    const last = await both();
    expect(must(await remove(f, bob, room, last, true))).toEqual({
      id: last,
      conversationId: room,
      sequence: expect.any(BigInt),
      deletedAt: expect.any(Date),
      deletedByParticipantId: bob.id,
      alreadyDeleted: false,
      files: [
        { artefactId: own.artefact, filename: "own.png", result: "gone" },
        {
          artefactId: hers.artefact,
          filename: "hers.png",
          result: "other_person",
        },
      ],
    });
    expect([await isOpen(f, own), await isOpen(f, hers)]).toEqual([
      false,
      true,
    ]);

    const again = must(await remove(f, bob, room, last, true));
    expect([again.alreadyDeleted, Object.hasOwn(again, "files")]).toEqual([
      true,
      false,
    ]);
    const plain = must(
      await remove(f, bob, room, await sent(f, bob, room, { text: "Hi" })),
    );
    expect(Object.keys(plain)).toEqual([
      "id",
      "conversationId",
      "sequence",
      "deletedAt",
      "deletedByParticipantId",
      "alreadyDeleted",
    ]);

    const byAi = await storeFile(f, claude, room, "ai.png");
    expect(
      await files(await sent(f, claude, room, { files: [byAi] }), claude, true),
    ).toEqual([["ai.png", "no_right"]]);
    expect(await isOpen(f, byAi)).toBe(true);
  }));

test("[control:message-files-delete-limits] a deletion waits two seconds for a lock and five seconds in all", () =>
  fixture(async (f) => {
    const { alice, chat } = await office(f);
    const room = await chat(alice);
    const id = await sent(f, alice, room, { text: "Hi" });
    const limitsAfter = (run: (tx: RlsTx) => Promise<unknown>) =>
      withRlsTransaction(f.db, alice.principal, async (tx) => {
        await run(tx);
        const [row] = await tx.execute(
          sql`select current_setting('lock_timeout') as lock, current_setting('statement_timeout') as whole`,
        );
        return { ok: true as const, value: row };
      });
    expect(
      must(
        await limitsAfter((tx) =>
          deleteMessageInTx(tx, alice.principal, {
            conversationId: room,
            messageId: id,
          }),
        ),
      ),
    ).toEqual({ lock: "2s", whole: "5s" });
  }));

test("[control:message-files-preview] the preview says what the deletion then does, and who uploaded a file that stays", () =>
  fixture(async (f) => {
    const { alice, person, chat } = await office(f);
    const bob = await person();
    const room = await chat(alice, bob);
    const own = await storeFile(f, bob, room, "own.png");
    const hers = await storeFile(f, alice, room, "hers.png");
    const twice = await storeFile(f, bob, room, "twice.png");
    await sent(f, bob, room, { files: [twice] });
    const id = await sent(f, bob, room, { files: [own, hers, twice] });
    expect(must(await preview(f, bob, room, id))).toEqual({
      files: [
        {
          artefactId: own.artefact,
          filename: "own.png",
          staysBecause: null,
          uploadedByParticipantId: null,
        },
        {
          artefactId: hers.artefact,
          filename: "hers.png",
          staysBecause: "other_person",
          uploadedByParticipantId: alice.id,
        },
        {
          artefactId: twice.artefact,
          filename: "twice.png",
          staysBecause: "message",
          uploadedByParticipantId: null,
        },
      ],
    });
    expect(
      must(await remove(f, bob, room, id, true)).files?.map(
        ({ result }) => result,
      ),
    ).toEqual(["gone", "other_person", "message"]);
    expect(must(await preview(f, bob, room, id))).toEqual({ files: [] });
    const plain = await sent(f, bob, room, { text: "Hi" });
    expect(must(await preview(f, bob, room, plain))).toEqual({ files: [] });
  }));

test("[control:message-files-preview-no-right] the preview says when the caller may not take files back", () =>
  fixture(async (f) => {
    const { alice, ai, chat } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    const file = await storeFile(f, claude, room, "ai.png");
    const id = await sent(f, claude, room, { files: [file] });
    expect(
      must(await preview(f, claude, room, id)).files.map(
        ({ staysBecause }) => staysBecause,
      ),
    ).toEqual(["no_right"]);
  }));

test("[control:message-files-preview-reader] the preview tells nothing to somebody who cannot read the message", () =>
  fixture(async (f) => {
    const { alice, person, chat } = await office(f);
    const bob = await person();
    const carol = await person();
    const room = await chat(alice, bob);
    const file = await storeFile(f, alice, room);
    const id = await sent(f, alice, room, { files: [file] });
    const filesFor = async (by: Somebody, chatId = room) =>
      must(await preview(f, by, chatId, id)).files.map(
        ({ staysBecause, uploadedByParticipantId }) => [
          staysBecause,
          uploadedByParticipantId,
        ],
      );
    expect(await filesFor(alice)).toEqual([[null, null]]);
    expect(await filesFor(bob)).toEqual([["other_person", alice.id]]);
    expect(await filesFor(carol)).toEqual([]);
    expect(await filesFor(alice, await chat(alice, bob))).toEqual([]);
    must(await remove(f, alice, room, id));
    expect(await filesFor(alice)).toEqual([]);
    expect(
      must(
        await withRlsTransaction(f.db, alice.principal, async (tx) => ({
          ok: true as const,
          value: await previewMessageDeletionInTx(
            tx,
            { ...alice.principal, scopes: [] },
            { conversationId: room, messageId: id },
          ),
        })),
      ),
    ).toMatchObject({
      ok: false,
      error: { _tag: "Forbidden", reason: "missing messages:send scope" },
    });
  }));

const approvalOf = (conversationId: ConversationId, approver: Somebody) => ({
  action: "publish",
  parametersSha256:
    "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a",
  parameters: {},
  conversationId,
  requiredApproverParticipantId: approver.id,
  reason: "Publish",
  consequences: "Everybody sees it",
  idempotencyKey: randomUUID(),
  expiresInSeconds: null,
});

test("[control:message-files-hold] a file with no text waits with an empty answer and its name, and the person sends or refuses it", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    const dana = await guest(room);
    await idOf(say(f, dana, room, { text: "Can you send the offer?" }));
    expect(await send(f, claude, room, { mentions: [dana] })).toEqual({
      ok: false,
      error: { _tag: "InvalidInput", reason: "invalid message payload" },
    });
    const reply = async (name: string) => {
      const file = await storeFile(f, claude, room, name);
      const held = must(
        await send(f, claude, room, { files: [file], mentions: [dana] }),
      );
      expect(held.waitsForPerson).toBe(true);
      const item = await onlyWaiting(f, alice);
      expect([item.answer, item.filenames, item.blockedBy]).toEqual([
        "",
        [name],
        null,
      ]);
      return item;
    };
    expect(
      await decide(f, alice, await reply("first.pdf"), { decision: "refuse" }),
    ).toBe("refused");
    expect(await decide(f, alice, await reply("second.pdf"))).toBe("sent");
    const feed = must(
      await listConversationMessages(f.db, dana.principal, {
        conversationId: room,
        limit: 10,
      }),
    );
    expect(
      feed.messages.flatMap(({ blocks }) =>
        blocks.flatMap((block) =>
          block.type === "artefact_ref" ? [block.filename] : [],
        ),
      ),
    ).toEqual(["second.pdf"]);
    expect(
      must(
        await withRlsTransaction(f.db, alice.principal, (tx) =>
          listPendingMessagesInTx(tx, 50),
        ),
      ),
    ).toEqual([]);
  }));

test("[control:message-files-words] each list of the server names the file where a message has no text", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await office(f);
    const bob = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, claude);
    const name = "[DONE] **offer**.pdf";
    const offer = await storeFile(f, claude, room, name);
    const task = await sent(f, claude, room, { text: "[START] The offer" });
    await sent(f, claude, room, {
      files: [offer],
      thread: task,
      mentions: [alice],
    });
    const { facts } = must(
      await listAgentReportFacts(f.db, alice.principal, "mine"),
    );
    expect(facts.map(({ newest }) => newest.title)).toEqual([name]);

    const overseen = must(
      await listOversightMessages(f.db, alice.principal, {
        conversationId: room,
      }),
    ).messages;
    expect(overseen).toEqual([
      expect.objectContaining({
        id: task,
        latestReply: expect.objectContaining({ snippet: name }),
      }),
    ]);
    await sent(f, claude, room, { files: [offer] });
    const { conversations } = must(
      await listOversightConversations(f.db, alice.principal, {
        includeMemberConversations: true,
        limit: 10,
      }),
    );
    const previews = conversations.flatMap((conversation) =>
      typeof conversation === "object" &&
      conversation !== null &&
      "latestMessagePreview" in conversation
        ? [conversation.latestMessagePreview]
        : [],
    );
    expect(previews).toEqual([
      {
        messageId: expect.any(String),
        senderParticipantId: claude.id,
        senderDisplayName: "Claude",
        senderHandle: "claude",
        sequence: "3",
        snippet: name,
        postedAt: expect.any(String),
      },
    ]);
  }));

test("[control:message-files-approval-answer] an answer with only files says which files came", () =>
  fixture(async (f) => {
    const { alice, person, chat } = await office(f);
    const bob = await person();
    const room = await chat(alice, bob);
    const approval = must(
      await withRlsTransaction(f.db, bob.principal, (tx) =>
        requestApprovalInTx(tx, approvalOf(room, alice)),
      ),
    );
    must(
      await withRlsTransaction(f.db, alice.principal, (tx) =>
        decideApprovalInTx(tx, {
          approvalId: approval.approvalId,
          decision: "request_clarification",
          note: "What does it look like?",
          idempotencyKey: randomUUID(),
        }),
      ),
    );
    const [question] = await f.admin<{ id: MessageId }[]>`
      select id from public.messages where conversation_id = ${room} and kind = 'approval_request'`;
    if (question === undefined) throw new Error("no question");
    const sketch = await storeFile(f, bob, room, "sketch.png");
    const plan = await storeFile(f, bob, room, "plan.pdf");
    await sent(f, bob, room, { files: [sketch], thread: question.id });
    await sent(f, bob, room, { files: [sketch, plan], thread: question.id });
    const { facts } = must(await listWaitingItemFacts(f.db, alice.principal));
    expect(facts.map(({ question, answer }) => [question, answer])).toEqual([
      ["What does it look like?", "sketch.png\n\n2 files"],
    ]);
  }));
