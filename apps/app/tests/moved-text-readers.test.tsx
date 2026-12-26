import { expect, test } from "bun:test";
import type { ListPendingAnswersResponseDto } from "@nech/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import * as React from "react";
import { PendingAnswerCard } from "../src/components/knowledge/pending-answer-card";
import { READY_AFTER_MS } from "../src/lib/decision-guard";
import type { HeldDraft } from "../src/lib/held-draft";
import { createItemMemory } from "../src/lib/item-memory";
import { startSmallDom } from "./support/small-dom";
import { act } from "./support/watched-step";

type Answer = ListPendingAnswersResponseDto["items"][number];

const openRoot = startSmallDom();

const id = (part: number) =>
  `80000000-0000-4000-8000-${String(part).padStart(12, "0")}`;
const guest = (part: number, displayName: string) =>
  ({
    participantId: id(part),
    displayName,
    kind: "external_contact",
    primaryProvider: null,
    ownerDisplayName: null,
    side: "outside",
  }) as const;
const DANA = guest(1, "Dana Reed");
const ELI = guest(2, "Eli Stone");
const ZOE = guest(3, "Zoe Lang");
const QUESTION = "When do the 40 chairs arrive?";
const ASK = "These readers are right";

const waitingAnswer = (card: number, readers: Answer["readers"]): Answer => ({
  id: id(card),
  knowledgeRequestId: id(20),
  chat: {
    conversationId: id(21),
    kind: "private_channel",
    channelSlug: "acme-order",
    channelName: "acme-order",
  },
  agent: {
    participantId: id(22),
    displayName: "Claude",
    kind: "agent",
    primaryProvider: "claude",
    ownerDisplayName: "Alice Morgan",
  },
  asker: DANA,
  question: QUESTION,
  purpose: "We plan the lorry.",
  askedAt: "2026-12-26T08:36:00.000Z",
  expiresAt: "2027-01-01T08:36:00.000Z",
  outcome: "answered",
  answer: "On 6 February.",
  note: null,
  uncertainties: [],
  asOfAt: "2026-12-26T08:37:00.000Z",
  sources: [],
  readers,
  mayPermitWorkspace: false,
  blockedBy: null,
  seenKey: `${card} ${readers.map(({ displayName }) => displayName).join()}`,
  waitsSince: "2026-12-26T08:37:00.000Z",
});

async function openWithTextForDana() {
  const memory = createItemMemory<HeldDraft>();
  const client = new QueryClient();
  const show = (item: Answer | null) => (
    <NuqsTestingAdapter>
      <QueryClientProvider client={client}>
        {item === null ? null : (
          <PendingAnswerCard
            key={item.id}
            pending={{ kind: "answer", item }}
            isWaiting
            workspace={{ slug: "northwind", name: "Northwind Studio" }}
            isChatOfPerson={() => false}
            memory={memory}
            onDecided={() => {}}
            onStale={() => {}}
          />
        )}
      </QueryClientProvider>
    </NuqsTestingAdapter>
  );
  const page = await openRoot(show(waitingAnswer(11, [DANA])), () => false);
  await page.press(`Change it: ${QUESTION}`);
  await page.type(
    "Your text in place of the text of Claude",
    "Dana, it is Monday.",
  );
  return {
    asks: () => page.has(ASK),
    text: () => page.get("Your text in place of the text of Claude").value,
    open: (card: number, ...readers: Answer["readers"]) =>
      page.show(show(waitingAnswer(card, readers))),
    close: () => page.show(show(null)),
    accept: async () => {
      await act(() => Bun.sleep(READY_AFTER_MS + 50));
      await page.press(ASK);
    },
  };
}

test("[control:moved-text-each-card] a text that moves from card to card asks each time when somebody new can read it", async () => {
  const { asks, text, open, accept } = await openWithTextForDana();
  expect(asks()).toBe(false);
  await open(12, DANA);
  expect(asks()).toBe(false);
  await open(12, DANA, ELI);
  expect(asks()).toBe(true);
  await accept();
  expect(asks()).toBe(false);
  await open(13, DANA, ELI, ZOE);
  expect(asks()).toBe(true);
  expect(text()).toBe("Dana, it is Monday.");
  await accept();
  await open(14, ZOE, ELI, DANA);
  expect(asks()).toBe(false);
});

test("[control:moved-text-closed-card] a moved text asks again when somebody joined while its card was closed", async () => {
  const { asks, text, open, close, accept } = await openWithTextForDana();
  await open(12, DANA);
  await open(12, DANA, ELI);
  await accept();
  await close();
  await open(12, DANA, ELI);
  expect(asks()).toBe(false);
  await close();
  await open(12, DANA, ELI, ZOE);
  expect(asks()).toBe(true);
  expect(text()).toBe("Dana, it is Monday.");
});
