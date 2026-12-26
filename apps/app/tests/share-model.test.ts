import { describe, expect, test } from "bun:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  countActiveExternalAccess,
  isShareLinkLiveAt,
} from "../src/components/contacts/external-access";
import { ShareDialogAccessList } from "../src/components/contacts/share-dialog-access-list";
import { ShareDialogReady } from "../src/components/contacts/share-dialog-ready";
import {
  buildShareInput,
  buildShareMessage,
  createShareForm,
  describeGuestView,
  shareThreadFactsOf,
  shareThreadRootsOf,
  type ShareForm,
} from "../src/components/contacts/share-model";
import {
  parseInvitationInput,
  type ContactRow,
  type InvitationRow,
} from "../src/lib/contacts-model";
import { formatUtcDateTime } from "../src/lib/shared";
import type { WebConversationMessage } from "../src/lib/workspace-shell-model";

const CONVERSATION_ID = "55555555-5555-4555-8555-555555555555";
const OTHER_CONVERSATION_ID = "56565656-5656-4656-8656-565656565656";
const ROOT_ID = "66666666-6666-4666-8666-666666666666";
const PARTICIPANT_ID = "33333333-3333-4333-8333-333333333333";
const URL = "https://nech.ai/connect/nech_inv_abc";
const NOW_MS = Date.parse("2030-01-01T20:00:00.000Z");
const START_SCOPES = [
  "messages:read",
  "messages:send",
  "artefacts:read",
  "artefacts:write",
] as const;

const channelForm = createShareForm({ conversationId: CONVERSATION_ID });
const threadForm = createShareForm({
  conversationId: CONVERSATION_ID,
  threadRootId: ROOT_ID,
});
const shared = {
  conversationId: CONVERSATION_ID,
  accessMode: "web_view",
  scopes: [...START_SCOPES],
  requireApproval: true,
  expiresInSeconds: 604800,
  credentialTtlSeconds: 604800,
} as const;
const rootIds = (count: number) =>
  Array.from({ length: count }, () => crypto.randomUUID());

const invitation: InvitationRow = {
  id: "88888888-8888-4888-8888-888888888888",
  conversationId: CONVERSATION_ID,
  accessMode: "web_view",
  createdByParticipantId: PARTICIPANT_ID,
  authorizedByParticipantId: PARTICIPANT_ID,
  createdAt: "2030-01-01T00:00:00.000Z",
  expiresAt: "2030-01-02T00:00:00.000Z",
  hardExpiresAt: "2030-01-02T00:00:00.000Z",
  historyMode: "thread_only",
  pinnedThreadRootId: ROOT_ID,
  requireApproval: true,
  scopes: ["messages:read"],
  status: "live",
};
const apiInvitation: InvitationRow = {
  ...invitation,
  id: "99999999-9999-4999-8999-999999999999",
  accessMode: "api",
  hardExpiresAt: null,
  historyMode: "none",
  pinnedThreadRootId: null,
};
const guest: ContactRow = {
  id: "11111111-1111-4111-8111-111111111111",
  conversationId: CONVERSATION_ID,
  participantId: PARTICIPANT_ID,
  displayName: "Partner",
  handle: "partner",
  domain: null,
  domainStatus: "unverified",
  historyMode: "thread_only",
  pinnedThreadRootId: ROOT_ID,
  hardExpiresAt: "2030-01-02T00:00:00.000Z",
  scopes: ["messages:read"],
  status: "pending_approval",
  createdAt: "2030-01-01T00:00:00.000Z",
};

describe("share form", () => {
  test("[control:b13-share-start-values] a form opened from a Thread gives that Thread, 7 days, approval by hand and the four start scopes", () => {
    const input = buildShareInput(threadForm);
    expect(input).toEqual({
      ...shared,
      historyMode: "thread_only",
      pinnedThreadRootId: ROOT_ID,
    });
    expect(parseInvitationInput(input)).toEqual(input);
  });

  test("[control:pending-message-share-form] the form asks the person first, and only their choice lets the AIs answer alone", () => {
    expect(threadForm.aisAnswerAlone).toBe(false);
    const alone = buildShareInput({ ...threadForm, aisAnswerAlone: true });
    expect(alone?.aisAnswerAlone).toBe(true);
    expect(parseInvitationInput(alone)).toEqual(alone);
    expect(
      parseInvitationInput({ ...alone, aisAnswerAlone: "yes" }),
    ).toBeUndefined();
  });

  test("a form opened outside a Thread starts on a new Thread and waits for a topic", () => {
    expect(channelForm.mode).toBe("new_thread");
    expect(buildShareInput(channelForm)).toBeUndefined();
  });

  test("each guest view gives its own history window that the route accepts", () => {
    const selectedRootIds = rootIds(2);
    const cases: readonly [Partial<ShareForm>, object][] = [
      [
        { mode: "new_thread", topic: "  Partner sync  " },
        { historyMode: "thread_only", topic: "Partner sync" },
      ],
      [
        { mode: "existing_thread", pinnedThreadRootId: ROOT_ID },
        { historyMode: "thread_only", pinnedThreadRootId: ROOT_ID },
      ],
      [{ mode: "channel_new" }, { historyMode: "none" }],
      [
        { mode: "selected_threads", selectedRootIds },
        { historyMode: "selected", selectedRootMessageIds: selectedRootIds },
      ],
      [{ mode: "channel_all" }, { historyMode: "authorised" }],
    ];
    for (const [change, expected] of cases) {
      const input = buildShareInput({ ...channelForm, ...change });
      expect(input).toEqual({ ...shared, ...expected });
      expect(parseInvitationInput(input)).toEqual(input);
    }
  });

  test("a topic has 1 to 2000 code points in the form and in the route", () => {
    const accepted = "😀".repeat(2000);
    const input = buildShareInput({ ...channelForm, topic: accepted });
    expect(input?.topic).toBe(accepted);
    expect(parseInvitationInput(input)).toEqual(input);
    expect(
      buildShareInput({ ...channelForm, topic: "a".repeat(2001) }),
    ).toBeUndefined();
    expect(
      parseInvitationInput({ ...input, topic: "a".repeat(2001) }),
    ).toBeUndefined();
    expect(buildShareInput({ ...channelForm, topic: "   " })).toBeUndefined();
  });

  test("a selection has 1 to 50 Threads", () => {
    const build = (count: number) =>
      buildShareInput({
        ...channelForm,
        mode: "selected_threads",
        selectedRootIds: rootIds(count),
      })?.selectedRootMessageIds?.length;
    expect([0, 1, 50, 51].map(build)).toEqual([undefined, 1, 50, undefined]);
  });

  test("a note has 500 code points at most and is trimmed", () => {
    expect(buildShareInput({ ...threadForm, note: "  For Ann  " })?.note).toBe(
      "For Ann",
    );
    expect(
      buildShareInput({ ...threadForm, note: "a".repeat(501) }),
    ).toBeUndefined();
  });

  test("read access drops the reply scopes and each write extra that was selected before", () => {
    const extraScopes = ["knowledge:read", "knowledge:write"] as const;
    expect(
      buildShareInput({ ...threadForm, access: "reply", extraScopes })?.scopes,
    ).toEqual([...START_SCOPES, ...extraScopes]);
    expect(
      buildShareInput({ ...threadForm, access: "read", extraScopes })?.scopes,
    ).toEqual(["messages:read", "artefacts:read", "knowledge:read"]);
  });

  test("a changed end time sets both lifetimes", () => {
    const input = buildShareInput({ ...threadForm, expiresInSeconds: "3600" });
    expect([input?.expiresInSeconds, input?.credentialTtlSeconds]).toEqual([
      3600, 3600,
    ]);
  });
});

describe("guest view sentence", () => {
  test("a Thread with counts names its messages and files in singular and plural", () => {
    const sentence = (messageCount: number, fileCount: number | undefined) =>
      describeGuestView(threadForm, { id: ROOT_ID, messageCount, fileCount });
    expect(sentence(12, 2)).toBe(
      "The guest sees all 12 messages and 2 files in this Thread, and each new one.",
    );
    expect(sentence(1, 1)).toBe(
      "The guest sees the message and 1 file in this Thread, and each new one.",
    );
    expect(sentence(12, 0)).toBe(
      "The guest sees all 12 messages in this Thread, and each new one.",
    );
    expect(sentence(1, 0)).toBe(
      "The guest sees the message in this Thread, and each new one.",
    );
    expect(sentence(140, undefined)).toBe(
      "The guest sees all 140 messages and their files in this Thread, and each new one.",
    );
  });

  test("a Thread with no counts and each other view has one sentence", () => {
    const sentence = (change: Partial<ShareForm>) =>
      describeGuestView({ ...channelForm, ...change });
    expect(describeGuestView(threadForm)).toBe(
      "The guest sees each message and file in this Thread, old and new.",
    );
    expect(sentence({ mode: "new_thread" })).toBe(
      "The guest sees only the new Thread that starts with your topic.",
    );
    expect(sentence({ mode: "channel_new" })).toBe(
      "The guest sees only the Threads that start after you let the guest in.",
    );
    expect(sentence({ mode: "channel_new", requireApproval: false })).toBe(
      "The guest sees only the Threads that start after the guest joins.",
    );
    expect(sentence({ mode: "channel_all" })).toBe(
      "The guest sees each message in this channel with its files, old and new. The guest also sees each file that a person or another guest uploads here.",
    );
    const selected = (count: number) =>
      sentence({ mode: "selected_threads", selectedRootIds: rootIds(count) });
    expect([0, 1, 3].map(selected)).toEqual([
      "The guest sees the Threads that you select, and each Thread that starts after you let the guest in.",
      "The guest sees the Thread that you selected, and each Thread that starts after you let the guest in.",
      "The guest sees the 3 Threads that you selected, and each Thread that starts after you let the guest in.",
    ]);
  });
});

describe("share message", () => {
  test("the message names the sender when known and keeps spaces around the link", () => {
    const end = `${URL} Open it in a browser, or give it to ChatGPT, Claude Code, Codex or the AI that you use.`;
    expect(buildShareMessage({ url: URL, inviter: "Alex" })).toBe(
      `Alex wants to talk with you and your AI: ${end}`,
    );
    for (const inviter of [undefined, "  "])
      expect(buildShareMessage({ url: URL, inviter })).toBe(
        `Talk with us and our AI in Nech: ${end}`,
      );
  });

  test("the ready step shows the message, the link alone and the end time", () => {
    const html = renderToStaticMarkup(
      React.createElement(ShareDialogReady, {
        url: URL,
        inviter: "Alex",
        endsAt: "2030-01-02T00:00:00.000Z",
        busy: false,
        onAnother: () => undefined,
      }),
    );
    expect(html).toMatch(
      new RegExp(`data-testid="share-link-value"[^>]*>${URL}</span>`),
    );
    expect(html).toMatch(/The access ends on 02 Jan 2030(?:,| at) 00:00 UTC\./);
    for (const label of ["Copy message", "Copy link", "Make another link"])
      expect(html).toContain(label);
  });
});

describe("live links and guests", () => {
  test("a live link of each access mode counts until its deadline", () => {
    const later = Date.parse("2030-01-02T00:00:00.000Z");
    for (const row of [invitation, apiInvitation]) {
      expect(isShareLinkLiveAt(row, NOW_MS)).toBe(true);
      expect(isShareLinkLiveAt(row, later)).toBe(false);
      expect(isShareLinkLiveAt({ ...row, status: "revoked" }, NOW_MS)).toBe(
        false,
      );
    }
    expect(
      countActiveExternalAccess({
        contacts: [guest],
        invitations: [invitation, apiInvitation],
        nowMs: NOW_MS,
      }),
    ).toEqual({ activeContacts: 1, liveLinks: 2 });
  });

  const renderList = (
    links: readonly InvitationRow[] | undefined,
    guests: readonly ContactRow[] | undefined,
  ) =>
    renderToStaticMarkup(
      React.createElement(ShareDialogAccessList, {
        links,
        guests,
        busy: false,
        onStopLink: async () => undefined,
        onStopGuest: async () => undefined,
        onLetIn: async () => undefined,
      }),
    );

  test("only a waiting guest has Let in, and each link and guest has a stop action", () => {
    const waiting = renderList([invitation, apiInvitation], [guest]);
    const end = formatUtcDateTime(invitation.expiresAt);
    const names = [...waiting.matchAll(/aria-label="([^"]+)"/g)].map(
      ([, name]) => name,
    );
    expect(names).toEqual([
      `Stop link for One Thread, ends on ${end} UTC`,
      `Stop link for New Threads, ends on ${end} UTC`,
      `Let in ${guest.displayName}`,
      `Stop access for ${guest.displayName}`,
    ]);
    expect(waiting).toContain("Waits for you");
    expect(waiting).toContain("Let in");
    const active = renderList(
      [],
      [{ ...guest, status: "active", hardExpiresAt: null }],
    );
    expect(active).toContain("No end date");
    expect(active).toContain("No open links.");
    expect(active).not.toContain("Waits for you");
    expect(active).not.toContain("Let in");
  });

  test("lists that did not load do not claim that they are empty", () => {
    const html = renderList(undefined, undefined);
    expect(html).not.toContain("No open links.");
    expect(html).not.toContain("No guests.");
  });
});

const message = (
  change: Partial<
    Extract<WebConversationMessage, { status: "live" | "redacted" }>
  >,
): WebConversationMessage => ({
  status: "live",
  id: crypto.randomUUID(),
  conversationId: CONVERSATION_ID,
  senderParticipantId: PARTICIPANT_ID,
  senderDisplayName: "Alex",
  sequence: "7",
  postedAt: "2030-01-01T00:00:00.000Z",
  threadRootMessageId: null,
  broadcastToChannel: false,
  replyCount: 0,
  latestReplyAt: null,
  revisionCount: 0,
  editedAt: null,
  deletedAt: null,
  kind: "message",
  requestId: null,
  handoffId: null,
  knowledgeRequestId: null,
  correlationId: null,
  causationId: null,
  blocks: [{ type: "text", text: "Hello" }],
  mentions: [],
  senderHandle: "alex",
  latestReply: null,
  ...change,
});

test("Thread options hold the first 50 live roots of the channel and name the person of an AI", () => {
  expect(
    shareThreadRootsOf(
      [
        message({ id: ROOT_ID }),
        message({ threadRootMessageId: ROOT_ID }),
        message({ conversationId: OTHER_CONVERSATION_ID }),
        message({ status: "redacted" }),
      ],
      CONVERSATION_ID,
    ),
  ).toEqual([{ id: ROOT_ID, label: "Alex · Hello" }]);
  expect(
    shareThreadRootsOf(
      [
        message({
          id: ROOT_ID,
          senderDisplayName: "Release Agent",
          senderKind: "agent",
          senderOwnerDisplayName: "Alex",
        }),
      ],
      CONVERSATION_ID,
    ),
  ).toEqual([{ id: ROOT_ID, label: "Release Agent, Alex · Hello" }]);
  expect(
    shareThreadRootsOf(
      Array.from({ length: 51 }, () => message({})),
      CONVERSATION_ID,
    ),
  ).toHaveLength(50);
});

test("Thread facts count the root, all replies and each file one time, and skip files while pages remain", () => {
  const file = {
    type: "artefact_ref",
    artefactId: OTHER_CONVERSATION_ID,
    versionId: ROOT_ID,
    versionNumber: 1,
    filename: "plan.pdf",
    detectedMimeType: "application/pdf",
    sha256: "a".repeat(64),
    sizeBytes: 10,
  } as const;
  const thread = {
    root: message({ id: ROOT_ID, replyCount: 2, blocks: [file] }),
    replies: [
      message({ threadRootMessageId: ROOT_ID, blocks: [file] }),
      message({ threadRootMessageId: ROOT_ID }),
    ],
  };
  expect(shareThreadFactsOf({ ...thread, hasMore: false })).toEqual({
    id: ROOT_ID,
    messageCount: 3,
    fileCount: 1,
  });
  expect(shareThreadFactsOf({ ...thread, hasMore: true })).toEqual({
    id: ROOT_ID,
    messageCount: 3,
    fileCount: undefined,
  });
});
