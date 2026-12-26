import { expect, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import {
  parseIdempotencyKey,
  parseKnowledgeRequestId,
  type ConversationId,
  type MessageId,
} from "@nech/auth";
import {
  deleteMessageInTx,
  findTextsAfterQuestionInTx,
  requestApprovalInTx,
  withApprovalTransaction,
  withRlsTransaction,
} from "@nech/db";
import { fixture, must, type Fixture } from "./b17-schema-counts.test";
import {
  answer,
  ask,
  decide,
  edit,
  forget,
  idOf,
  office,
  onlyWaiting,
  say,
  share,
  type Somebody,
} from "./pending-messages-fixture";
import {
  runWorker,
  waitingAnswersOf,
  waitingMessages,
} from "./reply-answers-fixture";

const lineFor = async (f: Fixture, reader: Somebody, cardId: string) => {
  const found = must(
    await withRlsTransaction(f.db, reader.principal, (tx) =>
      findTextsAfterQuestionInTx(tx, [cardId]),
    ),
  ).get(cardId);
  return found === undefined
    ? undefined
    : {
        by: found.writerParticipantId,
        text: found.messageId,
        in: found.chat.conversationId,
      };
};

async function waitingAnswer(
  f: Fixture,
  asker: Somebody,
  asked: Somebody,
  person: Somebody,
  room: ConversationId,
) {
  const question = await ask(f, asker, asked, room);
  await answer(f, asked, question.id, "She is away on Monday.");
  const [card, ...others] = await waitingAnswersOf(f, person);
  if (card === undefined || others.length > 0)
    throw new Error("expected exactly one waiting answer");
  return card.id;
}

const remove = (f: Fixture, id: MessageId) =>
  f.admin.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`update public.messages set deleted_at = now(), deleted_by_participant_id = sender_participant_id, blocks = '[]' where id = ${id}`;
  });

const change = (f: Fixture, id: string, text: string) =>
  f.admin.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`update public.messages set edited_at = clock_timestamp(), revision_count = revision_count + 1,
      blocks = jsonb_build_array(jsonb_build_object('type', 'text', 'text', ${text}::text)) where id = ${id}`;
  });

test("[control:also-wrote-first] the card names the first text of all AIs of the person after the question, where the side of the asker reads", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, leave } = await office(f);
    const [claude, codex] = [await ai(alice), await ai(alice)];
    const [bob, zoe] = [await person(), await person()];
    const gemini = await ai(bob);
    const orders = await chat(alice, bob, claude);
    const sales = await chat(zoe, bob, claude);
    const ofHisAi = await chat(zoe, gemini, codex);
    const withoutHim = await chat(alice, zoe, claude);
    const before = await idOf(say(f, claude, sales, { text: "Build 1." }));
    const card = await waitingAnswer(f, bob, claude, alice, orders);

    await idOf(say(f, claude, withoutHim, { text: "Build 2." }));
    await idOf(say(f, zoe, sales, { text: "Thanks." }));
    expect(await lineFor(f, alice, card)).toBeUndefined();

    const first = await idOf(say(f, codex, ofHisAi, { text: "Build 3." }));
    const second = await idOf(say(f, claude, sales, { text: "Build 4." }));
    expect(await lineFor(f, alice, card)).toEqual({
      by: codex.id,
      text: first,
      in: ofHisAi,
    });
    await remove(f, first);
    expect((await lineFor(f, alice, card))?.text).toBe(second);
    await remove(f, second);
    expect(await lineFor(f, alice, card)).toBeUndefined();

    expect(await edit(f, claude, sales, before, { text: "Build 5." })).toBe(
      "edited",
    );
    expect((await lineFor(f, alice, card))?.text).toBe(before);
    await leave(bob);
    expect(await lineFor(f, alice, card)).toBeUndefined();
  }));

test("[control:also-wrote-known] a text with a yes of the person and the notice of a share link are no news", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await office(f);
    const [claude, codex] = [await ai(alice), await ai(alice)];
    const bob = await person();
    const room = await chat(alice, bob, claude, codex);
    const card = await waitingAnswer(f, bob, claude, alice, room);
    const other = await ask(f, bob, codex, room);
    await answer(f, codex, other.id, "Ask Claude.");
    const decided = (await waitingAnswersOf(f, alice)).find(
      ({ id }) => id !== card,
    );
    if (decided === undefined) throw new Error("expected a second answer");
    expect(await decide(f, alice, decided)).toBe("sent");
    must(await say(f, claude, room, { text: "Bob?", mentions: [bob.id] }));
    expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
    await f.admin`update public.conversation_members set role = 'owner' where conversation_id = ${room} and participant_id = ${claude.id}`;
    must(await share(f, claude, room, null));
    const [notices] = await f.admin<
      { count: number }[]
    >`select count(*)::int as count from public.messages where conversation_id = ${room} and idempotency_key like 'share-notice:%'`;
    expect(notices?.count).toBe(1);
    expect(await lineFor(f, alice, card)).toBeUndefined();
    const disguised = await idOf(
      say(f, claude, room, {
        text: "Build 16.",
        idempotencyKey: must(
          parseIdempotencyKey(`share-notice:${randomUUID()}`),
        ),
      }),
    );
    expect((await lineFor(f, alice, card))?.text).toBe(disguised);
  }));

test("[control:also-wrote-guest] for a guest, only a text that this guest can read counts", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await office(f);
    const [claude, bob] = [await ai(alice), await person()];
    const room = await chat(alice, bob, claude);
    const elsewhere = await chat(alice, bob, claude);
    const early = await idOf(say(f, bob, room, { text: "The hall" }));
    const old = await idOf(say(f, claude, room, { text: "Build 0." }));
    const dana = await guest(room);
    await idOf(say(f, dana, room, { text: "When do they come?" }));
    must(await say(f, claude, room, { text: "On Monday." }));
    const [item] = await waitingMessages(f, alice);
    if (item === undefined) throw new Error("expected a waiting message");
    await idOf(say(f, claude, elsewhere, { text: "Build 7." }));
    await idOf(say(f, bob, room, { text: "And the hall?", thread: early }));
    await idOf(say(f, claude, room, { text: "It is free.", thread: early }));
    await change(f, old, "Build 0 is old.");
    expect(await lineFor(f, alice, item.id)).toBeUndefined();
    const talk = await idOf(say(f, bob, room, { text: "A new talk" }));
    const seen = await idOf(
      say(f, claude, room, { text: "Build 8.", thread: talk }),
    );
    expect((await lineFor(f, alice, item.id))?.text).toBe(seen);
    await f.admin`update private.pending_answers set created_at = now() - interval '8 days', expires_at = now() - interval '1 second' where id = ${item.id}`;
    expect(await lineFor(f, alice, item.id)).toBeUndefined();
    await forget(f);
  }));

test.each([
  { rights: "no right to read it", canRead: false },
  { rights: "the right to read it", canRead: true },
])(
  "[control:also-wrote-approval] a request for approval counts for a guest with $rights: $canRead",
  ({ canRead }) =>
    fixture(async (f) => {
      const { alice, person, ai, chat, guest } = await office(f);
      const claude = await ai(alice);
      const room = await chat(alice, await person(), claude);
      const dana = await guest(room, false, {
        scopes: [
          "messages:read",
          "messages:send",
          ...(canRead ? ["approvals:read" as const] : []),
        ],
      });
      await idOf(say(f, dana, room, { text: "When do they come?" }));
      must(await say(f, claude, room, { text: "On Monday." }));
      const [item] = await waitingMessages(f, alice);
      if (item === undefined) throw new Error("expected a waiting message");
      const requested = must(
        await withApprovalTransaction(f.db, claude.principal, (tx) =>
          requestApprovalInTx(tx, {
            conversationId: room,
            action: "order",
            parametersSha256: createHash("sha256").update("{}").digest("hex"),
            parameters: {},
            requiredApproverParticipantId: alice.id,
            reason: "The hall opens in week 6.",
            consequences: "The shop sends 40 chairs.",
            idempotencyKey: randomUUID(),
            expiresInSeconds: null,
          }),
        ),
      );
      const line = await lineFor(f, alice, item.id);
      if (canRead) expect(String(line?.text)).toBe(requested.messageId);
      else expect(line).toBeUndefined();
    }),
);

test("[control:also-wrote-pinned] for a guest of one thread, a change of its first message counts", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await office(f);
    const [claude, bob] = [await ai(alice), await person()];
    const room = await chat(alice, bob, claude);
    const first = await idOf(say(f, claude, room, { text: "The chairs" }));
    const dana = await guest(room, false, {
      historyMode: "thread_only",
      pinnedThreadRootId: first,
    });
    await idOf(say(f, dana, room, { text: "When?", thread: first }));
    must(await say(f, claude, room, { text: "On Monday.", thread: first }));
    const [item] = await waitingMessages(f, alice);
    if (item === undefined) throw new Error("expected a waiting message");
    expect(await lineFor(f, alice, item.id)).toBeUndefined();
    await change(f, first, "The chairs, on Tuesday");
    expect((await lineFor(f, alice, item.id))?.text).toBe(first);
  }));

test("[control:also-wrote-selected] for a guest with chosen threads, an old thread counts only when somebody chose it", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await office(f);
    const [claude, bob] = [await ai(alice), await person()];
    const room = await chat(alice, bob, claude);
    const chosen = await idOf(say(f, bob, room, { text: "The hall" }));
    const other = await idOf(say(f, bob, room, { text: "The price" }));
    const dana = await guest(room, false, {
      historyMode: "selected",
      selectedRootMessageIds: [chosen],
    });
    await idOf(say(f, dana, room, { text: "When do they come?" }));
    must(await say(f, claude, room, { text: "On Monday." }));
    const [item] = await waitingMessages(f, alice);
    if (item === undefined) throw new Error("expected a waiting message");
    await idOf(say(f, claude, room, { text: "It is high.", thread: other }));
    expect(await lineFor(f, alice, item.id)).toBeUndefined();
    const text = await idOf(
      say(f, claude, room, { text: "It is free.", thread: chosen }),
    );
    expect((await lineFor(f, alice, item.id))?.text).toBe(text);
  }));

test("[control:also-wrote-changed-later] new words in a message with a yes count, because the person did not see them", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await office(f);
    const [claude, bob] = [await ai(alice), await person()];
    const room = await chat(alice, bob, claude);
    const card = await waitingAnswer(f, bob, claude, alice, room);
    must(await say(f, claude, room, { text: "Bob?", mentions: [bob.id] }));
    expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
    expect(await lineFor(f, alice, card)).toBeUndefined();
    const [sent] = await f.admin<
      { id: string }[]
    >`select message_id as id from private.pending_answers where workspace_id = ${f.ws} and status = 'sent'`;
    if (sent === undefined) throw new Error("expected a sent message");
    await change(f, sent.id, "Bob, on Monday.");
    expect(String((await lineFor(f, alice, card))?.text)).toBe(sent.id);
  }));

test("[control:also-wrote-removed-ai] a removed AI of the asker reads nothing", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await office(f);
    const [claude, bob, zoe] = [
      await ai(alice),
      await person(),
      await person(),
    ];
    const gemini = await ai(bob);
    const room = await chat(alice, bob, claude);
    const sales = await chat(zoe, gemini, claude);
    const card = await waitingAnswer(f, bob, claude, alice, room);
    const text = await idOf(say(f, claude, sales, { text: "Build 12." }));
    expect((await lineFor(f, alice, card))?.text).toBe(text);
    await f.admin`update public.participants set revoked_at = now() where id = ${gemini.id}`;
    expect(await lineFor(f, alice, card)).toBeUndefined();
  }));

test("[control:also-wrote-own-side] for a question between two AIs of one person, the guests who read count", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await office(f);
    const [claude, codex] = [await ai(alice), await ai(alice)];
    const bob = await person();
    const room = await chat(alice, bob, claude, codex);
    const withoutGuest = await chat(alice, bob, claude, codex);
    await guest(room);
    const card = await waitingAnswer(f, codex, claude, alice, room);
    await idOf(say(f, claude, withoutGuest, { text: "Build 10." }));
    expect(await lineFor(f, alice, card)).toBeUndefined();
    const report = await idOf(say(f, claude, room, { text: "Build 11." }));
    expect((await lineFor(f, alice, card))?.text).toBe(report);
  }));

test("[control:also-wrote-own-side-place] for such a question, only the guests who read the question count", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await office(f);
    const [claude, codex] = [await ai(alice), await ai(alice)];
    const room = await chat(alice, await person(), claude, codex);
    const question = await ask(f, codex, claude, room);
    const place = question.originMessageId;
    if (place === null) throw new Error("expected the message of the question");
    const below = await idOf(
      say(f, codex, room, { text: "It is for the hall.", thread: place }),
    );
    await guest(room, false, {
      historyMode: "thread_only",
      pinnedThreadRootId: place,
    });
    await guest(room);
    await answer(f, claude, question.id, "She is away on Monday.");
    const [card] = await waitingAnswersOf(f, alice);
    if (card === undefined) throw new Error("expected a waiting answer");
    await idOf(say(f, claude, room, { text: "Build 13." }));
    expect((await lineFor(f, alice, card.id))?.text).toBe(below);
    await remove(f, below);
    expect(await lineFor(f, alice, card.id)).toBeUndefined();
  }));

test("[control:also-wrote-own-side-message] the card of a message to an own AI also counts the guests who read it", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await office(f);
    const [claude, codex] = [await ai(alice), await ai(alice)];
    const room = await chat(alice, await person(), claude, codex);
    await guest(room);
    const question = await ask(f, codex, claude, room);
    if (question.originMessageId === null)
      throw new Error("expected the message of the question");
    await answer(f, claude, question.id, "She is away on Monday.");
    const [card] = await waitingAnswersOf(f, alice);
    if (card === undefined) throw new Error("expected a waiting answer");
    expect(await decide(f, alice, card, { decision: "refuse" })).toBe(
      "refused",
    );
    must(
      await say(f, claude, room, {
        text: "Ask her again on Tuesday.",
        thread: question.originMessageId,
      }),
    );
    const item = await onlyWaiting(f, alice);
    expect(item.askerParticipantId).toBe(codex.id);
    expect(await lineFor(f, alice, item.id)).toBeUndefined();
    const text = await idOf(say(f, codex, room, { text: "Build 15." }));
    expect((await lineFor(f, alice, item.id))?.text).toBe(text);
  }));

test("[control:also-wrote-deleted-origin] the line stays when the guest deletes the message that the text answers", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await office(f);
    const [claude, bob] = [await ai(alice), await person()];
    const room = await chat(alice, bob, claude);
    const dana = await guest(room);
    const asked = await idOf(say(f, dana, room, { text: "When?" }));
    must(await say(f, claude, room, { text: "On Monday." }));
    const [item] = await waitingMessages(f, alice);
    if (item === undefined) throw new Error("expected a waiting message");
    const talk = await idOf(say(f, bob, room, { text: "A new talk" }));
    const text = await idOf(
      say(f, claude, room, { text: "Build 14.", thread: talk }),
    );
    must(
      await withRlsTransaction(f.db, dana.principal, (tx) =>
        deleteMessageInTx(tx, dana.principal, {
          conversationId: room,
          messageId: asked,
        }),
      ),
    );
    const [after] = await waitingMessages(f, alice);
    expect(after).toMatchObject({ id: item.id, askerText: null });
    expect(after?.askerParticipantId).toBe(dana.id);
    expect((await lineFor(f, alice, item.id))?.text).toBe(text);
  }));

test("[control:also-wrote-reader] only who decides reads the line, and only for a chat that this person can open", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await office(f);
    const [claude, bob, zoe] = [
      await ai(alice),
      await person(),
      await person(),
    ];
    const room = await chat(alice, bob, claude);
    const sales = await chat(zoe, bob, claude);
    const card = await waitingAnswer(f, bob, claude, alice, room);
    const text = await idOf(say(f, claude, sales, { text: "Build 9." }));
    expect((await lineFor(f, alice, card))?.text).toBe(text);
    for (const other of [bob, claude, zoe])
      expect(await lineFor(f, other, card)).toBeUndefined();
    await f.admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update public.participants set kind = 'service', owner_participant_id = null where id = ${claude.id}`;
    });
    expect(await lineFor(f, alice, card)).toBeUndefined();
    await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values (${f.ws}, ${sales}, ${alice.id}, 'member')`;
    expect((await lineFor(f, alice, card))?.text).toBe(text);
    await f.admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update public.knowledge_requests set created_at = now() - interval '2 hours', expires_at = now() - interval '1 second' where workspace_id = ${f.ws}`;
    });
    expect(await lineFor(f, alice, card)).toBeUndefined();
    for (const { id } of await f.admin<
      { id: string }[]
    >`select id from public.knowledge_requests where workspace_id = ${f.ws}`)
      await runWorker(f, must(parseKnowledgeRequestId(id)));
  }));
