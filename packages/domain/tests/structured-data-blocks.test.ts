import { expect, test } from "bun:test";
import { Schema } from "effect";
import {
  LiveBlocksSchema,
  StoredBlocksSchema,
  SendMessageInputSchema,
} from "../src/messaging";
import { toPlainMessagePreview } from "@nech/contracts";

const block = {
  type: "data",
  title: "Invoice 72",
  schema: "invoice.summary",
  data: { due: 120, paid: false, lines: ["Delivery", null] },
};
const valid = Schema.is(LiveBlocksSchema);
test("structured-data-bounds", () => {
  expect(valid([block])).toBe(true);
  expect(valid([{ ...block, extra: true }])).toBe(false);
  expect(
    Schema.is(SendMessageInputSchema)({
      conversationId: crypto.randomUUID(),
      idempotencyKey: "too many",
      blocks: [block, ...Array(63).fill({ type: "text", text: "short" })],
      artefactVersionIds: [crypto.randomUUID()],
    }),
  ).toBe(false);
  expect(valid(Array(8).fill(block))).toBe(true);
  expect(valid(Array(9).fill(block))).toBe(false);
  expect(valid([{ ...block, data: { x: "é".repeat(8188) } }])).toBe(true);
  expect(valid([{ ...block, data: { x: Array(199).fill(1) } }])).toBe(true);
  expect(
    valid([{ ...block, data: { a: { b: { c: { d: { e: { f: 1 } } } } } } }]),
  ).toBe(true);
  for (const data of [
    null,
    1,
    "",
    false,
    [],
    {},
    { x: Array(200).fill(1) },
    { x: "é".repeat(8189) },
    { a: { b: { c: { d: { e: { f: [] } } } } } },
    { bad: [{ constructor: 1 }] },
    JSON.parse('{"__proto__":1}'),
    { prototype: 1 },
    { a: NaN },
    { a: "\u0000" },
  ])
    expect(valid([{ ...block, data }])).toBe(false);
  for (const extra of [
    { title: " " },
    { title: " Untrimmed" },
    { title: "a\nb" },
    { title: "a".repeat(121) },
    { schema: "Invoice" },
    { schema: "a".repeat(65) },
    { extra: true },
  ])
    expect(
      Schema.decodeUnknownOption(LiveBlocksSchema)([{ ...block, ...extra }], {
        onExcessProperty: "error",
      })._tag === "Some",
    ).toBe(false);
  expect(
    Schema.is(StoredBlocksSchema)([
      block,
      { type: "redacted", reason: "correlated_redaction" },
    ]),
  ).toBe(false);
  expect(
    Schema.is(SendMessageInputSchema)({
      conversationId: crypto.randomUUID(),
      idempotencyKey: "files",
      blocks: [],
      artefactVersionIds: [crypto.randomUUID()],
    }),
  ).toBe(true);
});
test("structured-data-preview", () => {
  for (const [blocks, expected] of [
    [[block], "Invoice 72"],
    [[{ type: "data", data: { a: 1 } }], "Structured data"],
    [[block, { type: "text", text: "Ready" }], "Ready"],
  ] as const)
    expect(toPlainMessagePreview({ blocks, maxCodePoints: 160 })).toBe(
      expected,
    );
});
