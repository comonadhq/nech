import { randomUUID } from "node:crypto";
import { expect, test } from "bun:test";
import {
  parseArtefactId,
  parseArtefactVersionId,
  type ArtefactVersionId,
  type ConversationId,
  type HandoffId,
  type IdempotencyKey,
  type KnowledgeRequestId,
  type MessageId,
} from "@nech/auth";
import {
  answerKnowledgeRequest,
  createHandoffInTx,
  createRequest,
  EMPTY_REALTIME_OBJECT_IDS,
  getArtefact,
  getHandoff,
  listApprovalsInTx,
  listArtefacts,
  listPendingAnswersInTx,
  publishArtefactVersion,
  requestHandoffExport,
  resolveArtefactDownload,
  revokeArtefact,
  verifyRealtimeAccess,
  withRlsTransaction,
} from "@nech/db";
import { sql } from "drizzle-orm";
import { fixture, must, type Fixture } from "./b17-schema-counts.test";
import {
  addVersion,
  removeMessage,
  storeFile,
  type StoredFile,
} from "./message-files-fixture";
import {
  ask,
  decide,
  idOf,
  key,
  office,
  onlyWaiting,
  say,
  type Somebody,
} from "./pending-messages-fixture";

const MODES = ["none", "selected", "thread_only", "authorised"] as const;
type Mode = (typeof MODES)[number];

interface Office {
  readonly f: Fixture;
  readonly room: ConversationId;
  readonly alice: Somebody;
  readonly claude: Somebody;
}

interface Room extends Office {
  readonly dana: Somebody;
  readonly join: () => Promise<Somebody>;
  readonly tell: (
    by: Somebody,
    text: string,
    versions?: readonly ArtefactVersionId[],
  ) => ReturnType<typeof say>;
}

async function roomFor(
  f: Fixture,
  mode: Mode,
  beforeGuest: (office: Office) => Promise<unknown> = async () => null,
): Promise<Room> {
  const { alice, ai, chat, guest } = await office(f);
  const claude = await ai(alice);
  const room = await chat(alice, claude);
  const thread = await idOf(say(f, alice, room, { text: "The offer" }));
  await beforeGuest({ f, room, alice, claude });
  const isInThread = mode === "thread_only" || mode === "selected";
  const join = () =>
    guest(room, false, {
      historyMode: mode,
      ...(mode === "thread_only" ? { pinnedThreadRootId: thread } : {}),
      ...(mode === "selected" ? { selectedRootMessageIds: [thread] } : {}),
    });
  const dana = await join();
  return {
    f,
    room,
    alice,
    claude,
    dana,
    join,
    tell: (by, text, versions = []) =>
      say(f, by, room, {
        text,
        files: versions,
        ...(isInThread ? { thread } : {}),
      }),
  };
}

async function storeFor(
  { f, room }: Room,
  by: Somebody,
  filename: string,
  {
    source = null,
    reader,
  }: { readonly source?: MessageId | null; readonly reader?: Somebody },
): Promise<StoredFile> {
  const artefact = randomUUID();
  await f.admin`insert into public.artefacts (id, workspace_id, conversation_id, created_by_participant_id, title, latest_version_number, source_message_id, restricted_to_participant_id)
    values (${artefact}, ${f.ws}, ${room}, ${by.id}, ${filename}, 1, ${source}, ${reader?.id ?? null})`;
  return {
    artefact,
    version: await addVersion(f, by, room, artefact, 1, filename),
  };
}

async function seenBy(
  { f, room }: Room,
  reader: Somebody,
  file: StoredFile,
): Promise<{
  readonly list: string | null;
  readonly opens: string | null;
  readonly versions: readonly number[];
}> {
  const artefactId = must(parseArtefactId(file.artefact));
  const { artefacts } = must(
    await listArtefacts(f.db, reader.principal, {
      conversationId: room,
      includeRevoked: false,
      limit: 50,
    }),
  );
  const listed = artefacts.find(({ id }) => id === artefactId);
  const download = await resolveArtefactDownload(f.db, reader.principal, {
    artefactId,
    versionNumber: null,
    recordAudit: false,
  });
  const detail = await getArtefact(f.db, reader.principal, artefactId);
  const versions = detail.ok
    ? detail.value.versions.map(({ versionNumber }) => versionNumber)
    : [];
  for (const versionNumber of [1, 2]) {
    const named = await resolveArtefactDownload(f.db, reader.principal, {
      artefactId,
      versionNumber,
      recordAudit: false,
    });
    expect([versionNumber, named.ok]).toEqual([
      versionNumber,
      versions.includes(versionNumber),
    ]);
  }
  if (detail.ok) {
    expect(detail.value.artefact.latestVersionNumber).toBe(versions[0] ?? 0);
    expect(listed?.latestVersionNumber).toBe(versions[0]);
  }
  return {
    list: listed?.latestVersion?.filename ?? null,
    opens: download.ok ? download.value.filename : null,
    versions,
  };
}

const handOver = (
  { f, room, claude }: Office,
  by: Somebody,
  file: StoredFile,
) =>
  withRlsTransaction(f.db, by.principal, (tx) =>
    createHandoffInTx(tx, by.principal, {
      conversationId: room,
      recipientParticipantId: claude.id,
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
  );

const giveTask = ({ f, room }: Office, from: Somebody, to: Somebody) =>
  createRequest(f.db, from.principal, {
    conversationId: room,
    assigneeParticipantId: to.id,
    title: "Draw the sign",
    body: "For the fair",
    input: {},
    requiresReview: false,
    expiresInSeconds: 3600,
    threadRootMessageId: null,
    causationMessageId: null,
    idempotencyKey: key(),
  });

const endTasks = (f: Fixture) =>
  f.admin`update public.requests set status = 'cancelled', awaiting = null, claim_lease_expires_at = null, terminal_at = now()
    where workspace_id = ${f.ws}`;

const cite = (
  f: Fixture,
  by: Somebody,
  knowledgeRequestId: KnowledgeRequestId,
  version: ArtefactVersionId,
) =>
  answerKnowledgeRequest(f.db, by.principal, {
    knowledgeRequestId,
    outcome: "answered",
    answer: "It stands in the calendar.",
    note: null,
    sources: [{ kind: "artefact_version", artefactVersionId: version }],
    uncertainties: [],
    asOfAt: null,
    idempotencyKey: key(),
  });

const NOTHING = { list: null, opens: null, versions: [] };
const only = (name: string, ...versions: readonly number[]) => ({
  list: name,
  opens: name,
  versions,
});

test.each(MODES)(
  "[control:guest-file-versions] with the history %s, a guest reads a version of an AI when a message that they can read has it",
  (mode) =>
    fixture(async (f) => {
      const place = await roomFor(f, mode);
      const { alice, claude, dana, room, tell } = place;
      const offer = await storeFile(f, claude, room, "offer-1.pdf");
      expect(await seenBy(place, dana, offer)).toEqual(NOTHING);
      must(await tell(claude, "The offer", [offer.version]));
      expect(await seenBy(place, dana, offer)).toEqual(only("offer-1.pdf", 1));

      must(await tell(dana, "Do you have a new price?"));
      const second = await addVersion(
        f,
        claude,
        room,
        offer.artefact,
        2,
        "offer-2.pdf",
      );
      const reply = must(await tell(claude, "The new price", [second]));
      expect(reply.waitsForPerson).toBe(true);
      expect(await seenBy(place, dana, offer)).toEqual(only("offer-1.pdf", 1));
      expect(await seenBy(place, alice, offer)).toEqual(
        only("offer-2.pdf", 2, 1),
      );
      expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
      expect(await seenBy(place, dana, offer)).toEqual(
        only("offer-2.pdf", 2, 1),
      );
    }),
  30_000,
);

test.each(MODES)(
  "[control:guest-file-refused] with the history %s, a file stays with its message when the person says no or deletes it",
  (mode) =>
    fixture(async (f) => {
      const place = await roomFor(f, mode);
      const { alice, claude, dana, room, tell } = place;
      const plan = await storeFile(f, claude, room, "plan.pdf");
      const sent = await idOf(tell(claude, "The plan", [plan.version]));
      expect(await seenBy(place, dana, plan)).toEqual(only("plan.pdf", 1));
      await removeMessage(f, claude, room, sent, false);
      expect(await seenBy(place, dana, plan)).toEqual(NOTHING);

      must(await tell(dana, "Can I see the offer?"));
      const offer = await storeFile(f, claude, room, "offer.pdf");
      must(await tell(claude, "Here it is", [offer.version]));
      expect(await seenBy(place, dana, offer)).toEqual(NOTHING);
      expect(
        await decide(f, alice, await onlyWaiting(f, alice), {
          decision: "refuse",
        }),
      ).toBe("refused");
      expect(await seenBy(place, dana, offer)).toEqual(NOTHING);
    }),
  30_000,
);

test.each(MODES)(
  "[control:guest-file-maker] with the history %s, the uploader of each version counts, and not the source message of the file",
  (mode) =>
    fixture(async (f) => {
      const place = await roomFor(f, mode);
      const { alice, claude, dana, room, tell } = place;
      const question = await idOf(tell(dana, "What is the price?"));
      const loose = await storeFor(place, claude, "price.pdf", {
        source: question,
      });
      expect(await seenBy(place, dana, loose)).toEqual(NOTHING);

      const contract = await storeFile(f, alice, room, "contract.pdf");
      must(await tell(alice, "The contract", [contract.version]));
      await addVersion(f, claude, room, contract.artefact, 2, "changed.pdf");
      expect(await seenBy(place, dana, contract)).toEqual(
        only("contract.pdf", 1),
      );

      const own = await storeFile(f, dana, room, "question.pdf");
      expect(await seenBy(place, dana, own)).toEqual(only("question.pdf", 1));
      const given = await storeFor(place, claude, "for-dana.pdf", {
        reader: dana,
      });
      expect(await seenBy(place, dana, given)).toEqual(
        mode === "thread_only" ? NOTHING : only("for-dana.pdf", 1),
      );
      const ofAlice = await storeFile(f, alice, room, "notes.pdf");
      expect(await seenBy(place, dana, ofAlice)).toEqual(
        mode === "authorised" ? only("notes.pdf", 1) : NOTHING,
      );
      expect(await seenBy(place, claude, ofAlice)).toEqual(
        only("notes.pdf", 1),
      );
    }),
  30_000,
);

test.each(["none", "selected", "authorised"] as const)(
  "[control:guest-file-shown] with the history %s, a task shows a version of an AI, and a handoff and an answer show it inside the history",
  (mode) =>
    fixture(async (f) => {
      const place = await roomFor(f, mode);
      const inHistory = (name: string) =>
        mode === "authorised" ? only(name, 1) : NOTHING;
      const { alice, claude, dana, room } = place;
      const task = must(await giveTask(place, alice, claude));
      const sign = await storeFile(
        f,
        claude,
        room,
        "sign.png",
        task.request.id,
      );
      expect(await seenBy(place, dana, sign)).toEqual(only("sign.png", 1));

      const own = must(await giveTask(place, dana, alice));
      const plan = await storeFile(f, dana, room, "plan.pdf", own.request.id);
      await addVersion(f, claude, room, plan.artefact, 2, "plan-2.pdf");
      expect(await seenBy(place, dana, plan)).toEqual(only("plan.pdf", 1));

      const drawing = await storeFile(f, claude, room, "drawing.pdf");
      expect(await seenBy(place, dana, drawing)).toEqual(NOTHING);
      must(await handOver(place, alice, drawing));
      expect(await seenBy(place, dana, drawing)).toEqual(
        inHistory("drawing.pdf"),
      );

      const calendar = await storeFile(f, claude, room, "calendar.pdf");
      const asked = await ask(f, alice, claude, room);
      expect(await seenBy(place, dana, calendar)).toEqual(NOTHING);
      const said = must(await cite(f, claude, asked.id, calendar.version));
      expect(said._tag).toBe("WaitsForPerson");
      expect(await seenBy(place, dana, calendar)).toEqual(NOTHING);
      const [waiting] = must(
        await withRlsTransaction(f.db, alice.principal, (tx) =>
          listPendingAnswersInTx(tx, 50),
        ),
      );
      if (waiting === undefined) throw new Error("no answer waits");
      expect(await decide(f, alice, waiting)).toBe("sent");
      expect(await seenBy(place, dana, calendar)).toEqual(
        inHistory("calendar.pdf"),
      );
      await endTasks(f);
    }),
  30_000,
);

test.each(["none", "selected", "thread_only"] as const)(
  "[control:guest-file-outside] with the history %s, a message, a handoff, an answer and a task outside the history show no version",
  (mode) =>
    fixture(async (f) => {
      const stored: StoredFile[] = [];
      const place = await roomFor(f, mode, async (office) => {
        const { alice, claude, room } = office;
        const offer = await storeFile(f, claude, room, "offer-1.pdf");
        const add = (n: number) =>
          addVersion(f, claude, room, offer.artefact, n, `offer-${n}.pdf`);
        const [second, third, fourth] = [
          await add(2),
          await add(3),
          await add(4),
        ];
        must(await say(f, alice, room, { text: "Old", files: [second] }));
        must(await handOver(office, alice, { ...offer, version: third }));
        const asked = await ask(f, alice, claude, room);
        must(await cite(f, claude, asked.id, fourth));
        const task = must(await giveTask(office, alice, claude));
        const sign = await storeFile(
          f,
          claude,
          room,
          "sign.png",
          task.request.id,
        );
        stored.push(offer, sign, { ...offer, version: second });
      });
      const [offer, sign, second] = stored;
      if (offer === undefined || sign === undefined || second === undefined)
        throw new Error("no stored files");
      const { alice, dana, tell } = place;
      expect(await seenBy(place, dana, offer)).toEqual(NOTHING);
      must(await tell(alice, "The offer", [offer.version]));
      expect(await seenBy(place, dana, offer)).toEqual(only("offer-1.pdf", 1));
      expect(await seenBy(place, dana, sign)).toEqual(NOTHING);
      if (mode !== "thread_only") {
        must(await handOver(place, alice, second));
        expect(await seenBy(place, dana, offer)).toEqual(
          only("offer-2.pdf", 2, 1),
        );
      }
      await endTasks(f);
    }),
  30_000,
);

const refusalOf = (
  result:
    | { readonly ok: true }
    | { readonly ok: false; readonly error: { readonly _tag: string } },
) => (result.ok ? "accepted" : result.error._tag);

const askApproval = (
  { f, room, alice }: Room,
  by: Somebody,
  version: ArtefactVersionId,
) =>
  withRlsTransaction(f.db, by.principal, async (tx) => {
    const [row] = await tx.execute<{ outcome: string }>(
      sql`select outcome from private.request_approval_in_tx(${room}::uuid, ${alice.id}::uuid, 'publish', '{}',
        ${"44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a"}, 'Publish', 'Everybody sees it',
        ${randomUUID()}, ${version}::uuid, ${"a".repeat(64)})`,
    );
    return { ok: true as const, value: row?.outcome };
  });

async function archiveOf(f: Fixture, reader: Somebody, id: HandoffId) {
  const exported = must(
    await requestHandoffExport(f.db, reader.principal, {
      handoffId: id,
      idempotencyKey: key(),
    }),
  );
  return f.worker(
    "",
    async (tx) => {
      const [lease] = await tx<{ lease_token: string }[]>`
        select lease_token from private.claim_handoff_export_in_tx(${exported.export.id}, 90)`;
      const [row] = await tx<
        {
          items: readonly {
            readonly reason?: string;
            readonly title?: string;
          }[];
        }[]
      >`
        select items_json as items from private.load_handoff_export_context_in_tx(${exported.export.id}, ${lease?.lease_token ?? null})`;
      return row?.items.map(({ reason, title }) => reason ?? title);
    },
    exported.export.id,
  );
}

async function itemsOf(f: Fixture, reader: Somebody, id: HandoffId) {
  const { items } = must(await getHandoff(f.db, reader.principal, id));
  return {
    page: items.map((item) =>
      item.redacted
        ? item.reason
        : item.itemKind === "artefact_version"
          ? item.title
          : null,
    ),
    archive: await archiveOf(f, reader, id),
  };
}

test.each(MODES)(
  "[control:guest-file-hidden] with the history %s, a guest cannot send, pass on, cite or name a version that they cannot open",
  (mode) =>
    fixture(async (f) => {
      const place = await roomFor(f, mode);
      const { alice, claude, dana, room, tell } = place;
      const offer = await storeFile(f, claude, room, "offer-1.pdf");
      must(await tell(claude, "The offer", [offer.version]));
      const version = await addVersion(
        f,
        claude,
        room,
        offer.artefact,
        2,
        "offer-2.pdf",
      );

      expect(refusalOf(await tell(dana, "I send it on", [version]))).toBe(
        "ArtefactUnavailable",
      );
      if (mode !== "thread_only") {
        expect(
          refusalOf(await handOver(place, dana, { ...offer, version })),
        ).toBe("ArtefactUnavailable");
        const asked = await ask(f, alice, dana, room);
        expect(refusalOf(await cite(f, dana, asked.id, version))).toBe(
          "InvalidInput",
        );
        expect(must(await askApproval(place, dana, version))).toBe(
          "approval_unavailable",
        );
        expect(must(await askApproval(place, dana, offer.version))).toBe("ok");
      }
      expect(await seenBy(place, dana, offer)).toEqual(only("offer-1.pdf", 1));

      const plan = await storeFile(f, dana, room, "plan.pdf");
      await addVersion(f, claude, room, plan.artefact, 2, "changed.pdf");
      const close = async ({ artefact }: StoredFile, versionNumber: number) =>
        refusalOf(
          await revokeArtefact(f.db, dana.principal, {
            artefactId: must(parseArtefactId(artefact)),
            versionNumber,
            reason: null,
          }),
        );
      for (const file of [plan, offer])
        expect(await close(file, 2)).toBe(await close(file, 9));
      expect(await close(plan, 1)).toBe("accepted");
    }),
  30_000,
);

test.each(MODES)(
  "[control:guest-file-own-words] with the history %s, the own message, handoff and answer of a guest keep no version open",
  (mode) =>
    fixture(async (f) => {
      const place = await roomFor(f, mode);
      const { alice, claude, dana, join, room, tell } = place;
      const erin = await join();
      const offer = await storeFile(f, claude, room, "offer-1.pdf");
      must(await tell(claude, "The offer", [offer.version]));
      const version = await addVersion(
        f,
        claude,
        room,
        offer.artefact,
        2,
        "offer-2.pdf",
      );
      const first = only("offer-1.pdf", 1);
      const both = only("offer-2.pdf", 2, 1);
      const sent = await idOf(tell(alice, "The new offer", [version]));
      expect(await seenBy(place, dana, offer)).toEqual(both);

      if (mode !== "thread_only") {
        const { handoff } = must(
          await handOver(place, dana, { ...offer, version }),
        );
        const asked = await ask(f, alice, dana, room);
        must(await cite(f, dana, asked.id, version));
        expect(await itemsOf(f, dana, handoff.id)).toEqual({
          page: ["offer-1.pdf"],
          archive: ["offer-1.pdf"],
        });
        await removeMessage(f, alice, room, sent, false);
        expect(await itemsOf(f, dana, handoff.id)).toEqual({
          page: ["access_lost"],
          archive: ["access_lost"],
        });
        expect(await seenBy(place, dana, offer)).toEqual(first);
      }

      const again = await idOf(tell(alice, "The new offer", [version]));
      must(await tell(dana, "I send it on", [version]));
      await removeMessage(f, alice, room, again, false);
      if (mode === "thread_only")
        await removeMessage(f, alice, room, sent, false);
      expect(await seenBy(place, dana, offer)).toEqual(first);
      expect(await seenBy(place, erin, offer)).toEqual(both);
    }),
  30_000,
);

const approvalsOf = async ({ f, room }: Room, reader: Somebody) =>
  must(
    await withRlsTransaction(f.db, reader.principal, (tx) =>
      listApprovalsInTx(tx, { conversationId: room }),
    ),
  );

async function countMessages(f: Fixture, reader: Somebody, id: MessageId) {
  const rows = must(
    await withRlsTransaction(f.db, reader.principal, async (tx) => ({
      ok: true as const,
      value: [
        ...(await tx.execute(
          sql`select 1 from public.messages where id = ${id}::uuid`,
        )),
      ],
    })),
  );
  return rows.length;
}

test.each(MODES)(
  "[control:guest-file-approval] with the history %s, the message of an approval stays for a guest, and it names no file that they cannot open",
  (mode) =>
    fixture(async (f) => {
      const place = await roomFor(f, mode);
      const { alice, claude, dana, room, tell } = place;
      const poster = await storeFile(f, claude, room, "poster-1.png");
      must(await tell(claude, "The poster", [poster.version]));
      const version = await addVersion(
        f,
        claude,
        room,
        poster.artefact,
        2,
        "poster-2.png",
      );
      expect(must(await askApproval(place, claude, version))).toBe("ok");
      const [event] = await f.admin<{ id: MessageId }[]>`
        select id from public.messages where conversation_id = ${room} and kind = 'approval_request'`;
      if (event === undefined) throw new Error("no approval message");
      const flyer = await storeFor(place, claude, "flyer.png", {
        source: event.id,
      });
      const seesIt = mode === "thread_only" ? 0 : 1;
      expect(await countMessages(f, dana, event.id)).toBe(seesIt);
      expect(await seenBy(place, dana, poster)).toEqual(
        only("poster-1.png", 1),
      );
      expect(await seenBy(place, dana, flyer)).toEqual(NOTHING);
      const lists = await withRlsTransaction(
        f.db,
        dana.principal,
        async (tx) => {
          await tx.execute(sql`set local enable_nestloop = off`);
          const [row] = await tx.execute(sql`
          select (select count(*)::int from public.artefacts) as files,
            (select count(*)::int from public.messages where approval_id is not null) as approvals`);
          return { ok: true as const, value: row };
        },
      );
      expect(must(lists)).toEqual({ files: 1, approvals: seesIt });
      const approvals = (id: string | null, hash: string | null) => ({
        items: Array.from({ length: seesIt }, () =>
          expect.objectContaining({
            artefactVersionId: id,
            artefactSha256: hash,
          }),
        ),
      });
      expect(await approvalsOf(place, dana)).toMatchObject(
        approvals(null, null),
      );
      must(await tell(alice, "The new poster", [version]));
      expect(await approvalsOf(place, dana)).toMatchObject(
        approvals(version, "a".repeat(64)),
      );
    }),
  30_000,
);

test("[control:guest-file-title] a guest reads the title and the description of a file only with its first version", () =>
  fixture(async (f) => {
    const place = await roomFor(f, "authorised");
    const { alice, claude, dana, room, tell } = place;
    const offer = await storeFile(f, claude, room, "lowest-price-300.pdf");
    const artefactId = must(parseArtefactId(offer.artefact));
    const version = await addVersion(
      f,
      claude,
      room,
      offer.artefact,
      2,
      "offer.pdf",
    );
    must(await tell(alice, "The offer", [version]));
    const { handoff } = must(
      await handOver(place, dana, { ...offer, version }),
    );
    const upload = async (idempotencyKey: IdempotencyKey) => {
      const input = {
        artefactId,
        versionId: must(parseArtefactVersionId(randomUUID())),
        isNewArtefact: false,
        conversationId: room,
        requestId: null,
        sourceMessageId: null,
        title: null,
        description: null,
        filename: "my-remarks.pdf",
        declaredMimeType: "application/pdf",
        detectedMimeType: "application/pdf",
        sizeBytes: 12,
        sha256: "d".repeat(64),
        idempotencyKey,
      };
      return must(await publishArtefactVersion(f.db, dana.principal, input))
        .artefact;
    };
    const names = async () => {
      const { artefacts } = must(
        await listArtefacts(f.db, dana.principal, {
          conversationId: room,
          includeRevoked: false,
          limit: 50,
        }),
      );
      const detail = must(await getArtefact(f.db, dana.principal, artefactId));
      return {
        list: artefacts.map(({ title }) => title),
        detail: detail.artefact.title,
        ...(await itemsOf(f, dana, handoff.id)),
      };
    };
    const all = (title: string) => ({
      list: [title],
      detail: title,
      page: [title],
      archive: [title],
    });
    expect(await names()).toEqual(all("offer.pdf"));

    const again = key();
    expect(await upload(again)).toMatchObject({
      title: "my-remarks.pdf",
      latestVersionNumber: 3,
    });
    await addVersion(f, claude, room, offer.artefact, 4, "hidden.pdf");
    expect(await upload(again)).toMatchObject({
      title: "my-remarks.pdf",
      latestVersionNumber: 3,
    });

    must(await tell(alice, "The first one", [offer.version]));
    expect(await names()).toEqual(all("lowest-price-300.pdf"));
    expect(await upload(again)).toMatchObject({
      title: "lowest-price-300.pdf",
      latestVersionNumber: 3,
    });
  }));

test("[control:guest-file-quiet] nothing tells a guest that an AI added a version that waits", () =>
  fixture(async (f) => {
    const place = await roomFor(f, "authorised");
    const { alice, claude, dana, room, tell } = place;
    const plan = await storeFile(f, dana, room, "plan.pdf");
    const artefactId = must(parseArtefactId(plan.artefact));
    const sent = await idOf(tell(dana, "The plan", [plan.version]));
    const signs = async () => {
      const { artefacts } = must(
        await listArtefacts(f.db, dana.principal, {
          conversationId: room,
          includeRevoked: false,
          limit: 50,
        }),
      );
      const { artefact } = must(
        await getArtefact(f.db, dana.principal, artefactId),
      );
      return { list: artefacts[0]?.updatedAt, detail: artefact.updatedAt };
    };
    const hearsOfIt = async () =>
      must(
        await verifyRealtimeAccess(f.db, dana.principal, [room], {
          ...EMPTY_REALTIME_OBJECT_IDS,
          artefactIds: [artefactId],
        }),
      ).visible.artefactIds.length === 1;
    const before = await signs();
    expect(await hearsOfIt()).toBe(true);

    const version = await addVersion(
      f,
      claude,
      room,
      plan.artefact,
      2,
      "plan-2.pdf",
    );
    await f.admin`update public.artefacts set updated_at = now() + interval '1 hour' where id = ${plan.artefact}`;
    expect(await signs()).toEqual(before);
    expect(await hearsOfIt()).toBe(false);
    await f.admin`update public.artefact_versions set updated_at = now() + interval '2 hours' where id = ${plan.version}`;
    expect(await hearsOfIt()).toBe(true);
    expect((await removeMessage(f, dana, room, sent)).files).toEqual([
      {
        artefactId: plan.artefact,
        filename: "plan.pdf",
        staysBecause: "elsewhere",
      },
    ]);

    must(await tell(alice, "The new plan", [version]));
    expect(await hearsOfIt()).toBe(true);
    expect(await signs()).not.toEqual(before);
  }));
