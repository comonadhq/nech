import { describe, expect, test } from "bun:test";
import {
  createChatMemory,
  EMPTY_DRAFT,
  type ChatScope,
  type SendOutcome,
} from "../src/lib/chat-memory";
import { reloadFeedHistoryPages } from "../src/lib/list-sync";
import {
  placeNewLine,
  placeUnsent,
  type MessageFeedRow,
} from "../src/lib/message-feed-model";
import type { Outbox } from "../src/lib/outbox";
import { createPendingSubmission } from "../src/lib/pending-send";
import {
  parseWorkspaceShellResponse,
  type WebConversationMessage,
} from "../src/lib/workspace-shell-model";

const scope = (workspaceId: string, conversationId: string): ChatScope => ({
  workspaceId,
  workspaceSlug: `slug-${workspaceId}`,
  conversationId,
});
const general = scope("w1", "general");
const other = scope("w1", "other");
const elsewhere = scope("w2", "general");

const submission = (key: string) =>
  createPendingSubmission({
    idempotencyKey: key,
    conversationId: "general",
    channelSlug: "general",
    channelName: "General",
    text: `Text ${key}`,
  });

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function createHarness(outcomes: readonly SendOutcome[]) {
  const sent: string[] = [];
  const queue = [...outcomes];
  let left = 0;
  const memory = createChatMemory({
    send: async (target, item) => {
      sent.push(`${target.workspaceSlug}/${item.idempotencyKey}`);
      return queue.shift() ?? { kind: "failed", reason: "No outcome" };
    },
    showSent: async () => undefined,
    leave: () => {
      left += 1;
    },
  });
  return { memory, sent, countLeft: () => left };
}

const sentOutcome = (id: string, sequence: string): SendOutcome => ({
  kind: "sent",
  messageId: id,
  sequence,
});
const offline: SendOutcome = { kind: "failed", reason: "Offline" };

describe("Chat memory", () => {
  test("[control:b04-draft-scope] a draft belongs to one Conversation of one Workspace, and it is back on return", () => {
    const { memory } = createHarness([]);
    const draft = { text: "Half a thought", artefactVersionIds: ["file"] };
    memory.setDraft(general, draft);
    expect(memory.getDraft(other)).toBe(EMPTY_DRAFT);
    expect(memory.getDraft(elsewhere)).toBe(EMPTY_DRAFT);
    expect(memory.getDraft({ ...general, workspaceSlug: "renamed" })).toBe(
      draft,
    );
    memory.clear();
    expect(memory.getDraft(general)).toBe(EMPTY_DRAFT);
  });

  test("[control:b04-send-queue] texts leave one at a time in order, a failure keeps the rest, and one retry sends them with the same keys", async () => {
    const { memory, sent } = createHarness([
      offline,
      sentOutcome("ma", "8"),
      sentOutcome("mb", "9"),
    ]);
    memory.write(general, submission("a"), "7");
    memory.write(general, submission("b"), "7");
    await settle();
    expect(sent).toEqual(["slug-w1/a"]);
    expect(memory.getOutbox(general).map((entry) => entry.status.kind)).toEqual(
      ["failed", "failed"],
    );
    expect(memory.getOutbox(elsewhere)).toEqual([]);
    memory.retry({ ...general, workspaceSlug: "renamed" }, "b");
    await settle();
    expect(sent).toEqual(["slug-w1/a", "renamed/a", "renamed/b"]);
    expect(memory.getOutbox(general)).toEqual([]);
  });

  test("[control:b04-send-signed-out] an ended session clears each draft and unsent text, and a late answer brings nothing back", async () => {
    const { memory, countLeft } = createHarness([{ kind: "signed-out" }]);
    memory.setDraft(other, { text: "Secret", artefactVersionIds: [] });
    memory.write(general, submission("a"), "7");
    await settle();
    expect(countLeft()).toBe(1);
    expect(memory.getDraft(other)).toBe(EMPTY_DRAFT);
    expect(memory.getOutbox(general)).toEqual([]);

    const late = createHarness([offline]);
    late.memory.write(general, submission("b"), "7");
    late.memory.clear();
    await settle();
    expect(late.memory.getOutbox(general)).toEqual([]);
  });
});

function message(sequence: number): WebConversationMessage {
  return {
    status: "live",
    id: `m${sequence}`,
    conversationId: "general",
    senderParticipantId: "p",
    senderDisplayName: "Alice",
    senderHandle: "alice",
    sequence: String(sequence),
    kind: "message",
    requestId: null,
    handoffId: null,
    knowledgeRequestId: null,
    approvalId: null,
    correlationId: null,
    causationId: null,
    postedAt: "2026-12-24T10:00:00.000Z",
    threadRootMessageId: null,
    broadcastToChannel: false,
    replyCount: 0,
    latestReplyAt: null,
    latestReply: null,
    revisionCount: 0,
    editedAt: null,
    deletedAt: null,
    blocks: [{ type: "text", text: "Text" }],
    mentions: [],
  };
}

const rows = (...sequences: number[]): readonly MessageFeedRow[] =>
  sequences.map((sequence) => ({
    kind: "message",
    message: message(sequence),
    grouped: true,
  }));

const names = (placed: ReturnType<typeof placeUnsent>) =>
  placed.map((row) =>
    row.kind === "message"
      ? row.message.id
      : row.kind === "unsent"
        ? row.entry.submission.idempotencyKey
        : row.kind,
  );

describe("Feed rows", () => {
  test("[control:b04-new-line-place] the line stands before the first Message at or after its sequence, which then shows its sender", () => {
    const placed = placeNewLine(rows(3, 5, 8), "4");
    expect(names(placed)).toEqual(["m3", "new_line", "m5", "m8"]);
    expect(placed[2]).toMatchObject({ kind: "message", grouped: false });
    expect(names(placeNewLine(rows(3), "4"))).toEqual(["m3"]);
    expect(names(placeNewLine(rows(3), null))).toEqual(["m3"]);
  });

  test("[control:b04-unsent-place] a failed text keeps its place between older and newer Messages, and a sent one goes when the feed shows it", () => {
    const outbox: Outbox = [
      {
        submission: submission("a"),
        afterSequence: "5",
        status: { kind: "failed", reason: "Offline" },
      },
      {
        submission: submission("b"),
        afterSequence: "5",
        status: { kind: "failed", reason: "Offline" },
      },
      {
        submission: submission("c"),
        afterSequence: "8",
        status: { kind: "sent", messageId: "m9" },
      },
    ];
    expect(names(placeUnsent(rows(3, 5, 8), outbox))).toEqual([
      "m3",
      "m5",
      "a",
      "b",
      "m8",
      "c",
    ]);
    expect(names(placeUnsent(rows(3, 5, 8, 9), outbox))).toEqual([
      "m3",
      "m5",
      "a",
      "b",
      "m8",
      "m9",
    ]);
  });

  test("[control:b04-history-floor] a refresh after new Messages keeps the oldest loaded one, and does not load more pages each time", async () => {
    const PAGE = 10;
    const load = async (head: number, pagesLoaded: number) => {
      const result = await reloadFeedHistoryPages({
        conversationId: "general",
        headNextBeforeSequence: String(head),
        pagesLoaded,
        floorKey: "m30",
        fetchPage: async (before) => {
          const first = Math.max(1, Number(before) - PAGE);
          return {
            ok: true,
            messages: Array.from(
              { length: Number(before) - first },
              (_, index) => message(first + index),
            ),
            nextBeforeSequence: first === 1 ? null : String(first),
          };
        },
        getKey: (item) => item.id,
      });
      if (!result.ok) throw new Error(result.error);
      return result.history;
    };
    for (const head of [50, 51, 55]) {
      const history = await load(head, 2);
      expect(history.items.some((item) => item.id === "m30")).toBe(true);
      expect(history.items.at(-1)?.id).toBe(`m${head - 1}`);
      expect(history.pagesLoaded).toBe(2);
    }
  });
});

describe("Unread list of the shell", () => {
  const shell = {
    workspace: { id: "w1", slug: "team", name: "Team" },
    viewer: {
      participantId: "p",
      handle: "alice",
      displayName: "Alice",
      kind: "human",
      role: "owner",
      description: null,
      capabilities: [],
      knowledgeDomains: [],
      profileRevision: 0,
      canSend: true,
      canManageWorkspace: true,
      canCreateChannel: true,
      canCreateDm: true,
    },
    channels: [],
    discoverableChannels: [],
    directMessages: [],
    participants: [],
    activeChannel: null,
    activeConversation: null,
    messages: [],
    nextBeforeSequence: null,
  };
  const item = {
    messageId: "m1",
    sequence: "1",
    threadRootMessageId: null,
    broadcastToChannel: false,
    mentionsViewer: true,
  };

  test("[control:b04-unread-parse] a list with a wrong field fails the whole response, and no list is allowed", () => {
    const unread = { messages: [item], firstInFeed: item, hasMore: false };
    expect(parseWorkspaceShellResponse({ ...shell, unread })?.unread).toEqual(
      unread,
    );
    expect(parseWorkspaceShellResponse(shell)?.unread).toBeUndefined();
    for (const broken of [
      { ...unread, messages: [{ ...item, sequence: "-1" }] },
      { ...unread, firstInFeed: { ...item, messageId: 1 } },
      { ...unread, hasMore: "no" },
    ])
      expect(
        parseWorkspaceShellResponse({ ...shell, unread: broken }),
      ).toBeUndefined();
  });
});
