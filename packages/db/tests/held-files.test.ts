import { randomUUID } from "node:crypto";
import { expect, test } from "bun:test";
import { parseArtefactId, type ArtefactVersionId } from "@nech/auth";
import {
  answerKnowledgeRequest,
  listHeldFilesInTx,
  listPendingAnswersInTx,
  resolveArtefactDownload,
  resolveHeldFileInTx,
  withRlsTransaction,
} from "@nech/db";
import { fixture, must, type Fixture } from "./b17-schema-counts.test";
import {
  addVersion,
  storeFile,
  type StoredFile,
} from "./message-files-fixture";
import {
  ask,
  decide,
  fateOf,
  key,
  office,
  onlyWaiting,
  say,
  type Somebody,
} from "./pending-messages-fixture";

const filesFor = async (f: Fixture, reader: Somebody, id: string) =>
  must(
    await withRlsTransaction(f.db, reader.principal, (tx) =>
      listHeldFilesInTx(tx, id),
    ),
  );

async function opens(
  f: Fixture,
  reader: Somebody,
  pendingAnswerId: string,
  { artefact }: StoredFile,
  versionNumber: number | null = null,
) {
  const result = await withRlsTransaction(f.db, reader.principal, (tx) =>
    resolveHeldFileInTx(tx, {
      pendingAnswerId,
      artefactId: must(parseArtefactId(artefact)),
      versionNumber,
      recordAudit: true,
    }),
  );
  return result.ok ? result.value.filename : result.error._tag;
}

async function farOffice(f: Fixture) {
  const { alice, person, ai, chat, guest, leave } = await office(f);
  const claude = await ai(alice);
  const bob = await person();
  const room = await chat(alice, bob, claude);
  const dana = await guest(room);
  await leave(alice);
  must(await say(f, dana, room, { text: "Can you send the offer?" }));
  return { alice, bob, claude, dana, room, chat, leave };
}

async function answerWith(
  f: Fixture,
  claude: Somebody,
  asked: Awaited<ReturnType<typeof ask>>,
  files: readonly StoredFile[],
) {
  must(
    await answerKnowledgeRequest(f.db, claude.principal, {
      knowledgeRequestId: asked.id,
      outcome: "answered",
      answer: "It stands in the files.",
      note: null,
      sources: files.map(({ version }) => ({
        kind: "artefact_version" as const,
        artefactVersionId: version,
      })),
      uncertainties: [],
      asOfAt: null,
      idempotencyKey: key(),
    }),
  );
}

async function onlyWaitingAnswer(f: Fixture, alice: Somebody) {
  const [waiting] = must(
    await withRlsTransaction(f.db, alice.principal, (tx) =>
      listPendingAnswersInTx(tx, 50),
    ),
  );
  if (waiting === undefined) throw new Error("no answer waits");
  return waiting;
}

const takeBack = (f: Fixture, { artefact }: StoredFile) =>
  f.admin`update public.artefacts set revoked_at = now(), revoked_by_participant_id = ${f.owner} where id = ${artefact}`;

const held = (
  f: Fixture,
  claude: Somebody,
  room: Parameters<typeof say>[2],
  files: readonly ArtefactVersionId[],
) => say(f, claude, room, { text: "The offer", files });

test("[control:held-files-open] the person of an AI opens the exact versions of a waiting message, also outside the chat, until the decision", () =>
  fixture(async (f) => {
    const { alice, bob, claude, dana, room } = await farOffice(f);
    const offer = await storeFile(f, claude, room, "offer-1.png");
    must(await held(f, claude, room, [offer.version]));
    const waiting = await onlyWaiting(f, alice);
    await addVersion(f, claude, room, offer.artefact, 2, "offer-2.png");

    expect(await filesFor(f, alice, waiting.id)).toMatchObject([
      {
        kind: "file",
        versionId: offer.version,
        versionNumber: 1,
        filename: "offer-1.png",
        state: "ready",
      },
    ]);
    expect(await opens(f, alice, waiting.id, offer)).toBe("offer-1.png");
    expect(await opens(f, alice, waiting.id, offer, 1)).toBe("offer-1.png");
    expect(await opens(f, alice, waiting.id, offer, 2)).toBe(
      "ArtefactUnavailable",
    );
    for (const other of [bob, claude, dana]) {
      expect(await filesFor(f, other, waiting.id)).toEqual([]);
      expect(await opens(f, other, waiting.id, offer)).toBe(
        "ArtefactUnavailable",
      );
    }
    const normal = await resolveArtefactDownload(f.db, alice.principal, {
      artefactId: must(parseArtefactId(offer.artefact)),
      versionNumber: 1,
      recordAudit: false,
    });
    expect(normal.ok).toBe(false);

    expect(await decide(f, alice, waiting)).toBe("sent");
    expect(await filesFor(f, alice, waiting.id)).toEqual([]);
    expect(await opens(f, alice, waiting.id, offer)).toBe(
      "ArtefactUnavailable",
    );
  }));

test("[control:held-files-end] the right ends with the time of the text, with a new person of the AI, and when the AI leaves the chat", () =>
  fixture(async (f) => {
    const { alice, bob, claude, room, leave } = await farOffice(f);
    const offer = await storeFile(f, claude, room, "offer.png");
    must(await held(f, claude, room, [offer.version]));
    const { id } = await onlyWaiting(f, alice);
    await f.admin`update private.pending_answers set created_at = now() - interval '8 days', expires_at = now() - interval '1 second' where id = ${id}`;
    expect(await filesFor(f, alice, id)).toEqual([]);
    expect(await opens(f, alice, id, offer)).toBe("ArtefactUnavailable");
    await f.admin`update private.pending_answers set expires_at = now() + interval '1 day' where id = ${id}`;
    expect(await opens(f, alice, id, offer)).toBe("offer.png");
    await leave(claude);
    expect(await filesFor(f, alice, id)).toEqual([]);
    expect(await opens(f, alice, id, offer)).toBe("ArtefactUnavailable");
    await f.admin`update public.conversation_members set revoked_at = null where participant_id = ${claude.id}`;
    expect(await opens(f, alice, id, offer)).toBe("offer.png");
    await f.admin`update public.participants set owner_participant_id = ${bob.id} where id = ${claude.id}`;
    expect(await opens(f, alice, id, offer)).toBe("ArtefactUnavailable");
  }));

test("[control:held-files-end-answer] the right to the sources of an answer ends with the time of its question", () =>
  fixture(async (f) => {
    const { alice, bob, claude, room } = await farOffice(f);
    const plan = await storeFile(f, claude, room, "plan.png");
    const asked = await ask(f, bob, claude, room);
    await answerWith(f, claude, asked, [plan]);
    const { id } = await onlyWaitingAnswer(f, alice);
    expect(await opens(f, alice, id, plan)).toBe("plan.png");
    await f.admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update public.knowledge_requests set created_at = created_at - interval '2 hours', expires_at = now() where id = ${asked.id}`;
    });
    expect(await filesFor(f, alice, id)).toEqual([]);
    expect(await opens(f, alice, id, plan)).toBe("ArtefactUnavailable");
  }));

test("[control:held-files-after-reply] when an answer with a file takes the place of a waiting reply, its file opens only with the new card", () =>
  fixture(async (f) => {
    const { alice, bob, claude, room } = await farOffice(f);
    const plan = await storeFile(f, claude, room, "plan.png");
    const asked = await ask(f, bob, claude, room);
    if (asked.originMessageId === null) throw new Error("no message to reply");
    expect(
      await fateOf(
        say(f, claude, room, {
          text: "I look into it.",
          thread: asked.originMessageId,
        }),
      ),
    ).toBe("waits");
    const reply = await onlyWaitingAnswer(f, alice);
    expect(await filesFor(f, alice, reply.id)).toEqual([]);

    await answerWith(f, claude, asked, [plan]);
    const newer = await onlyWaitingAnswer(f, alice);
    expect(newer.id).not.toBe(reply.id);
    expect(await filesFor(f, alice, newer.id)).toMatchObject([
      { kind: "file", versionId: plan.version, filename: "plan.png" },
    ]);
    expect(await opens(f, alice, newer.id, plan)).toBe("plan.png");
    expect(await filesFor(f, alice, reply.id)).toEqual([]);
    expect(await opens(f, alice, reply.id, plan)).toBe("ArtefactUnavailable");

    expect(await decide(f, alice, reply)).toBe("Conflict");
    expect(await decide(f, alice, newer)).toBe("sent");
    expect(await opens(f, alice, newer.id, plan)).toBe("ArtefactUnavailable");
  }));

test("[control:held-files-sources] a source of a waiting answer opens only from the same chat, and only when it is for everybody there", () =>
  fixture(async (f) => {
    const { alice, bob, claude, room, chat } = await farOffice(f);
    const here = await storeFile(f, claude, room, "here.png");
    const away = await storeFile(
      f,
      claude,
      await chat(bob, claude),
      "away.png",
    );
    const own = await storeFile(f, claude, room, "own.png");
    await f.admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update public.artefacts set restricted_to_participant_id = ${claude.id} where id = ${own.artefact}`;
    });
    const asked = await ask(f, bob, claude, room);
    await answerWith(f, claude, asked, [here, away, own]);
    const waiting = await onlyWaitingAnswer(f, alice);
    const [open, ...closed] = await filesFor(f, alice, waiting.id);
    expect(open).toMatchObject({
      kind: "file",
      filename: "here.png",
      state: "ready",
    });
    expect(closed).toEqual([
      {
        kind: "closed",
        versionId: away.version,
        filename: "away.png",
        reason: "other_chat",
      },
      {
        kind: "closed",
        versionId: own.version,
        filename: "own.png",
        reason: "one_person",
      },
    ]);
    expect(await opens(f, alice, waiting.id, here)).toBe("here.png");
    for (const file of [away, own])
      expect(await opens(f, alice, waiting.id, file)).toBe(
        "ArtefactUnavailable",
      );
    await takeBack(f, away);
    await takeBack(f, own);
    expect((await filesFor(f, alice, waiting.id)).slice(1)).toEqual(
      [away, own].map(({ version }) => ({
        kind: "closed",
        versionId: version,
        reason: "gone",
      })),
    );
  }));

test("[control:held-files-record] Nech records who opened the files of a waiting text and each download", () =>
  fixture(async (f) => {
    const { alice, claude, room } = await farOffice(f);
    const offer = await storeFile(f, claude, room, "offer.png");
    must(await held(f, claude, room, [offer.version]));
    const { id } = await onlyWaiting(f, alice);
    await filesFor(f, alice, id);
    await opens(f, alice, id, offer);
    await filesFor(f, claude, id);
    await opens(f, claude, id, offer);
    await filesFor(f, alice, randomUUID());
    const records = await f.admin<
      { who: string; what: string; text: string; facts: unknown }[]
    >`
      select actor_participant_id as who, event_type as what, entity_id as text, metadata as facts from public.audit_events
       where workspace_id = ${f.ws} and entity_type = 'held_text' order by occurred_at, id`;
    const byAlice = { who: alice.id, text: id };
    expect([...records]).toEqual([
      {
        ...byAlice,
        what: "held_text.files_opened",
        facts: { version_ids: [offer.version] },
      },
      {
        ...byAlice,
        what: "held_text.file_downloaded",
        facts: {
          artefact_id: offer.artefact,
          version_id: offer.version,
          version_number: 1,
          sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
        },
      },
    ]);
  }));

test("[control:held-files-record-open] the record of an opening names only the versions that the person can open", () =>
  fixture(async (f) => {
    const { alice, claude, room } = await farOffice(f);
    const offer = await storeFile(f, claude, room, "offer.png");
    const old = await storeFile(f, claude, room, "old.png");
    must(await held(f, claude, room, [offer.version, old.version]));
    const { id } = await onlyWaiting(f, alice);
    const named = async () => {
      const records = await f.admin<{ facts: unknown }[]>`
        select metadata as facts from public.audit_events
         where workspace_id = ${f.ws} and event_type = 'held_text.files_opened' order by occurred_at, id`;
      return records.map(({ facts }) => facts);
    };
    await takeBack(f, old);
    expect(await filesFor(f, alice, id)).toMatchObject([
      { filename: "offer.png", state: "ready" },
      { filename: "old.png", state: "revoked" },
    ]);
    expect(await named()).toEqual([{ version_ids: [offer.version] }]);
    await takeBack(f, offer);
    expect(await filesFor(f, alice, id)).toHaveLength(2);
    expect(await named()).toHaveLength(1);
  }));
