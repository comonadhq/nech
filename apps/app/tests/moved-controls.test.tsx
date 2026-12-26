import { afterEach, beforeEach, expect, test } from "bun:test";
import type { ListPendingAnswersResponseDto } from "@nech/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { PendingAnswerCard } from "../src/components/knowledge/pending-answer-card";
import { READY_AFTER_MS } from "../src/lib/decision-guard";
import { DomNode, makeEvent, startSmallDom } from "./support/small-dom";
import { act } from "./support/watched-step";

type Answer = ListPendingAnswersResponseDto["items"][number];

const openRoot = startSmallDom();
const id = (part: number) =>
  `80000000-0000-4000-8000-${String(part).padStart(12, "0")}`;
const BOB: Answer["asker"] = {
  participantId: id(1),
  displayName: "Bob Chen",
  kind: "human",
  primaryProvider: null,
  ownerDisplayName: null,
  side: "member",
};
const QUESTION = "What may the chairs cost?";
const CARD: Answer = {
  id: id(10),
  knowledgeRequestId: id(11),
  chat: {
    conversationId: id(12),
    kind: "public_channel",
    channelSlug: "orders",
    channelName: "orders",
  },
  agent: {
    participantId: id(13),
    displayName: "Claude",
    kind: "agent",
    primaryProvider: "claude",
    ownerDisplayName: "Alice Morgan",
  },
  asker: BOB,
  question: QUESTION,
  purpose: "I ask two shops.",
  askedAt: "2026-12-26T08:36:00.000Z",
  expiresAt: "2027-01-01T08:36:00.000Z",
  outcome: "answered",
  answer: "Up to 4,000 pounds.",
  note: null,
  uncertainties: [],
  asOfAt: "2026-12-26T08:37:00.000Z",
  sources: [],
  readers: [BOB],
  mayPermitWorkspace: true,
  blockedBy: null,
  seenKey: "a".repeat(64),
  waitsSince: "2026-12-26T08:37:00.000Z",
};
const OWN = "Your text in place of the text of Claude";
const TICK = "Always answer everybody in Northwind Studio in #orders";
const MOVED = "The page moved. Select again.";

let top = 100;
const measureNothing = DomNode.prototype.getBoundingClientRect;
beforeEach(() => {
  top = 100;
  DomNode.prototype.getBoundingClientRect = () => ({
    top,
    left: 0,
    right: 200,
    bottom: top + 40,
    width: 200,
    height: 40,
  });
});
afterEach(() => {
  DomNode.prototype.getBoundingClientRect = measureNothing;
});

async function openCard() {
  const page = await openRoot(
    <NuqsTestingAdapter>
      <QueryClientProvider client={new QueryClient()}>
        <PendingAnswerCard
          pending={{ kind: "answer", item: CARD }}
          isWaiting
          workspace={{ slug: "northwind", name: "Northwind Studio" }}
          isChatOfPerson={() => true}
          onDecided={() => {}}
          onStale={() => {}}
        />
      </QueryClientProvider>
    </NuqsTestingAdapter>,
    () => false,
  );
  return {
    page,
    click: async (name: string) => {
      const click = Object.assign(makeEvent("click"), { detail: 1 });
      await act(async () => page.get(name).dispatchEvent(click));
      await page.settle();
    },
    rest: () => act(() => Bun.sleep(READY_AFTER_MS + 150)),
    movePage: () => {
      top += 60;
    },
  };
}

test("[control:moved-undo] a press on Undo the change directly after the page moved keeps the own text", async () => {
  const { page, click, rest, movePage } = await openCard();
  const [change, undo] = [
    `Change it: ${QUESTION}`,
    `Undo the change: ${QUESTION}`,
  ];
  await rest();
  movePage();
  await click(change);
  expect(page.has(OWN)).toBe(false);
  await rest();
  await click(change);
  await page.type(OWN, "Ask me on Monday.");
  await rest();
  movePage();
  await click(undo);
  expect(page.get(OWN).value).toBe("Ask me on Monday.");
  expect(page.textOf("answer-readiness")).toBe(MOVED);
  await rest();
  await click(undo);
  expect(page.has(OWN)).toBe(false);
});

test("[control:moved-tick] a press on Always answer directly after the page moved gives no permission", async () => {
  const { page, click, rest, movePage } = await openCard();
  const isOn = () => page.get(TICK).getAttribute("aria-checked");
  await rest();
  movePage();
  await click(TICK);
  expect(isOn()).toBe("false");
  expect(page.textOf("answer-readiness")).toBe(MOVED);
  await rest();
  await click(TICK);
  expect(isOn()).toBe("true");
  expect(page.textOf("answer-readiness")).not.toBe(MOVED);
});
