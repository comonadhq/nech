import { randomUUID } from "node:crypto";
import { expect, test } from "bun:test";
import { parseArtefactId, type KnowledgeRequestId } from "@nech/auth";
import {
  answerKnowledgeRequestInTx,
  createHandoffInTx,
  createMemoryInTx,
  createRequest,
  listPendingMessagesInTx,
  requestApprovalInTx,
  withRlsTransaction,
  type RlsTx,
} from "@nech/db";
import { isRecord } from "../src/rls";
import { fixture, must, type Fixture } from "./b17-schema-counts.test";
import {
  addVersion,
  blocksOf,
  holdOpen,
  holdVersion,
  isOpen,
  preview,
  removeMessage,
  removeMessageInTx,
  send,
  sendInTx,
  sent,
  storeFile,
  type StoredFile,
} from "./message-files-fixture";
import {
  ask,
  decide,
  edit,
  key,
  office,
  onlyWaiting,
  type Somebody,
} from "./pending-messages-fixture";

test("[control:message-files-only] a message needs a text or a file, and an edit can add the text", () =>
  fixture(async (f) => {
    const { alice, person, chat } = await office(f);
    const bob = await person();
    const room = await chat(alice, bob);
    const photo = await storeFile(f, bob, room);
    for (const files of [null, []])
      expect((await send(f, bob, room, { files })).outcome).toBe(
        "invalid_blocks",
      );
    const only = await sent(f, bob, room, { files: [photo] });
    expect(await blocksOf(f, only)).toEqual(["artefact_ref"]);
    expect(await edit(f, bob, room, only, { text: "The sign" })).toBe("edited");
    expect(await blocksOf(f, only)).toEqual(["text", "artefact_ref"]);
    const [revision] = await f.admin`
      select jsonb_array_length(previous_blocks) as blocks from public.message_revisions where message_id = ${only}`;
    expect(revision).toEqual({ blocks: 1 });
  }));

test("[control:message-files-held] a file with no text waits for the person of the AI, goes out as it is, and stays refused", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    const dana = await guest(room);
    const asked = await storeFile(f, dana, room, "sketch.png");
    await sent(f, dana, room, { files: [asked] });
    const offer = await storeFile(f, claude, room, "offer.png");
    const reply = (file: typeof offer) =>
      send(f, claude, room, { files: [file], mentions: [dana.id] });

    expect((await reply(offer)).outcome).toBe("waits_for_person");
    const item = await onlyWaiting(f, alice);
    expect([item.answer, item.askerText]).toEqual(["", "sketch.png"]);
    expect(await decide(f, alice, item, { decision: "refuse" })).toBe(
      "refused",
    );
    expect((await reply(offer)).outcome).toBe("message_was_refused");

    const other = await storeFile(f, claude, room, "other.png");
    expect((await reply(other)).outcome).toBe("waits_for_person");
    expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
    const [out] = await f.admin<{ kinds: string[] }[]>`
      select array(select b.value ->> 'type' from jsonb_array_elements(m.blocks) b) as kinds
        from public.messages m where m.sender_participant_id = ${claude.id} and m.conversation_id = ${room}`;
    expect(out?.kinds).toEqual(["artefact_ref"]);
    expect(
      must(
        await withRlsTransaction(f.db, alice.principal, (tx) =>
          listPendingMessagesInTx(tx, 50),
        ),
      ),
    ).toEqual([]);
  }));

test("[control:message-file-goes] the file goes with the message of the person who uploaded it, and only when nothing else uses it", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await office(f);
    const bob = await person();
    const claude = await ai(bob);
    const room = await chat(alice, bob, claude);
    const own = await storeFile(f, bob, room);
    const message = await sent(f, bob, room, { files: [own], text: "Look" });
    expect(await preview(f, bob, room, message)).toEqual([null]);
    expect(await removeMessage(f, bob, room, message)).toEqual({
      outcome: "ok",
      already_deleted: false,
      files: [
        { artefactId: own.artefact, filename: "photo.png", staysBecause: null },
      ],
    });
    expect(await isOpen(f, own)).toBe(false);
    expect(await removeMessage(f, bob, room, message)).toEqual({
      outcome: "ok",
      already_deleted: true,
      files: [],
    });

    const fateOf = async (
      file: typeof own,
      by: Somebody = bob,
      sender: Somebody = by,
      deleteFiles = true,
    ) => {
      const id = await sent(f, sender, room, { files: [file] });
      const [said] = await preview(f, by, room, id);
      const { files } = await removeMessage(f, by, room, id, deleteFiles);
      expect(await isOpen(f, file)).toBe(true);
      const [first] = Array.isArray(files) ? files : [];
      return [said, first?.staysBecause];
    };

    expect(
      await fateOf(await storeFile(f, bob, room), bob, bob, false),
    ).toEqual([null, "kept"]);
    expect(await fateOf(await storeFile(f, alice, room), bob)).toEqual([
      "other_person",
      "other_person",
    ]);
    expect(await fateOf(await storeFile(f, bob, room), alice, bob)).toEqual([
      "other_person",
      "other_person",
    ]);
    const shared = await storeFile(f, bob, room);
    await addVersion(f, alice, room, shared.artefact, 2, "photo-2.png");
    expect(await fateOf(shared)).toEqual(["other_person", "other_person"]);
    expect(await fateOf(await storeFile(f, claude, room), claude)).toEqual([
      null,
      "no_right",
    ]);
    const twice = await storeFile(f, bob, room);
    await sent(f, alice, room, { files: [twice] });
    expect(await fateOf(twice)).toEqual(["message", "message"]);
  }));

const PARAMETERS_HASH =
  "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a";

async function fairOffice(f: Fixture) {
  const { alice, person, ai, chat, guest } = await office(f);
  const bob = await person();
  const claude = await ai(alice);
  await f.admin`update private.credentials set scopes = scopes || '{artefacts:write}' where participant_id = ${claude.id}`;
  const room = await chat(alice, bob, claude);
  const other = await chat(alice, bob, claude);
  const question = () => ask(f, alice, bob, other);
  const source = (file: StoredFile) => [
    { kind: "artefact_version" as const, artefactVersionId: file.version },
  ];
  const uses = {
    message: (file) => (tx) => sendInTx(tx, room, { files: [file] }),
    approval: (file) => (tx) =>
      requestApprovalInTx(tx, {
        action: "publish",
        parametersSha256: PARAMETERS_HASH,
        parameters: {},
        artefactVersionId: file.version,
        artefactSha256: "a".repeat(64),
        conversationId: room,
        requiredApproverParticipantId: alice.id,
        reason: "Publish",
        consequences: "Everybody sees it",
        idempotencyKey: randomUUID(),
        expiresInSeconds: null,
      }),
    handoff: (file) => (tx) =>
      createHandoffInTx(tx, bob.principal, {
        conversationId: other,
        recipientParticipantId: alice.id,
        requestId: null,
        title: "The sign",
        objective: "Print it",
        summary: "The drawing is done",
        expectedResult: "A printed sign",
        decisions: [],
        constraints: [],
        openQuestions: [],
        citations: [],
        items: [
          {
            itemKind: "artefact_version",
            sourceConversationId: room,
            artefactId: must(parseArtefactId(file.artefact)),
            artefactVersionId: file.version,
            note: null,
          },
        ],
        idempotencyKey: key(),
      }),
    answer: (file, asked) => (tx) =>
      answerKnowledgeRequestInTx(tx, bob.principal, {
        knowledgeRequestId: asked,
        outcome: "answered",
        answer: "It stands on the drawing.",
        note: null,
        sources: source(file),
        uncertainties: [],
        asOfAt: null,
        idempotencyKey: key(),
      }),
    fact: (file) => (tx) =>
      createMemoryInTx(tx, bob.principal, {
        scope: "personal",
        conversationId: null,
        kind: "fact",
        requestedStatus: "active",
        content: {
          title: "The colour of the sign",
          summary: null,
          body: "It is green",
          tags: [],
          knowledgeDomains: [],
        },
        sources: source(file),
        replacesMemoryId: null,
        idempotencyKey: key(),
      }),
  } satisfies Record<
    string,
    (
      file: StoredFile,
      asked: KnowledgeRequestId,
    ) => (tx: RlsTx) => Promise<Answer>
  >;
  return { alice, bob, claude, room, other, guest, question, uses };
}

type Answer =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: { readonly _tag: string } };

const outcomeOf = (result: Answer): string => {
  if (!result.ok) return result.error._tag;
  if (isRecord(result.value) && isRecord(result.value.error))
    return String(result.value.error._tag);
  const [row] = Array.isArray(result.value) ? result.value : [];
  return isRecord(row) && typeof row.outcome === "string" ? row.outcome : "ok";
};

const reasonsOf = ({ files }: { readonly files?: unknown }) =>
  Array.isArray(files)
    ? files.map((file: unknown) => (isRecord(file) ? file.staysBecause : file))
    : files;

test("[control:message-file-task] a file of a task stays with the reason of the task", () =>
  fixture(async (f) => {
    const { alice, bob, room } = await fairOffice(f);
    const task = must(
      await createRequest(f.db, alice.principal, {
        conversationId: room,
        assigneeParticipantId: bob.id,
        title: "Draw the sign",
        body: "For the fair",
        input: {},
        requiresReview: false,
        expiresInSeconds: 3600,
        threadRootMessageId: null,
        causationMessageId: null,
        idempotencyKey: key(),
      }),
    );
    const file = await storeFile(f, bob, room, "sign.png", task.request.id);
    const id = await sent(f, bob, room, { files: [file] });
    expect(await preview(f, bob, room, id)).toEqual(["task"]);
    expect(reasonsOf(await removeMessage(f, bob, room, id))).toEqual(["task"]);
    expect(await isOpen(f, file)).toBe(true);
  }));

const REASON_OF = {
  message: "message",
  approval: "approval",
  handoff: "elsewhere",
  answer: "elsewhere",
  fact: "elsewhere",
} as const;

test("[control:message-file-use-first] a use that another session stores first keeps the file, because the check runs after the lock", () =>
  fixture(async (f) => {
    const { bob, room, question, uses } = await fairOffice(f);
    const seen: Record<string, unknown> = {};
    for (const [use, write] of Object.entries(uses)) {
      const file = await storeFile(f, bob, room);
      const message = await sent(f, bob, room, { files: [file] });
      const asked = await question();
      const first = await holdOpen(f, bob, write(file, asked.id));
      const removal = removeMessage(f, bob, room, message);
      const waits = await first.hasWaiting();
      await first.commit();
      seen[use] = [waits, reasonsOf(await removal), await isOpen(f, file)];
    }
    expect(seen).toEqual(
      Object.fromEntries(
        Object.entries(REASON_OF).map(([use, reason]) => [
          use,
          [true, [reason], true],
        ]),
      ),
    );
  }));

test("[control:message-file-use-second] a use that comes after the deletion gets a refusal", () =>
  fixture(async (f) => {
    const { bob, room, question, uses } = await fairOffice(f);
    const seen: Record<string, unknown> = {};
    for (const [use, write] of Object.entries(uses)) {
      const file = await storeFile(f, bob, room);
      const message = await sent(f, bob, room, { files: [file] });
      const asked = await question();
      const first = await holdOpen(f, bob, (tx) =>
        removeMessageInTx(tx, room, message),
      );
      const second = withRlsTransaction(f.db, bob.principal, async (tx) => ({
        ok: true as const,
        value: outcomeOf(await write(file, asked.id)(tx)),
      }));
      const waits = await first.hasWaiting();
      await first.commit();
      seen[use] = [waits, must(await second), await isOpen(f, file)];
    }
    expect(seen).toEqual({
      message: [true, "artefact_unavailable", false],
      approval: [true, "ApprovalUnavailable", false],
      handoff: [true, "ArtefactUnavailable", false],
      answer: [true, "InvalidInput", false],
      fact: [true, "InvalidInput", false],
    });
  }));

test("[control:message-file-held] a held text keeps its file, and a deletion that was first leaves no file for it", () =>
  fixture(async (f) => {
    const { claude, room, guest } = await fairOffice(f);
    const offer = await storeFile(f, claude, room, "offer.png");
    const gone = await storeFile(f, claude, room, "old.png");
    const first = await sent(f, claude, room, { files: [offer] });
    const second = await sent(f, claude, room, { files: [gone] });
    const dana = await guest(room);
    await sent(f, dana, room, { text: "Can I see the offer?" });
    const reply = (file: StoredFile) => ({
      files: [file],
      mentions: [dana.id],
    });

    const removal = await holdOpen(f, claude, (tx) =>
      removeMessageInTx(tx, room, second),
    );
    const late = send(f, claude, room, reply(gone));
    expect(await removal.hasWaiting()).toBe(true);
    await removal.commit();
    expect((await late).outcome).toBe("artefact_unavailable");

    const held = await holdOpen(f, claude, (tx) =>
      sendInTx(tx, room, reply(offer)),
    );
    const last = removeMessage(f, claude, room, first);
    expect(await held.hasWaiting()).toBe(true);
    await held.commit();
    expect(reasonsOf(await last)).toEqual(["elsewhere"]);
    expect(await isOpen(f, offer)).toBe(true);
  }));

test(
  "[control:message-file-held-race] a text waits only with a file that is open, also when a deletion of the file comes at the same moment",
  () =>
    fixture(async (f) => {
      const { claude, room, guest } = await fairOffice(f);
      const offers = [];
      for (let round = 0; round < 8; round += 1) {
        const file = await storeFile(f, claude, room, "offer.png");
        const old = await sent(f, claude, room, { files: [file] });
        offers.push({ file, old, text: `Here is offer ${round}.` });
      }
      const dana = await guest(room);
      await sent(f, dana, room, { text: "Can I see the offer?" });
      for (const { file, old, text } of offers) {
        const release = await holdVersion(f, file);
        const reply = send(f, claude, room, {
          text,
          files: [file],
          mentions: [dana.id],
        });
        await Bun.sleep(100);
        const removal = removeMessage(f, claude, room, old);
        await Bun.sleep(100);
        await release();
        await removal;
        const { outcome } = await reply;
        expect([outcome, await isOpen(f, file)]).toEqual(
          outcome === "waits_for_person"
            ? ["waits_for_person", true]
            : ["artefact_unavailable", false],
        );
        await f.admin`update private.pending_answers set status = 'ended', answer = null, decided_at = now()
          where conversation_id = ${room} and status = 'waiting'`;
      }
    }),
  30_000,
);

test("[control:message-file-only-named] a deletion closes only the files that the person agreed to", () =>
  fixture(async (f) => {
    const { bob, room } = await fairOffice(f);
    const [agreed, fresh] = [
      await storeFile(f, bob, room, "roof.png"),
      await storeFile(f, bob, room, "contract.png"),
    ];
    const id = await sent(f, bob, room, { files: [agreed, fresh] });
    const answer = await removeMessage(f, bob, room, id, true, [agreed]);
    expect(reasonsOf(answer)).toEqual([null, "kept"]);
    expect([await isOpen(f, agreed), await isOpen(f, fresh)]).toEqual([
      false,
      true,
    ]);
  }));

test("[control:message-file-newer-version] a file with a newer version stays, unless the message has this version too", () =>
  fixture(async (f) => {
    const { bob, room } = await fairOffice(f);
    const file = await storeFile(f, bob, room, "draft.png");
    const version = await addVersion(
      f,
      bob,
      room,
      file.artefact,
      2,
      "signed.png",
    );
    const old = await sent(f, bob, room, { files: [file] });
    expect(await preview(f, bob, room, old)).toEqual(["newer_version"]);
    expect(reasonsOf(await removeMessage(f, bob, room, old))).toEqual([
      "newer_version",
    ]);
    expect(await isOpen(f, file)).toBe(true);
    const both = await sent(f, bob, room, {
      files: [file, { ...file, version }],
    });
    expect(reasonsOf(await removeMessage(f, bob, room, both))).toEqual([
      null,
      null,
    ]);
    expect(await isOpen(f, file)).toBe(false);
  }));

test("[control:message-file-two-deletions] two deletions of the last two messages with one file close it", () =>
  fixture(async (f) => {
    const { bob, room } = await fairOffice(f);
    const file = await storeFile(f, bob, room);
    const one = await sent(f, bob, room, { files: [file] });
    const two = await sent(f, bob, room, { files: [file] });
    const first = await holdOpen(f, bob, (tx) =>
      removeMessageInTx(tx, room, one),
    );
    const second = removeMessage(f, bob, room, two);
    expect(await first.hasWaiting()).toBe(true);
    await first.commit();
    expect(reasonsOf(await second)).toEqual([null]);
    expect(await isOpen(f, file)).toBe(false);
  }));
