import { describe, expect, test } from "bun:test";
import type { GetChannelInstructionsResponseDto } from "@nech/contracts";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  ChannelInstructionsPanel,
  type InstructionsDraft,
} from "../src/components/conversations/channel-instructions-panel";
import { createAppQueryClient } from "../src/components/providers";
import { createItemMemory } from "../src/lib/item-memory";
import { makeEvent, startSmallDom, type DomNode } from "./support/small-dom";
import { act } from "./support/watched-step";

const openRoot = startSmallDom();

const OFFICE = "office";
const FIELD = "Instruction body";

const instructionsOf = (
  ...bodies: readonly string[]
): GetChannelInstructionsResponseDto => {
  const versions = bodies.map((body, index) => ({
    id: `v${index + 1}`,
    conversationId: OFFICE,
    version: index + 1,
    body,
    authorParticipantId: "alice",
    authorDisplayName: "Alice",
    createdAt: "2026-12-26T09:00:00.000Z",
  }));
  return {
    conversationId: OFFICE,
    latest: versions.at(-1) ?? null,
    versions: versions.toReversed(),
  };
};

const formOf = (node: DomNode | null): DomNode => {
  if (node === null) throw new Error("No form");
  return node.tagName === "FORM" ? node : formOf(node.parentNode);
};

async function publish(first: GetChannelInstructionsResponseDto, text: string) {
  const answer = Promise.withResolvers<Response>();
  globalThis.fetch = Object.assign(async () => answer.promise, {
    preconnect: globalThis.fetch.preconnect,
  });
  const memory = createItemMemory<InstructionsDraft | null>();
  const client = createAppQueryClient();
  const draw = (instructions: GetChannelInstructionsResponseDto) => (
    <QueryClientProvider client={client}>
      <ChannelInstructionsPanel
        workspaceSlug="northwind"
        conversationId={OFFICE}
        instructions={instructions}
        canPublish
        isArchived={false}
        memory={memory}
        onPublished={async () => undefined}
      />
    </QueryClientProvider>
  );
  const app = await openRoot(draw(first), () => false);
  if (app.get(FIELD).value !== text) await app.type(FIELD, text);
  await act(async () => {
    formOf(app.get(FIELD)).dispatchEvent(makeEvent("submit"));
  });
  await app.settle();
  expect(app.text()).toContain("Publishing...");
  return {
    app,
    memory,
    showVersions: (...bodies: readonly string[]) =>
      app.show(draw(instructionsOf(...bodies))),
    loseAnswer: async () => {
      answer.reject(new TypeError("network"));
      await app.settle();
      await app.settle();
    },
  };
}

const RULE = "Ask Bob before you order.";
const UNKNOWN = "Nech does not know if your text is published.";

describe("[control:publish-shown-version] a publish whose answer got lost", () => {
  test("says nothing when the page shows the new version with this text already", async () => {
    const { app, memory, showVersions, loseAnswer } = await publish(
      instructionsOf(),
      RULE,
    );
    await showVersions(RULE);
    await loseAnswer();
    expect(app.text()).not.toContain("Publish failed");
    expect(app.isOff("Publish v2")).toBe(false);
    expect(memory.entries()).toEqual([]);
  });

  test("says so and keeps the text when no new version shows", async () => {
    const { app, loseAnswer } = await publish(instructionsOf(), RULE);
    await loseAnswer();
    expect(app.text()).toContain("Publish failed");
    expect(app.text()).toContain(UNKNOWN);
    expect(app.get(FIELD).value).toBe(RULE);
  });

  test("says so also when the person publishes the same text once more", async () => {
    const { app, loseAnswer } = await publish(instructionsOf(RULE), RULE);
    await loseAnswer();
    expect(app.text()).toContain("Publish failed");
    expect(app.text()).toContain(UNKNOWN);
  });
});
