import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import type { ConversationId } from "@nech/auth";
import {
  askKnowledge,
  findFactsForQuestionsInTx,
  withRlsTransaction,
} from "@nech/db";
import { fixture, must } from "./b17-schema-counts.test";
import {
  ANSWER,
  askAndAnswer,
  change,
  confirm,
  factBy,
  factsFor,
  officeWithRoom,
  onlyFact,
  redactAnswer,
  QUESTION,
  removeMessage,
  waitingAnswers,
} from "./kept-answers-fixture";
import {
  decide,
  idOf,
  key,
  office,
  say,
  type Somebody,
} from "./pending-messages-fixture";

const LORRY = {
  question: "Who drives the lorry?",
  text: "Tom Reed drives it.",
};

test("[control:kept-answer-redacted-stays] nobody brings back the text of a redacted fact, and no dispute shows it", () =>
  fixture(async (f) => {
    const { alice, bob, claude, codex, room, mail } = await officeWithRoom(f);
    const source = await mail();
    const { messageId } = await askAndAnswer(f, codex, claude, room, {
      ...LORRY,
      source,
    });
    await askAndAnswer(f, claude, codex, room, {
      ...LORRY,
      text: "Nobody drives it.",
      source,
    });
    const other = await factBy(f, codex);
    const emptied = await factBy(f, claude);
    expect(
      await change(f, codex, other, "dispute", {
        related: emptied,
        reason: "Claude said: Tom Reed drives it.",
        claim: "Tom Reed drives it.",
      }),
    ).toBe("disputed");
    expect(await redactAnswer(f, alice, messageId)).toBe("redacted");

    for (const by of [codex, bob])
      expect(await change(f, by, emptied, "update", LORRY)).toBe(
        "InvalidTransition",
      );
    expect(await change(f, codex, emptied, "dispute")).toBe(
      "InvalidTransition",
    );
    expect(await confirm(f, bob, emptied)).toBe("InvalidTransition");
    const [left] = await factsFor(f, claude, ["active", "disputed"]);
    expect([left?.id, left?.fact?.doesNotAgreeWith]).toEqual([
      other.id,
      { memoryId: null, text: null, reason: "[redacted]" },
    ]);
    const [found] = await f.admin<{ readonly count: number }[]>`
      select (select count(*) from public.memory_records r where r.workspace_id = ${f.ws} and to_jsonb(r)::text ~ 'Tom Reed')::int
          + (select count(*) from public.memory_versions v where v.workspace_id = ${f.ws} and to_jsonb(v)::text ~ 'Tom Reed')::int
          + (select count(*) from public.memory_conflicts c where c.workspace_id = ${f.ws} and to_jsonb(c)::text ~ 'Tom Reed')::int as count`;
    expect(found?.count).toBe(0);
    expect(await change(f, bob, emptied, "archive")).toBe("archived");
  }));

test("[control:kept-answer-repeats] an answer that only repeats answers makes no fact, also not in a second channel", () =>
  fixture(async (f) => {
    const { alice, bob, claude, codex, room, mail, chat, guest } =
      await officeWithRoom(f);
    const second = await chat(alice, bob, claude, codex);
    const source = await mail();
    const first = await askAndAnswer(f, codex, claude, room, { source });
    await removeMessage(f, alice, room, source);
    const again = await askAndAnswer(f, claude, codex, room, {
      question: "Which day do the chairs come?",
      source: first.messageId,
    });
    const elsewhere = await askAndAnswer(f, codex, claude, second, {
      source: first.messageId,
    });
    for (const { messageId } of [again, elsewhere])
      await askAndAnswer(f, codex, claude, room, {
        question: "On what day are the chairs here?",
        source: messageId,
      });
    expect(await factsFor(f, alice)).toEqual([]);

    const plain = await askAndAnswer(f, claude, bob, room, {
      ...LORRY,
      source: null,
    });
    await askAndAnswer(f, codex, claude, room, {
      ...LORRY,
      source: plain.messageId,
    });
    expect((await onlyFact(f, alice)).content.body).toBe(LORRY.text);

    const dana = await guest(second, true);
    const said = await idOf(say(f, dana, second, { text: "On 6 February" }));
    const outside = await askAndAnswer(f, codex, claude, second, {
      source: said,
    });
    const [proposal] = await factsFor(f, alice, ["proposed"]);
    if (proposal === undefined) throw new Error("expected a proposal");
    expect(await change(f, alice, proposal, "reject")).toBe("archived");
    const repeated = await askAndAnswer(f, claude, codex, second, {
      question: "Which day do the chairs come?",
      source: outside.messageId,
    });
    await askAndAnswer(f, codex, claude, second, {
      sources: [repeated.messageId, said],
    });
    expect(
      (await factsFor(f, alice)).filter(({ content }) =>
        content.body?.includes("February"),
      ),
    ).toEqual([]);
  }));

test("[control:kept-answer-source-gone] with its only source deleted, a fact ends or never starts, and nobody confirms it", () =>
  fixture(async (f) => {
    const { alice, bob, claude, codex, room, mail } = await officeWithRoom(f);
    const waiting = await mail();
    await askAndAnswer(f, bob, claude, room, { source: waiting });
    await removeMessage(f, alice, room, waiting);
    const [item] = await waitingAnswers(f, alice);
    if (item === undefined) throw new Error("expected a waiting answer");
    await decide(f, alice, item, { answer: null });
    expect(await factsFor(f, codex)).toEqual([]);

    const twice = await mail();
    await askAndAnswer(f, codex, claude, room, { sources: [twice, twice] });
    const opened = await onlyFact(f, bob);
    await removeMessage(f, alice, room, twice);
    expect(await factsFor(f, codex)).toEqual([]);
    expect(await confirm(f, bob, opened)).toBe("InvalidTransition");
    expect(await factsFor(f, codex)).toEqual([]);
  }));

test("[control:kept-answer-dispute-stays] an AI cannot leave a dispute with a confirmed fact by a new fact of its own", () =>
  fixture(async (f) => {
    const { bob, claude, codex, room, mail } = await officeWithRoom(f);
    const source = await mail();
    await askAndAnswer(f, codex, claude, room, { source });
    expect(await confirm(f, bob, await onlyFact(f, bob))).toBe("confirmed");
    const confirmed = await onlyFact(f, bob);
    await askAndAnswer(f, claude, codex, room, { source, text: "On 9." });
    expect(
      await change(f, codex, await factBy(f, codex), "dispute", {
        related: confirmed,
      }),
    ).toBe("disputed");
    const disputed = await factBy(f, codex);
    await askAndAnswer(f, claude, codex, room, { source, text: "On 9." });
    const fresh = await factBy(f, codex);
    expect(fresh.id).not.toBe(disputed.id);
    expect(
      await change(f, codex, disputed, "supersede", { related: fresh }),
    ).toBe("HumanConfirmationRequired");
    expect(
      await change(f, codex, disputed, "supersede", { related: confirmed }),
    ).toBe("superseded");
  }));

test("[control:kept-answer-author] a fact names the one who wrote its text of now, and the person who confirmed this text", () =>
  fixture(async (f) => {
    const { alice, bob, claude, codex, room, mail } = await officeWithRoom(f);
    await f.admin`update public.participants set display_name = 'Bob' where id = ${bob.id}`;
    await f.admin`update public.participants set display_name = 'Codex' where id = ${codex.id}`;
    const { messageId } = await askAndAnswer(f, claude, bob, room, {
      source: await mail(),
    });
    const shown = async () => {
      const { fact, confirmedByParticipantId } = await onlyFact(f, claude);
      return [
        fact?.saidByDisplayName,
        fact?.answerMessageId,
        confirmedByParticipantId,
      ];
    };
    expect(await shown()).toEqual(["Bob", messageId, null]);
    expect(
      await change(f, codex, await onlyFact(f, codex), "update", {
        text: "Bob promises delivery on 1 January.",
      }),
    ).toBe("active");
    expect(await shown()).toEqual(["Codex", null, null]);
    expect(await confirm(f, alice, await onlyFact(f, alice))).toBe("confirmed");
    expect(await shown()).toEqual(["Codex", null, alice.id]);
    expect(
      await change(f, bob, await onlyFact(f, bob), "update", {
        text: "On 30 March.",
      }),
    ).toBe("active");
    expect(await shown()).toEqual(["Bob", null, bob.id]);
  }));

test("[control:kept-answer-read-only] in a Workspace that is read-only, a deleted source still ends its fact", () =>
  fixture(async (f) => {
    const { alice, claude, codex, room, mail } = await officeWithRoom(f);
    const source = await mail();
    await askAndAnswer(f, codex, claude, room, { source });
    await f.admin`update public.billing_subscriptions set plan = 'personal', status = 'trialing', trial_ends_at = now() - interval '1 second' where workspace_id = ${f.ws}`;
    await removeMessage(f, alice, room, source);
    expect(await factsFor(f, codex)).toEqual([]);
  }));

test("[control:kept-answer-other-doors] an ended fact goes neither to the person of an AI outside the chat nor into a handoff", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await office(f);
    const bob = await person();
    const claude = await ai(bob);
    const codex = await ai(alice);
    const room = await chat(alice, claude, codex);
    const source = await idOf(say(f, alice, room, { text: "Mail of Acme" }));
    await askAndAnswer(f, alice, codex, room, { source });
    const fact = await onlyFact(f, alice);
    const seenByBob = async () => {
      const [row] = await f.tenant(
        async (tx) =>
          await tx`select jsonb_array_length(payload -> 'memories') as facts from private.oversight_list_entities_in_tx(${room}, 50)`,
        bob.principal,
      );
      return row?.facts;
    };
    const handOver = async () => {
      const [row] = await f.tenant(
        async (tx) =>
          await tx`select outcome from private.create_handoff_in_tx(${room}, ${claude.id}, null, 'Lorry', 'Plan it', 'The lorry', 'A plan', '[]', '[]', '[]', '[]', '[]', ${randomUUID()}, ${tx.json([{ memoryId: fact.id, note: null }])})`,
        alice.principal,
      );
      return row?.outcome;
    };
    expect([await seenByBob(), await handOver()]).toEqual([1, "ok"]);
    await removeMessage(f, alice, room, source);
    expect(await seenByBob()).toBe(0);
    expect(await handOver()).not.toBe("ok");
  }));

test("[control:kept-answer-partner-gone] an archived fact stops to speak against the other one", () =>
  fixture(async (f) => {
    const { alice, claude, codex, room, mail } = await officeWithRoom(f);
    const source = await mail();
    await askAndAnswer(f, codex, claude, room, { source });
    await askAndAnswer(f, claude, codex, room, { source, text: "On 9." });
    const old = await factBy(f, claude);
    await change(f, codex, await factBy(f, codex), "dispute", { related: old });
    const against = async () =>
      (await factBy(f, codex)).fact?.doesNotAgreeWith?.text;
    expect(await against()).toBe(ANSWER);
    expect(await change(f, alice, old, "archive")).toBe("archived");
    expect(await against()).toBeNull();
  }));

test("[control:kept-answer-archived-chat] in an archived chat, nobody confirms a fact", () =>
  fixture(async (f) => {
    const { bob, claude, codex, room, mail } = await officeWithRoom(f);
    await askAndAnswer(f, codex, claude, room, { source: await mail() });
    const fact = await onlyFact(f, bob);
    await f.admin`update public.conversations set archived_at = now() where id = ${room}`;
    expect(await confirm(f, bob, fact)).toBe("Conflict");
  }));

test("[control:kept-answer-search-readers] the search for similar facts gives nothing to a guest, a person who left, a stranger or an AI without the right", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest, leave } = await office(f);
    const bob = await person();
    const stranger = await person();
    const claude = await ai(alice);
    const codex = await ai(alice);
    const silent = await ai(alice);
    const room = await chat(alice, bob, claude, codex, silent);
    const elsewhere = await chat(alice, stranger, codex);
    const dana = await guest(room, true);
    const source = await idOf(say(f, alice, room, { text: "Mail of Acme" }));
    await askAndAnswer(f, codex, claude, room, { source });
    await f.admin`update private.credentials set scopes = array['messages:read', 'knowledge:read'] where participant_id = ${silent.id}`;
    await leave(bob);

    const { request } = must(
      await askKnowledge(f.db, alice.principal, {
        conversationId: room,
        recipientParticipantId: codex.id,
        question: QUESTION,
        purpose: "Plan the lorry",
        domains: [],
        sourcesRequested: true,
        followUpAllowed: true,
        persistencePreference: "none",
        expiresInSeconds: 3600,
        idempotencyKey: key(),
      }),
    );
    const found = async (
      reader: Somebody,
      conversationIds: readonly ConversationId[],
    ) =>
      (
        must(
          await withRlsTransaction(f.db, reader.principal, (tx) =>
            findFactsForQuestionsInTx(
              tx,
              conversationIds.map((conversationId) => ({
                id: request.id,
                conversationId,
                question: QUESTION,
              })),
            ),
          ),
        ).get(request.id) ?? []
      ).map(({ answer }) => answer);
    expect(await found(codex, [room])).toEqual([ANSWER]);
    expect(await found(codex, [elsewhere, room])).toEqual([ANSWER]);
    for (const reader of [bob, stranger, silent, dana])
      expect(await found(reader, [room, elsewhere])).toEqual([]);
    const beyondTen = Array.from({ length: 10 }, () => elsewhere);
    expect(await found(codex, [...beyondTen, room])).toEqual([]);
  }));
