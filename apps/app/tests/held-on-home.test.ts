import { describe, expect, test } from "bun:test";
import type {
  AgentReportDto,
  HeldTextDto,
  ListPendingAnswersResponseDto,
} from "@nech/contracts";
import { QueryClient } from "@tanstack/react-query";
import { createElement } from "react";
import { createDecisionStore } from "../src/components/home/decision-store";
import { HeldTextDetail } from "../src/components/home/held-text-detail";
import { MissingRow } from "../src/components/home/home-pane";
import { WorkspaceChromeProvider } from "../src/components/workspace-chrome";
import {
  buildReportsQuery,
  dropDecidedItem,
  findNextExpiryMs,
  findNextNeed,
  groupRows,
  holdRowOrder,
  mergeHomePages,
  needsViewer,
  toHeldRow,
  type HomePage,
} from "../src/lib/agent-reports-model";
import { describeHeldText, nameHeldText } from "../src/lib/waiting-item-view";
import {
  acceptHeldReaders,
  changeHeldText,
  EMPTY_HELD_DRAFT,
  findLastingYes,
  type HeldDraft,
} from "../src/lib/held-draft";
import type { WorkspaceShellView } from "../src/lib/workspace-shell-model";
import { renderPage } from "./render-page";

const id = (n: number) =>
  `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const NOW = "2026-12-26T12:00:00.000Z";
const ALICE = id(901);
const CLAUDE = {
  participantId: id(900),
  displayName: "Claude",
  kind: "agent",
  primaryProvider: "claude",
  ownerParticipantId: ALICE,
  ownerDisplayName: "Alice Morgan",
} as const;
const DANA = {
  participantId: id(902),
  displayName: "Dana Reed",
  kind: "external_contact",
  primaryProvider: null,
  ownerParticipantId: null,
  ownerDisplayName: null,
} as const;
const CHAT = {
  conversationId: id(800),
  kind: "private_channel",
  channelSlug: "acme-order",
  channelName: "acme-order",
  archived: false,
} as const;

function heldText(n: number, over: Partial<HeldTextDto> = {}): HeldTextDto {
  return {
    heldTextId: id(n),
    form: "answer",
    ai: CLAUDE,
    asker: DANA,
    conversation: CHAT,
    title: "When do the 40 chairs arrive?",
    originMessageId: id(700),
    newestAt: "2026-12-26T09:00:00.000Z",
    closesAt: "2026-12-28T11:30:00.000Z",
    ...over,
  };
}

function task(n: number, group: AgentReportDto["group"]): AgentReportDto {
  return {
    rootMessageId: id(n),
    ai: CLAUDE,
    conversation: CHAT,
    title: `Task ${n}`,
    pullRequest: null,
    stage: "PLAN",
    group,
    need: group === "needs_you" ? "question" : null,
    nextAction: "Wait",
    nextActionIsLabelled: true,
    startedAt: "2026-12-26T08:00:00.000Z",
    newestAt: "2026-12-26T10:00:00.000Z",
  };
}

function page(
  held: readonly HeldTextDto[],
  reports: readonly AgentReportDto[] = [],
): HomePage {
  return {
    observedAt: NOW,
    reports,
    waiting: [],
    held,
    counts: {
      needs_you: held.length,
      in_progress: 0,
      quiet: 0,
      finished: 0,
    },
    ais: [],
    conversations: [],
    hasOlderReports: false,
    nextCursor: null,
    receivedAtMs: Date.parse(NOW),
  };
}

const idsOf = (rows: readonly { readonly id: string }[] | undefined) =>
  rows?.map((row) => row.id);

const VIEW: WorkspaceShellView = {
  workspace: { id: id(1), slug: "northwind", name: "Northwind Studio" },
  viewer: {
    participantId: ALICE,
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

describe("held texts on Home", () => {
  test("[control:held-row-query] Home asks for the held texts", () => {
    expect(
      buildReportsQuery(
        { whose: "mine", ai: null, conversation: null, stage: null },
        "",
      ).get("includeHeld"),
    ).toBe("true");
  });

  test("[control:held-row-place] a held text stands in Needs you by its time, one time only, and before each task that needs nobody", () => {
    const newest = heldText(1, { newestAt: "2026-12-26T11:00:00.000Z" });
    const oldest = heldText(2, { newestAt: "2026-12-26T09:00:00.000Z" });
    const rows = mergeHomePages([
      page([newest, oldest], [task(3, "needs_you"), task(4, "in_progress")]),
      page([oldest]),
    ]);
    expect(idsOf(rows)).toEqual([id(1), id(3), id(2), id(4)]);
    expect(idsOf(groupRows(rows)[0]?.rows)).toEqual([id(1), id(3), id(2)]);
  });

  test("[control:held-row-gone] a decided text leaves the list and the number, and an open one that ended stays as a row that needs nobody", () => {
    const pages = [page([heldText(1), heldText(2), heldText(3)])];
    const [dropped] = dropDecidedItem(pages, id(2));
    expect(dropped?.counts.needs_you).toBe(2);
    expect(idsOf(mergeHomePages([page(dropped?.held ?? [])]))).toEqual([
      id(1),
      id(3),
    ]);
    const { sections } = holdRowOrder(
      groupRows(mergeHomePages(pages)),
      mergeHomePages([page([heldText(1), heldText(3)])]),
      true,
    );
    expect(sections[0]?.rows.map((row) => [row.id, needsViewer(row)])).toEqual([
      [id(1), true],
      [id(2), false],
      [id(3), true],
    ]);
    expect(findNextNeed(sections, id(1))?.id).toBe(id(3));
  });

  test("[control:held-row-end] Home reads again when the first held text ends", () => {
    expect(
      findNextExpiryMs([
        page([
          heldText(1, { closesAt: "2026-12-29T12:00:00.000Z" }),
          heldText(2, { closesAt: "2026-12-27T12:00:00.000Z" }),
        ]),
      ]),
    ).toBe(Date.parse("2026-12-27T12:00:00.000Z"));
  });

  test("[control:held-row-words] a row says whose text waits for the yes, and its title is what this person asked", () => {
    const nowMs = Date.parse(NOW);
    const words = (over: Partial<HeldTextDto>) =>
      describeHeldText(heldText(1, over), nowMs, ALICE);
    expect(words({})).toEqual({
      title: "When do the 40 chairs arrive?",
      kindWord: "Answer",
      next: "The answer to Dana Reed (Guest) waits for your yes. Ends in 47 h",
    });
    expect(words({ form: "message", title: "And the\u200B tables?" })).toEqual({
      title: "And the[U+200B] tables?",
      kindWord: "Message",
      next: "The message to Dana Reed (Guest) waits for your yes. Ends in 47 h",
    });
    expect(nameHeldText(heldText(1, { form: "message", title: null }))).toBe(
      "Message to Dana Reed",
    );
    const { ai, asker } = heldText(1);
    expect(
      words({
        form: "message",
        title: null,
        asker: { ...asker, participantId: ai.participantId },
      }),
    ).toEqual({
      title: "Message to the chat",
      kindWord: "Message",
      next: "The message to the chat waits for your yes. Ends in 47 h",
    });
    expect(toHeldRow(heldText(5))).toMatchObject({
      kind: "held",
      id: id(5),
      group: "needs_you",
      isGone: false,
    });
  });

  test("[control:held-draft-readers] an undo of the change does not hide that somebody new can read the chat", () => {
    const old = {
      readKey: "old",
      readers: "dana",
      seenKey: "old",
      questionId: null,
    };
    const changed = changeHeldText(EMPTY_HELD_DRAFT, "On Friday.", old);
    expect(changed).toMatchObject({ text: "On Friday.", readKey: "old" });
    expect(changeHeldText(changed, null, old)).toEqual(EMPTY_HELD_DRAFT);
    expect(
      changeHeldText(changed, null, { ...old, seenKey: "new" }),
    ).toMatchObject({ text: null, readKey: "old" });
    const refused = { code: "CONFLICT", text: "Read it again." };
    expect(
      acceptHeldReaders({ ...changed, refused }, "new", "dana eli"),
    ).toEqual({
      ...changed,
      readKey: "new",
      readers: "dana eli",
      refused: null,
    });
    expect(acceptHeldReaders(EMPTY_HELD_DRAFT, "new", "dana")).toEqual(
      EMPTY_HELD_DRAFT,
    );
  });

  test("[control:held-draft-always] a decision with no answer shows the lasting yes that goes out again", () => {
    const plain = {
      pendingAnswerId: id(1),
      seenKey: "a".repeat(64),
      decision: "send",
      idempotencyKey: id(2),
    } as const;
    const lost = (unresolved: HeldDraft["unresolved"]): HeldDraft => ({
      ...EMPTY_HELD_DRAFT,
      unresolved,
    });
    const body = { ...plain, always: "chat" } as const;
    expect(findLastingYes(lost(body), undefined)).toBe("chat");
    expect(
      findLastingYes({ ...EMPTY_HELD_DRAFT, sending: body }, undefined),
    ).toBe("chat");
    expect(findLastingYes(EMPTY_HELD_DRAFT, "workspace")).toBe("workspace");
    expect(findLastingYes(lost(plain), "chat")).toBeUndefined();
  });

  test("[control:held-pane-left-text] a text that no longer waits still shows what the person wrote, to copy", () => {
    const show = (left: HeldDraft["result"]) =>
      renderPage(
        createElement(MissingRow, {
          left,
          isSearching: false,
          hasMore: false,
          isLoadingMore: false,
          loadMore: () => Promise.resolve(),
          onLookInAll: null,
          headingRef: null,
          onClose: () => {},
        }),
      );
    const words = "This answer did not wait any more.";
    const html = show({ words, text: "On 7 February." });
    expect(html).toContain(words);
    expect(html).toContain("Your text, to copy");
    expect(html).toContain("On 7 February.");
    expect(html).not.toContain("Perhaps somebody decided it");
    expect(show({ words, text: null })).not.toContain("to copy");
    expect(show(null)).toContain("Perhaps somebody decided it");
  });

  test("[control:held-pane-absent] a text that the list does not have is on its way, over, or behind older ones, and the pane says which", () => {
    const show = (
      data: ListPendingAnswersResponseDto | undefined,
      isGone = false,
    ) => {
      const client = new QueryClient({
        defaultOptions: { queries: { staleTime: Infinity } },
      });
      if (data !== undefined)
        client.setQueryData(["pending-answers", VIEW.workspace.slug], data);
      return renderPage(
        createElement(
          WorkspaceChromeProvider,
          {
            value: {
              workspaceSlug: VIEW.workspace.slug,
              status: "unavailable",
              outcome: { kind: "not_found" },
            },
          },
          createElement(HeldTextDetail, {
            held: heldText(1),
            isGone,
            isReadOnly: false,
            mayUseKeys: () => true,
            view: VIEW,
            nowMs: Date.parse(NOW),
            memory: createDecisionStore().heldTexts,
            headingRef: null,
            onShowNext: null,
            onClose: () => {},
            onDecided: () => {},
            onNotDecided: () => {},
            onChanged: () => {},
          }),
        ),
        client,
      );
    };
    const older = "Decide the oldest ones first.";
    const over = "This no longer waits for you.";
    expect(show(undefined)).toContain("Loading the answer");
    const ended = show({ items: [], hasMore: false });
    expect(ended).toContain(over);
    expect(ended).not.toContain("Open in chat");
    const behind = show({ items: [], hasMore: true });
    expect(behind).toContain(older);
    expect(behind).not.toContain(over);
    expect(show({ items: [], hasMore: true }, true)).toContain(over);
  });
});
