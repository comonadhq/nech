import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { submitMessageRedaction } from "../src/components/feed/message-card-api";
import {
  askAboutRedaction,
  describeRedactionFailure,
} from "../src/lib/message-redaction";
import type { WebMessageKind } from "../src/lib/workspace-shell-model";

const fetchBefore = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = fetchBefore;
});

const MESSAGE = "60000000-0000-4000-8000-000000000001";
const REDACTED = {
  messageId: MESSAGE,
  kind: "request",
  entityType: "request",
  entityId: "60000000-0000-4000-8000-000000000002",
  alreadyRedacted: true,
  redactedAt: "2026-12-26T08:20:00.000Z",
  redactedMessageCount: 2,
};

const KEPT = [
  "A fact that Nech kept from a different answer ends and loses its text when it stands only on these messages, also words that a person added. The answer in the thread of its own question stays. To remove it too, redact that question. A fact that somebody wrote in Memory and a proposal from “Extract memories” keep their text.",
  "A copy that left the chat stays, such as a sent email, a workspace export or a ZIP file.",
] as const;

describe("[control:redaction-question] the question before the text of a message goes away", () => {
  test.each<readonly [WebMessageKind, string | null]>([
    ["request", "request"],
    ["response", "request"],
    ["event", "request"],
    ["handoff", "handoff"],
    ["knowledge_request", "question"],
    ["knowledge_response", "question"],
    ["approval_request", "approval"],
    ["approval_response", "approval"],
    ["message", null],
    ["unknown", null],
  ])("a message of the kind %s asks about the %s", (kind, thing) => {
    expect(askAboutRedaction(kind)?.title ?? null).toBe(
      thing === null ? null : `Remove the text of this ${thing} for good?`,
    );
  });

  test("each question says what goes, what stays and which copies Nech does not reach", () => {
    expect(askAboutRedaction("handoff")).toEqual({
      title: "Remove the text of this handoff for good?",
      text: "The title, the goal, the summary, what must come back, the limits, the decisions, the open questions, the links, the result and each note go away in all messages of this handoff. Nobody can bring them back.",
      facts: [
        "This does not end the handoff. Its state, the names and the times stay.",
        "Its own ZIP files stop working, and their names lose the title.",
        "When a text of an AI waits here for a yes, it goes away too.",
        "Files stay in the Library. Other replies in the thread stay until somebody deletes them.",
        ...KEPT,
      ],
    });
    expect(askAboutRedaction("knowledge_response")).toMatchObject({
      text: "The question and its purpose, the answer on its card with its sources and notes, and the fact that came from it go away. Nobody can bring them back.",
      facts: [
        "When the question is still open, it ends.",
        "When a text of an AI waits here for a yes, it goes away too.",
        "Files stay in the Library. Other replies in the thread stay until somebody deletes them, also a reply that is the answer.",
        ...KEPT,
      ],
    });
    expect(askAboutRedaction("response")?.text).toBe(
      "The title, the task, the data, each answer with its data and each note go away in all messages of this request. Nobody can bring them back.",
    );
    const approval = askAboutRedaction("approval_request");
    expect(approval?.text).toBe(
      "The reason, what happens, the exact details and each note go away in all messages of this approval. Nobody can bring them back.",
    );
    expect(approval?.facts[0]).toBe(
      "This does not end the approval. A yes that somebody gave still counts. When it is still open, nobody can approve it in the app any more.",
    );
    for (const kind of ["request", "approval_response"] as const)
      expect(askAboutRedaction(kind)?.facts.slice(-2)).toEqual([...KEPT]);
  });
});

async function redactWith(
  answer: (signal: AbortSignal | null | undefined) => Response,
) {
  globalThis.fetch = Object.assign(
    async (_input: Parameters<typeof fetch>[0], init?: RequestInit) =>
      answer(init?.signal),
    { preconnect: fetchBefore.preconnect },
  );
  return submitMessageRedaction({
    workspaceSlug: "northwind",
    expectedWorkspaceId: "10000000-0000-4000-8000-000000000001",
    messageId: MESSAGE,
    reason: "personal_data",
  });
}

const refuse = (status: number) => () =>
  Response.json({ error: { code: "ANY", message: "any" } }, { status });

describe("[control:redaction-answer] the answer to the removal of a text", () => {
  test.each<
    readonly [string, () => Response, Awaited<ReturnType<typeof redactWith>>]
  >([
    ["a text that is gone", () => Response.json(REDACTED), { ok: true }],
    ["a refusal", refuse(403), { ok: false, status: 403 }],
    ["an answer that got lost", refuse(503), { ok: false, status: 503 }],
    [
      "a page in place of an answer",
      () => new Response("<html>"),
      { ok: false, status: null },
    ],
    [
      "a broken connection",
      () => {
        throw new TypeError("Failed to fetch");
      },
      { ok: false, status: null },
    ],
  ])("%s", async (_name, answer, result) => {
    expect(await redactWith(answer)).toEqual(result);
  });

  test("a call with no answer ends after 15 seconds", async () => {
    const limits: number[] = [];
    const timeout = spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      limits.push(ms);
      return AbortSignal.abort();
    });
    try {
      const result = await redactWith((signal) => {
        signal?.throwIfAborted();
        return Response.json(REDACTED);
      });
      expect({ limits, result }).toEqual({
        limits: [15_000],
        result: { ok: false, status: null },
      });
    } finally {
      timeout.mockRestore();
    }
  });
});

test("[control:redaction-failure-words] Nech says that the text stays only when it knows this", () => {
  const UNKNOWN =
    "Nech does not know if the text is gone. Check your connection and try again. A second press is safe.";
  const textOf = (status: number | null, mayBeGone = false) =>
    describeRedactionFailure(status, mayBeGone).text;
  expect([null, 500, 503].map((status) => textOf(status))).toEqual([
    UNKNOWN,
    UNKNOWN,
    UNKNOWN,
  ]);
  expect(textOf(401)).toBe(
    "Nech did not remove the text. You are not signed in any more. Copy each text that you did not send, and then sign in again.",
  );
  expect(textOf(403)).toBe(
    "Nech did not remove the text. Only an owner or an admin of the workspace can do this.",
  );
  expect(textOf(409)).toBe(
    "Nech did not remove the text. Look at the message, and try again.",
  );
  const lost = describeRedactionFailure(503, false);
  expect(describeRedactionFailure(403, lost.mayBeGone)).toEqual({
    text: "Nech does not know if the text is gone. Only an owner or an admin of the workspace can do this.",
    mayBeGone: true,
  });
});
