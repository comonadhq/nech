import { expect, setDefaultTimeout, test } from "bun:test";
import type { ConversationId, MessageId } from "@nech/auth";
import { cancelKnowledgeRequest } from "@nech/db";
import { fixture, must, type Fixture } from "./b17-schema-counts.test";
import {
  answer,
  ask,
  decide,
  office,
  onlyWaiting,
  say,
  type Somebody,
} from "./pending-messages-fixture";

setDefaultTimeout(60_000);

type Place = Awaited<ReturnType<typeof office>> & {
  readonly f: Fixture;
  readonly claude: Somebody;
};

const WORKSPACES = 5;
const CHATS = 4;

async function inNewChats(
  take: (place: Place) => Promise<unknown>,
  expected: unknown,
) {
  const seen = await Promise.all(
    Array.from({ length: WORKSPACES }, async () => {
      const cards: unknown[] = [];
      await fixture(async (f) => {
        const all = await office(f);
        const claude = await all.ai(all.alice);
        for (let round = 0; round < CHATS; round += 1)
          cards.push(await take({ ...all, f, claude }));
      });
      return cards;
    }),
  );
  expect(seen.flat()).toEqual(
    Array.from({ length: WORKSPACES * CHATS }, () => expected),
  );
}

async function askAndHold(
  { f, claude }: Pick<Place, "f" | "claude">,
  asker: Somebody,
  room: ConversationId,
) {
  const { id } = await ask(f, asker, claude, room);
  await answer(f, claude, id, `In May, for ${asker.id}.`);
  const [row] = await f.admin<{ messageId: MessageId }[]>`
    select origin_message_id as "messageId" from public.knowledge_requests where id = ${id}`;
  if (row === undefined) throw new Error("expected the question");
  return { id, messageId: row.messageId };
}

async function cardIn(
  { f }: Pick<Place, "f">,
  room: ConversationId,
  names: Readonly<Record<string, string>>,
) {
  const [card, ...others] = await f.admin<
    { who: string; reason: string; about: string | null }[]
  >`
    select reply_to_participant_id as who, reply_reason as reason, reply_to_message_id as about
      from private.pending_answers
     where conversation_id = ${room} and knowledge_request_id is null`;
  if (card === undefined || others.length > 0)
    throw new Error(`expected one card, got ${others.length}`);
  const nameOf = (id: string | null) =>
    Object.entries(names).find(([, value]) => value === id)?.[0] ?? null;
  return [nameOf(card.who), card.reason, nameOf(card.about)];
}

/** Reads the tables without an index, so that no row stands at its place by chance. */
const rowsOf = (
  { f, claude }: Pick<Place, "f" | "claude">,
  room: ConversationId,
  message: {
    readonly thread?: MessageId;
    readonly cause?: MessageId;
    readonly mentions?: readonly string[];
  },
) =>
  f.admin.begin(async (tx) => {
    await tx`select set_config('nech.workspace_id', ${f.ws}, true), set_config('enable_indexscan', 'off', true),
      set_config('enable_indexonlyscan', 'off', true), set_config('enable_bitmapscan', 'off', true)`;
    return await tx<{ who: string; reason: string; about: string | null }[]>`
      select participant_id as who, reason, message_id as about
        from private.find_outsiders_of_message(gen_random_uuid(), ${room}, ${claude.id}, 9223372036854775807,
          ${message.thread ?? null}, ${message.cause ?? null}, false, ${[...(message.mentions ?? [])]}::uuid[], 'new')`;
  });

test("[control:card-oldest-question] a message to two people who asked stands for the oldest open question", () =>
  inNewChats(
    async (place) => {
      const { f, alice, claude, person, chat } = place;
      const [bob, zoe] = [await person(), await person()];
      const room = await chat(alice, bob, zoe, claude);
      const { messageId } = await askAndHold(place, bob, room);
      await askAndHold(place, zoe, room);
      await say(f, claude, room, { mentions: [zoe.id, bob.id] });
      return cardIn(place, room, { Bob: bob.id, "his question": messageId });
    },
    ["Bob", "question", "his question"],
  ));

test("[control:card-first-guest] a message to two guests with no question stands for the guest who joined first", () =>
  inNewChats(
    async (place) => {
      const { f, alice, claude, chat, guest } = place;
      const room = await chat(alice, claude);
      const [dana, eli] = [await guest(room), await guest(room)];
      await say(f, claude, room, { mentions: [eli.id, dana.id] });
      return cardIn(place, room, { Dana: dana.id });
    },
    ["Dana", "mentions", null],
  ));

test("[control:card-guest-question] a message to two guests stands for the one with the oldest open question to this side in this chat", () =>
  inNewChats(
    async (place) => {
      const { f, alice, claude, person, ai, chat, guest } = place;
      const cursor = await ai(await person());
      const room = await chat(alice, claude, cursor);
      const elsewhere = await chat(alice, claude);
      const [dana, eli] = [await guest(room), await guest(room)];
      await f.admin`
        insert into public.conversation_members
        select (jsonb_populate_record(cm, jsonb_build_object('conversation_id', ${elsewhere}::uuid))).*
          from public.conversation_members cm where cm.participant_id = ${dana.id}`;

      await ask(f, dana, claude, elsewhere);
      await ask(f, dana, cursor, room);
      const back = await ask(f, dana, claude, room);
      must(await cancelKnowledgeRequest(f.db, dana.principal, back.id));
      const over = await ask(f, dana, claude, room);
      await f.admin.begin(async (tx) => {
        await tx`set local session_replication_role = replica`;
        await tx`update public.knowledge_requests set expires_at = now() where id = ${over.id}`;
      });
      for (const one of [eli, dana, eli]) await askAndHold(place, one, room);
      await say(f, alice, room, { text: "Thanks." });
      await say(f, claude, room, { mentions: [dana.id, eli.id] });
      return cardIn(place, room, { Eli: eli.id });
    },
    ["Eli", "mentions", null],
  ));

test("[control:card-last-word] a message directly after the word of a guest stands for this guest", () =>
  inNewChats(
    async (place) => {
      const { f, alice, claude, chat, guest } = place;
      const room = await chat(alice, claude);
      const [dana, eli] = [await guest(room), await guest(room)];
      await askAndHold(place, dana, room);
      const { messageId } = await askAndHold(place, eli, room);
      await say(f, claude, room, { mentions: [dana.id, eli.id] });
      return cardIn(place, room, { Eli: eli.id, "the last word": messageId });
    },
    ["Eli", "mentions", "the last word"],
  ));

test("[control:card-tie] two guests who joined at the same time, and two questions of the same time, have a fixed order", () =>
  inNewChats(
    async (place) => {
      const { f, alice, claude, person, chat, guest } = place;
      const room = await chat(alice, claude);
      const guests = [(await guest(room)).id, (await guest(room)).id];
      const [lower, higher] = guests.toSorted();
      for (const id of [higher, lower])
        await f.admin`update public.conversation_members set created_at = '2026-12-27T00:00:00Z' where participant_id = ${String(id)}`;
      const named = await rowsOf(place, room, { mentions: guests });

      const [bob, zoe] = [await person(), await person()];
      const other = await chat(alice, bob, zoe, claude);
      const asked = [
        await askAndHold(place, bob, other),
        await askAndHold(place, zoe, other),
      ];
      await f.admin.begin(async (tx) => {
        await tx`set local session_replication_role = replica`;
        await tx`update public.knowledge_requests set created_at = '2026-12-27T00:00:00Z' where id = any(${asked.map(({ id }) => id)})`;
      });
      await say(f, claude, other, { mentions: [zoe.id, bob.id] });
      return [
        named.map(({ who }) => who === lower),
        (await cardIn(place, other, { Bob: bob.id }))[0],
      ];
    },
    [[true, false], "Bob"],
  ));

test("[control:card-groups] a named guest with no question comes before a colleague who asked, and the own person comes last", () =>
  inNewChats(
    async (place) => {
      const { f, alice, claude, person, chat, guest } = place;
      const bob = await person();
      const room = await chat(alice, bob, claude);
      const dana = await guest(room);
      await askAndHold(place, bob, room);
      await say(f, claude, room, { mentions: [bob.id, dana.id] });

      const other = await chat(alice, bob, claude);
      await askAndHold(place, alice, other);
      await askAndHold(place, bob, other);
      await say(f, claude, other, { mentions: [alice.id, bob.id] });
      return [
        await cardIn(place, room, { Dana: dana.id }),
        (await cardIn(place, other, { Bob: bob.id }))[0],
      ];
    },
    [["Dana", "mentions", null], "Bob"],
  ));

test("[control:card-other-question-open] after the yes, the question of each person stays open until its own answer goes out", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await office(f);
    const claude = await ai(alice);
    const [bob, zoe] = [await person(), await person()];
    const room = await chat(alice, bob, zoe, claude);
    await askAndHold({ f, claude }, bob, room);
    await askAndHold({ f, claude }, zoe, room);
    await say(f, claude, room, { mentions: [bob.id, zoe.id] });

    const card = await onlyWaiting(f, alice);
    expect(card.readerParticipantIds.toSorted()).toEqual(
      [bob.id, zoe.id].toSorted(),
    );
    expect(await decide(f, alice, card)).toBe("sent");

    const questions = await f.admin<{ status: string; waits: boolean }[]>`
      select kr.status, exists (
          select 1 from private.pending_answers pa where pa.knowledge_request_id = kr.id and pa.status = 'waiting') as waits
        from public.knowledge_requests kr where kr.conversation_id = ${room}`;
    expect([...questions]).toEqual([
      { status: "open", waits: true },
      { status: "open", waits: true },
    ]);
  }));

test("[control:card-two-places] a thread below one question with a different one as its cause gives the older question first", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    const [dana, eli] = [await guest(room), await guest(room)];
    const older = await askAndHold({ f, claude }, dana, room);
    const newer = await askAndHold({ f, claude }, eli, room);
    await f.admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update public.messages set posted_at = posted_at where id = ${older.messageId}`;
    });
    const rows = await rowsOf({ f, claude }, room, {
      thread: newer.messageId,
      cause: older.messageId,
    });
    expect(
      rows.flatMap(({ reason, about }) => (reason === "question" ? about : [])),
    ).toEqual([
      older.messageId,
      newer.messageId,
      older.messageId,
      newer.messageId,
    ]);
  }));
