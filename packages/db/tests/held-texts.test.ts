import { expect, test } from "bun:test";
import {
  listHomeFactsInTx,
  withRlsTransaction,
  type HeldTextRecord,
} from "@nech/db";
import { fixture, must, type Fixture } from "./b17-schema-counts.test";
import {
  SECRET,
  answer,
  ask,
  decide,
  fateOf,
  forget,
  idOf,
  office,
  onlyWaiting,
  say,
  type Somebody,
} from "./pending-messages-fixture";

const homeOf = async (f: Fixture, by: Somebody, includeHeld = true) =>
  must(
    await withRlsTransaction(f.db, by.principal, (tx) =>
      listHomeFactsInTx(tx, by.principal, {
        audience: "mine",
        includeWaiting: true,
        includeHeld,
      }),
    ),
  );

const heldBy = async (f: Fixture, by: Somebody) =>
  (await homeOf(f, by)).held.texts;

const brief = ({ form, title, asker, ai, conversation }: HeldTextRecord) => ({
  form,
  title,
  asker: asker.participantId,
  ai: ai.participantId,
  chat: conversation.conversationId,
});

test("[control:held-text-list] a person sees each held text of their AI in the list of Home, and the entry has no word of the text", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await office(f);
    const bob = await person();
    const claude = await ai(alice);
    const gemini = await ai(bob);
    const room = await chat(alice, bob, claude, gemini);
    const dana = await guest(room);
    const question = await ask(f, bob, claude, room);
    await answer(f, claude, question.id, SECRET);
    const root = await idOf(say(f, dana, room, { text: "Any news?" }));
    expect(
      await fateOf(say(f, claude, room, { thread: root, text: "On Friday." })),
    ).toBe("waits");

    const held = await heldBy(f, alice);
    expect(held.map(brief)).toEqual([
      {
        form: "message",
        title: "Any news?",
        asker: dana.id,
        ai: claude.id,
        chat: room,
      },
      {
        form: "answer",
        title: "When is she away?",
        asker: bob.id,
        ai: claude.id,
        chat: room,
      },
    ]);
    expect(held.map(({ asker }) => asker.kind)).toEqual([
      "external_contact",
      "human",
    ]);
    expect(held.map(({ originMessageId }) => originMessageId)).toEqual([
      root,
      question.originMessageId,
    ]);
    for (const word of [SECRET, "On Friday."])
      expect(JSON.stringify(held)).not.toContain(word);
    for (const other of [bob, dana, claude, gemini])
      expect(await heldBy(f, other)).toEqual([]);
    expect((await homeOf(f, alice, false)).held.texts).toEqual([]);
  }));

test("[control:held-text-origin] a held message names the first message of the thread that a person can open", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    const dana = await guest(room);
    const root = await idOf(say(f, dana, room, { text: "Any news?" }));
    const below = await idOf(
      say(f, dana, room, { text: "Hello?", thread: root }),
    );
    for (const place of [{ thread: root }, { cause: below }]) {
      await forget(f);
      expect(await fateOf(say(f, claude, room, place))).toBe("waits");
      expect(await heldBy(f, alice)).toMatchObject([
        { title: "Hello?", originMessageId: root },
      ]);
    }
  }));

test("[control:held-text-question-words] a message after a question shows the question as its asker wrote it, in both lists", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    const dana = await guest(room);
    const question = await ask(f, dana, claude, room);
    await answer(f, claude, question.id, null);
    const thread = question.originMessageId;
    if (thread === null) throw new Error("expected the message of a question");
    expect(await fateOf(say(f, claude, room, { thread }))).toBe("waits");
    expect((await heldBy(f, alice)).map(({ title }) => title)).toEqual([
      "When is she away?",
    ]);
    expect((await onlyWaiting(f, alice)).askerText).toBe("When is she away?");
  }));

test("[control:held-text-away] the person sees a held text also when they are not in the chat", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await office(f);
    const bob = await person();
    const claude = await ai(bob);
    const room = await chat(alice, claude);
    const dana = await guest(room);
    expect(await fateOf(say(f, claude, room, { mentions: [dana.id] }))).toBe(
      "waits",
    );
    expect((await heldBy(f, bob)).map(brief)).toEqual([
      {
        form: "message",
        title: null,
        asker: dana.id,
        ai: claude.id,
        chat: room,
      },
    ]);
    expect((await heldBy(f, bob))[0]?.conversation).toMatchObject({
      kind: "private_channel",
      channelName: "Room",
      archived: false,
    });
    expect(await heldBy(f, alice)).toEqual([]);
  }));

test("[control:held-text-live] the person who decides gets a live event for a held answer, also outside its chat", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await office(f);
    const bob = await person();
    const claude = await ai(bob);
    const room = await chat(alice, claude);
    const heard: unknown[] = [];
    const { unlisten } = await f.admin.listen("nech_realtime", (payload) =>
      heard.push(JSON.parse(payload)),
    );
    const question = await ask(f, alice, claude, room);
    await answer(f, claude, question.id, SECRET);
    await f.admin.notify(
      "nech_realtime",
      JSON.stringify({ t: "end", w: f.ws }),
    );
    while (!JSON.stringify(heard).includes(`"end","w":"${f.ws}"`))
      await new Promise((done) => setTimeout(done, 5));
    await unlisten();
    expect(
      heard.filter((event) =>
        JSON.stringify(event).includes("pending_message.updated"),
      ),
    ).toContainEqual({ t: "pending_message.updated", w: f.ws, p: bob.id });
  }));

test("[control:held-text-asker-left] Home still opens with the entry after the guest, the person and the AI that asked left the Workspace, and a message then names the chat", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await office(f);
    const bob = await person();
    const claude = await ai(alice);
    const gemini = await ai(bob);
    const room = await chat(alice, bob, claude, gemini);
    const dana = await guest(room);
    expect(await fateOf(say(f, claude, room, { mentions: [dana.id] }))).toBe(
      "waits",
    );
    for (const asker of [bob, gemini]) {
      const question = await ask(f, asker, claude, room);
      await answer(f, claude, question.id, SECRET);
    }
    const askers = [gemini.id, bob.id, dana.id];
    const before = await heldBy(f, alice);
    expect(before.map(({ asker }) => asker.participantId)).toEqual(askers);

    await f.admin`update public.conversation_members set revoked_at = now() where participant_id in ${f.admin(askers)}`;
    await f.admin`update public.participants set revoked_at = now() where id in ${f.admin(askers)}`;
    const after = await heldBy(f, alice);
    expect(after.map(({ asker }) => asker.participantId)).toEqual([
      gemini.id,
      bob.id,
      claude.id,
    ]);
    expect(after.map(({ heldTextId }) => heldTextId)).toEqual(
      before.map(({ heldTextId }) => heldTextId),
    );
  }));

test("[control:held-text-gone] a held text leaves the list after the decision, after its time and when its question ends", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await office(f);
    const bob = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, claude);
    const dana = await guest(room);
    const wait = async () => {
      await forget(f);
      expect(await fateOf(say(f, claude, room, { mentions: [dana.id] }))).toBe(
        "waits",
      );
      expect(await heldBy(f, alice)).toHaveLength(1);
    };

    await wait();
    expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
    expect(await heldBy(f, alice)).toEqual([]);

    await wait();
    await f.admin`update private.pending_answers set expires_at = now() where workspace_id = ${f.ws} and status = 'waiting'`;
    expect(await heldBy(f, alice)).toEqual([]);

    await forget(f);
    const question = await ask(f, bob, claude, room);
    await answer(f, claude, question.id, SECRET);
    expect(await heldBy(f, alice)).toHaveLength(1);
    await f.admin.begin(async (tx) => {
      await tx`set local session_replication_role = 'replica'`;
      await tx`update public.knowledge_requests set created_at = created_at - interval '2 hours', expires_at = now() where id = ${question.id}`;
    });
    expect(await heldBy(f, alice)).toEqual([]);
  }));
