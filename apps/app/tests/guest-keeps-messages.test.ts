import { describe, expect, test } from "bun:test";
import type { ArtefactListItemDto } from "@nech/contracts";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GuestEnd } from "../src/components/guest/guest-end";
import { GuestMessagesPanel } from "../src/components/guest/guest-messages-panel";
import { describeLeaving } from "../src/components/guest/guest-leave";
import {
  describeClosedStart,
  describeUnloaded,
  describeUnsentFile,
  describeUnsentMessage,
} from "../src/lib/guest-notices";
import type { GuestSessionPublicView } from "../src/lib/guest-session-model";
import { createFormSender, type FormSendResult } from "../src/lib/form-send";
import { createSendOnce, type SendResult } from "../src/lib/send-once";
import { renderPage } from "./render-page";

const LOST = { ok: false, code: "NETWORK_ERROR" } as const;
const SENT = { ok: true, code: "" } as const;
const CONFLICT = { ok: false, code: "IDEMPOTENCY_CONFLICT" } as const;
const REFUSED = { ok: false, code: "FORBIDDEN" } as const;

async function listKeys(
  sends: readonly (readonly [string, SendResult])[],
): Promise<readonly string[]> {
  let count = 0;
  const keys: string[] = [];
  const once = createSendOnce(() => `key-${(count += 1)}`);
  for (const [content, result] of sends)
    await once.send(content, async (key) => {
      keys.push(key);
      return result;
    });
  return keys;
}

describe("[control:guest-send-once] one content has one key until the server says that it has it", () => {
  test.each([
    [
      "a lost answer",
      [
        ["A", LOST],
        ["A", SENT],
      ],
      ["key-1", "key-1"],
    ],
    [
      "a refusal after a lost answer",
      [
        ["A", LOST],
        ["A", REFUSED],
        ["A", SENT],
      ],
      ["key-1", "key-1", "key-1"],
    ],
    [
      "an answer",
      [
        ["A", SENT],
        ["A", SENT],
      ],
      ["key-1", "key-2"],
    ],
    [
      "a key that has different content",
      [
        ["A", CONFLICT],
        ["A", SENT],
      ],
      ["key-1", "key-2"],
    ],
    [
      "a second content with a lost answer",
      [
        ["A", LOST],
        ["B", LOST],
        ["A", SENT],
        ["B", SENT],
      ],
      ["key-1", "key-2", "key-1", "key-2"],
    ],
    [
      "a second content with an answer",
      [
        ["A", LOST],
        ["B", SENT],
        ["A", SENT],
      ],
      ["key-1", "key-2", "key-1"],
    ],
  ] as const)("%s", async (_case, sends, expected) => {
    expect(await listKeys(sends)).toEqual([...expected]);
  });

  test("an empty form ends the key, so the same words later are a new message", async () => {
    let count = 0;
    const keys: string[] = [];
    const once = createSendOnce(() => `key-${(count += 1)}`);
    const sendYes = () =>
      once.send("Yes", async (key) => {
        keys.push(key);
        return LOST;
      });
    await sendYes();
    once.forget();
    await sendYes();
    expect(keys).toEqual(["key-1", "key-2"]);
  });

  test("an answer that comes after the caller stopped does not end the key", async () => {
    let count = 0;
    const keys: string[] = [];
    const once = createSendOnce(() => `key-${(count += 1)}`);
    const caller = new AbortController();
    await once.send(
      "A",
      async (key) => {
        keys.push(key);
        caller.abort();
        return SENT;
      },
      caller.signal,
    );
    await once.send("A", async (key) => {
      keys.push(key);
      return SENT;
    });
    expect(keys).toEqual(["key-1", "key-1"]);
  });
});

test.each([
  [
    { status: 0, code: "NETWORK_ERROR" },
    'No answer from the server. Press "Send message" again. The same text arrives only once.',
  ],
  [
    { status: 503, code: "STORAGE_UNAVAILABLE" },
    'No answer from the server. Press "Send message" again. The same text arrives only once.',
  ],
  [
    { status: 429, code: "RATE_LIMITED" },
    'Nech takes no more from you for a moment. Wait a minute, then press "Send message" again.',
  ],
  [
    { status: 404, code: "ARTEFACT_UNAVAILABLE" },
    'A file of this message is not here any more. Choose your files again, then press "Send message".',
  ],
  [
    { status: 404, code: "MESSAGE_UNAVAILABLE" },
    "The first message of this thread is not here any more, so nobody can answer in it.",
  ],
  [
    { status: 403, code: "FORBIDDEN" },
    "Nech did not send your message. Ask the person who sent your link if this chat still takes messages.",
  ],
] as const)(
  "[control:guest-send-words] a guest reads what to do after $status",
  (failure, words) => {
    expect(describeUnsentMessage(failure, false)).toBe(words);
  },
);

test("[control:guest-notice-words] a guest reads what to do when a file or the page gets no answer", () => {
  const busy = "Nech takes no more from you for a moment.";
  const lost = { status: 0, code: "NETWORK_ERROR" };
  const limited = { status: 429, code: "RATE_LIMITED" };
  expect(
    [
      lost,
      limited,
      { status: 402, code: "QUOTA_EXCEEDED" },
      { status: 413, code: "PAYLOAD_TOO_LARGE" },
      { status: 409, code: "CONFLICT" },
    ].map((failure) => describeUnsentFile(failure, false)),
  ).toEqual([
    'No answer from the server. Press "Upload file" again. The same file arrives only once. If this happens again, choose the file again or take a smaller one.',
    `${busy} Wait a minute, then press "Upload file" again.`,
    "This workspace cannot take this file now. Ask the person who invited you.",
    "This file is too large. Choose a smaller one.",
    "Nech did not take this file. Try a different file, or ask the person who sent your link if this chat still takes files.",
  ]);
  expect(
    [lost, limited, { status: 404, code: "NOT_FOUND" }].map((failure) =>
      describeUnloaded(failure, "messages"),
    ),
  ).toEqual([
    'Nech could not load the messages. Check your connection, then press "Refresh".',
    `${busy} Wait a minute, then press "Refresh".`,
    'Nech could not load the messages. Press "Refresh" to try again.',
  ]);
  expect([
    describeClosedStart(lost, null),
    describeClosedStart(lost, 1_000),
    describeClosedStart(limited, 12_000),
    describeClosedStart(limited, null),
  ]).toEqual([
    'No answer from the server. Check your connection, then press "Try again".',
    "No answer from the server. This page tries again in 1 second.",
    `${busy} This page tries again in 12 seconds.`,
    `${busy} Wait a minute, then press "Try again".`,
  ]);
});

test("[control:guest-earlier-try] a refusal after a lost answer says that an earlier try can be there already", () => {
  const archived = { status: 409, code: "CONFLICT" };
  expect(describeUnsentMessage(archived, true)).toBe(
    "Nech did not take this message now. An earlier try can be in the chat already. Look there before you write it again.",
  );
  expect(describeUnsentFile(archived, true)).toBe(
    "Nech did not take this file now. An earlier try can be in the list already. Look there before you upload it again.",
  );
  for (const code of ["ARTEFACT_UNAVAILABLE", "MESSAGE_UNAVAILABLE"])
    expect(describeUnsentMessage({ status: 404, code }, true)).toBe(
      describeUnsentMessage({ status: 404, code }, false),
    );
});

describe("[control:guest-form-send] a form knows if an earlier try can be there already", () => {
  const refuse = (status: number, code: string) =>
    ({ ok: false, status, code, hasEnded: false }) as const;
  const lost = refuse(0, "NETWORK_ERROR");
  const busy = refuse(429, "RATE_LIMITED");
  const archived = refuse(404, "CONVERSATION_UNAVAILABLE");
  const full = refuse(402, "QUOTA_EXCEEDED");
  const gone = refuse(404, "ARTEFACT_UNAVAILABLE");
  const sent = { ok: true } as const;
  const copyOfClosedFile = { ok: true, isClosedCopy: true } as const;

  async function press(answers: readonly FormSendResult[]) {
    let count = 0;
    const keys: string[] = [];
    const left = [...answers];
    const sender = createFormSender(() => `key-${(count += 1)}`);
    const presses: string[] = [];
    while (left.length > 0) {
      const outcome = await sender.send("A", async (key) => {
        keys.push(key);
        return left.shift() ?? lost;
      });
      presses.push(
        outcome.kind === "sent"
          ? "sent"
          : `${outcome.kind}, ${outcome.hadNoAnswerBefore ? "can be there" : "is not there"}`,
      );
    }
    return { keys, presses };
  }

  test.each([
    ["a refusal of a first try", [archived], ["refused, is not there"]],
    [
      "a refusal after a lost answer",
      [lost, archived],
      ["unclear, is not there", "unclear, can be there"],
    ],
    [
      "a limit is no lost answer",
      [busy, archived],
      ["refused, is not there", "refused, is not there"],
    ],
    [
      "a limit after a lost answer",
      [lost, busy, archived],
      [
        "unclear, is not there",
        "unclear, can be there",
        "unclear, can be there",
      ],
    ],
    [
      "a full workspace after a lost answer",
      [lost, full],
      ["unclear, is not there", "refused, is not there"],
    ],
    [
      "a closed file after a lost answer",
      [lost, gone],
      ["unclear, is not there", "refused, is not there"],
    ],
  ] as const)("%s", async (_case, answers, expected) => {
    const { keys, presses } = await press(answers);
    expect(presses).toEqual([...expected]);
    expect(new Set(keys).size).toBe(1);
  });

  test("a second try that finds only the closed copy of the file sends it again", async () => {
    expect(await press([lost, copyOfClosedFile, sent])).toEqual({
      keys: ["key-1", "key-1", "key-2"],
      presses: ["unclear, is not there", "sent"],
    });
  });
});

test("[control:guest-leave-words] the question before a guest leaves says only what they lose", () => {
  const chat: Parameters<typeof describeLeaving>[0] = {
    conversationName: "offers",
    workspaceName: "Acme",
    state: "active",
    historyMode: "none",
    scopes: ["messages:read", "messages:send"],
  };
  const NOTHING = {
    hasText: false,
    hasFile: false,
    isSending: false,
    isUploading: false,
  };
  const STAYS =
    "You can no longer read or write here. The messages and files that you sent stay in the chat.";
  const NEW_LINK =
    "To come back, you need a new link from the person who sent you this one.";
  expect(
    describeLeaving(chat, { ...NOTHING, hasText: true, hasFile: true }),
  ).toEqual({
    title: "Leave #offers of Acme?",
    text: `${STAYS} ${NEW_LINK} The text in the message field goes away. What you put into the file form goes away.`,
    button: "Leave the chat",
    look: "danger",
  });
  const asker: typeof chat = {
    ...chat,
    scopes: [...chat.scopes, "knowledge:write"],
  };
  expect(describeLeaving(asker, NOTHING).text).toBe(
    `${STAYS} Questions that your AI asked here and that have no answer yet end. ${NEW_LINK}`,
  );
  expect(
    describeLeaving({ ...asker, historyMode: "thread_only" }, NOTHING).text,
  ).toBe(`${STAYS} ${NEW_LINK}`);
  expect(
    describeLeaving(chat, { ...NOTHING, isSending: true, isUploading: true })
      .text,
  ).toBe(
    `${STAYS} ${NEW_LINK} A message is still on its way. It can arrive or get lost. A file is still on its way. It can arrive or get lost.`,
  );
  expect(
    describeLeaving({ ...asker, state: "pending_approval" }, NOTHING).text,
  ).toBe(`After this, nobody can let you in with this link. ${NEW_LINK}`);
});

test("[control:guest-end-page] only a block has the red sign, and only a kept text or a newer link has a second part", () => {
  const show = (
    reason: React.ComponentProps<typeof GuestEnd>["reason"],
    keptText = "",
    isStillIn = false,
  ) =>
    renderToStaticMarkup(
      React.createElement(GuestEnd, { reason, keptText, isStillIn }),
    );
  expect(show("blocked")).toContain("lucide-shield-off");
  for (const page of [show("expired"), show("replaced")])
    expect(page).not.toContain("lucide-shield-off");
  expect(show("expired")).not.toContain("<button");
  expect(show("expired", "The offer")).toContain("The offer</textarea>");
  expect(show("replaced")).toContain("Open the newer chat");
  expect(show("revoked")).toContain(
    "A manager stopped or renewed your access.",
  );
  const STILL_IN =
    "Your access to this chat still counts. The person who sent you its link can stop it.";
  expect(show("replaced")).not.toContain(STILL_IN);
  for (const reason of ["replaced", "missing"] as const)
    expect(show(reason, "", true)).toContain(STILL_IN);
});

const SESSION: GuestSessionPublicView = {
  state: "active",
  contactId: "11111111-1111-4111-8111-111111111111",
  participantId: "22222222-2222-4222-8222-222222222222",
  workspaceId: "33333333-3333-4333-8333-333333333333",
  conversationId: "44444444-4444-4444-8444-444444444444",
  handle: "dana",
  displayName: "Dana Reed",
  workspaceName: "Acme",
  conversationName: "offers",
  accessMode: "web_view",
  historyMode: "thread_only",
  pinnedThreadRootId: "55555555-5555-4555-8555-555555555555",
  scopes: ["messages:read", "messages:send", "artefacts:read"],
  hardExpiresAt: "2030-01-01T00:00:00.000Z",
  retryAfterSeconds: null,
};

const makeFile = (
  name: string,
  scanStatus: "clean" | "pending",
): ArtefactListItemDto => ({
  id: `file-${name}`,
  conversationId: SESSION.conversationId,
  createdAt: "2030-01-01T00:00:00.000Z",
  createdByParticipantId: SESSION.participantId,
  description: null,
  isRestricted: false,
  requestId: null,
  revokedAt: null,
  revokedByParticipantId: null,
  revokeReason: null,
  sourceMessageId: null,
  latestVersionNumber: 1,
  title: name,
  updatedAt: "2030-01-01T00:00:00.000Z",
  latestVersion: {
    id: `version-${name}`,
    artefactId: `file-${name}`,
    versionNumber: 1,
    filename: name,
    declaredMimeType: "text/plain",
    detectedMimeType: "text/plain",
    sizeBytes: 1,
    sha256: "a".repeat(64),
    scanStatus,
    scanEngine: null,
    scanVerdict: null,
    scannedAt: null,
    createdAt: "2030-01-01T00:00:00.000Z",
    updatedAt: "2030-01-01T00:00:00.000Z",
    uploadedByParticipantId: SESSION.participantId,
    revokedAt: null,
    revokedByParticipantId: null,
    revokeReason: null,
  },
});

const showMessages = (
  session: GuestSessionPublicView,
  attachableArtefacts: readonly ArtefactListItemDto[] = [],
): string =>
  renderPage(
    React.createElement(GuestMessagesPanel, {
      session,
      messages: [],
      pinnedRoot: null,
      activeThreadRootId: null,
      loading: false,
      sending: false,
      error: null,
      draft: { text: "", tickedVersionIds: [] },
      history: {
        hasMoreMessages: false,
        loadingOlder: false,
        olderError: null,
        loadOlder: () => undefined,
      },
      attachableArtefacts,
      onDraftChange: () => undefined,
      onSelectThread: () => undefined,
      onReaction: () => {},
      onSendMessage: async () => ({ ok: true }) as const,
    }),
  );

test("[control:guest-file-choice] a message offers only a file that passed the virus check", () => {
  const page = showMessages(SESSION, [
    makeFile("offer.txt", "clean"),
    makeFile("plan.txt", "pending"),
  ]);
  expect(page).toContain("offer.txt");
  expect(page).not.toContain("plan.txt");
});

test("[control:guest-access-words] a guest of one thread reads what they can do in it", () => {
  expect(showMessages(SESSION)).toContain(
    "You can read and write in this thread only.",
  );
  const readOnly = showMessages({
    ...SESSION,
    scopes: ["messages:read", "artefacts:read"],
  });
  expect(readOnly).toContain("You can read this thread only.");
  expect(readOnly).not.toContain("read and write");
});
