import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { findCitedFactsInTx, withRlsTransaction } from "@nech/db";
import { fixture, must } from "./b17-schema-counts.test";
import {
  askAndAnswer,
  change,
  confirm,
  factsFor,
  letTimePass,
  officeWithRoom,
  onlyFact,
  redactAnswer,
  removeMessage,
} from "./kept-answers-fixture";

const LORRY = {
  question: "Who drives the lorry?",
  text: "Tom Reed drives it.",
};

test("[control:kept-answer-source-redacted] a redaction of the only source ends the fact, and nobody confirms it", () =>
  fixture(async (f) => {
    const { alice, bob, claude, codex, room } = await officeWithRoom(f);
    const said = await askAndAnswer(f, claude, bob, room, {
      ...LORRY,
      source: null,
    });
    await askAndAnswer(f, codex, claude, room, {
      ...LORRY,
      source: said.messageId,
    });
    const fact = await onlyFact(f, bob);
    expect(await redactAnswer(f, alice, said.messageId)).toBe("redacted");
    expect(await factsFor(f, codex)).toEqual([]);
    expect(await confirm(f, bob, fact)).toBe("InvalidTransition");
  }));

test("[control:kept-answer-sources-now] a fact ends with the last source that it has now, and not with its first one", () =>
  fixture(async (f) => {
    const { alice, bob, claude, codex, room, mail } = await officeWithRoom(f);
    const first = await mail();
    const second = await mail();
    const third = await mail();
    const remove = (id: typeof first) => removeMessage(f, alice, room, id);
    await askAndAnswer(f, codex, claude, room, { sources: [first, second] });
    await remove(first);
    expect(await factsFor(f, codex)).toHaveLength(1);
    expect(
      await change(f, codex, await onlyFact(f, codex), "update", {
        text: "On 7 February.",
        sources: [third],
      }),
    ).toBe("active");
    await remove(second);
    const fact = await onlyFact(f, codex);
    expect(fact.content.body).toBe("On 7 February.");
    await remove(third);
    expect(await factsFor(f, codex)).toEqual([]);
    expect(await confirm(f, bob, fact)).toBe("InvalidTransition");
    expect(await change(f, codex, fact, "update", { sources: [] })).toBe(
      "active",
    );
    expect(
      await confirm(f, bob, {
        ...fact,
        currentVersion: fact.currentVersion + 1,
      }),
    ).toBe("InvalidTransition");
    expect(await factsFor(f, codex)).toEqual([]);
  }));

test("[control:kept-answer-two-sources] with all of its sources deleted, a fact ends, and one source that stays is enough", () =>
  fixture(async (f) => {
    const { alice, bob, claude, codex, room, mail } = await officeWithRoom(f);
    const both = [await mail(), await mail()];
    await askAndAnswer(f, codex, claude, room, { sources: both });
    const lost = await onlyFact(f, bob);
    const also = await mail();
    await askAndAnswer(f, codex, claude, room, {
      ...LORRY,
      source: also,
      url: "https://acme.example/lorry",
    });
    for (const source of [...both, also])
      await removeMessage(f, alice, room, source);
    expect((await onlyFact(f, codex)).content.body).toBe(LORRY.text);
    expect(await confirm(f, bob, lost)).toBe("InvalidTransition");
  }));

test("[control:kept-answer-ended-source] a source that goes away after the end of the fact still stops a confirmation", () =>
  fixture(async (f) => {
    const { alice, bob, claude, codex, room, mail } = await officeWithRoom(f);
    const source = await mail();
    await askAndAnswer(f, codex, claude, room, { source });
    const fact = await onlyFact(f, bob);
    await letTimePass(f);
    await removeMessage(f, alice, room, source);
    expect(await confirm(f, bob, fact)).toBe("InvalidTransition");
    expect(await factsFor(f, codex)).toEqual([]);
  }));

test("[control:kept-answer-redacted-around] a redaction also removes the addresses, the tags and each note about the fact", () =>
  fixture(async (f) => {
    const { alice, bob, claude, codex, room } = await officeWithRoom(f);
    const { messageId } = await askAndAnswer(f, codex, claude, room, {
      ...LORRY,
      url: "https://crm.example/people/tom-reed?phone=07700900123",
    });
    const drafted = await onlyFact(f, codex);
    expect(
      await change(f, codex, drafted, "update", {
        text: LORRY.text,
        tags: ["tom-reed"],
      }),
    ).toBe("active");
    const fact = await onlyFact(f, codex);
    const [draft] = await f.tenant(
      async (tx) =>
        await tx`select record_json ->> 'id' as id from private.create_memory_in_tx('conversation', ${room}, 'fact', 'proposed', ${LORRY.question}, null, 'Ann Hall drives it.', '{}', '{}', '[]', ${fact.id}, ${randomUUID()})`,
      bob.principal,
    );
    expect(await change(f, codex, fact, "dispute")).toBe("disputed");
    const [proposal] = await factsFor(f, bob, ["proposed"]);
    if (proposal === undefined) throw new Error("expected the draft");
    expect(proposal.id).toBe(draft?.id);
    expect(
      await change(f, bob, proposal, "confirm", {
        note: "Tom Reed drives it no more",
        replacedVersion: fact.currentVersion + 1,
      }),
    ).toBe("active");
    const withName = async () => {
      const [row] = await f.admin<{ readonly count: number }[]>`
        select (select count(*) from public.memory_records r where r.workspace_id = ${f.ws} and to_jsonb(r)::text ~* 'tom.reed')::int
            + (select count(*) from public.memory_versions v where v.workspace_id = ${f.ws} and to_jsonb(v)::text ~* 'tom.reed')::int
            + (select count(*) from public.memory_conflicts c where c.workspace_id = ${f.ws} and to_jsonb(c)::text ~* 'tom.reed')::int as count`;
      return row?.count;
    };
    expect(await withName()).toBeGreaterThan(4);
    expect(await redactAnswer(f, alice, messageId)).toBe("redacted");
    expect(await withName()).toBe(0);
  }));

test("[control:kept-answer-cited-author] a cited fact with a new text no longer names the message of the first answer", () =>
  fixture(async (f) => {
    const { claude, codex, room, mail } = await officeWithRoom(f);
    const { messageId } = await askAndAnswer(f, codex, claude, room, {
      source: await mail(),
    });
    if (messageId === null) throw new Error("expected an answer");
    const cited = async () =>
      must(
        await withRlsTransaction(f.db, codex.principal, (tx) =>
          findCitedFactsInTx(tx, [messageId]),
        ),
      ).map(({ answerMessageId }) => answerMessageId);
    expect(await cited()).toEqual([messageId]);
    await change(f, codex, await onlyFact(f, codex), "update", {
      text: "On 7 February.",
    });
    expect(await cited()).toEqual([null]);
  }));
