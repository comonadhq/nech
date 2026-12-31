import { sql } from "drizzle-orm";
import { expect, test } from "bun:test";
import {
  withRlsTransaction,
  scheduleMessageInTx,
  appendOrHoldMessageInTx,
  redactCorrelatedMessageInTx,
} from "@nech/db";
import { fixture, must } from "./b17-schema-counts.test";
import {
  office,
  key,
  decide,
  onlyWaiting,
  idOf,
  say,
} from "./pending-messages-fixture";
const card = {
  type: "data" as const,
  title: "Desk",
  data: { amount: 20, paid: true },
};
test("[control:structured-data-sql] the same limits at the database", () =>
  fixture(async (f) => {
    const [preview] = await f.admin`
      select util.extract_message_blocks_text(${JSON.stringify([card])}::text::jsonb) as title,
        util.extract_message_blocks_text('[{"type":"data","data":{"amount":42}}]'::jsonb) as fallback`;
    expect(preview).toMatchObject({
      title: "Desk",
      fallback: "Structured data",
    });
    const valid = async (blocks: unknown[]) => {
      const [row] =
        await f.admin`select util.are_valid_client_text_blocks(${JSON.stringify(blocks)}::text::jsonb) as client,util.are_valid_live_message_blocks(${JSON.stringify(blocks)}::text::jsonb) as live`;
      return [row?.client, row?.live];
    };
    for (const blocks of [
      [card],
      Array(8).fill(card),
      [{ ...card, data: { x: "é".repeat(8188) } }],
      [{ ...card, data: { x: Array(199).fill(0) } }],
      [{ ...card, data: { a: { b: { c: { d: { e: { f: true } } } } } } }],
    ])
      expect(await valid(blocks)).toEqual([true, true]);
    for (const blocks of [
      Array(9).fill(card),
      [card, { type: "redacted" }],
      [{ ...card, title: "a\nb" }],
      [{ ...card, title: "a\u0600b" }],
      [{ ...card, other: 1 }],
      [{ ...card, schema: "BAD" }],
      ...[
        null,
        [],
        {},
        12,
        { x: "é".repeat(8189) },
        { x: Array(200).fill(1) },
        { a: { b: { c: { d: { e: { f: {} } } } } } },
        { x: [{ constructor: "no" }] },
        JSON.parse('{"__proto__":1}'),
      ].map((data) => [{ ...card, data }]),
    ])
      expect(await valid(blocks)).toEqual([false, false]);
  }));
for (const scheduled of [true, false])
  test(
    "[control:structured-data-held] review a " +
      (scheduled ? "scheduled" : "direct") +
      " card before it goes to a guest",
    () =>
      fixture(async (f) => {
        const { alice, ai, chat, guest } = await office(f);
        const agent = await ai(alice),
          room = await chat(alice, agent),
          visitor = await guest(room);
        const root = await idOf(say(f, visitor, room));
        const input = {
          conversationId: room,
          threadRootMessageId: root,
          idempotencyKey: key(),
          blocks: scheduled
            ? [card]
            : [{ type: "text" as const, text: "Delivery included" }, card],
        };
        if (scheduled) {
          const receipt = must(
            await withRlsTransaction(f.db, agent.principal, (tx) =>
              scheduleMessageInTx(tx, {
                ...input,
                _tag: "SendMessage",
                receivedAt: new Date().toISOString(),
                sendAt: new Date(Date.now() + 3600000).toISOString(),
              }),
            ),
          );
          await f.admin`update public.scheduled_messages set send_at=now() where id=${receipt.scheduledMessageId}`;
          await f.worker(
            "",
            (tx) =>
              tx`select * from private.process_scheduled_message_in_tx(${receipt.scheduledMessageId})`,
          );
        } else {
          const receipt = must(
            await withRlsTransaction(f.db, agent.principal, (tx) =>
              appendOrHoldMessageInTx(tx, agent.principal, input),
            ),
          );
          expect(receipt.waitsForPerson).toBe(true);
        }
        const held = await onlyWaiting(f, alice);
        expect(held.dataBlocks).toEqual([card]);
        const replies = () =>
          f.admin`select blocks from public.messages where thread_root_message_id=${root}`;
        expect(await replies()).toHaveLength(0);
        const legacy = must(
          await withRlsTransaction(f.db, alice.principal, async (tx) => {
            const [row] = await tx.execute(
              sql`select seen_key from private.list_pending_messages_in_tx(50) where pending_answer_id = ${held.id}`,
            );
            if (typeof row?.seen_key !== "string")
              throw new Error("expected a pending message");
            return { ok: true as const, value: row.seen_key };
          }),
        );
        expect(await decide(f, alice, held, { seenKey: legacy })).toBe(
          "Conflict",
        );
        expect(await replies()).toHaveLength(0);
        expect(await decide(f, alice, held)).toBe("sent");
        expect(Array.from(await replies())).toEqual([{ blocks: input.blocks }]);
        expect(
          Array.from(
            await f.admin`select message_blocks from private.pending_answers where id=${held.id}`,
          ),
        ).toEqual([{ message_blocks: null }]);
        if (scheduled) {
          const [sent] =
            await f.admin`select message_id from private.pending_answers where id=${held.id}`;
          if (typeof sent?.message_id !== "string")
            throw new Error("expected a sent message");
          const messageId = sent.message_id;
          const removed = must(
            await withRlsTransaction(f.db, alice.principal, (tx) =>
              redactCorrelatedMessageInTx(tx, {
                messageId,
                reasonCode: "personal_data",
              }),
            ),
          );
          expect(removed.outcome).toBe("redacted");
          const deletion = await f.tenant(
            (tx) =>
              tx`select outcome from private.delete_message_in_tx(${room}, ${messageId})`,
          );
          expect(Array.from(deletion)).toEqual([
            { outcome: "message_immutable" },
          ]);
          const [copy] =
            await f.admin`select blocks from public.scheduled_messages where held_pending_answer_id=${held.id}`;
          expect(copy?.blocks).toEqual([{ type: "text", text: "[redacted]" }]);
        }
      }),
  );
