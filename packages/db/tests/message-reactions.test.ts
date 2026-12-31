import { expect, test } from "bun:test";
import {
  changeMessageReactionInTx,
  deleteMessageInTx,
  withRlsTransaction,
} from "@nech/db";
import { fixture, must } from "./b17-schema-counts.test";
import { office, say, idOf, type Somebody } from "./pending-messages-fixture";

test("[control:reaction-access] an AI and a member share a count until access ends or the message is deleted", () =>
  fixture(async (f) => {
    const { alice, ai, person, chat, leave } = await office(f);
    const writer = await ai(alice);
    const bob = await person();
    const room = await chat(alice, writer, bob);
    const messageId = await idOf(
      say(f, alice, room, { text: "The rooms are booked." }),
    );
    const react = (by: Somebody, action: "add" | "remove" = "add") =>
      withRlsTransaction(f.db, by.principal, (tx) =>
        changeMessageReactionInTx(tx, by.principal, {
          action,
          messageId,
          reaction: "👍",
        }),
      );
    expect(must(await react(writer)).changed).toBe(true);
    expect(must(await react(bob)).reactions).toEqual([
      { reaction: "👍", count: 2, reactedByMe: true },
    ]);
    expect(must(await react(alice, "remove")).reactions).toEqual([
      { reaction: "👍", count: 2, reactedByMe: false },
    ]);
    await leave(bob);
    expect(await react(bob, "remove")).toMatchObject({
      ok: false,
      error: { _tag: "Forbidden" },
    });
    must(
      await withRlsTransaction(f.db, alice.principal, (tx) =>
        deleteMessageInTx(tx, alice.principal, {
          conversationId: room,
          messageId,
        }),
      ),
    );
    expect(await react(writer)).toMatchObject({
      ok: false,
      error: { _tag: "Forbidden" },
    });
    expect(
      await f.tenant(
        (tx) =>
          tx`select reaction from public.message_reactions where message_id=${messageId}`,
      ),
    ).toHaveLength(0);
  }));
