import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { submitMessageDelete } from "../src/components/feed/message-card-api";

const CHAT = "50000000-0000-4000-8000-000000000001";
const MESSAGE = "60000000-0000-4000-8000-000000000001";
const OFFER = "20000000-0000-4000-8000-000000000001";
const PLAN = "20000000-0000-4000-8000-000000000002";
const PLACE = `conversationId=${CHAT}&messageId=${MESSAGE}`;
const DELETED = {
  id: MESSAGE,
  conversationId: CHAT,
  sequence: "4",
  deletedAt: "2026-12-26T08:20:00.000Z",
  deletedByParticipantId: "10000000-0000-4000-8000-000000000001",
  alreadyDeleted: false,
};
const LOST = {
  ok: false,
  unauthorized: false,
  message:
    "No answer from the server. Check your connection and try again. A second press is safe.",
} as const;

const fetchBefore = globalThis.fetch;
const windowBefore = Object.getOwnPropertyDescriptor(globalThis, "window");

beforeEach(() => {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: new URL("https://app.nech.test/w/northwind") },
  });
});

afterEach(() => {
  globalThis.fetch = fetchBefore;
  if (windowBefore === undefined) Reflect.deleteProperty(globalThis, "window");
  else Object.defineProperty(globalThis, "window", windowBefore);
});

async function deleteWith(
  answer: (signal: AbortSignal | null | undefined) => Response,
  filesToDelete?: readonly string[],
) {
  const calls: string[] = [];
  globalThis.fetch = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      calls.push(new URL(String(input)).search.slice(1));
      return answer(init?.signal);
    },
    { preconnect: fetchBefore.preconnect },
  );
  const result = await submitMessageDelete({
    workspaceSlug: "northwind",
    conversationId: CHAT,
    messageId: MESSAGE,
    filesToDelete,
  });
  return { calls, result };
}

test("[control:message-deletion-named-files] the page names each file that the person agreed to lose", async () => {
  const answer = () => Response.json(DELETED);
  const callsFor = async (files?: readonly string[]) =>
    (await deleteWith(answer, files)).calls;
  expect([
    await callsFor([OFFER, PLAN]),
    await callsFor([]),
    await callsFor(),
  ]).toEqual([
    [`${PLACE}&deleteFiles=true&artefactIds=${OFFER}%2C${PLAN}`],
    [PLACE],
    [PLACE],
  ]);
});

test("[control:message-deletion-time-limit] a deletion with no answer ends after 15 seconds", async () => {
  const limits: number[] = [];
  const timeout = spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    limits.push(ms);
    return AbortSignal.abort();
  });
  try {
    const { result } = await deleteWith((signal) => {
      signal?.throwIfAborted();
      return Response.json(DELETED);
    });
    expect({ limits, isDeleted: result.ok }).toEqual({
      limits: [15_000],
      isDeleted: false,
    });
  } finally {
    timeout.mockRestore();
  }
});

test("[control:message-deletion-failure-words] a deletion that failed says what to do next, and a refusal keeps its reason", async () => {
  const refuse = (status: number, message: string) => () =>
    Response.json({ error: { code: "ANY", message } }, { status });
  const answers = [
    refuse(503, "storage temporarily unavailable"),
    refuse(403, "You cannot delete this message."),
    () => {
      throw new TypeError("Failed to fetch");
    },
    () => new Response("<html>"),
  ];
  const results = [];
  for (const answer of answers) results.push((await deleteWith(answer)).result);
  expect(results).toEqual([
    {
      ok: false,
      unauthorized: false,
      message: "Nech could not delete the message. Try again.",
    },
    {
      ok: false,
      unauthorized: false,
      message: "You cannot delete this message.",
    },
    LOST,
    LOST,
  ]);
});
