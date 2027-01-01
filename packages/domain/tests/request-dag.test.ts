import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { Effect, Exit } from "effect";
import {
  parseCreateRequestBatchCommand,
  parseCreateRequestCommand,
} from "../src";

const conversationId = randomUUID();
const idempotencyKey = randomUUID();
const item = (stepKey: string, ...dependsOnStepKeys: string[]) => ({
  title: stepKey,
  body: "Check dates",
  claimable: true,
  stepKey,
  dependsOnStepKeys,
});

test("a plan accepts forward references and remembers the original order", () => {
  const plan = Effect.runSync(
    parseCreateRequestBatchCommand({
      conversationId,
      idempotencyKey,
      items: [item("send", "train", "hotel"), item("hotel"), item("train")],
    }),
  );
  expect(plan.map((step) => step.position)).toEqual([1, 2, 0]);
});
test("steps reject duplicate names and edges, missing steps, cycles and too many dependencies", () => {
  for (const items of [
    [],
    [item("a"), item("a")],
    [item("a", "x")],
    [item("a", "a")],
    [item("a", "b"), item("b", "c"), item("c", "a")],
    [item("a"), item("b", "a", "a")],
    [
      item("a"),
      {
        ...item("b", "a"),
        dependsOnRequestIds: Array.from({ length: 20 }, () => randomUUID()),
      },
    ],
  ])
    expect(
      Exit.isFailure(
        Effect.runSyncExit(
          parseCreateRequestBatchCommand({
            conversationId,
            idempotencyKey,
            items,
          }),
        ),
      ),
    ).toBe(true);
});
test("one request rejects a repeated prerequisite", () => {
  const id = randomUUID();
  expect(
    Exit.isFailure(
      Effect.runSyncExit(
        parseCreateRequestCommand({
          ...item("a"),
          conversationId,
          idempotencyKey,
          dependsOnRequestIds: [id, id],
        }),
      ),
    ),
  ).toBe(true);
});
