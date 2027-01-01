import { expect, test } from "bun:test";
import { parseArtefactId } from "@nech/auth";
import {
  createHandoffInTx,
  createMemoryInTx,
  deleteMessageInTx,
  transitionMemoryInTx,
  withRlsTransaction,
} from "@nech/db";
import { fixture, must, type Fixture } from "./b17-schema-counts.test";
import {
  askAndAnswer,
  factsFor,
  officeWithRoom,
  onlyFact,
} from "./kept-answers-fixture";
import { addFile, idOf, key, say } from "./pending-messages-fixture";
import { untilBlocked } from "./until-blocked";

async function mailWithFile(f: Fixture) {
  const all = await officeWithRoom(f);
  const { alice, claude, codex, room } = all;
  await f.admin`update private.credentials set scopes = array_append(scopes, 'artefacts:write') where workspace_id = ${f.ws}`;
  const { version } = await addFile(f, alice, room);
  const mail = await idOf(
    say(f, alice, room, { text: "Mail of Acme", files: [version] }),
  );
  await askAndAnswer(f, codex, claude, room, { source: mail });
  const fact = await onlyFact(f, codex);
  const [row] = await f.admin<{ readonly id: string }[]>`
    select artefact_id as id from public.artefact_versions where id = ${version}`;
  const file = must(parseArtefactId(row?.id ?? ""));
  const sources = [
    { kind: "message" as const, messageId: mail },
    { kind: "artefact_version" as const, artefactVersionId: version },
  ];
  const tagOf = (
    result:
      | { readonly ok: true }
      | { readonly ok: false; readonly error: { readonly _tag: string } },
  ) => (result.ok ? "saved" : result.error._tag);
  const writers = {
    "a new fact": async () =>
      tagOf(
        await withRlsTransaction(f.db, codex.principal, (tx) =>
          createMemoryInTx(tx, codex.principal, {
            scope: "conversation",
            conversationId: room,
            kind: "fact",
            requestedStatus: "active",
            content: {
              title: "The chairs",
              summary: null,
              body: "Acme brings 40 chairs.",
              tags: [],
              knowledgeDomains: [],
            },
            sources,
            replacesMemoryId: null,
            idempotencyKey: key(),
          }),
        ),
      ),
    "a change of the fact": async () =>
      tagOf(
        await withRlsTransaction(f.db, codex.principal, (tx) =>
          transitionMemoryInTx(tx, codex.principal, {
            memoryId: fact.id,
            action: "update",
            expectedVersion: fact.currentVersion,
            title: fact.content.title,
            summary: null,
            body: "The chairs arrive on 7 February.",
            tags: [],
            knowledgeDomains: [],
            sources,
            relatedMemoryId: null,
            resolution: null,
            reason: null,
            claim: null,
            note: null,
            idempotencyKey: key(),
            expectedReplacedVersion: null,
          }),
        ),
      ),
    "a handoff with the fact and the file": async () =>
      tagOf(
        await withRlsTransaction(f.db, codex.principal, (tx) =>
          createHandoffInTx(tx, codex.principal, {
            conversationId: room,
            recipientParticipantId: claude.id,
            requestId: null,
            title: "Lorry",
            objective: "Plan the lorry",
            summary: "The chairs come",
            expectedResult: "A plan",
            decisions: [],
            constraints: [],
            openQuestions: [],
            citations: [],
            items: [
              {
                itemKind: "artefact_version",
                sourceConversationId: room,
                artefactId: file,
                artefactVersionId: version,
                note: null,
              },
            ],
            memories: [
              {
                memoryId: fact.id,
                expectedVersion: fact.currentVersion,
                note: null,
              },
            ],
            idempotencyKey: key(),
          }),
        ),
      ),
  };
  const remove = async () => {
    const { files = [] } = must(
      await withRlsTransaction(f.db, alice.principal, (tx) =>
        deleteMessageInTx(tx, alice.principal, {
          conversationId: room,
          messageId: mail,
          deleteFiles: true,
        }),
      ),
    );
    return files.length;
  };
  const isOpen = async () => {
    const [state] = await f.admin<{ readonly open: boolean }[]>`
      select revoked_at is null as open from public.artefacts where id = ${file}`;
    return state?.open;
  };
  return { ...all, fact, file, writers, remove, isOpen };
}

async function inOrder<First, Second>(
  f: Fixture,
  file: string,
  first: () => Promise<First>,
  second: () => Promise<Second>,
): Promise<readonly [First, Second]> {
  const isHeld = Promise.withResolvers<void>();
  const mayGo = Promise.withResolvers<void>();
  const gate = f.admin.begin(async (tx) => {
    await tx`select id from public.artefacts where id = ${file} for update`;
    isHeld.resolve();
    await mayGo.promise;
  });
  await isHeld.promise;
  const one = first();
  await untilBlocked(f);
  const other = second();
  await untilBlocked(f, 2);
  mayGo.resolve();
  await gate;
  return await Promise.all([one, other]);
}

const WRITERS = [
  "a new fact",
  "a change of the fact",
  "a handoff with the fact and the file",
] as const;

test.each(WRITERS)(
  "[control:kept-answer-file-deleted-first] a deletion that was first wins over %s, and no session ends with a deadlock",
  (writer) =>
    fixture(async (f) => {
      const { file, writers, remove, isOpen } = await mailWithFile(f);
      const [, saved] = await inOrder(f, file, remove, writers[writer]);
      expect(saved).not.toBe("saved");
      expect(saved).not.toBe("StorageUnavailable");
      expect(await isOpen()).toBe(false);
    }),
);

test.each(WRITERS)(
  "[control:kept-answer-file-used-first] %s that was first keeps the file, and the message still goes",
  (writer) =>
    fixture(async (f) => {
      const { codex, file, writers, remove, isOpen } = await mailWithFile(f);
      const [saved] = await inOrder(f, file, writers[writer], remove);
      expect(saved).toBe("saved");
      expect(await isOpen()).toBe(true);
      const facts = await factsFor(f, codex);
      expect(facts.map(({ content }) => content.body)).toEqual(
        writer === "a new fact"
          ? ["Acme brings 40 chairs."]
          : writer === "a change of the fact"
            ? ["The chairs arrive on 7 February."]
            : [],
      );
    }),
);
