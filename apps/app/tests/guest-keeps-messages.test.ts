import { describe, expect, test } from "bun:test";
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
