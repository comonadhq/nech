import { expect, test } from "bun:test";
import type { ListPendingAnswersResponseDto } from "@nech/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import type * as React from "react";
import { createDecisionStore } from "../src/components/home/decision-store";
import { HeldTextDetail } from "../src/components/home/held-text-detail";
import { PendingAnswers } from "../src/components/knowledge/pending-answers";
import { WorkspaceChromeProvider } from "../src/components/workspace-chrome";
import type { RefreshConsumer } from "../src/lib/realtime-refresh";
import type { WorkspaceShellView } from "../src/lib/workspace-shell-model";
import { startSmallDom } from "./support/small-dom";
import { act } from "./support/watched-step";

type List = ListPendingAnswersResponseDto;

const openRoot = startSmallDom();
const id = (part: number) =>
  `70000000-0000-4000-8000-${String(part).padStart(12, "0")}`;
const CLAUDE = {
  participantId: id(1),
  displayName: "Claude",
  kind: "agent",
  primaryProvider: "claude",
  ownerDisplayName: "Alice Morgan",
} as const;
const DANA = {
  participantId: id(2),
  displayName: "Dana Reed",
  kind: "external_contact",
  primaryProvider: null,
  ownerDisplayName: null,
} as const;
const CHAT = {
  conversationId: id(3),
  kind: "private_channel",
  channelSlug: "acme-order",
  channelName: "acme-order",
} as const;
const waiting = (card: number): List["items"][number] => ({
  id: id(card),
  knowledgeRequestId: id(card + 100),
  chat: CHAT,
  agent: CLAUDE,
  asker: { ...DANA, side: "outside" },
  question: "When do the 40 chairs arrive?",
  purpose: "Plan the hall",
  askedAt: "2026-12-26T08:36:00.000Z",
  expiresAt: "2027-01-01T08:36:00.000Z",
  outcome: "answered",
  answer: "On 6 February.",
  note: null,
  uncertainties: [],
  asOfAt: "2026-12-26T08:37:00.000Z",
  sources: [],
  readers: [],
  mayPermitWorkspace: false,
  blockedBy: null,
  seenKey: "a".repeat(64),
  waitsSince: "2026-12-26T08:37:00.000Z",
});
const VIEW: WorkspaceShellView = {
  workspace: { id: id(4), slug: "northwind", name: "Northwind Studio" },
  viewer: {
    participantId: id(5),
    handle: "alice",
    kind: "human",
    role: "owner",
    displayName: "Alice Morgan",
    canManageWorkspace: true,
    canCreateChannel: true,
    canCreateDm: true,
    canSend: true,
    profileRevision: 0,
    capabilities: [],
    knowledgeDomains: [],
    description: null,
  },
  memberships: [],
  channels: [],
  activeChannel: null,
  activeConversation: null,
  directMessages: [],
  participants: [],
  discoverableChannels: [],
  messages: [],
  nextBeforeSequence: null,
};

Object.defineProperty(globalThis, "IntersectionObserver", {
  configurable: true,
  writable: true,
  value: class {
    observe() {}
    disconnect() {}
  },
});

async function openPage(part: React.ReactElement) {
  const reads: ((list: List) => void)[] = [];
  const listeners = new Set<RefreshConsumer>();
  const before = globalThis.fetch;
  const setFetch = (value: unknown) =>
    Object.defineProperty(globalThis, "fetch", {
      configurable: true,
      writable: true,
      value,
    });
  setFetch(
    () =>
      new Promise<Response>((resolve) => {
        reads.push((list) => resolve(Response.json(list)));
      }),
  );
  const client = new QueryClient();
  const page = await openRoot(
    <NuqsTestingAdapter>
      <QueryClientProvider client={client}>
        <WorkspaceChromeProvider
          value={{
            workspaceSlug: VIEW.workspace.slug,
            status: "ready",
            sidebar: VIEW,
            viewerRole: "owner",
            viewer: VIEW.viewer,
            workspace: VIEW.workspace,
            realtimeStatus: "connected",
            refreshSidebar: async () => {},
            listeners,
          }}
        >
          {part}
        </WorkspaceChromeProvider>
      </QueryClientProvider>
    </NuqsTestingAdapter>,
    () => false,
  );
  const settle = async (run: () => unknown) => {
    await act(async () => {
      await run();
      await Bun.sleep(5);
    });
    await page.settle();
  };
  return {
    page,
    openReads: () => reads.length,
    answerRead: (...items: List["items"]) =>
      settle(() => reads.shift()?.({ items, messages: [], hasMore: false })),
    readAgain: () =>
      settle(
        () => void client.invalidateQueries({ queryKey: ["pending-answers"] }),
      ),
    hearNewMessage: () => {
      for (const listener of listeners)
        listener.onEvent({
          type: "message.created",
          workspaceId: VIEW.workspace.id,
          conversationId: CHAT.conversationId,
          messageId: id(7),
          sequence: "8",
        });
    },
    passNews: () =>
      settle(() => {
        for (const listener of listeners) listener.flush();
      }),
    wait: (ms: number) => settle(() => Bun.sleep(ms)),
    end: () => setFetch(before),
  };
}

test("[control:gone-held-text] a text that ended does not go back to Loading each time the list loads again", async () => {
  const { page, openReads, answerRead, readAgain, end } = await openPage(
    <HeldTextDetail
      held={{
        heldTextId: id(10),
        form: "answer",
        ai: { ...CLAUDE, ownerParticipantId: id(5) },
        asker: { ...DANA, ownerParticipantId: null },
        conversation: { ...CHAT, archived: false },
        title: "When do the 40 chairs arrive?",
        originMessageId: id(6),
        newestAt: "2026-12-26T09:00:00.000Z",
        closesAt: "2027-01-01T08:36:00.000Z",
      }}
      isGone={false}
      isReadOnly={false}
      mayUseKeys={() => false}
      view={VIEW}
      nowMs={Date.parse("2026-12-26T12:00:00.000Z")}
      memory={createDecisionStore().heldTexts}
      headingRef={null}
      onShowNext={null}
      onClose={() => {}}
      onDecided={() => {}}
      onNotDecided={() => {}}
      onChanged={() => {}}
    />,
  );
  try {
    const over = "This no longer waits for you.";
    expect(page.text()).toContain("Loading the answer");
    await answerRead(waiting(11));
    expect(page.text()).toContain(over);

    await readAgain();
    expect(openReads()).toBe(1);
    expect(page.text()).toContain(over);
    expect(page.text()).not.toContain("Loading the answer");
    await answerRead(waiting(11), waiting(10));
    expect(page.has("Send answer")).toBe(true);

    await readAgain();
    expect(page.has("Send answer")).toBe(true);
    await answerRead(waiting(11));
    expect(page.has("Send answer")).toBe(false);
    await readAgain();
    expect(page.has("Send answer")).toBe(false);
  } finally {
    end();
  }
});

test("[control:cards-load-again] a message that comes while the first card loads gives one more read, and without a card nothing loads again", async () => {
  const { openReads, answerRead, hearNewMessage, passNews, wait, end } =
    await openPage(
      <PendingAnswers view={VIEW} onDecided={() => {}} onChanged={() => {}} />,
    );
  try {
    expect(openReads()).toBe(1);
    hearNewMessage();
    await answerRead(waiting(10));
    expect(openReads()).toBe(0);
    await passNews();
    await wait(3_100);
    expect(openReads()).toBe(1);

    await answerRead();
    hearNewMessage();
    await passNews();
    await wait(3_100);
    expect(openReads()).toBe(0);
  } finally {
    end();
  }
}, 15_000);
