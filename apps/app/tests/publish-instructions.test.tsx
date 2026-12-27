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

async function submit(first: GetChannelInstructionsResponseDto, text: string) {
  const answer = Promise.withResolvers<Response>();
  let calls = 0;
  globalThis.fetch = Object.assign(
    async () => {
      calls += 1;
      return answer.promise;
    },
    { preconnect: globalThis.fetch.preconnect },
  );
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
  return {
    app,
    memory,
    sent: () => calls,
    showVersions: (...bodies: readonly string[]) =>
      app.show(draw(instructionsOf(...bodies))),
    end: async (result: Response | Error) => {
      if (result instanceof Error) answer.reject(result);
      else answer.resolve(result);
      await app.settle();
      await app.settle();
    },
  };
}

async function publish(first: GetChannelInstructionsResponseDto, text: string) {
  const run = await submit(first, text);
  expect(run.app.text()).toContain("Publishing...");
  return run;
}

const RULE = "Ask Bob before you order.";
const UNKNOWN =
  "Nech does not know if your text is publishedCheck your connection and try again.";
const lost = () => new TypeError("network");

describe("[control:publish-shown-version] a publish whose answer got lost", () => {
  test("says nothing when the page shows the new version with this text already", async () => {
    const { app, memory, showVersions, end } = await publish(
      instructionsOf(),
      RULE,
    );
    await showVersions(RULE);
    await end(lost());
    expect(app.text()).not.toContain("Nech does not know");
    expect(memory.entries()).toEqual([]);
  });

  test("says nothing when somebody published the next version after it", async () => {
    const { app, memory, showVersions, end } = await publish(
      instructionsOf(),
      RULE,
    );
    await end(lost());
    expect(app.text()).toContain(UNKNOWN);
    await showVersions(RULE, "Never order on Sunday.");
    expect(app.text()).not.toContain("Nech does not know");
    expect(memory.entries()).toEqual([]);
  });

  test("says nothing after one more letter, and the letter stays", async () => {
    const { app, memory, showVersions, end } = await publish(
      instructionsOf(),
      RULE,
    );
    await end(lost());
    await app.type(FIELD, `${RULE}!`);
    expect(app.text()).toContain(UNKNOWN);
    await showVersions(RULE);
    expect(app.text()).not.toContain("Nech does not know");
    expect(app.text()).not.toContain("A newer version came");
    expect(app.get(FIELD).value).toBe(`${RULE}!`);
    expect(app.isOff("Publish v2")).toBe(false);
    expect(memory.entries()).toEqual([
      [OFFICE, { body: `${RULE}!`, version: 1, save: { kind: "none" } }],
    ]);
    await showVersions(RULE, "Never order on Sunday.");
    expect(app.text()).toContain("A newer version came");
  });

  test.each([
    ["no answer came", lost()],
    [
      "the server failed",
      Response.json(
        { error: { code: "INTERNAL_ERROR", message: "down" } },
        { status: 503 },
      ),
    ],
  ])("says that Nech does not know when %s", async (_name, answer) => {
    const { app, end } = await publish(instructionsOf(), RULE);
    await end(answer);
    expect(app.text()).toContain(UNKNOWN);
    expect(app.text()).not.toContain("Publish failed");
    expect(app.get(FIELD).value).toBe(RULE);
  });

  test("names the reason of a refusal", async () => {
    const { app, end } = await publish(instructionsOf(), RULE);
    await end(
      Response.json(
        { error: { code: "FORBIDDEN", message: "Only an admin can do this." } },
        { status: 403 },
      ),
    );
    expect(app.text()).toContain("Publish failedOnly an admin can do this.");
  });
});

test("[control:publish-only-new-text] nobody publishes the published text one more time", async () => {
  const { app, sent } = await submit(instructionsOf(RULE), RULE);
  expect(app.isOff("Publish v2")).toBe(true);
  expect(sent()).toBe(0);
});
