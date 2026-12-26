import { describe, expect, test } from "bun:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GuestEnd } from "../src/components/guest/guest-end";
import { describeLeaving } from "../src/components/guest/guest-leave";
import { describeUnsentMessage } from "../src/lib/guest-notices";
import { createSendOnce, type SendResult } from "../src/lib/send-once";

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
    expect(describeUnsentMessage(failure)).toBe(words);
  },
);

test("[control:guest-leave-words] the question before a guest leaves says only what they lose", () => {
  const chat = { conversationName: "offers", workspaceName: "Acme" } as const;
  expect(
    describeLeaving(
      { ...chat, state: "active" },
      { hasText: true, hasFile: true },
    ),
  ).toEqual({
    title: "Leave #offers of Acme?",
    text: "You can no longer read or write here. The messages that you sent stay in the chat. To come back, you need a new link from the person who sent you this one. The text in the message field goes away. What you put into the file form goes away.",
    button: "Leave the chat",
    look: "danger",
  });
  expect(
    describeLeaving(
      { ...chat, state: "pending_approval" },
      { hasText: false, hasFile: false },
    ).text,
  ).toBe(
    "This browser then does not wait for the chat any more. To come back, you need a new link from the person who sent you this one.",
  );
});

test("[control:guest-end-page] only a block has the red sign, and only a kept text or a newer link has a second part", () => {
  const show = (reason: "blocked" | "expired" | "replaced", keptText = "") =>
    renderToStaticMarkup(React.createElement(GuestEnd, { reason, keptText }));
  expect(show("blocked")).toContain("lucide-shield-off");
  for (const page of [show("expired"), show("replaced")])
    expect(page).not.toContain("lucide-shield-off");
  expect(show("expired")).not.toContain("<button");
  expect(show("expired", "The offer")).toContain("The offer</textarea>");
  expect(show("replaced")).toContain("Open the newer chat");
});
