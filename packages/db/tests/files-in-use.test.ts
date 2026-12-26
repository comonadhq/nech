import { expect, test } from "bun:test";
import type { ConversationId } from "@nech/auth";
import { createRequest, listArtefactsInTx, withRlsTransaction } from "@nech/db";
import { fixture, must, type Fixture } from "./b17-schema-counts.test";
import { fairOffice } from "./file-uses-fixture";
import {
  holdOpen,
  send,
  storeFile,
  type StoredFile,
} from "./message-files-fixture";
import { key, type Somebody } from "./pending-messages-fixture";

const marksFor = async (
  f: Fixture,
  reader: Somebody,
  conversationId: ConversationId,
) => {
  const page = must(
    await withRlsTransaction(f.db, reader.principal, (tx) =>
      listArtefactsInTx(tx, {
        conversationId,
        requestId: undefined,
        includeRevoked: false,
        cursor: undefined,
        limit: 50,
      }),
    ),
  );
  return new Map(page.artefacts.map((file) => [String(file.id), file.isInUse]));
};

const markOf = async (
  f: Fixture,
  reader: Somebody,
  conversationId: ConversationId,
  file: StoredFile,
) => (await marksFor(f, reader, conversationId)).get(file.artefact);

for (const kind of [
  "message",
  "handoff",
  "answer",
  "approval",
  "fact",
] as const)
  test(`[control:file-in-use] a use counts for a member who can read it, and not for one who cannot: ${kind}`, () =>
    fixture(async (f) => {
      const { alice, bob, room, person, question, uses } = await fairOffice(f);
      const carol = await person();
      await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
        values (${f.ws}, ${room}, ${carol.id}, 'member')`;
      const [used, alone] = [
        await storeFile(f, bob, room, "used.png"),
        await storeFile(f, bob, room, "alone.png"),
      ];
      expect(await markOf(f, bob, room, used)).toBe(false);
      const asked = await question();
      const use = await holdOpen(f, bob, uses[kind](used, asked.id));
      await use.commit();
      expect(await markOf(f, bob, room, used)).toBe(true);
      expect(await markOf(f, bob, room, alone)).toBe(false);
      const isInTheRoom = kind === "message" || kind === "approval";
      expect(await markOf(f, carol, room, used)).toBe(isInTheRoom);
      expect(await markOf(f, alice, room, used)).toBe(kind !== "fact");
    }));

test("[control:file-in-use-task] a file of a task is in use", () =>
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
    expect(await markOf(f, alice, room, file)).toBe(true);
  }));

test("[control:file-in-use-held] a file of a text that waits for its person is not in use yet", () =>
  fixture(async (f) => {
    const { alice, claude, room, guest } = await fairOffice(f);
    const dana = await guest(room);
    const offer = await storeFile(f, claude, room, "offer.png");
    const held = await send(f, claude, room, {
      files: [offer],
      mentions: [dana.id],
    });
    expect(held.outcome).toBe("waits_for_person");
    expect(await markOf(f, alice, room, offer)).toBe(false);
  }));

test("[control:file-in-use-unknown] an AI that cannot read each kind of use gets no word about it, and a guest gets none", () =>
  fixture(async (f) => {
    const { bob, claude, room, guest } = await fairOffice(f);
    const dana = await guest(room);
    const file = await storeFile(f, bob, room);
    const withScopes = async (scopes: readonly string[]) => {
      await f.admin`update private.credentials set scopes = ${[...scopes]} where participant_id = ${claude.id}`;
      return markOf(f, claude, room, file);
    };
    const all = [
      "artefacts:read",
      "messages:read",
      "handoffs:read",
      "knowledge:read",
      "requests:read",
    ];
    expect(await withScopes(all)).toBe(false);
    for (const missing of all.slice(1))
      expect(
        await withScopes(all.filter((scope) => scope !== missing)),
      ).toBeUndefined();
    await send(f, bob, room, { files: [file] });
    const seen = await marksFor(f, dana, room);
    expect(seen.size).toBe(1);
    expect([...seen.values()]).toEqual([undefined]);
  }));
