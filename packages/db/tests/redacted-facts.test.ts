import { expect, test } from "bun:test";
import type { ConversationId, MessageId } from "@nech/auth";
import {
  createMemoryInTx,
  revokeAgentParticipantInTx,
  withRlsTransaction,
  type CreateMemoryDbInput,
  type MemoryDbRecord,
} from "@nech/db";
import { fixture, type Fixture } from "./b17-schema-counts.test";
import {
  askAndAnswer,
  change,
  confirm,
  factBy,
  factsFor,
  letTimePass,
  officeWithRoom,
  redactAnswer,
  removeMessage,
} from "./kept-answers-fixture";
import { idOf, key, say, type Somebody } from "./pending-messages-fixture";
import { readPartOfMigration } from "./redaction-fixture";
import { untilBlocked } from "./reply-answers-fixture";

const LORRY = {
  question: "Who drives the lorry?",
  text: "Tom Reed drives it.",
};
const OWN_WORDS = "Ann Hall drives it since Monday.";

type Office = Awaited<ReturnType<typeof officeWithRoom>>;

const sourceIn = async (
  f: Fixture,
  { claude, bob }: Office,
  room: ConversationId,
): Promise<MessageId> => {
  const { messageId } = await askAndAnswer(f, claude, bob, room, {
    question: "Who has the keys?",
    text: "The driver has them.",
    source: null,
  });
  if (messageId === null) throw new Error("expected an answer");
  return messageId;
};

const factOn = async (
  f: Fixture,
  { codex, claude }: Office,
  room: ConversationId,
  sources: readonly MessageId[],
) => {
  const { messageId } = await askAndAnswer(f, codex, claude, room, {
    ...LORRY,
    sources,
  });
  return { fact: await factBy(f, claude), answerId: messageId };
};

const storedOf = async (f: Fixture, { id }: MemoryDbRecord) => {
  const [row] = await f.admin<
    {
      title: string;
      body: string;
      hasEnded: boolean;
      versions: string[];
      copies: number;
    }[]
  >`
    select r.title, r.body, coalesce(r.ends_at <= clock_timestamp(), false) as "hasEnded",
        (select array_agg(v.body order by v.version) from public.memory_versions v where v.memory_id = r.id) as versions,
        (select count(*) from public.memory_records o where o.workspace_id = r.workspace_id and to_jsonb(o)::text ~* 'tom.*reed')::int
          + (select count(*) from public.memory_versions v where v.workspace_id = r.workspace_id and to_jsonb(v)::text ~* 'tom.*reed')::int
          + (select count(*) from public.memory_conflicts c where c.workspace_id = r.workspace_id and to_jsonb(c)::text ~* 'tom.*reed')::int as copies
      from public.memory_records r where r.id = ${id}`;
  if (row === undefined) throw new Error("expected the fact");
  return row;
};

const versionsOf = async (f: Fixture, { id }: MemoryDbRecord) =>
  Array.from(
    await f.admin<
      {
        title: string;
        summary: string | null;
        body: string | null;
        tags: string[];
        note: string | null;
      }[]
    >`
      select title, summary, body, tags, change_reason as note
        from public.memory_versions where memory_id = ${id} order by version`,
  );
const GONE = {
  title: "[redacted]",
  summary: null,
  body: "[redacted]",
  tags: [],
  note: null,
};

const next = (fact: MemoryDbRecord, versions = 1): MemoryDbRecord => ({
  ...fact,
  currentVersion: fact.currentVersion + versions,
});

const EMPTY = {
  title: "[redacted]",
  body: "[redacted]",
  hasEnded: true,
  copies: 0,
};

const update = async (
  f: Fixture,
  by: Somebody,
  fact: MemoryDbRecord,
  text: string | null,
  options: Parameters<typeof change>[4] = {},
) => {
  expect(await change(f, by, fact, "update", { ...options, text })).toBe(
    "active",
  );
  return { ...fact, currentVersion: fact.currentVersion + 1 };
};

const draftFor = async (
  f: Fixture,
  by: Somebody,
  room: ConversationId,
  replaced: MemoryDbRecord | null,
) => {
  const [draft] = await f.tenant(
    async (tx) =>
      await tx<{ id: string }[]>`
        select record_json ->> 'id' as id from private.create_memory_in_tx('conversation', ${room}, 'fact', 'proposed', 'The van', null, 'The van is free.', '{}', '{}', '[]', ${replaced?.id ?? null}::uuid, ${key()})`,
    by.principal,
  );
  const found = (await factsFor(f, by, ["proposed"])).find(
    ({ id }) => id === draft?.id,
  );
  if (found === undefined) throw new Error("expected the draft");
  return found;
};

test("[control:redact-only-source] a redaction of the only source also empties the fact, and its answer stays in the chat", () =>
  fixture(async (f) => {
    const office = await officeWithRoom(f);
    const { alice, bob, codex, room } = office;
    const source = await sourceIn(f, office, room);
    const { fact, answerId } = await factOn(f, office, room, [source]);
    await update(f, codex, fact, LORRY.text, {
      tags: ["tom-reed"],
      note: "The plan names Tom Reed",
    });

    expect(await redactAnswer(f, alice, source)).toBe("redacted");

    expect(await storedOf(f, fact)).toEqual({
      ...EMPTY,
      versions: ["[redacted]", "[redacted]"],
    });
    const [answer] = await f.admin`
      select blocks::text ~ 'Tom Reed' as "isThere" from public.messages where id = ${answerId}`;
    expect(answer).toEqual({ isThere: true });
    for (const by of [codex, bob])
      expect(
        await change(
          f,
          by,
          { ...fact, currentVersion: fact.currentVersion + 1 },
          "update",
          LORRY,
        ),
      ).toBe("InvalidTransition");
  }));

test("[control:redact-second-source] a fact keeps its text as long as one of its sources stays", () =>
  fixture(async (f) => {
    const office = await officeWithRoom(f);
    const { alice, room, mail } = office;
    const [first, second] = [
      await sourceIn(f, office, room),
      await sourceIn(f, office, room),
    ];
    const { fact } = await factOn(f, office, room, [first, second]);
    expect(await redactAnswer(f, alice, first)).toBe("redacted");
    expect(await storedOf(f, fact)).toMatchObject({
      body: LORRY.text,
      hasEnded: false,
    });
    expect(await redactAnswer(f, alice, second)).toBe("redacted");
    expect(await storedOf(f, fact)).toMatchObject(EMPTY);

    const other = await factOn(f, office, room, [
      await mail(),
      await sourceIn(f, office, room),
    ]);
    expect(await storedOf(f, other.fact)).toMatchObject({ hasEnded: false });
  }));

test("[control:redact-deleted-source] a plain deletion keeps the text of the fact, and with one redacted source the text goes in each order", () =>
  fixture(async (f) => {
    const office = await officeWithRoom(f);
    const { alice, bob, room, mail, chat, claude, codex } = office;
    const plain = await mail();
    const kept = (await factOn(f, office, room, [plain])).fact;
    await removeMessage(f, alice, room, plain);
    expect(await storedOf(f, kept)).toMatchObject({
      body: LORRY.text,
      hasEnded: true,
    });

    for (const isDeletedFirst of [true, false]) {
      const place = await chat(alice, bob, claude, codex);
      const deleted = await idOf(say(f, bob, place, { text: "Mail of Acme" }));
      const redacted = await sourceIn(f, office, place);
      const { fact } = await factOn(f, office, place, [deleted, redacted]);
      const steps = [
        () => removeMessage(f, bob, place, deleted),
        async () =>
          expect(await redactAnswer(f, alice, redacted)).toBe("redacted"),
      ];
      for (const step of isDeletedFirst ? steps : steps.toReversed())
        await step();
      expect(await storedOf(f, fact)).toMatchObject({
        title: "[redacted]",
        body: "[redacted]",
        hasEnded: true,
        versions: ["[redacted]"],
      });
    }
    const [row] = await f.admin`
      select count(*)::int as open from private.compliance_operations where workspace_id = ${f.ws}`;
    expect(row).toEqual({ open: 0 });
  }));

test("[control:redact-confirmed-fact] a yes of a person and new tags keep no text, and neither does an answer that a person gave", () =>
  fixture(async (f) => {
    const office = await officeWithRoom(f);
    const { alice, bob, room } = office;
    const source = await sourceIn(f, office, room);
    const { fact } = await factOn(f, office, room, [source]);
    expect(await confirm(f, bob, fact)).toBe("confirmed");
    await update(
      f,
      bob,
      { ...fact, currentVersion: fact.currentVersion + 1 },
      LORRY.text,
      { tags: ["lorry"] },
    );
    expect(await redactAnswer(f, alice, source)).toBe("redacted");
    expect(await storedOf(f, fact)).toEqual({
      ...EMPTY,
      versions: ["[redacted]", "[redacted]", "[redacted]"],
    });

    const other = await sourceIn(f, office, room);
    await askAndAnswer(f, office.codex, bob, room, {
      ...LORRY,
      question: "Who comes with the lorry?",
      source: other,
    });
    const said = await factBy(f, bob);
    expect(await redactAnswer(f, alice, other)).toBe("redacted");
    expect(await storedOf(f, said)).toEqual({
      ...EMPTY,
      versions: ["[redacted]"],
    });
  }));

test("[control:redact-note-elsewhere] a different fact that spoke against the removed one keeps no note about it", () =>
  fixture(async (f) => {
    const office = await officeWithRoom(f);
    const { alice, bob, claude, codex, room, mail } = office;
    const source = await sourceIn(f, office, room);
    const { fact } = await factOn(f, office, room, [source]);
    await askAndAnswer(f, claude, codex, room, {
      ...LORRY,
      text: "Nobody drives it.",
      source: await mail(),
    });
    const other = await factBy(f, codex);
    expect(
      await change(f, codex, other, "dispute", {
        related: fact,
        reason: "Claude said that Tom Reed drives it",
      }),
    ).toBe("disputed");
    expect(
      await change(
        f,
        bob,
        { ...other, currentVersion: other.currentVersion + 1 },
        "resolve",
        { note: "Tom Reed does not drive it" },
      ),
    ).toBe("active");
    expect(await redactAnswer(f, alice, source)).toBe("redacted");
    expect(await storedOf(f, fact)).toMatchObject(EMPTY);
    expect(await storedOf(f, other)).toMatchObject({
      body: "Nobody drives it.",
      hasEnded: false,
    });
  }));

test("[control:redact-words-of-person] the words of a person go too, with each note about them", () =>
  fixture(async (f) => {
    const office = await officeWithRoom(f);
    const { alice, bob, codex, room } = office;
    const source = await sourceIn(f, office, room);
    const { fact } = await factOn(f, office, room, [source]);
    expect(
      await change(f, codex, fact, "dispute", {
        reason: "The plan says that Tom Reed is away",
        claim: "Tom Reed is away",
      }),
    ).toBe("disputed");
    expect(
      await change(f, bob, next(fact), "resolve", {
        resolution: "updated",
        text: OWN_WORDS,
        note: "Tom Reed left on Friday",
      }),
    ).toBe("active");
    const own = await update(f, bob, next(fact, 2), OWN_WORDS, {
      title: "The lorry of Tom Reed",
      summary: "Not Tom Reed",
      tags: ["tom-reed"],
    });
    expect(await confirm(f, bob, own)).toBe("confirmed");

    expect(await redactAnswer(f, alice, source)).toBe("redacted");

    expect(await storedOf(f, fact)).toMatchObject(EMPTY);
    expect(await versionsOf(f, fact)).toEqual([GONE, GONE, GONE, GONE, GONE]);
    const notes = await f.admin`
      select reason, claim, resolution_note as note from public.memory_conflicts
       where memory_id = ${fact.id}`;
    expect([...notes]).toEqual([
      { reason: "[redacted]", claim: null, note: null },
    ]);
    for (const action of ["update", "dispute", "confirm"] as const)
      expect(await change(f, bob, next(own), action)).toBe("InvalidTransition");
  }));

test("[control:redact-each-order] a fact loses its text in each order of a deletion, a change of its sources and a redaction", () =>
  fixture(async (f) => {
    const office = await officeWithRoom(f);
    const { alice, bob, claude, codex, chat } = office;
    const orders = {
      "a source that does not count, after the deletion of the other one":
        async (room, plain) => {
          const own = await askAndAnswer(f, claude, bob, room, {
            question: "Who has the keys?",
            text: "The driver has them.",
            source: await idOf(say(f, bob, room, { text: "The key list" })),
          });
          if (own.messageId === null) throw new Error("expected an answer");
          const { fact } = await factOn(f, office, room, [
            own.messageId,
            plain,
          ]);
          await removeMessage(f, bob, room, plain);
          expect(await storedOf(f, fact)).toMatchObject({ body: LORRY.text });
          await redact(own.messageId);
          return fact;
        },
      "a new source, its deletion and then the first one": async (
        room,
        plain,
      ) => {
        const first = await sourceIn(f, office, room);
        const { fact } = await factOn(f, office, room, [first]);
        await update(f, codex, fact, LORRY.text, { sources: [plain] });
        await removeMessage(f, bob, room, plain);
        await redact(first);
        return fact;
      },
      "a question as its source, the deletion of a new one and then the question":
        async (room, plain) => {
          const asked = await askAndAnswer(f, claude, bob, room, {
            question: "Who has the keys?",
            text: "The driver has them.",
            source: null,
          });
          if (asked.messageId === null) throw new Error("expected an answer");
          const { fact } = await factOn(f, office, room, [
            await idOf(say(f, bob, room, { text: "Mail of Reed" })),
          ]);
          const cited = await update(f, codex, fact, LORRY.text, {
            questions: [asked.request.id],
          });
          await update(f, codex, cited, LORRY.text, { sources: [plain] });
          await removeMessage(f, bob, room, plain);
          await redact(asked.messageId);
          return fact;
        },
      "no source any more, and then the first one": async (room) => {
        const first = await sourceIn(f, office, room);
        const { fact } = await factOn(f, office, room, [first]);
        await update(f, codex, fact, LORRY.text, { sources: [] });
        expect(await storedOf(f, fact)).toMatchObject({ hasEnded: false });
        await redact(first);
        return fact;
      },
      "a redaction, and then a change that takes the last source away": async (
        room,
        plain,
      ) => {
        const first = await sourceIn(f, office, room);
        const { fact } = await factOn(f, office, room, [first, plain]);
        await redact(first);
        await update(f, bob, fact, LORRY.text, { sources: [] });
        return fact;
      },
      "a redaction, and then a dispute that ends with no source": async (
        room,
        plain,
      ) => {
        const first = await sourceIn(f, office, room);
        const { fact } = await factOn(f, office, room, [first, plain]);
        await redact(first);
        expect(await change(f, codex, fact, "dispute")).toBe("disputed");
        expect(
          await change(f, bob, next(fact), "resolve", {
            resolution: "updated",
            text: "Tom Reed drives it no more.",
            note: "Tom Reed left",
            sources: [],
          }),
        ).toBe("active");
        return fact;
      },
    } satisfies Record<
      string,
      (room: ConversationId, plain: MessageId) => Promise<MemoryDbRecord>
    >;
    async function redact(messageId: MessageId) {
      expect(await redactAnswer(f, alice, messageId)).toBe("redacted");
    }
    for (const [name, take] of Object.entries(orders)) {
      const room = await chat(alice, bob, claude, codex);
      const plain = await idOf(say(f, bob, room, { text: "Mail of Acme" }));
      const fact = await take(room, plain);
      const [notes] = await f.admin`
        select count(*)::int as count from public.memory_conflicts where memory_id = ${fact.id} and to_jsonb(memory_conflicts)::text ~ 'Tom Reed'`;
      expect([name, await storedOf(f, fact), notes]).toMatchObject([
        name,
        { title: "[redacted]", body: "[redacted]", hasEnded: true },
        { count: 0 },
      ]);
      expect(
        new Set((await versionsOf(f, fact)).map(({ body }) => body)),
      ).toEqual(new Set(["[redacted]"]));
    }
  }));

test("[control:redact-kept-source] a fact with a new source keeps its text when an admin redacts the first one", () =>
  fixture(async (f) => {
    const office = await officeWithRoom(f);
    const { alice, codex, room, mail } = office;
    const first = await sourceIn(f, office, room);
    const { fact } = await factOn(f, office, room, [first]);
    await update(f, codex, fact, LORRY.text, { sources: [await mail()] });
    expect(await redactAnswer(f, alice, first)).toBe("redacted");
    expect(await storedOf(f, fact)).toMatchObject({
      body: LORRY.text,
      hasEnded: false,
    });
  }));

test("[control:redact-old-fact] a fact that ended before or that a newer one replaced loses its text too", () =>
  fixture(async (f) => {
    const office = await officeWithRoom(f);
    const { alice, bob, room, mail } = office;
    const source = await sourceIn(f, office, room);
    const replaced = (await factOn(f, office, room, [source])).fact;
    const { claude, codex } = office;
    await askAndAnswer(f, codex, claude, room, {
      question: LORRY.question,
      text: "Nobody drives it.",
      source: await mail(),
    });
    const newer = await factBy(f, claude);
    expect(newer.id).not.toBe(replaced.id);
    await letTimePass(f);
    const endOf = async () => {
      const [row] = await f.admin<{ ends_at: Date }[]>`
        select ends_at from public.memory_records where id = ${replaced.id}`;
      return row?.ends_at;
    };
    const end = await endOf();
    expect(await redactAnswer(f, alice, source)).toBe("redacted");
    expect(await endOf()).toEqual(end);
    expect(await storedOf(f, replaced)).toEqual({
      ...EMPTY,
      versions: ["[redacted]", "[redacted]"],
    });
    expect(await storedOf(f, newer)).toMatchObject({
      body: "Nobody drives it.",
    });
    expect(await factsFor(f, bob)).toEqual([]);
  }));

test("[control:redact-answer-itself] a redaction of the answer itself also removes the words of a person", () =>
  fixture(async (f) => {
    const office = await officeWithRoom(f);
    const { alice, bob, room, mail } = office;
    const { fact, answerId } = await factOn(f, office, room, [await mail()]);
    await update(f, bob, fact, OWN_WORDS);
    const keyOf = async () => {
      const [row] = await f.admin<{ answer_key: string }[]>`
        select answer_key from public.memory_records where id = ${fact.id}`;
      return row?.answer_key;
    };
    const key = await keyOf();
    expect(await redactAnswer(f, alice, answerId)).toBe("redacted");
    expect(await keyOf()).not.toBe(key);
    expect(await storedOf(f, fact)).toEqual({
      ...EMPTY,
      versions: ["[redacted]", "[redacted]"],
    });
  }));

test("[control:redact-same-moment] a change, a yes or a deletion at the same moment leaves no text of the fact", () =>
  fixture(async (f) => {
    const office = await officeWithRoom(f);
    const { alice, bob, claude, codex, chat } = office;
    const redact = async (source: MessageId) => {
      const [done] = await f.tenant(
        async (tx) =>
          await tx`select outcome from private.redact_correlated_message_in_tx(${source}, 'personal_data')`,
        alice.principal,
      );
      return done?.outcome;
    };
    const steps = {
      confirm: (fact: MemoryDbRecord) => confirm(f, bob, fact),
      update: (fact: MemoryDbRecord) =>
        change(f, codex, fact, "update", { text: "Tom Reed drives today." }),
      remove: async (
        _: MemoryDbRecord,
        room: ConversationId,
        also: MessageId,
      ) => {
        await removeMessage(f, bob, room, also);
        return "removed";
      },
    };
    for (const [name, step] of Object.entries(steps)) {
      const room = await chat(alice, bob, claude, codex);
      const source = await sourceIn(f, office, room);
      const also = await idOf(say(f, bob, room, { text: "Mail of Acme" }));
      const { fact } = await factOn(
        f,
        office,
        room,
        name === "remove" ? [source, also] : [source],
      );
      let meanwhile: Promise<unknown> = Promise.resolve();
      let redacted: Promise<unknown> = Promise.resolve();
      await f.admin.begin(async (tx) => {
        await tx`select id from public.memory_records where id = ${fact.id} for update`;
        meanwhile = step(fact, room, also);
        await untilBlocked(f);
        redacted = redact(source);
        await untilBlocked(f, 2);
      });
      await meanwhile;
      expect(await redacted).toBe("redacted");
      expect([name, await storedOf(f, fact)]).toMatchObject([
        name,
        { title: "[redacted]", body: "[redacted]", hasEnded: true, copies: 0 },
      ]);
    }
  }));

test("[control:redact-older] the migration also empties what an admin removed before it", () =>
  fixture(async (f) => {
    const office = await officeWithRoom(f);
    const { room, mail } = office;
    const source = await sourceIn(f, office, room);
    const other = await mail();
    const { fact } = await factOn(f, office, room, [source]);
    const kept = await askAndAnswer(f, office.codex, office.claude, room, {
      question: "Who has the van?",
      text: "Ann Hall has it.",
      source: other,
    });
    await f.admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update public.messages set redacted_at = now(), redacted_by_participant_id = ${f.owner}, blocks = jsonb_build_array('{"type": "redacted", "reason": "correlated_redaction"}'::jsonb, blocks -> 1) where id = ${source}`;
      await tx`update public.messages set deleted_at = now(), deleted_by_participant_id = ${f.owner}, blocks = '[]' where id = ${other}`;
    });

    const step = await readPartOfMigration("olderRows");
    const rowOf = async () => {
      const [row] = await f.admin`
        select to_jsonb(r) as row from public.memory_records r where r.id = ${fact.id}`;
      return row;
    };
    await f.admin.unsafe(step);
    const row = await rowOf();
    await f.admin.unsafe(step);

    expect(await rowOf()).toEqual(row);
    expect(await storedOf(f, fact)).toMatchObject({
      body: "[redacted]",
      versions: ["[redacted]"],
    });
    const [rest] = await f.admin`
      select (select body from public.memory_records where answer_message_id = ${kept.messageId}) as kept,
          (select count(*)::int from private.compliance_operations where workspace_id = ${f.ws}) as open`;
    expect(rest).toEqual({
      kept: "Ann Hall has it.",
      open: 0,
    });
  }));

test("[control:redact-forgotten-source] a new tag after the redaction does not hide that a source was redacted", () =>
  fixture(async (f) => {
    const office = await officeWithRoom(f);
    const { alice, bob, claude, codex, chat } = office;
    for (const by of [codex, bob]) {
      const room = await chat(alice, bob, claude, codex);
      const redacted = await sourceIn(f, office, room);
      const other = await idOf(say(f, bob, room, { text: "Mail of Acme" }));
      const { fact } = await factOn(f, office, room, [redacted, other]);
      expect(await redactAnswer(f, alice, redacted)).toBe("redacted");
      await update(f, by, fact, LORRY.text, { tags: ["lorry"] });
      expect(await storedOf(f, fact)).toMatchObject({ body: LORRY.text });
      await removeMessage(f, bob, room, other);
      expect(await versionsOf(f, fact)).toEqual([GONE, GONE]);
    }
  }));

test("[control:redact-yes-instead] the yes to a fact that replaced the removed one loses its note, and this fact keeps its text", () =>
  fixture(async (f) => {
    const office = await officeWithRoom(f);
    const { alice, bob, room } = office;
    const source = await sourceIn(f, office, room);
    const { fact } = await factOn(f, office, room, [source]);
    const draft = await draftFor(f, bob, room, fact);
    expect(
      await change(f, bob, draft, "confirm", {
        note: "Tom Reed drives no more",
        replacedVersion: fact.currentVersion,
      }),
    ).toBe("active");
    expect(await redactAnswer(f, alice, source)).toBe("redacted");
    expect(await storedOf(f, fact)).toMatchObject(EMPTY);
    expect(await storedOf(f, draft)).toMatchObject({
      body: "The van is free.",
      hasEnded: false,
    });
  }));

test("[control:redact-note-of-replacement] the note of a yes to the removed fact in place of a disputed one goes away, and the dispute keeps its reason", () =>
  fixture(async (f) => {
    const office = await officeWithRoom(f);
    const { alice, bob, claude, codex, room, mail } = office;
    const source = await sourceIn(f, office, room);
    const { fact } = await factOn(f, office, room, [source]);
    await askAndAnswer(f, claude, codex, room, {
      ...LORRY,
      text: "Nobody drives it.",
      source: await mail(),
    });
    const other = await factBy(f, codex);
    expect(
      await change(f, codex, other, "dispute", { reason: "The plan is new" }),
    ).toBe("disputed");
    expect(
      await change(f, bob, next(other), "resolve", { note: "It is the same" }),
    ).toBe("active");
    expect(
      await change(f, codex, next(other, 2), "dispute", {
        reason: "The plan names a driver",
      }),
    ).toBe("disputed");
    expect(
      await change(f, bob, next(other, 3), "supersede", {
        related: fact,
        note: "Tom Reed drives since May",
      }),
    ).toBe("superseded");
    expect(await redactAnswer(f, alice, source)).toBe("redacted");
    expect(await storedOf(f, fact)).toMatchObject(EMPTY);
    const disputes = await f.admin`
      select reason, resolution_note as note from public.memory_conflicts where memory_id = ${other.id} order by opened_version`;
    expect([...disputes]).toEqual([
      { reason: "The plan is new", note: "It is the same" },
      { reason: "The plan names a driver", note: null },
    ]);
  }));

test("[control:redact-empty-once] a second redaction leaves the note that a person wrote after the first one", () =>
  fixture(async (f) => {
    const office = await officeWithRoom(f);
    const { alice, bob, claude, room, mail } = office;
    const first = await sourceIn(f, office, room);
    const second = await askAndAnswer(f, claude, bob, room, {
      question: "Where are the keys?",
      text: "In the office.",
      source: await mail(),
    });
    if (second.messageId === null) throw new Error("expected an answer");
    const { fact } = await factOn(f, office, room, [first, second.messageId]);
    expect(await redactAnswer(f, alice, first)).toBe("redacted");
    expect(await storedOf(f, fact)).toMatchObject(EMPTY);
    expect(
      await change(f, bob, fact, "archive", { note: "Nobody needs it" }),
    ).toBe("archived");
    expect(await redactAnswer(f, alice, second.messageId)).toBe("redacted");
    expect((await versionsOf(f, fact)).map(({ note }) => note)).toEqual([
      null,
      "Nobody needs it",
    ]);
  }));

test("[control:redact-third-fact] a yes loses its note only when it settled a dispute with the removed fact", () =>
  fixture(async (f) => {
    const office = await officeWithRoom(f);
    const { alice, bob, claude, codex, chat } = office;
    const NOTE = "The new list starts in May";
    for (const way of ["yes", "resolve", "supersede"] as const) {
      const room = await chat(alice, bob, claude, codex);
      const source = await sourceIn(f, office, room);
      const { fact } = await factOn(f, office, room, [source]);
      await askAndAnswer(f, claude, codex, room, {
        ...LORRY,
        text: "Nobody drives it.",
        source: await idOf(say(f, bob, room, { text: "Mail of Reed" })),
      });
      const other = await factBy(f, codex);
      const draft =
        way === "resolve"
          ? null
          : await draftFor(f, bob, room, way === "yes" ? other : null);
      const sayYes = async (third: MemoryDbRecord, replaced?: number) =>
        expect(
          await change(f, bob, third, "confirm", {
            note: NOTE,
            ...(replaced === undefined ? {} : { replacedVersion: replaced }),
          }),
        ).toBe("active");
      if (way === "supersede" && draft !== null) await sayYes(draft);
      expect(await change(f, codex, other, "dispute", { related: fact })).toBe(
        "disputed",
      );
      if (way === "resolve")
        expect(await change(f, bob, next(other), "resolve")).toBe("active");
      const third = draft ?? (await draftFor(f, bob, room, other));
      if (way === "supersede")
        expect(
          await change(f, bob, next(other), "supersede", {
            related: next(third),
          }),
        ).toBe("superseded");
      else await sayYes(third, other.currentVersion + (way === "yes" ? 1 : 2));
      expect(await redactAnswer(f, alice, source)).toBe("redacted");
      expect(await storedOf(f, fact)).toMatchObject({ body: "[redacted]" });
      expect([way, (await versionsOf(f, third)).at(-1)?.note]).toEqual([
        way,
        way === "yes" ? null : NOTE,
      ]);
    }
  }));

test("[control:redact-last-source] a fact of an answer with 20 sources loses its text also when an admin redacts only the last one", () =>
  fixture(async (f) => {
    const office = await officeWithRoom(f);
    const { alice, bob, claude, codex, chat } = office;
    for (const way of [
      "delete first",
      "redact first",
      "change",
      "new source",
    ] as const) {
      const room = await chat(alice, bob, claude, codex);
      const plain = await idOf(say(f, bob, room, { text: "Mail of Acme" }));
      const last = await sourceIn(f, office, room);
      const { fact } = await factOn(f, office, room, [
        ...Array.from({ length: 19 }, () => plain),
        last,
      ]);
      if (way === "delete first") await removeMessage(f, bob, room, plain);
      if (way === "new source") {
        const other = await idOf(say(f, bob, room, { text: "Mail of Reed" }));
        await update(f, codex, fact, LORRY.text, { sources: [other] });
        await removeMessage(f, bob, room, other);
      }
      expect(await redactAnswer(f, alice, last)).toBe("redacted");
      if (way === "redact first") await removeMessage(f, bob, room, plain);
      if (way === "change")
        await update(f, codex, fact, LORRY.text, { sources: [] });
      expect([way, await storedOf(f, fact)]).toMatchObject([
        way,
        { title: "[redacted]", body: "[redacted]", hasEnded: true },
      ]);
    }
  }));

const proposeKeys = (
  f: Fixture,
  by: Somebody,
  room: ConversationId,
  sources: CreateMemoryDbInput["sources"],
  replacesMemoryId: MemoryDbRecord["id"] | null,
) =>
  withRlsTransaction(f.db, by.principal, (tx) =>
    createMemoryInTx(tx, by.principal, {
      scope: "conversation",
      conversationId: room,
      kind: "fact",
      requestedStatus: "proposed",
      content: {
        title: "The keys",
        summary: null,
        body: "The driver has the keys.",
        tags: [],
        knowledgeDomains: [],
      },
      sources,
      replacesMemoryId,
      idempotencyKey: key(),
    }),
  );

test("[control:redact-lock-order] an AI that saves a memory and the removal of this AI at the same moment both end well", () =>
  fixture(async (f) => {
    const office = await officeWithRoom(f);
    const { alice, bob, claude, codex, chat, ai } = office;
    for (const way of ["new", "replaces", "sources"] as const) {
      const third = await ai(bob);
      const room = await chat(alice, bob, claude, codex, third);
      const source = await idOf(say(f, bob, room, { text: "Mail of Acme" }));
      const { fact } = await factOn(f, office, room, [source]);
      let saving: Promise<unknown> = Promise.resolve();
      let removal: Promise<unknown> = Promise.resolve();
      await f.admin.begin(async (tx) => {
        await tx`select id from public.connections where participant_id = ${third.id} for update`;
        saving =
          way === "sources"
            ? update(f, third, fact, LORRY.text, { sources: [source] })
            : proposeKeys(
                f,
                third,
                room,
                [{ kind: "message", messageId: source }],
                way === "replaces" ? fact.id : null,
              ).then((saved) => expect(saved).toMatchObject({ ok: true }));
        await untilBlocked(f);
        removal = withRlsTransaction(f.db, alice.principal, (other) =>
          revokeAgentParticipantInTx(other, {
            workspaceId: alice.principal.workspaceId,
            participantId: third.id,
            actorParticipantId: alice.id,
          }),
        );
        await untilBlocked(f, 2);
      });
      await saving;
      expect([way, await removal]).toMatchObject([way, { ok: true }]);
    }
  }));

test("[control:redact-new-memory] a proposal that cites a question and a redaction of this question both end well", () =>
  fixture(async (f) => {
    const office = await officeWithRoom(f);
    const { alice, bob, claude, room, codex } = office;
    const asked = await askAndAnswer(f, claude, bob, room, {
      question: "Who has the keys?",
      text: "The driver has them.",
      source: null,
    });
    if (asked.messageId === null) throw new Error("expected an answer");
    const { fact } = await factOn(f, office, room, [asked.messageId]);
    let proposing: Promise<unknown> = Promise.resolve();
    let redacting: Promise<unknown> = Promise.resolve();
    await f.admin.begin(async (tx) => {
      await tx`select id from public.memory_records where id = ${fact.id} for update`;
      proposing = proposeKeys(
        f,
        codex,
        room,
        [{ kind: "knowledge_request", knowledgeRequestId: asked.request.id }],
        fact.id,
      );
      await untilBlocked(f);
      redacting = redactAnswer(f, alice, asked.messageId);
      await untilBlocked(f, 2);
    });
    expect(await proposing).toMatchObject({ ok: true });
    expect(await redacting).toBe("redacted");
    expect(await storedOf(f, fact)).toMatchObject({ body: "[redacted]" });
  }));

test("[control:redact-lock-chats] a new memory with a source from a different chat locks the chats in the order of their IDs", () =>
  fixture(async (f) => {
    const { alice, bob, chat } = await officeWithRoom(f);
    const chats = [await chat(alice, bob), await chat(alice, bob)];
    const [low, high] = chats.toSorted();
    if (low === undefined || high === undefined)
      throw new Error("expected two chats");
    const source = await idOf(say(f, bob, high, { text: "Mail of Acme" }));
    let saving: Promise<unknown> = Promise.resolve();
    await f.admin.begin(async (tx) => {
      await tx`select id from public.conversations where id = ${low} for update`;
      saving = proposeKeys(
        f,
        alice,
        low,
        [{ kind: "message", messageId: source }],
        null,
      );
      await untilBlocked(f);
      const free =
        await tx`select id from public.conversations where id = ${high} for update skip locked`;
      expect(free).toHaveLength(1);
    });
    expect(await saving).toMatchObject({ ok: true });
  }));

test("[control:redact-settled-now] a dispute that somebody settles at the same moment ends well, and keeps no note about the removed fact", () =>
  fixture(async (f) => {
    const office = await officeWithRoom(f);
    const { alice, bob, claude, codex, chat } = office;
    for (const removal of ["redact", "delete", "yes", "change"] as const) {
      const hasOtherSource = removal === "delete" || removal === "change";
      const room = await chat(alice, bob, claude, codex);
      const source = await sourceIn(f, office, room);
      const mail = await idOf(say(f, bob, room, { text: "Mail of Acme" }));
      const { fact } = await factOn(
        f,
        office,
        room,
        hasOtherSource ? [source, mail] : [source],
      );
      if (hasOtherSource)
        expect(await redactAnswer(f, alice, source)).toBe("redacted");
      await askAndAnswer(f, claude, codex, room, {
        ...LORRY,
        text: "Nobody drives it.",
        source: await idOf(say(f, bob, room, { text: "Mail of Reed" })),
      });
      const other = await factBy(f, codex);
      const draft = await draftFor(f, bob, room, other);
      expect(
        await change(f, codex, other, "dispute", {
          related: fact,
          reason: "Claude said that Tom Reed drives it",
        }),
      ).toBe("disputed");
      let settling: Promise<unknown> = Promise.resolve();
      let removing: Promise<unknown> = Promise.resolve();
      await f.admin.begin(async (tx) => {
        await tx`select id from public.messages where id = ${mail} for update`;
        await tx`select id from public.memory_conflicts where memory_id = ${other.id} for update`;
        settling =
          removal === "yes"
            ? change(f, bob, draft, "confirm", {
                note: "Tom Reed does not drive it",
                replacedVersion: next(other).currentVersion,
              })
            : change(f, bob, next(other), "resolve", {
                resolution: "updated",
                text: "Nobody drives it now.",
                note: "Tom Reed does not drive it",
                sources: [mail],
              });
        await untilBlocked(f);
        const remove = {
          redact: () => redactAnswer(f, alice, source),
          yes: () => redactAnswer(f, alice, source),
          delete: () => removeMessage(f, bob, room, mail),
          change: () => update(f, codex, fact, LORRY.text, { sources: [] }),
        };
        removing = remove[removal]();
        await untilBlocked(f, 2);
      });
      expect([removal, await settling]).toEqual([removal, "active"]);
      const removed = await removing;
      if (!hasOtherSource) expect(removed).toBe("redacted");
      expect(await storedOf(f, fact)).toMatchObject({
        body: "[redacted]",
        copies: 0,
      });
    }
  }));

test("[control:redact-migration-waits] a redaction waits for the migration, so no text stays between both", () =>
  fixture(async (f) => {
    const office = await officeWithRoom(f);
    const { alice, room } = office;
    const source = await sourceIn(f, office, room);
    const { fact } = await factOn(f, office, room, [source]);
    let redacting: Promise<unknown> = Promise.resolve();
    await f.admin.begin(async (tx) => {
      await tx.unsafe(await readPartOfMigration("lock"));
      redacting = redactAnswer(f, alice, source);
      await untilBlocked(f);
      const [waiting] =
        await tx`select body from public.memory_records where id = ${fact.id}`;
      expect(waiting).toEqual({ body: LORRY.text });
    });
    expect(await redacting).toBe("redacted");
    expect(await storedOf(f, fact)).toMatchObject(EMPTY);
  }));
