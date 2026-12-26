import { randomUUID } from "node:crypto";
import { expect, test } from "bun:test";
import { listPendingMessagesInTx, withRlsTransaction } from "@nech/db";
import { fixture, must } from "./b17-schema-counts.test";
import {
  addVersion,
  blocksOf,
  isOpen,
  preview,
  removeMessage,
  send,
  sent,
  storeFile,
} from "./message-files-fixture";
import { decide, edit, office, onlyWaiting } from "./pending-messages-fixture";

test("[control:message-files-only] a message needs a text or a file, and an edit can add the text", () =>
  fixture(async (f) => {
    const { alice, person, chat } = await office(f);
    const bob = await person();
    const room = await chat(alice, bob);
    const photo = await storeFile(f, bob, room);
    for (const files of [null, []])
      expect((await send(f, bob, room, { files })).outcome).toBe(
        "invalid_blocks",
      );
    const only = await sent(f, bob, room, { files: [photo] });
    expect(await blocksOf(f, only)).toEqual(["artefact_ref"]);
    expect(await edit(f, bob, room, only, { text: "The sign" })).toBe("edited");
    expect(await blocksOf(f, only)).toEqual(["text", "artefact_ref"]);
    const [revision] = await f.admin`
      select jsonb_array_length(previous_blocks) as blocks from public.message_revisions where message_id = ${only}`;
    expect(revision).toEqual({ blocks: 1 });
  }));

test("[control:message-files-held] a file with no text waits for the person of the AI, goes out as it is, and stays refused", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    const dana = await guest(room);
    const asked = await storeFile(f, dana, room, "sketch.png");
    await sent(f, dana, room, { files: [asked] });
    const offer = await storeFile(f, claude, room, "offer.png");
    const reply = (file: typeof offer) =>
      send(f, claude, room, { files: [file], mentions: [dana.id] });

    expect((await reply(offer)).outcome).toBe("waits_for_person");
    const item = await onlyWaiting(f, alice);
    expect([item.answer, item.askerText]).toEqual(["", "sketch.png"]);
    expect(await decide(f, alice, item, { decision: "refuse" })).toBe(
      "refused",
    );
    expect((await reply(offer)).outcome).toBe("message_was_refused");

    const other = await storeFile(f, claude, room, "other.png");
    expect((await reply(other)).outcome).toBe("waits_for_person");
    expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
    const [out] = await f.admin<{ kinds: string[] }[]>`
      select array(select b.value ->> 'type' from jsonb_array_elements(m.blocks) b) as kinds
        from public.messages m where m.sender_participant_id = ${claude.id} and m.conversation_id = ${room}`;
    expect(out?.kinds).toEqual(["artefact_ref"]);
    expect(
      must(
        await withRlsTransaction(f.db, alice.principal, (tx) =>
          listPendingMessagesInTx(tx, 50),
        ),
      ),
    ).toEqual([]);
  }));

test("[control:message-file-goes] the file goes with the message of the person who uploaded it, and only when nothing else uses it", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await office(f);
    const bob = await person();
    const claude = await ai(bob);
    const room = await chat(alice, bob, claude);
    const own = await storeFile(f, bob, room);
    const message = await sent(f, bob, room, { files: [own], text: "Look" });
    expect(await preview(f, bob, room, message)).toEqual([null]);
    expect(await removeMessage(f, bob, room, message)).toEqual({
      outcome: "ok",
      already_deleted: false,
      files: [
        { artefactId: own.artefact, filename: "photo.png", staysBecause: null },
      ],
    });
    expect(await isOpen(f, own)).toBe(false);
    expect(await removeMessage(f, bob, room, message)).toEqual({
      outcome: "ok",
      already_deleted: true,
      files: [],
    });

    const fateOf = async (
      file: typeof own,
      by: typeof bob = bob,
      sender: typeof bob = by,
      deleteFiles = true,
    ) => {
      const id = await sent(f, sender, room, { files: [file] });
      const [said] = await preview(f, by, room, id);
      const { files } = await removeMessage(f, by, room, id, deleteFiles);
      expect(await isOpen(f, file)).toBe(true);
      const [first] = Array.isArray(files) ? files : [];
      return [said, first?.staysBecause];
    };

    expect(
      await fateOf(await storeFile(f, bob, room), bob, bob, false),
    ).toEqual([null, "kept"]);
    expect(await fateOf(await storeFile(f, alice, room), bob)).toEqual([
      "other_person",
      "other_person",
    ]);
    expect(await fateOf(await storeFile(f, bob, room), alice, bob)).toEqual([
      "other_person",
      "other_person",
    ]);
    const shared = await storeFile(f, bob, room);
    await addVersion(f, alice, room, shared.artefact, 2, "photo-2.png");
    expect(await fateOf(shared)).toEqual(["other_person", "other_person"]);
    expect(await fateOf(await storeFile(f, claude, room), claude)).toEqual([
      null,
      "no_right",
    ]);
    const twice = await storeFile(f, bob, room);
    await sent(f, alice, room, { files: [twice] });
    expect(await fateOf(twice)).toEqual(["message", "message"]);

    const dana = await guest(room);
    void dana;
    void randomUUID;
  }));
