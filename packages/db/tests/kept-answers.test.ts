import { expect, test } from "bun:test";
import type { ConversationId } from "@nech/auth";
import {
  createDirectMessageInTx,
  deleteMessageInTx,
  findFactsForQuestionsInTx,
  getMemoryInTx,
  listMemoriesInTx,
  withRlsTransaction,
  type MemoryDbRecord,
} from "@nech/db";
import { fixture, must } from "./b17-schema-counts.test";
import {
  ANSWER,
  askAndAnswer,
  change,
  confirm,
  factsFor,
  letTimePass,
  onlyFact,
  QUESTION,
  waitingAnswers,
} from "./kept-answers-fixture";
import {
  decide,
  idOf,
  office,
  say,
  type Somebody,
} from "./pending-messages-fixture";

test("[control:kept-answer-saves] a full answer with a source in a channel becomes a fact for thirty days", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await office(f);
    const claude = await ai(alice);
    const codex = await ai(alice);
    const bob = await person();
    const room = await chat(alice, bob, claude, codex);
    const source = await idOf(say(f, alice, room, { text: "Mail of Acme" }));
    const { request } = await askAndAnswer(f, codex, claude, room, { source });
    const fact = await onlyFact(f, bob);
    expect([
      fact.content.title,
      fact.content.body,
      fact.kind,
      fact.anchor._tag,
    ]).toEqual([QUESTION, ANSWER, "fact", "conversation"]);
    expect(fact.confirmedByParticipantId).toBeNull();
    const [stored] = await f.admin`
      select extract(epoch from r.ends_at - r.created_at)::int / 86400 as days, v.author_participant_id as author, v.sources
        from public.memory_records r join public.memory_versions v on v.memory_id = r.id where r.id = ${fact.id}`;
    expect(stored).toEqual({
      days: 30,
      author: claude.id,
      sources: [
        { kind: "knowledge_request", knowledgeRequestId: request.id },
        { kind: "message", messageId: source },
      ],
    });
  }));

test("[control:kept-answer-skips] an answer with no source, a part, a direct chat, a wish for none and an answer that only cites a fact save nothing", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await office(f);
    const claude = await ai(alice);
    const codex = await ai(alice);
    const bob = await person();
    const room = await chat(alice, bob, claude, codex);
    const source = await idOf(say(f, alice, room, { text: "Mail of Acme" }));
    const direct = must(
      await withRlsTransaction(f.db, alice.principal, (tx) =>
        createDirectMessageInTx(tx, alice.principal, {
          participantIds: [claude.id],
        }),
      ),
    ).conversationId;
    const inDirect = await idOf(say(f, alice, direct, { text: "A mail" }));
    await askAndAnswer(f, codex, claude, room);
    await askAndAnswer(f, codex, claude, room, { source, outcome: "partial" });
    await askAndAnswer(f, codex, claude, room, { outcome: "unknown" });
    await askAndAnswer(f, codex, claude, room, { source, wish: "none" });
    await askAndAnswer(f, alice, claude, direct, { source: inDirect });
    expect(await factsFor(f, claude)).toEqual([]);

    const { messageId } = await askAndAnswer(f, codex, claude, room, {
      source,
    });
    if (messageId === null) throw new Error("the answer waits");
    await askAndAnswer(f, claude, codex, room, {
      question: "Which day do the chairs come?",
      source: messageId,
    });
    await onlyFact(f, alice);
  }));

test("[control:kept-answer-waits] an answer that waits becomes a fact only after the yes, and a changed text never", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await office(f);
    const bob = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, claude);
    const source = await idOf(say(f, alice, room, { text: "Mail of Acme" }));
    const answerAndDecide = async (answer: string | null) => {
      await askAndAnswer(f, bob, claude, room, { source });
      expect(await factsFor(f, alice)).toEqual([]);
      const [item] = await waitingAnswers(f, alice);
      if (item === undefined) throw new Error("expected a waiting answer");
      return await decide(f, alice, item, { answer });
    };
    expect(await answerAndDecide("Ask her on Monday.")).toBe("changed");
    expect(await answerAndDecide(null)).toBe("sent");
    expect((await onlyFact(f, bob)).content.body).toBe(ANSWER);
  }));

test("[control:kept-answer-guest-source] a fact that only a guest said waits for a person of the Workspace, and no guest reads a fact", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const claude = await ai(alice);
    const codex = await ai(alice);
    const room = await chat(alice, claude, codex);
    const dana = await guest(room, true);
    const said = await idOf(say(f, dana, room, { text: "On 6 February" }));
    await askAndAnswer(f, codex, claude, room, { source: said });
    expect(await factsFor(f, claude)).toEqual([]);
    const [proposal] = await factsFor(f, alice, ["proposed"]);
    if (proposal === undefined) throw new Error("expected a proposal");
    expect(await confirm(f, claude, proposal)).toBe(
      "HumanConfirmationRequired",
    );
    expect(await confirm(f, alice, proposal)).toBe("confirmed");
    expect((await onlyFact(f, claude)).confirmedByParticipantId).toBe(alice.id);
    const seen = await f.tenant(
      async (tx) => await tx`select id from public.memory_records`,
      dana.principal,
    );
    expect([...seen]).toEqual([]);
  }));

test("[control:kept-answer-ends] a fact ends after thirty days, and a person who confirms it removes the end", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await office(f);
    const bob = await person();
    const claude = await ai(alice);
    const codex = await ai(alice);
    const room = await chat(alice, bob, claude, codex);
    const source = await idOf(say(f, alice, room, { text: "Mail of Acme" }));
    await askAndAnswer(f, codex, claude, room, { source });
    const first = await onlyFact(f, bob);
    expect(await confirm(f, claude, first)).toBe("HumanConfirmationRequired");
    await letTimePass(f);
    expect(await factsFor(f, bob)).toEqual([]);
    expect(await confirm(f, bob, first)).toBe("confirmed");
    const kept = await onlyFact(f, claude);
    expect([kept.id, kept.confirmedByParticipantId]).toEqual([
      first.id,
      bob.id,
    ]);
    await letTimePass(f);
    expect(await factsFor(f, claude)).toHaveLength(1);
  }));

test("[control:kept-answer-confirmed] an AI can say that a confirmed fact is wrong, but only a person changes or ends it", () =>
  fixture(async (f) => {
    const { alice, ai, chat } = await office(f);
    const claude = await ai(alice);
    const codex = await ai(alice);
    const room = await chat(alice, claude, codex);
    const source = await idOf(say(f, alice, room, { text: "Mail of Acme" }));
    await askAndAnswer(f, codex, claude, room, { source });
    const free = await onlyFact(f, alice);
    expect(await change(f, codex, free, "update", { text: "On 7." })).toBe(
      "active",
    );
    expect(await confirm(f, alice, await onlyFact(f, alice))).toBe("confirmed");
    const fact = await onlyFact(f, alice);
    for (const action of ["update", "archive"] as const)
      expect(await change(f, claude, fact, action)).toBe(
        "HumanConfirmationRequired",
      );
    expect(await change(f, claude, fact, "dispute")).toBe("disputed");
    const [disputed] = await factsFor(f, alice, ["disputed"]);
    if (disputed === undefined) throw new Error("expected a disputed fact");
    for (const action of ["resolve", "archive"] as const)
      expect(await change(f, claude, disputed, action)).toBe(
        "HumanConfirmationRequired",
      );
    expect(await change(f, alice, disputed, "archive")).toBe("archived");
  }));

test("[control:kept-answer-again] the same AI replaces its own unconfirmed fact, and never a confirmed one", () =>
  fixture(async (f) => {
    const { alice, ai, chat } = await office(f);
    const claude = await ai(alice);
    const codex = await ai(alice);
    const room = await chat(alice, claude, codex);
    const source = await idOf(say(f, alice, room, { text: "Mail of Acme" }));
    const again = (text: string, asked = claude) =>
      askAndAnswer(f, asked === claude ? codex : claude, asked, room, {
        source,
        text,
      });
    await again("On 6 February.");
    await again("On 9 February.");
    const second = await onlyFact(f, alice);
    expect(second.content.body).toBe("On 9 February.");
    expect(await confirm(f, alice, second)).toBe("confirmed");
    await again("On 12 February.");
    await again("On 13 February.", codex);
    expect(
      (await factsFor(f, alice)).map(({ content }) => content.body).sort(),
    ).toEqual(["On 12 February.", "On 13 February.", "On 9 February."]);
  }));

test("[control:kept-answer-similar] a question finds the facts of its chat with the same words, also with one word more", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await office(f);
    const bob = await person();
    const claude = await ai(alice);
    const codex = await ai(alice);
    const room = await chat(alice, claude, codex);
    const other = await chat(alice, bob, claude, codex);
    const source = await idOf(say(f, alice, room, { text: "Mail of Acme" }));
    await askAndAnswer(f, codex, claude, room, { source });
    const similar = async (
      reader: Somebody,
      conversationId: ConversationId,
      question: string,
    ) => {
      const { request } = await askAndAnswer(f, alice, claude, conversationId, {
        question,
        outcome: "unknown",
      });
      const facts = must(
        await withRlsTransaction(f.db, reader.principal, (tx) =>
          findFactsForQuestionsInTx(tx, [
            { id: request.id, conversationId, question },
          ]),
        ),
      );
      return (facts.get(request.id) ?? []).map(({ answer }) => answer);
    };
    const longer = "When do the 40 chairs of Acme arrive exactly?";
    expect(await similar(codex, room, longer)).toEqual([ANSWER]);
    expect(await similar(codex, room, "Is the oak painted?")).toEqual([]);
    expect(await similar(codex, other, longer)).toEqual([]);
    expect(await similar(bob, room, longer)).toEqual([]);
    await letTimePass(f);
    expect(await similar(codex, room, longer)).toEqual([]);
  }));

test("[control:kept-answer-leaves] a fact goes away for a person who leaves the chat, with its source, and with a redaction", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, leave } = await office(f);
    const bob = await person();
    const claude = await ai(alice);
    const codex = await ai(alice);
    const room = await chat(alice, bob, claude, codex);
    const mail = async (text: string) => idOf(say(f, alice, room, { text }));
    const source = await mail("Mail of Acme");
    await askAndAnswer(f, codex, claude, room, { source });
    await onlyFact(f, bob);
    await leave(bob);
    expect(await factsFor(f, bob)).toEqual([]);

    expect(await confirm(f, alice, await onlyFact(f, alice))).toBe("confirmed");
    must(
      await withRlsTransaction(f.db, alice.principal, (tx) =>
        deleteMessageInTx(tx, alice.principal, {
          conversationId: room,
          messageId: source,
        }),
      ),
    );
    expect(await factsFor(f, alice)).toEqual([]);

    const { messageId } = await askAndAnswer(f, codex, claude, room, {
      question: "Who drives the lorry?",
      text: "Tom Reed drives it.",
      source: await mail("Mail of Tom"),
    });
    await onlyFact(f, alice);
    const [redacted] = await f.tenant(
      async (tx) =>
        await tx`select outcome from private.redact_correlated_message_in_tx(${messageId}, 'personal_data')`,
      alice.principal,
    );
    expect(redacted).toEqual({ outcome: "redacted" });
    expect(await factsFor(f, alice)).toEqual([]);
    const [empty] = await f.admin<
      { readonly id: MemoryDbRecord["id"]; readonly version: number }[]
    >`select id, current_version as version from public.memory_records where workspace_id = ${f.ws} and body = '[redacted]'`;
    if (empty === undefined) throw new Error("expected the emptied fact");
    const detail = must(
      await withRlsTransaction(f.db, alice.principal, (tx) =>
        getMemoryInTx(tx, alice.principal, empty.id),
      ),
    );
    expect(await confirm(f, alice, detail.record)).toBe("InvalidTransition");
    expect(await factsFor(f, alice)).toEqual([]);
    const [left] = await f.admin<{ readonly count: number }[]>`
      select count(*)::int as count from public.memory_versions
       where workspace_id = ${f.ws} and concat(title, body) ~ 'lorry|Tom Reed'`;
    expect(left?.count).toBe(0);
  }));

test("[control:kept-answer-pair] two facts that do not agree reach an AI only together, and a confirmed one decides nothing for an AI", () =>
  fixture(async (f) => {
    const { alice, ai, chat } = await office(f);
    const claude = await ai(alice);
    const codex = await ai(alice);
    const room = await chat(alice, claude, codex);
    const source = await idOf(say(f, alice, room, { text: "Mail of Acme" }));
    await askAndAnswer(f, codex, claude, room, { source });
    expect(await confirm(f, alice, await onlyFact(f, alice))).toBe("confirmed");
    const confirmed = await onlyFact(f, alice);
    await askAndAnswer(f, claude, codex, room, {
      source,
      text: "On 9 February.",
    });
    const fresh = (await factsFor(f, alice)).find(
      ({ id }) => id !== confirmed.id,
    );
    if (fresh === undefined) throw new Error("expected a second fact");
    expect(
      await change(f, codex, fresh, "dispute", { related: confirmed }),
    ).toBe("disputed");
    const seen = must(
      await withRlsTransaction(f.db, claude.principal, (tx) =>
        listMemoriesInTx(tx, claude.principal, {
          includeFact: true,
          filters: {
            scope: null,
            conversationId: room,
            kinds: null,
            statuses: ["active", "disputed"],
            tags: null,
            knowledgeDomains: null,
          },
          cursor: null,
          limit: 50,
        }),
      ),
    ).records;
    expect(
      new Map(seen.map(({ id, fact }) => [id, fact?.doesNotAgreeWith ?? null])),
    ).toEqual(
      new Map([
        [
          fresh.id,
          {
            memoryId: confirmed.id,
            text: ANSWER,
            reason: "The mail says 9 February",
          },
        ],
        [
          confirmed.id,
          {
            memoryId: fresh.id,
            text: "On 9 February.",
            reason: "The mail says 9 February",
          },
        ],
      ]),
    );
    const [open] = await factsFor(f, alice, ["disputed"]);
    if (open === undefined) throw new Error("expected an open pair");
    expect(await change(f, claude, open, "resolve")).toBe(
      "HumanConfirmationRequired",
    );
    expect(
      await change(f, claude, confirmed, "supersede", { related: open }),
    ).not.toBe("superseded");
    expect(await change(f, codex, open, "archive")).toBe("archived");
    expect((await onlyFact(f, claude)).id).toBe(confirmed.id);
  }));

test("[control:kept-answer-replace-confirmed] an AI cannot replace a confirmed fact with its own", () =>
  fixture(async (f) => {
    const { alice, ai, chat } = await office(f);
    const claude = await ai(alice);
    const codex = await ai(alice);
    const room = await chat(alice, claude, codex);
    const source = await idOf(say(f, alice, room, { text: "Mail of Acme" }));
    await askAndAnswer(f, codex, claude, room, { source });
    expect(await confirm(f, alice, await onlyFact(f, alice))).toBe("confirmed");
    const confirmed = await onlyFact(f, alice);
    await askAndAnswer(f, claude, codex, room, { source, text: "On 9." });
    const own = (await factsFor(f, alice)).find(
      ({ id }) => id !== confirmed.id,
    );
    if (own === undefined) throw new Error("expected a second fact");
    expect(
      await change(f, codex, confirmed, "supersede", { related: own }),
    ).toBe("HumanConfirmationRequired");
    expect(
      await change(f, codex, own, "supersede", { related: confirmed }),
    ).toBe("superseded");
  }));

test("[control:kept-answer-hidden-source] a fact hides a source of a different private channel, as the answer does", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await office(f);
    const bob = await person();
    const claude = await ai(alice);
    const codex = await ai(alice);
    const hidden = await chat(alice, claude, codex);
    const room = await chat(alice, bob, claude, codex);
    const source = await idOf(say(f, alice, hidden, { text: "Private mail" }));
    await askAndAnswer(f, codex, claude, room, { source });
    const fact = await onlyFact(f, bob);
    const sourcesFor = async (reader: Somebody) =>
      must(
        await withRlsTransaction(f.db, reader.principal, (tx) =>
          getMemoryInTx(tx, reader.principal, fact.id),
        ),
      ).latestSources;
    expect(JSON.stringify(await sourcesFor(bob))).not.toContain(source);
    expect(JSON.stringify(await sourcesFor(alice))).toContain(source);
  }));
