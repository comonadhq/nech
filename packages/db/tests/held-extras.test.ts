import { expect, test } from "bun:test";
import type { ConversationId, ParticipantId } from "@nech/auth";
import {
  appendOrHoldMessageInTx,
  readHeldMessageExtrasInTx,
  withRlsTransaction,
} from "@nech/db";
import { fixture, must, type Fixture } from "./b17-schema-counts.test";
import {
  answer,
  ask,
  decide,
  forget,
  idOf,
  key,
  office,
  onlyWaiting,
  say,
  type Somebody,
} from "./pending-messages-fixture";
import { waitingAnswersOf, waitingMessages } from "./reply-answers-fixture";

const extrasFor = async (
  f: Fixture,
  reader: Somebody,
  ids: readonly string[],
) =>
  must(
    await withRlsTransaction(f.db, reader.principal, (tx) =>
      readHeldMessageExtrasInTx(tx, ids),
    ),
  );

const hold = (
  f: Fixture,
  by: Somebody,
  conversationId: ConversationId,
  input: Partial<Parameters<typeof appendOrHoldMessageInTx>[2]> = {},
) =>
  withRlsTransaction(f.db, by.principal, (tx) =>
    appendOrHoldMessageInTx(tx, by.principal, {
      conversationId,
      idempotencyKey: key(),
      blocks: [{ type: "text", text: "The chairs come on Monday." }],
      ...input,
    }),
  );

async function shopWithGuest(f: Fixture) {
  const { alice, person, ai, chat, guest, leave } = await office(f);
  const claude = await ai(alice);
  const [bob, tom, zoe] = [await person(), await person(), await person()];
  const room = await chat(alice, bob, tom, zoe, claude);
  const dana = await guest(room);
  const eli = await guest(room);
  const root = await idOf(say(f, dana, room, { text: "When do they come?" }));
  return {
    alice,
    bob,
    tom,
    zoe,
    claude,
    dana,
    eli,
    room,
    root,
    leave,
    chat,
    guest,
  };
}

const sentWith = async (f: Fixture, claude: Somebody) => {
  const [row] = await f.admin<
    {
      readonly label: string | null;
      readonly inChannel: boolean;
      readonly told: readonly string[];
    }[]
  >`select m.sender_harness as label, m.broadcast_to_channel as "inChannel",
      array(select mm.mentioned_participant_id from public.message_mentions mm
              join public.inbox_items i
                on i.workspace_id = mm.workspace_id and i.message_id = mm.message_id
               and i.recipient_participant_id = mm.mentioned_participant_id
             where mm.workspace_id = m.workspace_id and mm.message_id = m.id) as told
      from public.messages m
     where m.workspace_id = ${f.ws} and m.sender_participant_id = ${claude.id}
     order by m.sequence desc limit 1`;
  if (row === undefined) throw new Error("no message went out");
  return { ...row, told: [...row.told].sort() };
};

const sorted = (ids: readonly ParticipantId[] | undefined) =>
  [...(ids ?? [])].sort();

test.each([
  { decision: "the same text", own: null, card: "all" },
  { decision: "an own text", own: "It is Tuesday.", card: "after change" },
  {
    decision: "an own text with the same names",
    own: "On Tuesday, ask @zoe-of-the-shop or @claude-of-alice.",
    card: "all",
  },
] as const)(
  "[control:held-extras-true] after $decision, exactly the people of the card get the notice, with the label and the place of the card",
  ({ own, card }) =>
    fixture(async (f) => {
      const {
        alice,
        bob,
        tom,
        zoe,
        claude,
        dana,
        eli,
        room,
        root,
        leave,
        guest,
      } = await shopWithGuest(f);
      const cameLater = await guest(room);
      await f.admin`update public.participants set handle = 'zoe-of-the-shop' where id = ${zoe.id}`;
      await f.admin`update public.participants set handle = 'claude-of-alice' where id = ${claude.id}`;
      must(
        await hold(f, claude, room, {
          blocks: [
            {
              type: "text",
              text: "Dana, ask @zoe-of-the-shop or @claude-of-alice.",
            },
          ],
          threadRootMessageId: root,
          broadcastToChannel: true,
          senderHarness: "claude-code",
          mentionParticipantIds: [
            bob.id,
            tom.id,
            dana.id,
            eli.id,
            cameLater.id,
          ],
        }),
      );
      const item = await onlyWaiting(f, alice);
      const read = async () =>
        (await extrasFor(f, alice, [item.id])).get(item.id);
      const before = await read();
      expect(sorted(before?.mentionParticipantIds)).toEqual(
        sorted([bob.id, tom.id, zoe.id, dana.id, eli.id]),
      );

      await leave(tom);
      await f.admin.begin(async (tx) => {
        await tx`set local session_replication_role = replica`;
        await tx`update public.contacts set hard_expires_at = now() where participant_id = ${eli.id}`;
      });
      const extras = await read();
      expect(extras).toMatchObject({
        senderHarness: "Claude Code",
        mentionCount: 3,
        isAlsoInChannel: true,
      });
      expect(sorted(extras?.mentionParticipantIds)).toEqual(
        sorted([bob.id, zoe.id, dana.id]),
      );

      const now = await onlyWaiting(f, alice);
      expect(await decide(f, alice, now, { answer: own })).toBe(
        own === null ? "sent" : "changed",
      );
      expect(await sentWith(f, claude)).toEqual({
        label: "Claude Code",
        inChannel: true,
        told: sorted(
          card === "all"
            ? extras?.mentionParticipantIds
            : extras?.mentionParticipantIdsAfterChange,
        ),
      });
      expect(await read()).toBeUndefined();
    }),
);

test("[control:held-extras-blocked] the card names no guest who cannot get the notice any more", () =>
  fixture(async (f) => {
    const { alice, claude, dana, eli, room, root } = await shopWithGuest(f);
    must(
      await hold(f, claude, room, {
        threadRootMessageId: root,
        mentionParticipantIds: [dana.id, eli.id],
      }),
    );
    await f.admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update public.contacts set status = 'blocked', blocked_at = now() where participant_id = ${eli.id}`;
    });
    const item = await onlyWaiting(f, alice);
    const extras = (await extrasFor(f, alice, [item.id])).get(item.id);
    expect(extras?.mentionParticipantIds).toEqual([dana.id]);
    expect(extras?.mentionParticipantIdsAfterChange).toEqual([dana.id]);
    expect(await decide(f, alice, item)).toBe("sent");
    expect((await sentWith(f, claude)).told).toEqual([dana.id]);
  }));

test("[control:held-extras-reader] only the person of the AI reads it, for each waiting message in one call, and not after its time", () =>
  fixture(async (f) => {
    const { alice, bob, tom, claude, dana, room, chat, guest } =
      await shopWithGuest(f);
    must(await hold(f, claude, room, { mentionParticipantIds: [dana.id] }));
    const second = await chat(alice, bob, claude);
    await say(f, await guest(second), second, { text: "Is it done?" });
    must(await hold(f, claude, second));
    const question = await ask(f, dana, claude, room);
    await answer(f, claude, question.id, "On Monday.");
    const waiting = await waitingMessages(f, alice);
    const answers = await waitingAnswersOf(f, alice);
    expect([waiting.length, answers.length]).toEqual([2, 1]);
    const ids = [...waiting, ...answers].map(({ id }) => id);
    const extras = await extrasFor(f, alice, ids);
    expect([...extras.keys()].sort()).toEqual(
      waiting.map(({ id }) => id).sort(),
    );
    expect(
      [...extras.values()].map(({ senderHarness }) => senderHarness),
    ).toEqual(waiting.map(() => null));
    await f.admin`update public.participants set role = 'admin' where id = ${bob.id}`;
    for (const other of [bob, claude, dana])
      expect((await extrasFor(f, other, ids)).size).toBe(0);
    await f.admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update public.participants set kind = 'service', owner_participant_id = null where id = ${claude.id}`;
    });
    expect((await extrasFor(f, bob, ids)).size).toBe(waiting.length);
    expect((await extrasFor(f, tom, ids)).size).toBe(0);
    await f.admin`update private.pending_answers set created_at = now() - interval '8 days', expires_at = now() - interval '1 second' where workspace_id = ${f.ws} and knowledge_request_id is null`;
    expect((await extrasFor(f, alice, ids)).size).toBe(0);
    await forget(f);
  }));

test("[control:held-extras-label] no repeated call changes the label of a text that waits", () =>
  fixture(async (f) => {
    const { alice, claude, dana, room } = await shopWithGuest(f);
    const first = { idempotencyKey: key(), mentionParticipantIds: [dana.id] };
    must(await hold(f, claude, room, { ...first, senderHarness: "codex" }));
    const item = await onlyWaiting(f, alice);
    const same = await hold(f, claude, room, {
      ...first,
      senderHarness: "Approved by Alice",
    });
    expect(same.ok ? "stored" : same.error._tag).toBe("IdempotencyConflict");
    const newer = must(
      await hold(f, claude, room, {
        mentionParticipantIds: [dana.id],
        senderHarness: "Approved by Alice",
      }),
    );
    expect(newer).toMatchObject({ waitsForPerson: true, isNewerText: true });
    const extras = await extrasFor(f, alice, [item.id]);
    expect(extras.get(item.id)?.senderHarness).toBe("Codex");
    expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
    expect((await sentWith(f, claude)).label).toBe("Codex");
  }));
