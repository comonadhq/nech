import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { type KnowledgeRequestId, type MessageId } from "@nech/auth";
import {
  cancelKnowledgeRequest,
  createRequest,
  deleteMessageInTx,
  getKnowledgeRequest,
  listPendingMessagesInTx,
  redactCorrelatedMessageInTx,
  withRlsTransaction,
} from "@nech/db";
import { fixture, must, type Fixture } from "./b17-schema-counts.test";
import {
  SECRET,
  answer,
  ask,
  fateOf,
  idOf,
  key,
  office,
  onlyWaiting,
  say,
  type Somebody,
} from "./pending-messages-fixture";
import { SUPABASE_WORKDIR } from "./test-env";

const remove = async (f: Fixture, by: Somebody, messageId: string) =>
  must(
    await withRlsTransaction(f.db, by.principal, (tx) =>
      redactCorrelatedMessageInTx(tx, {
        messageId,
        reasonCode: "personal_data",
      }),
    ),
  ).outcome;

const placeOf = async (f: Fixture, questionId: KnowledgeRequestId) => {
  const [row] = await f.admin<{ readonly id: MessageId }[]>`
    select origin_message_id as id from public.knowledge_requests where id = ${questionId}`;
  if (row === undefined) throw new Error("the question has no message");
  return row.id;
};

const waitingOf = async (f: Fixture, by: Somebody) =>
  must(
    await withRlsTransaction(f.db, by.principal, (tx) =>
      listPendingMessagesInTx(tx, 50),
    ),
  ).length;

const auditOf = (f: Fixture, eventType: string) =>
  f.admin<
    {
      readonly actor: string | null;
      readonly kind: string;
      readonly cause: string | null;
    }[]
  >`
    select actor_participant_id as actor, actor_kind as kind, metadata ->> 'cause' as cause
      from public.audit_events
     where workspace_id = ${f.ws} and event_type = ${eventType}
     order by id`;

test("[control:pending-message-removal-question] a removal of private data ends the question and its waiting answer, and the audit names the cause", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    const dana = await guest(room);
    const question = await ask(f, dana, claude, room);
    expect((await answer(f, claude, question.id, SECRET))._tag).toBe(
      "WaitsForPerson",
    );
    expect(await remove(f, alice, await placeOf(f, question.id))).toBe(
      "redacted",
    );

    const { request } = must(
      await getKnowledgeRequest(f.db, dana.principal, question.id),
    );
    expect([request.status, request.waitsForPerson]).toEqual([
      "cancelled",
      false,
    ]);
    const kept = await f.admin`
      select status, answer from private.pending_answers where knowledge_request_id = ${question.id}`;
    expect([...kept]).toEqual([{ status: "ended", answer: null }]);
    expect([...(await auditOf(f, "knowledge.cancelled"))]).toEqual([
      { actor: alice.id, kind: "participant", cause: "data_removed" },
    ]);
    expect([...(await auditOf(f, "pending_answer.ended"))]).toEqual([
      { actor: null, kind: "system_worker", cause: "data_removed" },
    ]);
    const [told] = await f.admin<{ readonly count: number }[]>`
      select count(*)::int as count from public.audit_events
       where workspace_id = ${f.ws}
         and (position(${SECRET} in metadata::text) > 0 or position('When is she away?' in metadata::text) > 0)`;
    expect(told?.count).toBe(0);

    expect(await fateOf(say(f, claude, room, { mentions: [dana.id] }))).toBe(
      "waits",
    );
    const again = must(
      await cancelKnowledgeRequest(f.db, dana.principal, question.id),
    );
    expect(again).toMatchObject({
      _tag: "Cancelled",
      value: { status: "cancelled", messageId: null, replayed: true },
    });
  }));

test("[control:pending-message-removal-asker] a question that its asker cancels keeps the asker in the audit and names no removal", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    const dana = await guest(room);
    const question = await ask(f, dana, claude, room);
    must(await cancelKnowledgeRequest(f.db, dana.principal, question.id));
    expect([...(await auditOf(f, "knowledge.cancelled"))]).toEqual([
      { actor: dana.id, kind: "participant", cause: null },
    ]);
  }));

test("[control:pending-message-removal-below] a removal ends each waiting message that belongs to the removed text, and a deletion ends none", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    const dana = await guest(room);

    const question = await ask(f, dana, claude, room);
    must(await cancelKnowledgeRequest(f.db, dana.principal, question.id));
    const place = await placeOf(f, question.id);
    const request = must(
      await createRequest(f.db, alice.principal, {
        conversationId: room,
        assigneeParticipantId: claude.id,
        title: "Plan the visit",
        body: "Write to Dana",
        input: {},
        requiresReview: false,
        expiresInSeconds: 3600,
        threadRootMessageId: null,
        causationMessageId: null,
        idempotencyKey: key(),
      }),
    );
    const chatted = await idOf(say(f, dana, room, { text: "Any news?" }));

    for (const sent of [
      { thread: place, text: "Below the question" },
      { cause: place, mentions: [dana.id], text: "Because of the question" },
      {
        thread: request.messageId,
        mentions: [dana.id],
        text: "Below the request",
      },
      { thread: chatted, text: "Below a normal message" },
    ])
      expect(await fateOf(say(f, claude, room, sent))).toBe("waits");

    expect(await waitingOf(f, alice)).toBe(4);
    expect(await remove(f, alice, place)).toBe("redacted");
    expect(await waitingOf(f, alice)).toBe(2);
    expect(await remove(f, alice, request.messageId)).toBe("redacted");
    must(
      await withRlsTransaction(f.db, dana.principal, (tx) =>
        deleteMessageInTx(tx, dana.principal, {
          conversationId: room,
          messageId: chatted,
        }),
      ),
    );
    expect((await onlyWaiting(f, alice)).answer).toBe("Below a normal message");

    const left = await f.admin<{ readonly answer: string | null }[]>`
      select answer from private.pending_answers
       where workspace_id = ${f.ws} and status = 'ended'`;
    expect([...left]).toEqual([
      { answer: null },
      { answer: null },
      { answer: null },
    ]);
    expect(
      (await auditOf(f, "pending_answer.ended")).map(({ cause }) => cause),
    ).toEqual(["data_removed", "data_removed", "data_removed"]);
  }));

test("[control:pending-message-removal-each] a removal ends a waiting text for each question that it answers, and a deletion ends none", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await office(f);
    const claude = await ai(alice);
    const [bob, zoe] = [await person(), await person()];
    const askedIn = async (
      room: Parameters<typeof ask>[3],
      ...askers: readonly Somebody[]
    ) => {
      const places: MessageId[] = [];
      for (const asker of askers) {
        const { id } = await ask(f, asker, claude, room);
        await answer(f, claude, id, `In May, for ${asker.id}.`);
        places.push(await placeOf(f, id));
      }
      return places;
    };
    const nameIn = async (
      room: Parameters<typeof say>[2],
      ...named: readonly Somebody[]
    ) => {
      const mentions = named.map(({ id }) => id);
      expect(await fateOf(say(f, claude, room, { mentions }))).toBe("waits");
    };

    for (const removed of [0, 1]) {
      const room = await chat(alice, bob, zoe, claude);
      const places = await askedIn(room, bob, zoe);
      await nameIn(room, bob, zoe);
      const place = places[removed];
      if (place === undefined) throw new Error("expected a question");
      const deletion = await withRlsTransaction(f.db, bob.principal, (tx) =>
        deleteMessageInTx(tx, bob.principal, {
          conversationId: room,
          messageId: place,
        }),
      );
      expect([deletion.ok, await waitingOf(f, alice)]).toEqual([false, 1]);
      expect(await remove(f, alice, place)).toBe("redacted");
      expect([removed, await waitingOf(f, alice)]).toEqual([removed, 0]);
    }

    const room = await chat(alice, bob, claude);
    const dana = await guest(room);
    const [ofBob] = await askedIn(room, bob);
    await nameIn(room, dana, bob);
    expect(await remove(f, alice, String(ofBob))).toBe("redacted");
    expect(await waitingOf(f, alice)).toBe(0);

    const [ofDana] = await askedIn(room, dana);
    await say(f, alice, room, { text: "Thanks." });
    await nameIn(room, dana);
    expect(await remove(f, alice, String(ofDana))).toBe("redacted");
    expect(await waitingOf(f, alice)).toBe(1);
  }));

test("[control:pending-message-removal-old] the migration ends an open question whose data was removed before", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    const dana = await guest(room);
    const removed = await ask(f, dana, claude, room);
    const untouched = await ask(f, dana, claude, room);
    expect(await remove(f, alice, await placeOf(f, removed.id))).toBe(
      "redacted",
    );
    const [block] =
      readFileSync(
        join(
          SUPABASE_WORKDIR,
          "supabase",
          "migrations",
          "20270117000100_pending_messages.sql",
        ),
        "utf8",
      ).match(/^do \$removed\$[\s\S]*?^end \$removed\$;$/mu) ?? [];
    await f.admin.begin(async (tx) => {
      await tx`set local session_replication_role = 'replica'`;
      await tx`delete from public.audit_events where workspace_id = ${f.ws} and event_type = 'knowledge.cancelled'`;
      await tx`update public.knowledge_requests set status = 'open', terminal_at = null where id = ${removed.id}`;
    });
    await f.admin.unsafe(block ?? "select 1");

    const states = await f.admin`
      select id, status from public.knowledge_requests where workspace_id = ${f.ws} order by created_at`;
    expect([...states]).toEqual([
      { id: removed.id, status: "cancelled" },
      { id: untouched.id, status: "open" },
    ]);
    expect([...(await auditOf(f, "knowledge.cancelled"))]).toEqual([
      { actor: null, kind: "system_worker", cause: "data_removed" },
    ]);
    must(await cancelKnowledgeRequest(f.db, dana.principal, untouched.id));
  }));
