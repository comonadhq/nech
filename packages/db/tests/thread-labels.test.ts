import { expect, test } from "bun:test";
import {
  changeThreadLabelInTx,
  deleteMessageInTx,
  withRlsTransaction,
} from "@nech/db";
import { fixture, must } from "./b17-schema-counts.test";
import { office, say, idOf, type Somebody } from "./pending-messages-fixture";

test("[control:label-access] an AI and a member can change a label until they leave or the root disappears", () =>
  fixture(async (f) => {
    const { alice, ai, person, chat, leave } = await office(f);
    const writer = await ai(alice);
    const bob = await person();
    const room = await chat(alice, writer, bob);
    const messageId = await idOf(
      say(f, alice, room, { text: "The rooms are booked." }),
    );
    const label = (by: Somebody, value: string) =>
      withRlsTransaction(f.db, by.principal, (tx) =>
        changeThreadLabelInTx(tx, by.principal, {
          action: "set",
          key: "invoice",
          value,
          ifUnset: false,
          messageId,
        }),
      );
    expect(must(await label(writer, "pending")).changed).toBe(true);
    expect(must(await label(bob, "paid")).labels).toEqual([
      { key: "invoice", value: "paid" },
    ]);
    await leave(bob);
    expect(await label(bob, "pending")).toMatchObject({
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
    expect(await label(writer, "pending")).toMatchObject({
      ok: false,
      error: { _tag: "Forbidden" },
    });
    expect(
      await f.tenant(
        (tx) =>
          tx`select label_value from public.thread_labels where thread_root_message_id=${messageId}`,
      ),
    ).toHaveLength(0);
  }));
