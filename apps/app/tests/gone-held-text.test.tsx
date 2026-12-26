import { expect, test } from "bun:test";
import type { ListPendingAnswersResponseDto } from "@nech/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { createDecisionStore } from "../src/components/home/decision-store";
import { HeldTextDetail } from "../src/components/home/held-text-detail";
import { WorkspaceChromeProvider } from "../src/components/workspace-chrome";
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

test("[control:gone-held-text] a text that ended does not go back to Loading each time the list loads again", async () => {
  const reads: ((list: List) => void)[] = [];
  const before = globalThis.fetch;
  Object.defineProperty(globalThis, "fetch", {
    configurable: true,
    writable: true,
    value: () =>
      new Promise<Response>((resolve) => {
        reads.push((list) => resolve(Response.json(list)));
      }),
  });
  try {
    const client = new QueryClient();
    const page = await openRoot(
      <AppRouterContext.Provider value={null}>
        <NuqsTestingAdapter>
          <QueryClientProvider client={client}>
            <WorkspaceChromeProvider
              value={{
                workspaceSlug: "northwind",
                status: "unavailable",
                outcome: { kind: "not_found" },
              }}
            >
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
              />
            </WorkspaceChromeProvider>
          </QueryClientProvider>
        </NuqsTestingAdapter>
      </AppRouterContext.Provider>,
      () => false,
    );
    const answerRead = async (...items: List["items"]) => {
      await act(async () => {
        reads.shift()?.({ items, messages: [], hasMore: false });
        await Bun.sleep(5);
      });
      await page.settle();
    };
    const readAgain = async () => {
      await act(async () => {
        void client.invalidateQueries({ queryKey: ["pending-answers"] });
        await Bun.sleep(5);
      });
      await page.settle();
      expect(reads).toHaveLength(1);
    };
    const over = "This no longer waits for you.";
    expect(page.text()).toContain("Loading the answer");
    await answerRead(waiting(11));
    expect(page.text()).toContain(over);

    await readAgain();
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
    Object.defineProperty(globalThis, "fetch", {
      configurable: true,
      writable: true,
      value: before,
    });
  }
});
